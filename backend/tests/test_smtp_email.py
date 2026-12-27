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


@pytest.mark.asyncio
async def test_email_verification_blocks_otp_and_new_user_requires_password_change(
    client: AsyncClient,
    test_admin: User,
    db_session: AsyncSession,
):
    adm_headers = await _login(client, test_admin.email, "AdminPass123!")
    await client.patch(
        "/api/v1/admin/smtp",
        headers=adm_headers,
        json={
            "is_enabled": True,
            "host": "smtp.gmail.com",
            "port": 587,
            "use_tls": True,
            "use_ssl": False,
            "username": "clinic@gmail.com",
            "password": "secret-app-password",
            "from_email": "clinic@gmail.com",
            "from_name": "Clinic Ops",
            "app_base_url": "https://hub.example.com",
            "enable_login_otp": True,
            "enable_email_verification": True,
        },
    )

    sent_verify = {}
    sent_otp = {}

    async def fake_verify(db, to_email, full_name, verify_url):
        sent_verify["to"] = to_email
        sent_verify["url"] = verify_url

    async def fake_otp(db, to_email, full_name, otp_code):
        sent_otp["to"] = to_email
        sent_otp["code"] = otp_code

    with patch("app.api.v1.endpoints.users.send_email_verification_email", side_effect=fake_verify):
        created = await client.post(
            "/api/v1/users",
            headers=adm_headers,
            json={
                "email": "newstaff@example.com",
                "full_name": "New Staff",
                "password": "TempUserPass#2026!",
                "role_names": ["employee"],
            },
        )
    assert created.status_code == 201, created.text
    assert created.json()["is_verified"] is False
    assert created.json()["must_change_password"] is True
    assert sent_verify["to"] == "newstaff@example.com"
    assert "password_hash" not in created.json()

    await client.post("/api/v1/auth/logout", headers=adm_headers)

    # Unverified user logs in directly with password: NO OTP sent, NO OTP requested, is_verified=False, must_change_password=True
    with patch("app.api.v1.endpoints.auth.send_email_verification_email", side_effect=fake_verify), \
         patch("app.api.v1.endpoints.auth.send_otp_email", side_effect=fake_otp):
        unverified_login = await client.post(
            "/api/v1/auth/login",
            json={"email": "newstaff@example.com", "password": "TempUserPass#2026!"},
        )
    assert unverified_login.status_code == 200
    assert unverified_login.json()["requires_otp"] is False
    assert unverified_login.json()["status"] == "authenticated"
    assert unverified_login.json()["user"]["is_verified"] is False
    assert unverified_login.json()["must_change_password"] is True
    assert sent_otp == {}

    # Protected API still blocked until temp password is changed
    assert (await client.get("/api/v1/patients")).status_code == 403

    # Verify email using emailed token
    vtok = sent_verify["url"].split("token=")[1]
    vres = await client.post("/api/v1/auth/verify-email", json={"token": vtok})
    assert vres.status_code == 200

    # Logout and sign back in -> NOW OTP IS sent and required!
    csrf_tmp = unverified_login.cookies.get("csrf_token")
    await client.post("/api/v1/auth/logout", headers={"X-CSRF-Token": csrf_tmp})
    with patch("app.api.v1.endpoints.auth.send_otp_email", side_effect=fake_otp):
        lres = await client.post(
            "/api/v1/auth/login",
            json={"email": "newstaff@example.com", "password": "TempUserPass#2026!"},
        )
    assert lres.status_code == 200
    assert lres.json()["requires_otp"] is True
    assert sent_otp["to"] == "newstaff@example.com"

    otp_ok = await client.post(
        "/api/v1/auth/otp/verify",
        json={"email": "newstaff@example.com", "otp_code": sent_otp["code"]},
    )
    assert otp_ok.status_code == 200
    assert otp_ok.json()["must_change_password"] is True
    assert (await client.get("/api/v1/patients")).status_code == 403

    # Changing password clears must_change_password and unlocks API
    csrf = otp_ok.cookies.get("csrf_token")
    chg = await client.post(
        "/api/v1/auth/change-password",
        headers={"X-CSRF-Token": csrf},
        json={"current_password": "TempUserPass#2026!", "new_password": "PermanentPass#2026!"},
    )
    assert chg.status_code == 200
    assert (await client.get("/api/v1/patients")).status_code == 200

    # Confirm SMTP app password and user password are encrypted/hashed (never plaintext in DB or audit logs)
    from sqlalchemy import text
    smtp_row = (await db_session.execute(text("SELECT password_encrypted FROM smtp_settings LIMIT 1"))).first()
    assert smtp_row[0].startswith(ENC_PREFIX)
    assert "secret-app-password" not in smtp_row[0]
    audit_dump = str([(a.action, a.new_values) for a in (await db_session.execute(select(AuditLog))).scalars().all()])
    assert "secret-app-password" not in audit_dump
    assert "TempUserPass#2026!" not in audit_dump
    assert "PermanentPass#2026!" not in audit_dump
