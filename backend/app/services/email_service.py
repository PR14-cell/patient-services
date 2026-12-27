import asyncio
from dataclasses import dataclass
from email.message import EmailMessage
import html
import logging
import os
import smtplib
import ssl
from typing import Optional
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.organization import OrganizationSettings
from app.models.smtp_settings import SMTPSettings

logger = logging.getLogger(__name__)


@dataclass
class EffectiveSMTPConfig:
    is_enabled: bool
    host: str
    port: int
    use_tls: bool
    use_ssl: bool
    username: str
    password: str
    from_email: str
    from_name: str
    app_base_url: str
    enable_login_otp: bool
    enable_password_reset_email: bool
    enable_email_verification: bool
    enable_notifications: bool


async def get_effective_smtp_config(db: AsyncSession) -> EffectiveSMTPConfig:
    """Loads SMTP settings from the database, falling back to SMTP_* environment variables."""
    row = (await db.execute(select(SMTPSettings).limit(1))).scalar_one_or_none()
    if row:
        return EffectiveSMTPConfig(
            is_enabled=bool(row.is_enabled),
            host=(row.host or "smtp.gmail.com").strip(),
            port=int(row.port or 587),
            use_tls=bool(row.use_tls),
            use_ssl=bool(row.use_ssl),
            username=(row.username or "").strip(),
            password=row.password_encrypted or "",
            from_email=(row.from_email or row.username or "").strip(),
            from_name=(row.from_name or "Patient Services Hub").strip(),
            app_base_url=(row.app_base_url or os.getenv("APP_BASE_URL", "")).strip().rstrip("/"),
            enable_login_otp=bool(row.enable_login_otp),
            enable_password_reset_email=bool(row.enable_password_reset_email),
            enable_email_verification=bool(row.enable_email_verification),
            enable_notifications=bool(row.enable_notifications),
        )

    env_user = os.getenv("SMTP_USERNAME", "").strip()
    env_pass = os.getenv("SMTP_PASSWORD", "").strip()
    env_enabled = os.getenv("SMTP_ENABLED", "").lower() in ("1", "true", "yes") or bool(env_user and env_pass)
    env_port = int(os.getenv("SMTP_PORT", "587") or 587)
    return EffectiveSMTPConfig(
        is_enabled=env_enabled,
        host=os.getenv("SMTP_HOST", "smtp.gmail.com").strip(),
        port=env_port,
        use_tls=os.getenv("SMTP_USE_TLS", "true").lower() in ("1", "true", "yes"),
        use_ssl=os.getenv("SMTP_USE_SSL", "false").lower() in ("1", "true", "yes") or env_port == 465,
        username=env_user,
        password=env_pass,
        from_email=os.getenv("SMTP_FROM_EMAIL", env_user).strip(),
        from_name=os.getenv("SMTP_FROM_NAME", "Patient Services Hub").strip(),
        app_base_url=os.getenv("APP_BASE_URL", "").strip().rstrip("/"),
        enable_login_otp=os.getenv("SMTP_ENABLE_LOGIN_OTP", "false").lower() in ("1", "true", "yes"),
        enable_password_reset_email=True,
        enable_email_verification=False,
        enable_notifications=True,
    )


def is_smtp_ready(cfg: EffectiveSMTPConfig) -> bool:
    return bool(cfg.is_enabled and cfg.host and cfg.port and cfg.username and cfg.password and cfg.from_email)


async def _get_org_name(db: AsyncSession, fallback: str) -> str:
    try:
        org = (await db.execute(select(OrganizationSettings.organization_name).limit(1))).scalar_one_or_none()
        return org or fallback
    except Exception:
        return fallback


def _send_email_sync(
    cfg: EffectiveSMTPConfig,
    to_email: str,
    subject: str,
    text_body: str,
    html_body: str,
) -> None:
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = f"{cfg.from_name} <{cfg.from_email}>" if cfg.from_name else cfg.from_email
    msg["To"] = to_email
    msg.set_content(text_body)
    msg.add_alternative(html_body, subtype="html")

    tls_context = ssl.create_default_context()
    if cfg.use_ssl or cfg.port == 465:
        with smtplib.SMTP_SSL(cfg.host, cfg.port, timeout=15, context=tls_context) as server:
            server.ehlo()
            server.login(cfg.username, cfg.password)
            server.send_message(msg)
    else:
        with smtplib.SMTP(cfg.host, cfg.port, timeout=15) as server:
            server.ehlo()
            if cfg.use_tls:
                server.starttls(context=tls_context)
                server.ehlo()
            server.login(cfg.username, cfg.password)
            server.send_message(msg)


def _wrap_html(org_name: str, heading: str, body_html: str, footer: str = "") -> str:
    safe_org = html.escape(org_name)
    safe_heading = html.escape(heading)
    safe_footer = html.escape(footer or f"This is an automated message from {org_name}. Do not reply to this email.")
    return (
        '<!doctype html><html><body style="margin:0;padding:24px;background:#f8fafc;'
        'font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Arial,sans-serif;color:#0f172a;">'
        '<div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">'
        f'<div style="background:#0f172a;color:#ffffff;padding:16px 24px;font-size:15px;font-weight:600;">{safe_org}</div>'
        '<div style="padding:24px;">'
        f'<h2 style="margin:0 0 12px;font-size:17px;color:#0f172a;">{safe_heading}</h2>'
        f'<div style="font-size:14px;line-height:1.55;color:#334155;">{body_html}</div>'
        '</div>'
        f'<div style="padding:14px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">{safe_footer}</div>'
        '</div></body></html>'
    )


