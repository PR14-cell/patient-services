import logging
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_client_ip
from app.db.session import get_db
from app.models.smtp_settings import SMTPSettings
from app.models.user import User
from app.permissions.rbac import require_role
from app.services.audit_service import record_audit_event
from app.services.email_service import (
    get_effective_smtp_config,
    is_smtp_ready,
    send_email,
    _wrap_html,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/admin/smtp", tags=["Admin Email (SMTP)"])


class SMTPSettingsUpdate(BaseModel):
    is_enabled: Optional[bool] = None
    host: Optional[str] = Field(None, min_length=1, max_length=255)
    port: Optional[int] = Field(None, ge=1, le=65535)
    use_tls: Optional[bool] = None
    use_ssl: Optional[bool] = None
    username: Optional[str] = Field(None, max_length=255)
    password: Optional[str] = Field(None, max_length=512)
    from_email: Optional[str] = Field(None, max_length=255)
    from_name: Optional[str] = Field(None, max_length=150)
    app_base_url: Optional[str] = Field(None, max_length=255)
    enable_login_otp: Optional[bool] = None
    enable_password_reset_email: Optional[bool] = None
    enable_email_verification: Optional[bool] = None
    enable_notifications: Optional[bool] = None


class SMTPTestRequest(BaseModel):
    to_email: Optional[EmailStr] = None


def _to_response(cfg, has_password: bool) -> dict:
    return {
        "is_enabled": cfg.is_enabled,
        "is_ready": is_smtp_ready(cfg),
        "host": cfg.host,
        "port": cfg.port,
        "use_tls": cfg.use_tls,
        "use_ssl": cfg.use_ssl,
        "username": cfg.username,
        "has_password": has_password,
        "from_email": cfg.from_email,
        "from_name": cfg.from_name,
        "app_base_url": cfg.app_base_url,
        "enable_login_otp": cfg.enable_login_otp,
        "enable_password_reset_email": cfg.enable_password_reset_email,
        "enable_email_verification": cfg.enable_email_verification,
        "enable_notifications": cfg.enable_notifications,
    }


@router.get("", summary="Get SMTP Settings (Password Masked)")
async def get_smtp_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    cfg = await get_effective_smtp_config(db)
    return _to_response(cfg, has_password=bool(cfg.password))


@router.patch("", summary="Update Gmail / SMTP Settings")
async def update_smtp_settings(
    payload: SMTPSettingsUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    row = (await db.execute(select(SMTPSettings).limit(1))).scalar_one_or_none()
    if not row:
        row = SMTPSettings()
        db.add(row)

    if payload.is_enabled is not None:
        row.is_enabled = payload.is_enabled
    if payload.host is not None:
        row.host = payload.host.strip()
    if payload.port is not None:
        row.port = payload.port
        if payload.port == 465 and payload.use_ssl is None:
            row.use_ssl = True
            row.use_tls = False
        elif payload.port != 465 and payload.use_ssl is None:
            row.use_ssl = False
            if payload.use_tls is None:
                row.use_tls = True
    if payload.use_ssl is not None:
        row.use_ssl = payload.use_ssl
        if payload.use_ssl:
            row.use_tls = False
    if payload.use_tls is not None:
        if payload.use_tls and row.port == 465 and payload.use_ssl is None:
            row.use_ssl = True
            row.use_tls = False
        elif payload.use_tls and payload.use_ssl:
            row.use_tls = False
        else:
            row.use_tls = payload.use_tls
            if payload.use_tls:
                row.use_ssl = False
    if payload.username is not None:
        row.username = payload.username.strip() or None
    if payload.password is not None and payload.password.strip():
        # Strip spaces often copied from Gmail App Passwords ("xxxx xxxx xxxx xxxx")
        row.password_encrypted = payload.password.strip().replace(" ", "")
    if payload.from_email is not None:
        row.from_email = payload.from_email.strip() or None
    if payload.from_name is not None:
        row.from_name = payload.from_name.strip() or "Patient Services Hub"
    if payload.app_base_url is not None:
        cleaned_url = payload.app_base_url.strip().rstrip("/")
        if cleaned_url and not (cleaned_url.startswith("http://") or cleaned_url.startswith("https://")):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="App Base URL must start with http:// or https://",
            )
        row.app_base_url = cleaned_url or None
    if payload.enable_login_otp is not None:
        row.enable_login_otp = payload.enable_login_otp
    if payload.enable_password_reset_email is not None:
        row.enable_password_reset_email = payload.enable_password_reset_email
    if payload.enable_email_verification is not None:
        row.enable_email_verification = payload.enable_email_verification
    if payload.enable_notifications is not None:
        row.enable_notifications = payload.enable_notifications

    await db.flush()
    await record_audit_event(
        db=db,
        action="ADMIN_SMTP_SETTINGS_UPDATED",
        entity_type="SMTPSettings",
        entity_id=str(row.id),
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={
            "is_enabled": row.is_enabled,
            "host": row.host,
            "port": row.port,
            "enable_login_otp": row.enable_login_otp,
            "enable_password_reset_email": row.enable_password_reset_email,
            "enable_email_verification": row.enable_email_verification,
            "enable_notifications": row.enable_notifications,
        },
    )
    await db.commit()

    cfg = await get_effective_smtp_config(db)
    return _to_response(cfg, has_password=bool(cfg.password))


@router.post("/test", summary="Send Test Email via Configured SMTP")
async def send_test_email(
    payload: SMTPTestRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    cfg = await get_effective_smtp_config(db)
    if not (cfg.host and cfg.port and cfg.username and cfg.password and cfg.from_email):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please enter and save SMTP host, port, email/username, and App Password first.",
        )

    recipient = str(payload.to_email or current_user.email).strip()
    # Temporarily force enabled=True when testing saved credentials
    test_cfg = type(cfg)(**{**cfg.__dict__, "is_enabled": True})
    try:
        await send_email(
            test_cfg,
            to_email=recipient,
            subject=f"{cfg.from_name} - SMTP test email",
            text_body="Your SMTP configuration is working correctly.",
            html_body=_wrap_html(
                cfg.from_name,
                "SMTP test successful",
                "<p>Your Gmail / SMTP settings are working and ready to send verification codes, password resets, and notifications.</p>",
            ),
        )
    except Exception as exc:
        logger.warning("SMTP test email failed: %s", exc.__class__.__name__)
        if isinstance(exc, (TimeoutError, OSError)):
            detail = (
                f"Could not reach {cfg.host}:{cfg.port} ({exc.__class__.__name__}). "
                "Check that outbound port 587 (or 465 SSL) is open in your firewall/router."
            )
        else:
            detail = f"SMTP send failed ({exc.__class__.__name__}). Check host, port, email, and Gmail App Password."
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)

    await record_audit_event(
        db=db,
        action="ADMIN_SMTP_TEST_SENT",
        entity_type="SMTPSettings",
        entity_id="smtp_test",
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"recipient": recipient},
    )
    await db.commit()
    return {"status": "success", "message": f"Test email sent to {recipient}."}
