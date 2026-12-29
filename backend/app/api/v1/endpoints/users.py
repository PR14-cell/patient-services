from datetime import datetime, timedelta, timezone
import logging
import secrets
from typing import List, Optional
import uuid
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import ensure_utc, get_client_ip, get_current_active_user
from app.api.v1.endpoints.auth import _resolve_base_url
from app.core.security import hash_password, hash_session_token, validate_password_strength
from app.db.session import get_db
from app.models.practice import Practice
from app.models.rbac import Role
from app.models.smtp_settings import EmailVerificationToken
from app.models.user import BackupCode, PasswordResetToken, User, UserSession
from app.permissions.rbac import get_user_permissions, require_permission, require_role
from app.schemas.auth import AdminResetPasswordRequest, AdminResetPasswordResponse
from app.schemas.user import RoleSummary, UserCreate, UserRead, UserUpdate
from app.services.audit_service import record_audit_event
from app.services.email_service import (
    get_effective_smtp_config,
    is_smtp_ready,
    send_email_verification_email,
    send_notification_email,
    send_password_reset_email,
)

router = APIRouter(prefix="/users", tags=["User Management"])
logger = logging.getLogger(__name__)

ALLOWED_CALL_OUTCOMES = {
    "Voicemail",
    "Confirmed",
    "Cancellation",
    "Rescheduled",
    "Appointment Booked",
    "Call Back",
    "Others",
}

DEFAULT_UI_PREFERENCES = {
    "default_queue_scope": "mine",
    "default_practice_id": None,
    "default_call_outcome": "Voicemail",
    "voicemail_followup_business_days": 1,
    "callback_default_business_days": 1,
}


class UserPreferencesUpdate(BaseModel):
    default_queue_scope: Optional[str] = Field(None, pattern="^(mine|team)$")
    default_practice_id: Optional[str] = Field(None, max_length=64)
    default_call_outcome: Optional[str] = Field(None, max_length=50)
    voicemail_followup_business_days: Optional[int] = Field(None, ge=0, le=30)
    callback_default_business_days: Optional[int] = Field(None, ge=0, le=30)


def _can_use_team_queue(user: User) -> bool:
    role_names = {r.name.lower() for r in user.roles}
    if role_names & {"admin", "management", "manager", "supervisor"}:
        return True
    perms = get_user_permissions(user)
    return bool(perms & {"followups:manage", "production:read:team", "production:read:all"})


def _normalize_preferences(user: User) -> dict:
    raw = user.ui_preferences if isinstance(user.ui_preferences, dict) else {}
    scope = raw.get("default_queue_scope", "mine")
    if scope != "team" or not _can_use_team_queue(user):
        scope = "mine"
    outcome = raw.get("default_call_outcome", "Voicemail")
    if outcome not in ALLOWED_CALL_OUTCOMES:
        outcome = "Voicemail"
    vm_days = raw.get("voicemail_followup_business_days", 1)
    cb_days = raw.get("callback_default_business_days", 1)
    return {
        "default_queue_scope": scope,
        "default_practice_id": raw.get("default_practice_id") or None,
        "default_call_outcome": outcome,
        "voicemail_followup_business_days": int(vm_days) if isinstance(vm_days, int) and 0 <= vm_days <= 30 else 1,
        "callback_default_business_days": int(cb_days) if isinstance(cb_days, int) and 0 <= cb_days <= 30 else 1,
    }


@router.get("/me/preferences", summary="Get Current User's Saved Workflow Defaults")
async def get_my_preferences(
    current_user: User = Depends(get_current_active_user),
):
    return _normalize_preferences(current_user)


