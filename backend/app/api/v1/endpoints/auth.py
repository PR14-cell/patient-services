from datetime import datetime, timedelta, timezone
import hmac
import logging
import secrets
import uuid
from typing import Any, Optional
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import (
    clear_auth_cookies,
    ensure_utc,
    get_client_ip,
    get_current_active_user,
    get_session_token,
    set_auth_cookies,
    validate_csrf,
)
from app.core.config import settings
from app.core.security import (
    decrypt_totp_secret,
    encrypt_totp_secret,
    generate_backup_codes,
    generate_numeric_otp,
    generate_recovery_codes,
    generate_session_token,
    generate_totp_secret,
    get_totp_provisioning_uri,
    hash_password,
    hash_recovery_code,
    hash_session_token,
    validate_password_strength,
    verify_backup_code,
    verify_password,
    verify_totp_code,
)
from app.db.session import get_db
from app.models.rbac import Role
from app.models.user import (
    BackupCode,
    MFARecoveryCode,
    PasswordResetToken,
    User,
    UserMFA,
    UserSession,
)
from app.permissions.rbac import get_user_permissions
from app.schemas.auth import (
    BackupCodesGenerateResponse,
    BackupCodesStatusResponse,
    ChangePasswordRequest,
    LoginRequest,
    LoginResponse,
    MFAEnrollResponse,
    MFARecoveryRequest,
    MFAVerifyEnrollmentRequest,
    ResetPasswordWithBackupCodeRequest,
    ResetPasswordWithTokenRequest,
    UnlockRequest,
    UnlockResponse,
)
from app.schemas.user import UserRead
from app.services.audit_service import record_audit_event
from app.services.rate_limit_service import (
    check_login_rate_limit,
    record_login_attempt,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/auth", tags=["Authentication & Sessions"])

DUMMY_ARGON2_HASH = "$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHQ$RdescudvJCsgqlfreSAeYQ"


def _build_user_dict(user: User) -> dict:
    perms = sorted(list(get_user_permissions(user)))
    return {
        "id": str(user.id),
        "email": user.email,
        "full_name": user.full_name,
        "employee_code": user.employee_code,
        "team_id": str(user.team_id) if user.team_id else None,
        "team_name": user.team.name if user.team else None,
        "is_active": user.is_active,
        "is_verified": user.is_verified,
        "must_change_password": user.must_change_password,
        "mfa_enabled": user.mfa_enabled,
        "roles": [{"id": str(r.id), "name": r.name} for r in user.roles],
        "permissions": perms,
    }


@router.get("/setup-status", summary="Check Setup Status")
async def auth_setup_status(db: AsyncSession = Depends(get_db)):
    admin_query = select(func.count(User.id)).join(User.roles).where(Role.name == "admin")
    admin_count = (await db.execute(admin_query)).scalar() or 0
    return {"installed": admin_count > 0, "is_setup_complete": admin_count > 0, "needs_setup": admin_count == 0}


@router.post("/login", response_model=LoginResponse, summary="User Login")
async def login(
    login_in: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    ip = get_client_ip(request)
    req_id = getattr(request.state, "request_id", None)

    is_allowed, retry_after = await check_login_rate_limit(db, login_in.email, ip)
    if not is_allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many failed login attempts. Please try again in {retry_after} seconds.",
        )

    stmt = (
        select(User)
        .options(
            selectinload(User.roles).selectinload(Role.permissions),
            selectinload(User.team),
            selectinload(User.mfa),
        )
        .where(User.email == login_in.email.lower().strip())
    )
    user = (await db.execute(stmt)).scalar_one_or_none()

    if not user:
        verify_password(login_in.password, DUMMY_ARGON2_HASH)
        await record_login_attempt(db, login_in.email, ip, is_successful=False, failure_reason="User not found")
        await record_audit_event(
            db=db,
            action="USER_LOGIN_FAILED",
            entity_type="User",
            entity_id=None,
            ip_address=ip,
            request_id=req_id,
            new_values={"reason": "invalid_credentials"},
        )
        await db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password.")

    if not verify_password(login_in.password, user.password_hash):
        await record_login_attempt(db, login_in.email, ip, is_successful=False, failure_reason="Invalid password")
        await record_audit_event(
            db=db,
            action="USER_LOGIN_FAILED",
            entity_type="User",
            entity_id=str(user.id),
            target_user_id=user.id,
            ip_address=ip,
            request_id=req_id,
            new_values={"reason": "invalid_credentials"},
        )
        await db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password.")

    if not user.is_active or user.deactivated_at is not None:
        await record_login_attempt(db, login_in.email, ip, is_successful=False, failure_reason="Account deactivated")
        await record_audit_event(
            db=db,
            action="USER_LOGIN_FAILED",
            entity_type="User",
            entity_id=str(user.id),
            target_user_id=user.id,
            ip_address=ip,
            request_id=req_id,
            new_values={"reason": "account_deactivated"},
        )
        await db.commit()
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account is deactivated. Contact management.")

    # Successful login
    await record_login_attempt(db, login_in.email, ip, is_successful=True)

    # Establish stateful session
    raw_session_token = generate_session_token()
    session_hash = hash_session_token(raw_session_token)
    now = datetime.now(timezone.utc)
    expiry = now + timedelta(hours=8)
    csrf_token = secrets.token_urlsafe(32)

    user_session = UserSession(
        user_id=user.id,
        session_token_hash=session_hash,
        created_at=now,
        last_activity_at=now,
        expires_at=expiry,
        is_locked=False,
        ip_address=ip,
        user_agent=request.headers.get("user-agent"),
    )
    db.add(user_session)
    user.last_login_at = now
    await db.flush()

    set_auth_cookies(response, raw_session_token, csrf_token)

    await record_audit_event(
        db=db,
        action="USER_LOGIN_SUCCESS",
        entity_type="User",
        entity_id=str(user.id),
        user_id=user.id,
        target_user_id=user.id,
        ip_address=ip,
        request_id=req_id,
    )
    await db.commit()

    return LoginResponse(
        status="authenticated",
        must_change_password=user.must_change_password,
        message="Login successful.",
        user=_build_user_dict(user),
    )


@router.post("/lock", summary="Lock Workstation")
async def lock_workstation(
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    user_session = getattr(request.state, "current_session", None)
    now = datetime.now(timezone.utc)
    if user_session:
        user_session.is_locked = True
        user_session.locked_at = now
        await record_audit_event(
            db=db,
            action="WORKSTATION_LOCKED",
            entity_type="User",
            entity_id=str(current_user.id),
            user_id=current_user.id,
            target_user_id=current_user.id,
            ip_address=get_client_ip(request),
            request_id=getattr(request.state, "request_id", None),
        )
        await db.commit()
    return {"status": "locked", "message": "Workstation locked successfully."}


@router.post("/unlock", response_model=UnlockResponse, summary="Unlock Workstation")
async def unlock_workstation(
    unlock_in: UnlockRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    ip = get_client_ip(request)
    is_allowed, retry_after = await check_login_rate_limit(db, current_user.email, ip)
    if not is_allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many failed unlock attempts. Please try again in {retry_after} seconds.",
        )

    if not verify_password(unlock_in.password, current_user.password_hash):
        await record_login_attempt(db, current_user.email, ip, is_successful=False, failure_reason="Invalid unlock password")
        await record_audit_event(
            db=db,
            action="WORKSTATION_UNLOCK_FAILED",
            entity_type="User",
            entity_id=str(current_user.id),
            user_id=current_user.id,
            target_user_id=current_user.id,
            ip_address=ip,
            request_id=getattr(request.state, "request_id", None),
        )
        await db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect password. Workstation remains locked.")

    await record_login_attempt(db, current_user.email, ip, is_successful=True)
    user_session = getattr(request.state, "current_session", None)
    now = datetime.now(timezone.utc)
    if user_session:
        user_session.is_locked = False
        user_session.locked_at = None
        user_session.last_activity_at = now
        await record_audit_event(
            db=db,
            action="WORKSTATION_UNLOCKED",
            entity_type="User",
            entity_id=str(current_user.id),
            user_id=current_user.id,
            target_user_id=current_user.id,
            ip_address=ip,
            request_id=getattr(request.state, "request_id", None),
        )
        await db.commit()

    return UnlockResponse()


@router.post("/logout", summary="Logout & Revoke Session")
async def logout(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    token = get_session_token(request)
    if token:
        token_hash = hash_session_token(token)
        stmt = select(UserSession).where(
            UserSession.session_token_hash == token_hash,
            UserSession.revoked_at.is_(None),
        )
        user_session = (await db.execute(stmt)).scalar_one_or_none()
        if user_session:
            user_session.revoked_at = datetime.now(timezone.utc)
            user_session.revocation_reason = "User initiated logout"
            await record_audit_event(
                db=db,
                action="USER_LOGOUT",
                entity_type="User",
                entity_id=str(user_session.user_id),
                user_id=user_session.user_id,
                target_user_id=user_session.user_id,
                ip_address=get_client_ip(request),
                request_id=getattr(request.state, "request_id", None),
            )
            await db.commit()

    clear_auth_cookies(response)
    return {"status": "success", "message": "Logged out successfully."}


@router.get("/me", summary="Get Current Authenticated User")
async def get_me(current_user: User = Depends(get_current_active_user)):
    return _build_user_dict(current_user)


@router.post("/change-password", summary="Change Password")
async def change_password(
    cp_in: ChangePasswordRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    if not verify_password(cp_in.current_password, current_user.password_hash):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Current password incorrect.")

    valid, err_msg = validate_password_strength(cp_in.new_password)
    if not valid:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=err_msg)

    now = datetime.now(timezone.utc)
    current_user.password_hash = hash_password(cp_in.new_password)
    current_user.must_change_password = False

    # Revoke any other active sessions for this user while preserving the current session
    current_session = getattr(request.state, "current_session", None)
    revoke_stmt = (
        update(UserSession)
        .where(UserSession.user_id == current_user.id, UserSession.revoked_at.is_(None))
    )
    if current_session:
        revoke_stmt = revoke_stmt.where(UserSession.id != current_session.id)
    await db.execute(revoke_stmt.values(revoked_at=now, revocation_reason="Password changed by user"))
    await record_audit_event(
        db=db,
        action="PASSWORD_CHANGED",
        entity_type="User",
        entity_id=str(current_user.id),
        user_id=current_user.id,
        target_user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
    )
    await db.commit()
    return {"status": "success", "message": "Password updated successfully."}


@router.get(
    "/backup-codes/status",
    response_model=BackupCodesStatusResponse,
    summary="Get Backup Recovery Code Status",
)
async def get_backup_codes_status(
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(BackupCode).where(BackupCode.user_id == current_user.id)
    codes = (await db.execute(stmt)).scalars().all()
    remaining = sum(1 for c in codes if c.used_at is None)
    last_gen = max((c.created_at for c in codes), default=None)
    return BackupCodesStatusResponse(
        remaining_count=remaining,
        total_count=len(codes),
        last_generated_at=last_gen,
    )


@router.post(
    "/backup-codes/generate",
    response_model=BackupCodesGenerateResponse,
    summary="Generate or Regenerate Backup Recovery Codes",
)
async def generate_user_backup_codes(
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    # Invalidate all previous codes for this user
    await db.execute(delete(BackupCode).where(BackupCode.user_id == current_user.id))

    plain_codes, hashed_codes = generate_backup_codes(count=8)
    now = datetime.now(timezone.utc)
    for code_hash in hashed_codes:
        db.add(BackupCode(user_id=current_user.id, code_hash=code_hash, created_at=now))

    await record_audit_event(
        db=db,
        action="BACKUP_CODES_REGENERATED",
        entity_type="User",
        entity_id=str(current_user.id),
        user_id=current_user.id,
        target_user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"count": len(plain_codes)},
    )
    await db.commit()
    return BackupCodesGenerateResponse(codes=plain_codes, remaining_count=len(plain_codes))


@router.post("/reset-password/backup-code", summary="Reset Password Using Backup Recovery Code")
async def reset_password_with_backup_code(
    reset_in: ResetPasswordWithBackupCodeRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    ip = get_client_ip(request)
    req_id = getattr(request.state, "request_id", None)
    clean_email = reset_in.email.lower().strip()

    is_allowed, retry_after = await check_login_rate_limit(db, clean_email, ip)
    if not is_allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many attempts. Please try again in {retry_after} seconds.",
        )

    valid, err_msg = validate_password_strength(reset_in.new_password)
    if not valid:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=err_msg)

    user = (
        await db.execute(select(User).where(User.email == clean_email))
    ).scalar_one_or_none()

    if not user or not user.is_active or user.deactivated_at is not None:
        verify_password(reset_in.backup_code, DUMMY_ARGON2_HASH)
        await record_login_attempt(db, clean_email, ip, is_successful=False, failure_reason="Invalid backup code reset")
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid email or backup recovery code.",
        )

    unused_codes = (
        await db.execute(
            select(BackupCode).where(
                BackupCode.user_id == user.id,
                BackupCode.used_at.is_(None),
            )
        )
    ).scalars().all()

    matched_code: Optional[BackupCode] = None
    for candidate in unused_codes:
        if verify_backup_code(reset_in.backup_code, candidate.code_hash) and matched_code is None:
            matched_code = candidate

    if not matched_code:
        if not unused_codes:
            verify_password(reset_in.backup_code, DUMMY_ARGON2_HASH)
        await record_login_attempt(db, clean_email, ip, is_successful=False, failure_reason="Invalid backup code")
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid email or backup recovery code.",
        )

    now = datetime.now(timezone.utc)
    matched_code.used_at = now
    user.password_hash = hash_password(reset_in.new_password)
    user.must_change_password = False

    # Revoke all active sessions for this user
    await db.execute(
        update(UserSession)
        .where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
        .values(revoked_at=now, revocation_reason="Password reset via backup recovery code")
    )
    await record_login_attempt(db, clean_email, ip, is_successful=True)
    await record_audit_event(
        db=db,
        action="PASSWORD_RESET_VIA_BACKUP_CODE",
        entity_type="User",
        entity_id=str(user.id),
        user_id=user.id,
        target_user_id=user.id,
        ip_address=ip,
        request_id=req_id,
    )
    await db.commit()
    return {"status": "success", "message": "Password reset successfully. Please sign in with your new password."}


@router.post("/reset-password/token", summary="Reset Password Using One-Time Reset Token")
async def reset_password_with_token(
    reset_in: ResetPasswordWithTokenRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    ip = get_client_ip(request)
    req_id = getattr(request.state, "request_id", None)

    token_bucket = f"token_reset:{ip}"
    is_allowed, retry_after = await check_login_rate_limit(db, token_bucket, ip)
    if not is_allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many attempts. Please try again in {retry_after} seconds.",
        )

    valid, err_msg = validate_password_strength(reset_in.new_password)
    if not valid:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=err_msg)

    provided_hash = hash_session_token(reset_in.token.strip())
    token_row = (
        await db.execute(
            select(PasswordResetToken).where(
                PasswordResetToken.token_hash == provided_hash,
                PasswordResetToken.used_at.is_(None),
            )
        )
    ).scalar_one_or_none()

    now = datetime.now(timezone.utc)
    if (
        not token_row
        or not hmac.compare_digest(token_row.token_hash, provided_hash)
        or (ensure_utc(token_row.expires_at) or now) <= now
    ):
        await record_login_attempt(db, token_bucket, ip, is_successful=False, failure_reason="Invalid reset token")
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Reset link is invalid or has expired.",
        )

    user = (await db.execute(select(User).where(User.id == token_row.user_id))).scalar_one_or_none()
    if not user or not user.is_active or user.deactivated_at is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="User account is unavailable.",
        )

    token_row.used_at = now
    user.password_hash = hash_password(reset_in.new_password)
    user.must_change_password = False

    # Invalidate any other pending reset tokens and all active sessions
    await db.execute(
        update(PasswordResetToken)
        .where(
            PasswordResetToken.user_id == user.id,
            PasswordResetToken.used_at.is_(None),
            PasswordResetToken.id != token_row.id,
        )
        .values(used_at=now)
    )
    await db.execute(
        update(UserSession)
        .where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
        .values(revoked_at=now, revocation_reason="Password reset via one-time reset link")
    )
    await record_audit_event(
        db=db,
        action="PASSWORD_RESET_VIA_TOKEN",
        entity_type="User",
        entity_id=str(user.id),
        user_id=user.id,
        target_user_id=user.id,
        ip_address=ip,
        request_id=req_id,
    )
    await db.commit()
    return {"status": "success", "message": "Password reset successfully. Please sign in with your new password."}