async def send_email(
    cfg: EffectiveSMTPConfig,
    to_email: str,
    subject: str,
    text_body: str,
    html_body: str,
) -> None:
    if not is_smtp_ready(cfg):
        raise RuntimeError("SMTP is not fully configured or enabled.")
    await asyncio.to_thread(_send_email_sync, cfg, to_email, subject, text_body, html_body)


async def send_otp_email(db: AsyncSession, to_email: str, full_name: str, otp_code: str) -> None:
    cfg = await get_effective_smtp_config(db)
    org_name = await _get_org_name(db, cfg.from_name)
    safe_name = html.escape(full_name or "User")
    safe_code = html.escape(otp_code)
    subject = f"{org_name} - Your sign-in verification code"
    text_body = (
        f"Hello {full_name or 'User'},\n\n"
        f"Your one-time verification code is: {otp_code}\n\n"
        "This code expires in 10 minutes. If you did not try to sign in, change your password immediately.\n"
    )
    html_body = _wrap_html(
        org_name,
        "Sign-in verification code",
        f"<p>Hello {safe_name},</p>"
        "<p>Use the one-time code below to finish signing in:</p>"
        f'<div style="margin:18px 0;padding:14px;text-align:center;background:#f1f5f9;border:1px solid #cbd5e1;'
        f'border-radius:6px;font-family:monospace;font-size:26px;font-weight:700;letter-spacing:6px;color:#0f172a;">{safe_code}</div>'
        "<p>This code expires in <strong>10 minutes</strong>. If you did not attempt to sign in, please update your password right away.</p>",
    )
    await send_email(cfg, to_email, subject, text_body, html_body)


async def send_password_reset_email(db: AsyncSession, to_email: str, full_name: str, reset_url: str) -> None:
    cfg = await get_effective_smtp_config(db)
    org_name = await _get_org_name(db, cfg.from_name)
    safe_name = html.escape(full_name or "User")
    safe_url = html.escape(reset_url, quote=True)
    subject = f"{org_name} - Password reset link"
    text_body = (
        f"Hello {full_name or 'User'},\n\n"
        f"Use the link below to reset your password (valid for 1 hour):\n{reset_url}\n\n"
        "If you did not request a password reset, you can safely ignore this email.\n"
    )
    html_body = _wrap_html(
        org_name,
        "Reset your password",
        f"<p>Hello {safe_name},</p>"
        "<p>Click the button below to choose a new password. This link expires in <strong>1 hour</strong> and can only be used once.</p>"
        f'<p style="margin:20px 0;"><a href="{safe_url}" style="display:inline-block;padding:10px 20px;background:#2563eb;'
        'color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">Reset Password</a></p>'
        f'<p style="font-size:12px;color:#64748b;word-break:break-all;">Or copy this URL: {safe_url}</p>',
    )
    await send_email(cfg, to_email, subject, text_body, html_body)


async def send_email_verification_email(db: AsyncSession, to_email: str, full_name: str, verify_url: str) -> None:
    cfg = await get_effective_smtp_config(db)
    org_name = await _get_org_name(db, cfg.from_name)
    safe_name = html.escape(full_name or "User")
    safe_url = html.escape(verify_url, quote=True)
    subject = f"{org_name} - Verify your email address"
    text_body = (
        f"Hello {full_name or 'User'},\n\n"
        f"Please verify your email address using the link below (valid for 24 hours):\n{verify_url}\n"
    )
    html_body = _wrap_html(
        org_name,
        "Verify your email address",
        f"<p>Hello {safe_name},</p>"
        "<p>Confirm your email address to complete your account setup. This link expires in <strong>24 hours</strong>.</p>"
        f'<p style="margin:20px 0;"><a href="{safe_url}" style="display:inline-block;padding:10px 20px;background:#0f172a;'
        'color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">Verify Email</a></p>'
        f'<p style="font-size:12px;color:#64748b;word-break:break-all;">Or copy this URL: {safe_url}</p>',
    )
    await send_email(cfg, to_email, subject, text_body, html_body)


async def send_notification_email(
    db: AsyncSession,
    to_email: str,
    full_name: str,
    subject: str,
    message: str,
    *,
    force: bool = False,
) -> bool:
    """Best-effort operational/security notification email (never sends PHI)."""
    try:
        cfg = await get_effective_smtp_config(db)
        if not is_smtp_ready(cfg):
            return False
        if not force and not cfg.enable_notifications:
            return False
        org_name = await _get_org_name(db, cfg.from_name)
        safe_name = html.escape(full_name or "User")
        safe_msg = html.escape(message).replace("\n", "<br/>")
        full_subject = f"{org_name} - {subject}"
        text_body = f"Hello {full_name or 'User'},\n\n{message}\n"
        html_body = _wrap_html(org_name, subject, f"<p>Hello {safe_name},</p><p>{safe_msg}</p>")
        await send_email(cfg, to_email, full_subject, text_body, html_body)
        return True
    except Exception as exc:
        logger.warning("Failed to send notification email: %s", exc.__class__.__name__)
        return False