@router.patch("/me/preferences", summary="Update Current User's Saved Workflow Defaults")
async def update_my_preferences(
    prefs_in: UserPreferencesUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    merged = _normalize_preferences(current_user)
    fields_set = prefs_in.model_fields_set

    if "default_queue_scope" in fields_set and prefs_in.default_queue_scope is not None:
        if prefs_in.default_queue_scope == "team" and not _can_use_team_queue(current_user):
            merged["default_queue_scope"] = "mine"
        else:
            merged["default_queue_scope"] = prefs_in.default_queue_scope

    if "default_practice_id" in fields_set:
        raw_pid = (prefs_in.default_practice_id or "").strip()
        if not raw_pid:
            merged["default_practice_id"] = None
        else:
            try:
                pid = uuid.UUID(raw_pid)
            except ValueError:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="Invalid practice ID.",
                )
            prac_exists = (
                await db.execute(select(Practice.id).where(Practice.id == pid))
            ).scalar_one_or_none()
            if not prac_exists:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Selected practice not found.",
                )
            merged["default_practice_id"] = str(pid)

    if "default_call_outcome" in fields_set and prefs_in.default_call_outcome is not None:
        if prefs_in.default_call_outcome not in ALLOWED_CALL_OUTCOMES:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Unsupported default call outcome.",
            )
        merged["default_call_outcome"] = prefs_in.default_call_outcome

    if "voicemail_followup_business_days" in fields_set and prefs_in.voicemail_followup_business_days is not None:
        merged["voicemail_followup_business_days"] = prefs_in.voicemail_followup_business_days

    if "callback_default_business_days" in fields_set and prefs_in.callback_default_business_days is not None:
        merged["callback_default_business_days"] = prefs_in.callback_default_business_days

    # Assign a fresh dict so SQLAlchemy reliably marks the JSON column dirty
    current_user.ui_preferences = dict(merged)
    await record_audit_event(
        db=db,
        action="USER_PREFERENCES_UPDATED",
        entity_type="User",
        entity_id=str(current_user.id),
        user_id=current_user.id,
        target_user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"updated_keys": sorted(list(fields_set))},
    )
    await db.commit()
    return merged


def _to_user_read(u: User) -> UserRead:
    perms = sorted(list(get_user_permissions(u)))
    roles_summary = [RoleSummary(id=r.id, name=r.name, description=r.description) for r in u.roles]
    return UserRead(
        id=u.id,
        email=u.email,
        full_name=u.full_name,
        employee_code=u.employee_code,
        team_id=u.team_id,
        is_active=u.is_active,
        is_verified=u.is_verified,
        must_change_password=u.must_change_password,
        mfa_enabled=u.mfa_enabled,
        last_login_at=ensure_utc(u.last_login_at),
        roles=roles_summary,
        permissions=perms,
        created_at=ensure_utc(u.created_at),
        updated_at=ensure_utc(u.updated_at),
    )


@router.get("", response_model=List[UserRead], summary="List Users")
async def list_users(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("users:read")),
):
    stmt = (
        select(User)
        .options(selectinload(User.roles).selectinload(Role.permissions))
        .order_by(User.full_name.asc())
    )
    users = (await db.execute(stmt)).scalars().all()
    return [_to_user_read(u) for u in users]


@router.post("", response_model=UserRead, status_code=status.HTTP_201_CREATED, summary="Create User")
async def create_user(
    user_in: UserCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("users:manage")),
):
    clean_email = user_in.email.lower().strip()
    existing = (await db.execute(select(User).where(User.email == clean_email))).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Email already registered.")

    valid, err_msg = validate_password_strength(user_in.password)
    if not valid:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=err_msg)

    # Resolve and validate roles (prevent non-admin privilege escalation)
    requested_roles = {r.lower().strip() for r in user_in.role_names}
    if not requested_roles:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="At least one role is required.")
    caller_is_admin = any(r.name.lower() == "admin" for r in current_user.roles)
    if "admin" in requested_roles and not caller_is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only administrators can assign the admin role.",
        )
    role_objs = (
        await db.execute(select(Role).where(Role.name.in_(list(requested_roles))))
    ).scalars().all()
    if len(role_objs) != len(requested_roles):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="One or more requested roles do not exist.")

    smtp_cfg = await get_effective_smtp_config(db)
    smtp_ready = is_smtp_ready(smtp_cfg)
    require_verification = smtp_ready and smtp_cfg.enable_email_verification

    new_user = User(
        email=clean_email,
        full_name=user_in.full_name.strip(),
        password_hash=hash_password(user_in.password),
        employee_code=user_in.employee_code,
        team_id=user_in.team_id,
        is_active=True,
        is_verified=not require_verification,
        must_change_password=True,
        roles=list(role_objs),
    )
    db.add(new_user)
    await db.flush()
    await record_audit_event(
        db=db,
        action="USER_CREATED",
        entity_type="User",
        entity_id=str(new_user.id),
        user_id=current_user.id,
        target_user_id=new_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"email": clean_email, "roles": user_in.role_names},
    )
    await db.commit()

    # Best-effort welcome & email verification link when SMTP is configured
    if smtp_ready:
        base_url = _resolve_base_url(request, smtp_cfg.app_base_url)
        if require_verification:
            now = datetime.now(timezone.utc)
            verify_raw = secrets.token_urlsafe(32)
            db.add(
                EmailVerificationToken(
                    user_id=new_user.id,
                    token_hash=hash_session_token(verify_raw),
                    expires_at=now + timedelta(hours=24),
                    created_at=now,
                )
            )
            await db.commit()
            try:
                await send_email_verification_email(
                    db, new_user.email, new_user.full_name, f"{base_url}/verify-email?token={verify_raw}"
                )
            except Exception as exc:
                logger.warning("Failed to send email verification link: %s", exc.__class__.__name__)
        elif smtp_cfg.enable_notifications:
            await send_notification_email(
                db,
                new_user.email,
                new_user.full_name,
                "Your account is ready",
                f"An administrator has created your account. You can sign in at {base_url}/login using your work email.",
            )

    reloaded = (
        await db.execute(
            select(User)
            .options(selectinload(User.roles).selectinload(Role.permissions))
            .where(User.id == new_user.id)
        )
    ).scalar_one()
    return _to_user_read(reloaded)


