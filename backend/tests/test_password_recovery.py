import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditLog
from app.models.user import BackupCode, User


@pytest.mark.asyncio
async def test_backup_recovery_codes_flow(client: AsyncClient, test_employee: User, db_session: AsyncSession):
    # Login as employee
    res = await client.post(
        "/api/v1/auth/login",
        json={"email": test_employee.email, "password": "EmpPass12345!"},
    )
    assert res.status_code == 200
    csrf = res.cookies.get("csrf_token")
    headers = {"X-CSRF-Token": csrf}

    # Generate 8 backup codes
    gen = await client.post("/api/v1/auth/backup-codes/generate", headers=headers)
    assert gen.status_code == 200
    codes_v1 = gen.json()["codes"]
    assert len(codes_v1) == 8
    assert gen.json()["remaining_count"] == 8

    # Ensure plaintext codes are NOT stored in DB
    db_rows = (await db_session.execute(select(BackupCode).where(BackupCode.user_id == test_employee.id))).scalars().all()
    assert len(db_rows) == 8
    assert all(r.code_hash.startswith("$argon2id$") for r in db_rows)
    assert all(r.code_hash != codes_v1[0] for r in db_rows)

    # Regenerate -> old codes invalidated
    gen2 = await client.post("/api/v1/auth/backup-codes/generate", headers=headers)
    assert gen2.status_code == 200
    codes_v2 = gen2.json()["codes"]
    assert len(codes_v2) == 8

    # Old code fails
    old_try = await client.post(
        "/api/v1/auth/reset-password/backup-code",
        json={"email": test_employee.email, "backup_code": codes_v1[0], "new_password": "NewStrongPassword#2026"},
    )
    assert old_try.status_code == 400

    # Valid code resets password and revokes existing session
    reset = await client.post(
        "/api/v1/auth/reset-password/backup-code",
        json={"email": test_employee.email, "backup_code": codes_v2[0], "new_password": "NewStrongPassword#2026"},
    )
    assert reset.status_code == 200

    # Same session is now revoked
    me_after = await client.get("/api/v1/auth/me")
    assert me_after.status_code == 401

    # Reusing the same code fails
    reuse = await client.post(
        "/api/v1/auth/reset-password/backup-code",
        json={"email": test_employee.email, "backup_code": codes_v2[0], "new_password": "AnotherPassword#2026"},
    )
    assert reuse.status_code == 400

    # Login with new password succeeds and remaining count is 7
    login_new = await client.post(
        "/api/v1/auth/login",
        json={"email": test_employee.email, "password": "NewStrongPassword#2026"},
    )
    assert login_new.status_code == 200
    status_res = await client.get("/api/v1/auth/backup-codes/status")
    assert status_res.status_code == 200
    assert status_res.json()["remaining_count"] == 7

    # Audit log recorded
    audit = (
        await db_session.execute(
            select(AuditLog).where(AuditLog.action == "PASSWORD_RESET_VIA_BACKUP_CODE")
        )
    ).scalars().first()
    assert audit is not None


@pytest.mark.asyncio
async def test_admin_password_reset_temp_and_link(
    client: AsyncClient,
    test_admin: User,
    test_employee: User,
    db_session: AsyncSession,
):
    # Employee cannot call admin reset endpoint
    emp_login = await client.post(
        "/api/v1/auth/login",
        json={"email": test_employee.email, "password": "EmpPass12345!"},
    )
    assert emp_login.status_code == 200
    emp_csrf = emp_login.cookies.get("csrf_token")
    forbidden = await client.post(
        f"/api/v1/users/{test_employee.id}/reset-password",
        json={"mode": "temporary", "temporary_password": "TempAdminPassword#99"},
        headers={"X-CSRF-Token": emp_csrf},
    )
    assert forbidden.status_code == 403

    # Seed a backup code for employee
    await client.post("/api/v1/auth/backup-codes/generate", headers={"X-CSRF-Token": emp_csrf})

    # Admin login
    adm_login = await client.post(
        "/api/v1/auth/login",
        json={"email": test_admin.email, "password": "AdminPass123!"},
    )
    assert adm_login.status_code == 200
    adm_csrf = adm_login.cookies.get("csrf_token")
    adm_headers = {"X-CSRF-Token": adm_csrf}

    # Option A: Temporary password + force change + invalidate backup codes
    temp_pw = "TempResetPass#2026!"
    temp_res = await client.post(
        f"/api/v1/users/{test_employee.id}/reset-password",
        json={
            "mode": "temporary",
            "temporary_password": temp_pw,
            "require_change_on_login": True,
            "invalidate_backup_codes": True,
        },
        headers=adm_headers,
    )
    assert temp_res.status_code == 200
    assert temp_res.json()["must_change_password"] is True

    # Backup codes were invalidated
    remaining_rows = (
        await db_session.execute(select(BackupCode).where(BackupCode.user_id == test_employee.id))
    ).scalars().all()
    assert len(remaining_rows) == 0

    # Audit log never contains plaintext password
    audit_row = (
        await db_session.execute(
            select(AuditLog).where(AuditLog.action == "ADMIN_PASSWORD_RESET")
        )
    ).scalars().first()
    assert audit_row is not None
    assert temp_pw not in str(audit_row.new_values)

    # Option B: Generate one-time reset link token
    link_res = await client.post(
        f"/api/v1/users/{test_employee.id}/reset-password",
        json={"mode": "link", "require_change_on_login": True},
        headers=adm_headers,
    )
    assert link_res.status_code == 200
    raw_token = link_res.json()["reset_token"]
    assert raw_token

    # Reset via token succeeds once and clears must_change_password
    use_token = await client.post(
        "/api/v1/auth/reset-password/token",
        json={"token": raw_token, "new_password": "UserChosenPass#2026!"},
    )
    assert use_token.status_code == 200

    # Reusing token fails
    reuse_token = await client.post(
        "/api/v1/auth/reset-password/token",
        json={"token": raw_token, "new_password": "OtherChosenPass#2026!"},
    )
    assert reuse_token.status_code == 400

    # Login succeeds with must_change_password cleared
    emp_relogin = await client.post(
        "/api/v1/auth/login",
        json={"email": test_employee.email, "password": "UserChosenPass#2026!"},
    )
    assert emp_relogin.status_code == 200
    assert emp_relogin.json()["must_change_password"] is False
