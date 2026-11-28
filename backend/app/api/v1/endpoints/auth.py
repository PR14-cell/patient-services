from datetime import datetime, timedelta, timezone
import logging
import secrets
import uuid
from typing import Any, Optional
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import (
    clear_auth_cookies,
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
    generate_numeric_otp,
    generate_recovery_codes,
    generate_session_token,
    generate_totp_secret,
    get_totp_provisioning_uri,
    hash_password,
    hash_recovery_code,
    hash_session_token,
    validate_password_strength,
    verify_password,
    verify_totp_code,
)
from app.db.session import get_db
from app.models.rbac import Role
from app.models.user import MFARecoveryCode, User, UserMFA, UserSession
from app.permissions.rbac import get_user_permissions
from app.schemas.auth import (
    ChangePasswordRequest,
    LoginRequest,
    LoginResponse,
    MFAEnrollResponse,
    MFARecoveryRequest,
    MFAVerifyEnrollmentRequest,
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
        await db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password.")

    if not user.is_active or user.deactivated_at is not None:
        await record_login_attempt(db, login_in.email, ip, is_successful=False, failure_reason="Account deactivated")
        await db.commit()
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account is deactivated. Contact management.")

    if not verify_password(login_in.password, user.password_hash):
        await record_login_attempt(db, login_in.email, ip, is_successful=False, failure_reason="Invalid password")
        await db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password.")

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
        await db.commit()
    return {"status": "locked", "message": "Workstation locked successfully."}


@router.post("/unlock", response_model=UnlockResponse, summary="Unlock Workstation")
async def unlock_workstation(
    unlock_in: UnlockRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    if not verify_password(unlock_in.password, current_user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect password. Workstation remains locked.")

    user_session = getattr(request.state, "current_session", None)
    now = datetime.now(timezone.utc)
    if user_session:
        user_session.is_locked = False
        user_session.locked_at = None
        user_session.last_activity_at = now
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
            await db.commit()

    clear_auth_cookies(response)
    return {"status": "success", "message": "Logged out successfully."}


@router.get("/me", summary="Get Current Authenticated User")
async def get_me(current_user: User = Depends(get_current_active_user)):
    return _build_user_dict(current_user)


@router.post("/change-password", summary="Change Password")
async def change_password(
    cp_in: ChangePasswordRequest,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    if not verify_password(cp_in.current_password, current_user.password_hash):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Current password incorrect.")

    valid, err_msg = validate_password_strength(cp_in.new_password)
    if not valid:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=err_msg)

    current_user.password_hash = hash_password(cp_in.new_password)
    current_user.must_change_password = False
    await db.commit()
    return {"status": "success", "message": "Password updated successfully."}