@router.patch("/{id}", response_model=UserRead, summary="Update User")
async def update_user(
    id: uuid.UUID,
    user_in: UserUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("users:manage")),
):
    stmt = select(User).options(selectinload(User.roles)).where(User.id == id)
    user = (await db.execute(stmt)).scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    caller_is_admin = any(r.name.lower() == "admin" for r in current_user.roles)
    target_is_admin = any(r.name.lower() == "admin" for r in user.roles)
    if target_is_admin and not caller_is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only administrators can modify an administrator account.",
        )

    if user_in.full_name is not None:
        user.full_name = user_in.full_name.strip()
    if "employee_code" in user_in.model_fields_set:
        user.employee_code = user_in.employee_code.strip() if user_in.employee_code and user_in.employee_code.strip() else None
    if "team_id" in user_in.model_fields_set:
        user.team_id = user_in.team_id

    deactivated = False
    if user_in.is_active is not None:
        if user.is_active and not user_in.is_active:
            if user.id == current_user.id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="You cannot deactivate your own account.",
                )
            deactivated = True
            user.deactivated_at = datetime.now(timezone.utc)
        elif not user.is_active and user_in.is_active:
            user.deactivated_at = None
        user.is_active = user_in.is_active

    if user_in.role_names is not None:
        requested_roles = {r.lower().strip() for r in user_in.role_names}
        if not requested_roles:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="At least one role is required.")
        if "admin" in requested_roles and not caller_is_admin:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only administrators can assign the admin role.",
            )
        role_objs = (
            await db.execute(select(Role).where(Role.name.in_(list(requested_roles))))
        ).scalars().all()
        if len(role_objs) != len(requested_roles):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="One or more requested roles do not exist.")
        user.roles = list(role_objs)

    if deactivated:
        # Immediately revoke all active sessions for the deactivated user
        await db.execute(
            update(UserSession)
            .where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
            .values(
                revoked_at=datetime.now(timezone.utc),
                revocation_reason="Account deactivated by administrator",
            )
        )

    await record_audit_event(
        db=db,
        action="USER_DEACTIVATED" if deactivated else "USER_UPDATED",
        entity_type="User",
        entity_id=str(user.id),
        user_id=current_user.id,
        target_user_id=user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={
            "full_name": user.full_name,
            "is_active": user.is_active,
            "roles": [r.name for r in user.roles],
        },
    )
    await db.commit()
    reloaded = (
        await db.execute(
            select(User)
            .options(selectinload(User.roles).selectinload(Role.permissions))
            .where(User.id == user.id)
        )
    ).scalar_one()
    return _to_user_read(reloaded)


