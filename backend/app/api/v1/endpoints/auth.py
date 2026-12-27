from datetime import datetime, timedelta, timezone
import hmac
import logging
import re
import secrets
import uuid
from urllib.parse import urlparse
from typing import Any, Optional
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, EmailStr
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import (
    _is_trusted_proxy,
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
    generate_backup_codes,
    generate_numeric_otp,
    generate_session_token,
    hash_otp,
    hash_password,
    hash_session_token,
    validate_password_strength,
    verify_backup_code,
    verify_otp,
    verify_password,
)
from app.db.session import get_db
from app.models.otp import LoginOTPChallenge
from app.models.rbac import Role
from app.models.smtp_settings import EmailVerificationToken
from app.models.user import (
    BackupCode,
    PasswordResetToken,
    User,
    UserSession,
)
from app.permissions.rbac import get_user_permissions
from app.schemas.auth import (
    BackupCodesGenerateResponse,
    BackupCodesStatusResponse,
    ChangePasswordRequest,
    LoginRequest,
    LoginResponse,
    OTPVerifyRequest,
    ResetPasswordWithBackupCodeRequest,
    ResetPasswordWithTokenRequest,
    UnlockRequest,
    UnlockResponse,
)
from app.schemas.user import UserRead
from app.services.audit_service import record_audit_event
from app.services.email_service import (
    get_effective_smtp_config,
    is_smtp_ready,
    send_email_verification_email,
    send_notification_email,
    send_otp_email,
    send_password_reset_email,
)
from app.services.rate_limit_service import (
    check_login_rate_limit,
    check_otp_rate_limit,
    record_login_attempt,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/auth", tags=["Authentication & Sessions"])

DUMMY_ARGON2_HASH = "$argon2id$v=19$m=65536,t=3,p=4$qpjzAOBe/TmHSH4IEq+wtw$oJZnReRP5xSwDnS+NkkMmw3sL9WEyx7l954lo/zwGEg"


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


@router.get("/email-features", summary="Public Email Auth Feature Flags")
async def get_email_features(db: AsyncSession = Depends(get_db)):
    cfg = await get_effective_smtp_config(db)
    ready = is_smtp_ready(cfg)
    return {
        "email_enabled": ready,
        "login_otp_enabled": ready and cfg.enable_login_otp,
        "password_reset_email_enabled": ready and cfg.enable_password_reset_email,
        "email_verification_enabled": ready and cfg.enable_email_verification,
    }


_SAFE_FWD_HOST_RE = re.compile(r"^(\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+)(:\d{1,5})?$")


def _is_trusted_origin(origin: str, request: Request) -> bool:
    """Validates Origin against configured CORS allowlist, regex, or the request's own Host."""
    try:
        parsed = urlparse(origin)
    except Exception:
        return False
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return False
    clean_origin = f"{parsed.scheme}://{parsed.netloc}".rstrip("/")
    allowed_origins = settings.CORS_ORIGINS if isinstance(settings.CORS_ORIGINS, list) else [settings.CORS_ORIGINS]
    if any(clean_origin.lower() == str(o).rstrip("/").lower() for o in allowed_origins if o):
        return True
    if settings.CORS_ORIGIN_REGEX:
        try:
            if re.match(settings.CORS_ORIGIN_REGEX, clean_origin):
                return True
        except re.error:
            pass
    req_host = (request.headers.get("Host") or "").strip().lower()
    if req_host and parsed.netloc.lower() == req_host:
        return True
    return False


def _resolve_base_url(request: Request, configured_base_url: str) -> str:
    if configured_base_url:
        return configured_base_url.rstrip("/")
    origin = (request.headers.get("Origin") or "").strip()
    if origin and _is_trusted_origin(origin, request):
        return origin.rstrip("/")
    peer_ip = request.client.host if request.client else ""
    if peer_ip and _is_trusted_proxy(peer_ip):
        fwd_host = request.headers.get("X-Forwarded-Host", "").split(",")[0].strip()
        if fwd_host and _SAFE_FWD_HOST_RE.match(fwd_host):
            fwd_proto = request.headers.get("X-Forwarded-Proto", "https").split(",")[0].strip().lower()
            if fwd_proto not in ("http", "https"):
                fwd_proto = "https"
            return f"{fwd_proto}://{fwd_host}".rstrip("/")
    return str(request.base_url).rstrip("/")


async def _issue_session_and_cookies(
    db: AsyncSession,
    user: User,
    request: Request,
    response: Response,
    ip: str,
    req_id: Optional[str],
    auth_method: str = "password",
) -> LoginResponse:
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

    set_auth_cookies(response, raw_session_token, csrf_token, request=request)

    await record_audit_event(
        db=db,
        action="USER_LOGIN_SUCCESS",
        entity_type="User",
        entity_id=str(user.id),
        user_id=user.id,
        target_user_id=user.id,
        ip_address=ip,
        request_id=req_id,
        new_values={"method": auth_method} if auth_method != "password" else None,
    )
    await db.commit()

    return LoginResponse(
        status="authenticated",
        must_change_password=user.must_change_password,
        message="Login successful.",
        user=_build_user_dict(user),
    )


async def _create_and_send_otp(
    db: AsyncSession,
    user: User,
    ip: str,
) -> None:
    allowed, retry_after = await check_otp_rate_limit(db, user.id, max_requests=5, window_minutes=15)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many verification code requests. Please try again in {retry_after} seconds.",
        )

    now = datetime.now(timezone.utc)
    # Invalidate previous unused OTP challenges for this user
    await db.execute(
        update(LoginOTPChallenge)
        .where(LoginOTPChallenge.user_id == user.id, LoginOTPChallenge.is_used.is_(False))
        .values(is_used=True, used_at=now)
    )

    otp_code = generate_numeric_otp(6)
    challenge = LoginOTPChallenge(
        user_id=user.id,
        otp_hash=hash_otp(otp_code),
        expires_at=now + timedelta(minutes=10),
        is_used=False,
        attempt_count=0,
        ip_address=ip,
        created_at=now,
    )
    db.add(challenge)
    await db.commit()

    try:
        await send_otp_email(db, user.email, user.full_name, otp_code)
    except Exception as exc:
        logger.error("Failed to send login OTP email: %s", exc.__class__.__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not send verification code email. Contact an administrator to check SMTP settings.",
        )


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

    smtp_cfg = await get_effective_smtp_config(db)
    smtp_ready = is_smtp_ready(smtp_cfg)

    # Never send or require email login OTP for an unverified email address;
    # allow password sign-in so the user sees the in-app "Verify your email" notice instead.
    if smtp_ready and smtp_cfg.enable_login_otp and user.is_verified:
        await _create_and_send_otp(db, user, ip)
        return LoginResponse(
            status="otp_required",
            requires_otp=True,
            message="A 6-digit verification code has been sent to your email.",
        )

    # Successful password-only login
    await record_login_attempt(db, login_in.email, ip, is_successful=True)
    return await _issue_session_and_cookies(db, user, request, response, ip, req_id, auth_method="password")


