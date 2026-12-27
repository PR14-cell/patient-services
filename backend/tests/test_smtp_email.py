from datetime import datetime, timedelta, timezone
import secrets
from unittest.mock import AsyncMock, patch
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import ENC_PREFIX, hash_session_token
from app.models.audit import AuditLog
from app.models.smtp_settings import EmailVerificationToken, SMTPSettings
from app.models.user import User


async def _login(client: AsyncClient, email: str, password: str) -> dict:
    res = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert res.status_code == 200, res.text
    csrf = res.cookies.get("csrf_token")
    return {"X-CSRF-Token": csrf} if csrf else {}


@pytest.mark.asyncio
async def test_smtp_settings_otp_forgot_and_verify_email(
    client: AsyncClient,
    test_admin: User,
    test_employee: User,
    db_session: AsyncSession,
):
    # Non-admin blocked from SMTP settings
    await _login(client, test_employee.email, "EmpPass12345!")
    assert (await client.get("/api/v1/admin/smtp")).status_code == 403
    assert (await client.post("/api/v1/admin/smtp/test", json={})).status_code == 403

    # Admin configures Gmail SMTP
    adm_headers = await _login(client, test_admin.email, "AdminPass123!")
    save_res = await client.patch(
        "/api/v1/admin/smtp",
        headers=adm_headers,
        json={
            "is_enabled": True,
            "host": "smtp.gmail.com",
            "port": 587,
            "use_tls": True,
            "use_ssl": False,
            "username": "clinic@gmail.com",
            "password": "abcd efgh ijkl mnop",
            "from_email": "clinic@gmail.com",
            "from_name": "Clinic Ops",
            "app_base_url": "https://hub.example.com",
            "enable_login_otp": True,
            "enable_password_reset_email": True,
            "enable_email_verification": True,
            "enable_notifications": True,
        },
    )
    assert save_res.status_code == 200, save_res.text
    body = save_res.json()
    assert body["has_password"] is True
    assert body["is_ready"] is True
    assert "password" not in body

    # Raw DB stores encrypted app password with enc:v1:
    from sqlalchemy import text
    row = (await db_session.execute(text("SELECT password_encrypted FROM smtp_settings LIMIT 1"))).first()
    assert row is not None and row[0].startswith(ENC_PREFIX)
    assert "abcdefghijklmnop" not in row[0]

    # Public email feature flags expose booleans only (no credentials)
    feats = (await client.get("/api/v1/auth/email-features")).json()
    assert feats["email_enabled"] is True
    assert feats["login_otp_enabled"] is True
    assert feats["password_reset_email_enabled"] is True
    assert "clinic@gmail.com" not in str(feats)

    # Logout, then test Login Email OTP flow
    await client.post("/api/v1/auth/logout", headers=adm_headers)
    captured_otp = {}

    async def fake_send_otp(db, to_email, full_name, otp_code):
        captured_otp["code"] = otp_code
        captured_otp["to"] = to_email

    with patch("app.api.v1.endpoints.auth.send_otp_email", side_effect=fake_send_otp):
        login_res = await client.post(
            "/api/v1/auth/login",
            json={"email": test_employee.email, "password": "EmpPass12345!"},
        )
    assert login_res.status_code == 200
    assert login_res.json()["requires_otp"] is True
    assert "hub_session" not in login_res.cookies
    assert captured_otp["to"] == test_employee.email
    assert len(captured_otp["code"]) == 6

    # Wrong OTP fails
    bad_otp = await client.post(
        "/api/v1/auth/otp/verify",
        json={"email": test_employee.email, "otp_code": "000000"},
    )
    assert bad_otp.status_code == 401

    # Valid OTP authenticates and sets session cookie
    ok_otp = await client.post(
        "/api/v1/auth/otp/verify",
        json={"email": test_employee.email, "otp_code": captured_otp["code"]},
    )
    assert ok_otp.status_code == 200
    assert ok_otp.json()["status"] == "authenticated"
    assert (await client.get("/api/v1/auth/me")).status_code == 200

    # Forgot password email link returns generic 200 for both known & unknown emails
    captured_reset = {}

    async def fake_send_reset(db, to_email, full_name, reset_url):
        captured_reset["url"] = reset_url

    with patch("app.api.v1.endpoints.auth.send_password_reset_email", side_effect=fake_send_reset):
        r_known = await client.post("/api/v1/auth/forgot-password", json={"email": test_employee.email})
        r_unknown = await client.post("/api/v1/auth/forgot-password", json={"email": "nobody@example.com"})
    assert r_known.status_code == 200
    assert r_unknown.status_code == 200
    assert r_known.json()["message"] == r_unknown.json()["message"]
    assert captured_reset["url"].startswith("https://hub.example.com/reset-password?token=")

    # Email verification token flow
    test_employee.is_verified = False
    raw_vtok = secrets.token_urlsafe(32)
    db_session.add(
        EmailVerificationToken(
            user_id=test_employee.id,
            token_hash=hash_session_token(raw_vtok),
            expires_at=datetime.now(timezone.utc) + timedelta(hours=24),
        )
    )
    await db_session.commit()

    v_ok = await client.post("/api/v1/auth/verify-email", json={"token": raw_vtok})
    assert v_ok.status_code == 200
    v_reuse = await client.post("/api/v1/auth/verify-email", json={"token": raw_vtok})
    assert v_reuse.status_code == 400
    await db_session.refresh(test_employee)
    assert test_employee.is_verified is True

    # Audit trail recorded
    assert (
        await db_session.execute(select(AuditLog).where(AuditLog.action == "ADMIN_SMTP_SETTINGS_UPDATED"))
    ).scalars().first() is not None
    assert (
        await db_session.execute(select(AuditLog).where(AuditLog.action == "EMAIL_VERIFIED"))
    ).scalars().first() is not None