@router.post(
    "/{id}/reset-password",
    response_model=AdminResetPasswordResponse,
    summary="Admin Reset User Password",
)
async def admin_reset_user_password(
    id: uuid.UUID,
    reset_in: AdminResetPasswordRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    target_user = (await db.execute(select(User).where(User.id == id))).scalar_one_or_none()
    if not target_user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    now = datetime.now(timezone.utc)
    ip = get_client_ip(request)
    req_id = getattr(request.state, "request_id", None)

    raw_token = None
    expires_at = None

    if reset_in.mode == "temporary":
        if not reset_in.temporary_password:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Temporary password is required.",
            )
        valid, err_msg = validate_password_strength(reset_in.temporary_password)
        if not valid:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=err_msg)
        target_user.password_hash = hash_password(reset_in.temporary_password)
        target_user.must_change_password = reset_in.require_change_on_login
        message = "Temporary password set and active sessions revoked."
    else:
        raw_token = secrets.token_urlsafe(32)
        expires_at = now + timedelta(hours=1)
        # Invalidate any prior unused reset tokens for this user
        await db.execute(
            update(PasswordResetToken)
            .where(
                PasswordResetToken.user_id == target_user.id,
                PasswordResetToken.used_at.is_(None),
            )
            .values(used_at=now)
        )
        db.add(
            PasswordResetToken(
                user_id=target_user.id,
                token_hash=hash_session_token(raw_token),
                created_by_id=current_user.id,
                expires_at=expires_at,
                created_at=now,
            )
        )
        if reset_in.require_change_on_login:
            target_user.must_change_password = True
        message = "One-time reset link generated (valid for 1 hour)."

    if reset_in.invalidate_backup_codes:
        await db.execute(delete(BackupCode).where(BackupCode.user_id == target_user.id))

    # Invalidate all active sessions for the target user
    await db.execute(
        update(UserSession)
        .where(UserSession.user_id == target_user.id, UserSession.revoked_at.is_(None))
        .values(revoked_at=now, revocation_reason="Password reset by administrator")
    )

    await record_audit_event(
        db=db,
        action="ADMIN_PASSWORD_RESET",
        entity_type="User",
        entity_id=str(target_user.id),
        user_id=current_user.id,
        target_user_id=target_user.id,
        ip_address=ip,
        request_id=req_id,
        new_values={
            "mode": reset_in.mode,
            "require_change_on_login": reset_in.require_change_on_login,
            "invalidate_backup_codes": reset_in.invalidate_backup_codes,
            "self_reset": target_user.id == current_user.id,
        },
    )
    await db.commit()

    # Best-effort notification / reset-link email via SMTP
    smtp_cfg = await get_effective_smtp_config(db)
    if is_smtp_ready(smtp_cfg):
        base_url = _resolve_base_url(request, smtp_cfg.app_base_url)
        if reset_in.mode == "link" and raw_token:
            try:
                await send_password_reset_email(
                    db, target_user.email, target_user.full_name, f"{base_url}/reset-password?token={raw_token}"
                )
            except Exception as exc:
                logger.warning("Failed to send password reset link email: %s", exc.__class__.__name__)
        elif reset_in.mode == "temporary":
            await send_notification_email(
                db,
                target_user.email,
                target_user.full_name,
                "Your password was reset by an administrator",
                "An administrator has set a temporary password for your account. Sign in and change it right away.",
            )

    return AdminResetPasswordResponse(
        status="success",
        mode=reset_in.mode,
        message=message,
        reset_token=raw_token,
        expires_at=expires_at,
        must_change_password=target_user.must_change_password,
    )


@router.post("/{id}/revoke-sessions", summary="Admin Revoke All Active User Sessions")
async def revoke_user_sessions(
    id: uuid.UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    target_user = (await db.execute(select(User).where(User.id == id))).scalar_one_or_none()
    if not target_user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    now = datetime.now(timezone.utc)
    result = await db.execute(
        update(UserSession)
        .where(UserSession.user_id == target_user.id, UserSession.revoked_at.is_(None))
        .values(revoked_at=now, revocation_reason="Sessions revoked by administrator")
    )
    revoked_count = result.rowcount or 0

    await record_audit_event(
        db=db,
        action="ADMIN_SESSION_REVOKED",
        entity_type="User",
        entity_id=str(target_user.id),
        user_id=current_user.id,
        target_user_id=target_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"revoked_count": revoked_count},
    )
    await db.commit()
    return {
        "status": "success",
        "revoked_count": revoked_count,
        "message": f"Revoked {revoked_count} active session(s).",
    }