@router.post("/otp/verify", response_model=LoginResponse, summary="Verify Email Login OTP")
async def verify_login_otp(
    otp_in: OTPVerifyRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    ip = get_client_ip(request)
    req_id = getattr(request.state, "request_id", None)
    clean_email = otp_in.email.lower().strip()

    is_allowed, retry_after = await check_login_rate_limit(db, f"otp:{clean_email}", ip)
    if not is_allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many failed verification attempts. Try again in {retry_after} seconds.",
        )

    user = (
        await db.execute(
            select(User)
            .options(selectinload(User.roles).selectinload(Role.permissions), selectinload(User.team))
            .where(User.email == clean_email)
        )
    ).scalar_one_or_none()
    if not user or not user.is_active or user.deactivated_at is not None:
        await record_login_attempt(db, f"otp:{clean_email}", ip, is_successful=False, failure_reason="Invalid OTP user")
        await db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired verification code.")

    smtp_cfg = await get_effective_smtp_config(db)
    if is_smtp_ready(smtp_cfg) and not user.is_verified:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Email address must be verified before using login verification codes.",
        )

    challenge = (
        await db.execute(
            select(LoginOTPChallenge)
            .where(
                LoginOTPChallenge.user_id == user.id,
                LoginOTPChallenge.is_used.is_(False),
            )
            .order_by(LoginOTPChallenge.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()

    now = datetime.now(timezone.utc)
    if not challenge or (ensure_utc(challenge.expires_at) or now) <= now or challenge.attempt_count >= 5:
        await record_login_attempt(db, f"otp:{clean_email}", ip, is_successful=False, failure_reason="Expired or locked OTP")
        await db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Verification code expired or invalid. Please sign in again.")

    if not verify_otp(otp_in.otp_code.strip(), challenge.otp_hash):
        challenge.attempt_count += 1
        if challenge.attempt_count >= 5:
            challenge.is_used = True
            challenge.used_at = now
        await record_login_attempt(db, f"otp:{clean_email}", ip, is_successful=False, failure_reason="Invalid OTP code")
        await db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect verification code.")

    challenge.is_used = True
    challenge.used_at = now
    await record_login_attempt(db, clean_email, ip, is_successful=True)
    await record_login_attempt(db, f"otp:{clean_email}", ip, is_successful=True)
    return await _issue_session_and_cookies(db, user, request, response, ip, req_id, auth_method="email_otp")


@router.post("/otp/resend", summary="Resend Email Login OTP")
async def resend_login_otp(
    login_in: LoginRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    ip = get_client_ip(request)
    is_allowed, retry_after = await check_login_rate_limit(db, login_in.email, ip)
    if not is_allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many attempts. Please try again in {retry_after} seconds.",
        )

    user = (
        await db.execute(select(User).where(User.email == login_in.email.lower().strip()))
    ).scalar_one_or_none()
    if not user or not verify_password(login_in.password, user.password_hash) or not user.is_active or user.deactivated_at is not None:
        await record_login_attempt(db, login_in.email, ip, is_successful=False, failure_reason="Invalid OTP resend credentials")
        await db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password.")

    smtp_cfg = await get_effective_smtp_config(db)
    if not (is_smtp_ready(smtp_cfg) and smtp_cfg.enable_login_otp):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Email OTP is not enabled.")
    if not user.is_verified:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Email address must be verified before sending a login code.",
        )

    await _create_and_send_otp(db, user, ip)
    return {"status": "sent", "message": "A new verification code has been sent to your email."}


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class VerifyEmailTokenRequest(BaseModel):
    token: str


@router.post("/forgot-password", summary="Request Password Reset Link via Email")
async def forgot_password(
    payload: ForgotPasswordRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    ip = get_client_ip(request)
    clean_email = payload.email.lower().strip()
    generic_msg = {"status": "ok", "message": "If an active account exists for that email, a reset link has been sent."}

    is_allowed, retry_after = await check_login_rate_limit(db, f"forgot:{clean_email}", ip)
    if not is_allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many requests. Please try again in {retry_after} seconds.",
        )

    smtp_cfg = await get_effective_smtp_config(db)
    if not (is_smtp_ready(smtp_cfg) and smtp_cfg.enable_password_reset_email):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Email password reset is not enabled. Use a backup recovery code or contact an administrator.",
        )

    user = (await db.execute(select(User).where(User.email == clean_email))).scalar_one_or_none()
    await record_login_attempt(db, f"forgot:{clean_email}", ip, is_successful=False, failure_reason="forgot_password_request")

    if user and user.is_active and user.deactivated_at is None:
        now = datetime.now(timezone.utc)
        raw_token = secrets.token_urlsafe(32)
        await db.execute(
            update(PasswordResetToken)
            .where(PasswordResetToken.user_id == user.id, PasswordResetToken.used_at.is_(None))
            .values(used_at=now)
        )
        db.add(
            PasswordResetToken(
                user_id=user.id,
                token_hash=hash_session_token(raw_token),
                expires_at=now + timedelta(hours=1),
                created_at=now,
            )
        )
        await record_audit_event(
            db=db,
            action="PASSWORD_RESET_EMAIL_REQUESTED",
            entity_type="User",
            entity_id=str(user.id),
            target_user_id=user.id,
            ip_address=ip,
            request_id=getattr(request.state, "request_id", None),
        )
        await db.commit()

        base_url = _resolve_base_url(request, smtp_cfg.app_base_url)
        reset_url = f"{base_url}/reset-password?token={raw_token}"
        try:
            await send_password_reset_email(db, user.email, user.full_name, reset_url)
        except Exception as exc:
            logger.error("Failed to send password reset email: %s", exc.__class__.__name__)
    else:
        await db.commit()

    return generic_msg


@router.post("/verify-email", summary="Verify Email Address Using One-Time Token")
async def verify_email_token(
    payload: VerifyEmailTokenRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    ip = get_client_ip(request)
    token_hash = hash_session_token(payload.token.strip())
    row = (
        await db.execute(
            select(EmailVerificationToken).where(
                EmailVerificationToken.token_hash == token_hash,
                EmailVerificationToken.used_at.is_(None),
            )
        )
    ).scalar_one_or_none()
    now = datetime.now(timezone.utc)
    if not row or (ensure_utc(row.expires_at) or now) <= now:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Verification link is invalid or has expired.",
        )

    user = (await db.execute(select(User).where(User.id == row.user_id))).scalar_one_or_none()
    if not user or not user.is_active or user.deactivated_at is not None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="User account is unavailable.")

    row.used_at = now
    user.is_verified = True
    await record_audit_event(
        db=db,
        action="EMAIL_VERIFIED",
        entity_type="User",
        entity_id=str(user.id),
        user_id=user.id,
        target_user_id=user.id,
        ip_address=ip,
        request_id=getattr(request.state, "request_id", None),
    )
    await db.commit()
    return {"status": "success", "message": "Email address verified successfully."}


