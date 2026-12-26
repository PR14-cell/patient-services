import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditLog
from app.models.practice import Practice
from app.models.user import User


async def _login(client: AsyncClient, email: str, password: str) -> dict:
    res = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert res.status_code == 200, res.text
    csrf = res.cookies.get("csrf_token")
    return {"X-CSRF-Token": csrf} if csrf else {}


@pytest.mark.asyncio
async def test_note_templates_crud_and_rbac(
    client: AsyncClient,
    test_admin: User,
    test_employee: User,
):
    # Employee can read active templates but cannot mutate
    emp_headers = await _login(client, test_employee.email, "EmpPass12345!")
    list_emp = await client.get("/api/v1/note-templates")
    assert list_emp.status_code == 200

    deny_create = await client.post(
        "/api/v1/note-templates",
        headers=emp_headers,
        json={"title": "Unauthorized", "content": "Nope", "category": "General"},
    )
    assert deny_create.status_code == 403

    # Admin full CRUD
    admin_headers = await _login(client, test_admin.email, "AdminPass123!")
    created = await client.post(
        "/api/v1/note-templates",
        headers=admin_headers,
        json={"title": "Follow-up Sent", "content": "Sent follow-up reminder.", "category": "Outreach"},
    )
    assert created.status_code == 201
    tpl_id = created.json()["id"]

    updated = await client.patch(
        f"/api/v1/note-templates/{tpl_id}",
        headers=admin_headers,
        json={"title": "Follow-up Sent v2", "is_active": False},
    )
    assert updated.status_code == 200
    assert updated.json()["is_active"] is False

    # Inactive hidden from non-admin even with include_inactive=true
    await _login(client, test_employee.email, "EmpPass12345!")
    emp_list_after = await client.get("/api/v1/note-templates?include_inactive=true")
    assert emp_list_after.status_code == 200
    assert all(t["id"] != tpl_id for t in emp_list_after.json())

    # Admin deletes template
    admin_headers = await _login(client, test_admin.email, "AdminPass123!")
    deleted = await client.delete(f"/api/v1/note-templates/{tpl_id}", headers=admin_headers)
    assert deleted.status_code == 200


@pytest.mark.asyncio
async def test_admin_revoke_sessions(
    client: AsyncClient,
    test_admin: User,
    test_employee: User,
    db_session: AsyncSession,
):
    # Employee cannot revoke sessions
    emp_headers = await _login(client, test_employee.email, "EmpPass12345!")
    deny = await client.post(f"/api/v1/users/{test_employee.id}/revoke-sessions", headers=emp_headers)
    assert deny.status_code == 403

    # Admin revokes employee sessions
    admin_headers = await _login(client, test_admin.email, "AdminPass123!")
    rev = await client.post(f"/api/v1/users/{test_employee.id}/revoke-sessions", headers=admin_headers)
    assert rev.status_code == 200
    assert rev.json()["revoked_count"] >= 1

    # Audit log created
    audit = (
        await db_session.execute(
            select(AuditLog).where(AuditLog.action == "ADMIN_SESSION_REVOKED")
        )
    ).scalars().first()
    assert audit is not None


@pytest.mark.asyncio
async def test_csv_exports_and_audit_rbac(
    client: AsyncClient,
    test_admin: User,
    test_employee: User,
):
    # Employee can export own reports CSV, but NOT audit logs CSV
    await _login(client, test_employee.email, "EmpPass12345!")
    r1 = await client.get("/api/v1/reports/export/interactions/csv")
    assert r1.status_code == 200
    assert "text/csv" in r1.headers.get("content-type", "")

    r2 = await client.get("/api/v1/reports/export/daily-production/csv")
    assert r2.status_code == 200
    assert "text/csv" in r2.headers.get("content-type", "")

    r_audit_deny = await client.get("/api/v1/audit/logs/export/csv")
    assert r_audit_deny.status_code == 403

    # Admin can export audit logs CSV
    await _login(client, test_admin.email, "AdminPass123!")
    r_audit_ok = await client.get("/api/v1/audit/logs/export/csv")
    assert r_audit_ok.status_code == 200
    assert "Timestamp,Action,Entity Type" in r_audit_ok.text


@pytest.mark.asyncio
async def test_patients_csv_import_validation(
    client: AsyncClient,
    test_admin: User,
    db_session: AsyncSession,
):
    # Ensure at least one active practice exists
    existing = (await db_session.execute(select(Practice))).scalars().first()
    if not existing:
        db_session.add(Practice(name="Test Clinic", practice_code="TST-01", is_active=True))
        await db_session.commit()

    headers = await _login(client, test_admin.email, "AdminPass123!")
    res = await client.post(
        "/api/v1/patients/import/csv",
        headers=headers,
        json={
            "rows": [
                {"full_name": "Alice Good", "phone_number": "555-222-3333", "account_number": "IMP-101"},
                {"full_name": "Bob Dup", "phone_number": "555-222-4444", "account_number": "IMP-101"},
                {"full_name": "", "phone_number": "555-222-5555"},
                {"full_name": "Bad Phone", "phone_number": "1234"},
            ]
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["created_count"] == 1
    assert body["error_count"] == 3


@pytest.mark.asyncio
async def test_admin_backup_status_and_download(
    client: AsyncClient,
    test_admin: User,
    test_employee: User,
    db_session: AsyncSession,
):
    await _login(client, test_employee.email, "EmpPass12345!")
    assert (await client.get("/api/v1/admin/backup/status")).status_code == 403
    assert (await client.get("/api/v1/admin/backup/download")).status_code == 403

    await _login(client, test_admin.email, "AdminPass123!")
    status_res = await client.get("/api/v1/admin/backup/status")
    assert status_res.status_code == 200
    assert status_res.json()["database_healthy"] is True

    # Verify audit log recorded when download is called (SQLite test DB may be in-memory -> 404 ok, audit still logged)
    dl = await client.get("/api/v1/admin/backup/download")
    assert dl.status_code in (200, 404)
    audit = (
        await db_session.execute(
            select(AuditLog).where(AuditLog.action == "ADMIN_BACKUP_DOWNLOADED")
        )
    ).scalars().first()
    assert audit is not None