@router.post("/verify-email/resend", summary="Resend Email Verification Link")
async def resend_verification_email(
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    if current_user.is_verified:
        return {"status": "already_verified", "message": "Your email address is already verified."}
    smtp_cfg = await get_effective_smtp_config(db)
    if not is_smtp_ready(smtp_cfg):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="SMTP email is not configured.")

    ip = get_client_ip(request)
    bucket = f"verify_resend:{current_user.email.lower().strip()}"
    allowed, retry_after = await check_login_rate_limit(db, bucket, ip)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Please wait {retry_after} seconds before requesting another verification email.",
        )
    await record_login_attempt(db, bucket, ip, is_successful=False, failure_reason="verification_link_sent")

    now = datetime.now(timezone.utc)
    raw_token = secrets.token_urlsafe(32)
    await db.execute(
        update(EmailVerificationToken)
        .where(EmailVerificationToken.user_id == current_user.id, EmailVerificationToken.used_at.is_(None))
        .values(used_at=now)
    )
    db.add(
        EmailVerificationToken(
            user_id=current_user.id,
            token_hash=hash_session_token(raw_token),
            expires_at=now + timedelta(hours=24),
            created_at=now,
        )
    )
    await db.commit()

    base_url = _resolve_base_url(request, smtp_cfg.app_base_url)
    verify_url = f"{base_url}/verify-email?token={raw_token}"
    try:
        await send_email_verification_email(db, current_user.email, current_user.full_name, verify_url)
    except Exception as exc:
        logger.error("Failed to send verification email: %s", exc.__class__.__name__)
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Failed to send verification email.")

    return {"status": "sent", "message": "Verification email sent."}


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
    await send_notification_email(
        db,
        current_user.email,
        current_user.full_name,
        "Your password was changed",
        "Your account password was just changed. If you did not make this change, contact an administrator immediately.",
    )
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
    await send_notification_email(
        db,
        user.email,
        user.full_name,
        "Password reset using backup code",
        "Your password was reset using a single-use backup recovery code. If this was not you, contact an administrator immediately.",
    )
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
    await send_notification_email(
        db,
        user.email,
        user.full_name,
        "Your password was reset",
        "Your account password was just reset via a one-time reset link. If this was not you, contact an administrator immediately.",
    )
    return {"status": "success", "message": "Password reset successfully. Please sign in with your new password."}
