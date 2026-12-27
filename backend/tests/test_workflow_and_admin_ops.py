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
    test_employee_two: User,
):
    # Admin creates a global template
    admin_headers = await _login(client, test_admin.email, "AdminPass123!")
    g_created = await client.post(
        "/api/v1/note-templates",
        headers=admin_headers,
        json={"title": "Global Follow-up", "content": "Sent follow-up reminder.", "category": "Outreach", "is_global": True},
    )
    assert g_created.status_code == 201
    global_id = g_created.json()["id"]
    assert g_created.json()["is_global"] is True
    assert g_created.json()["user_id"] is None

    # Employee can read global template, CANNOT create global or edit/delete global
    emp_headers = await _login(client, test_employee.email, "EmpPass12345!")
    list_emp = await client.get("/api/v1/note-templates")
    assert list_emp.status_code == 200
    assert any(t["id"] == global_id for t in list_emp.json())

    deny_global = await client.post(
        "/api/v1/note-templates",
        headers=emp_headers,
        json={"title": "Sneaky Global", "content": "Nope", "is_global": True},
    )
    assert deny_global.status_code == 403
    assert (await client.patch(f"/api/v1/note-templates/{global_id}", headers=emp_headers, json={"title": "Hack"})).status_code == 403
    assert (await client.delete(f"/api/v1/note-templates/{global_id}", headers=emp_headers)).status_code == 403

    # Employee CAN create and edit their own personal template
    p_created = await client.post(
        "/api/v1/note-templates",
        headers=emp_headers,
        json={"title": "My Personal Note", "content": "Checked portal status.", "category": "Personal"},
    )
    assert p_created.status_code == 201
    personal_id = p_created.json()["id"]
    assert p_created.json()["is_global"] is False
    assert p_created.json()["user_id"] == str(test_employee.id)

    p_updated = await client.patch(
        f"/api/v1/note-templates/{personal_id}",
        headers=emp_headers,
        json={"title": "My Personal Note v2", "content": "Updated personal note."},
    )
    assert p_updated.status_code == 200
    assert p_updated.json()["title"] == "My Personal Note v2"

    # Second employee CANNOT see, edit, or delete employee one's personal template
    emp2_headers = await _login(client, test_employee_two.email, "EmpPass12345!")
    emp2_list = await client.get("/api/v1/note-templates?include_inactive=true")
    assert emp2_list.status_code == 200
    assert any(t["id"] == global_id for t in emp2_list.json())
    assert all(t["id"] != personal_id for t in emp2_list.json())
    assert (await client.patch(f"/api/v1/note-templates/{personal_id}", headers=emp2_headers, json={"title": "Steal"})).status_code == 403
    assert (await client.delete(f"/api/v1/note-templates/{personal_id}", headers=emp2_headers)).status_code == 403

    # Admin can inspect all users' templates with scope=all
    admin_headers = await _login(client, test_admin.email, "AdminPass123!")
    all_res = await client.get("/api/v1/note-templates?scope=all&include_inactive=true")
    assert all_res.status_code == 200
    ids = {t["id"] for t in all_res.json()}
    assert global_id in ids and personal_id in ids

    # Employee 1 hides and overrides the global template for their own login only (while it's active)
    emp_headers = await _login(client, test_employee.email, "EmpPass12345!")
    hide_res = await client.post(f"/api/v1/note-templates/{global_id}/hide", headers=emp_headers)
    assert hide_res.status_code == 200
    emp1_after_hide = await client.get("/api/v1/note-templates")
    assert all(t["id"] != global_id for t in emp1_after_hide.json())

    # Restore defaults brings it back for Employee 1
    assert (await client.post("/api/v1/note-templates/reset-defaults", headers=emp_headers)).status_code == 200
    emp1_restored = await client.get("/api/v1/note-templates")
    assert any(t["id"] == global_id for t in emp1_restored.json())

    # Override creates a personal copy and hides the global original for Employee 1 only
    ov = await client.post(
        f"/api/v1/note-templates/{global_id}/override",
        headers=emp_headers,
        json={"title": "My Custom Global", "content": "Custom text for emp1."},
    )
    assert ov.status_code == 201
    ov_id = ov.json()["id"]
    assert ov.json()["is_global"] is False
    emp1_after_ov = await client.get("/api/v1/note-templates")
    assert any(t["id"] == ov_id for t in emp1_after_ov.json())
    assert all(t["id"] != global_id for t in emp1_after_ov.json())

    # Employee 2 still sees the original untouched global template and NOT Employee 1's override
    await _login(client, test_employee_two.email, "EmpPass12345!")
    emp2_check = await client.get("/api/v1/note-templates")
    assert any(t["id"] == global_id for t in emp2_check.json())
    assert all(t["id"] != ov_id for t in emp2_check.json())

    # Admin marks global inactive -> hidden from non-admins even with include_inactive=true
    admin_headers = await _login(client, test_admin.email, "AdminPass123!")
    g_updated = await client.patch(
        f"/api/v1/note-templates/{global_id}",
        headers=admin_headers,
        json={"is_active": False},
    )
    assert g_updated.status_code == 200
    await _login(client, test_employee_two.email, "EmpPass12345!")
    emp2_list_after = await client.get("/api/v1/note-templates?include_inactive=true")
    assert all(t["id"] != global_id for t in emp2_list_after.json())

    # Employee deletes own personal templates; Admin deletes global template
    emp_headers = await _login(client, test_employee.email, "EmpPass12345!")
    assert (await client.delete(f"/api/v1/note-templates/{personal_id}", headers=emp_headers)).status_code == 200
    assert (await client.delete(f"/api/v1/note-templates/{ov_id}", headers=emp_headers)).status_code == 200
    admin_headers = await _login(client, test_admin.email, "AdminPass123!")
    assert (await client.delete(f"/api/v1/note-templates/{global_id}", headers=admin_headers)).status_code == 200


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

    # Admin can export audit logs CSV and filter case-insensitively with resolved user_name
    await _login(client, test_admin.email, "AdminPass123!")
    filtered = await client.get("/api/v1/audit/logs?action=login")
    assert filtered.status_code == 200
    rows = filtered.json()
    assert len(rows) >= 1
    assert all("LOGIN" in r["action"].upper() for r in rows)
    assert any(r["user_name"] == test_admin.full_name for r in rows)

    # Search by user name works via ?q=
    by_user = await client.get(f"/api/v1/audit/logs?q={test_admin.full_name}")
    assert by_user.status_code == 200
    assert len(by_user.json()) >= 1
    assert all(r["user_name"] == test_admin.full_name for r in by_user.json())

    r_audit_ok = await client.get("/api/v1/audit/logs/export/csv?q=login")
    assert r_audit_ok.status_code == 200
    assert "Timestamp,Action,Changed By,Entity Type" in r_audit_ok.text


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


@pytest.mark.asyncio
async def test_backup_restore_and_config_export(
    client: AsyncClient,
    test_admin: User,
    test_employee: User,
    db_session: AsyncSession,
):
    from app.models.patient import Patient
    from app.models.practice import Practice

    # Employee is strictly blocked from restore & config exports
    await _login(client, test_employee.email, "EmpPass12345!")
    assert (
        await client.post(
            "/api/v1/admin/backup/restore/preview",
            files={"file": ("b.json.enc", b"bad", "application/octet-stream")},
        )
    ).status_code == 403
    assert (await client.get("/api/v1/admin/backup/config/export")).status_code == 403
    assert (
        await client.post("/api/v1/admin/backup/config/export-recovery", json={"current_password": "x"})
    ).status_code == 403

    # Admin login
    adm_headers = await _login(client, test_admin.email, "AdminPass123!")

    # Create a practice and patient, then download encrypted backup
    from app.models.organization import Organization
    org = (await db_session.execute(select(Organization).limit(1))).scalar_one_or_none()
    if not org:
        org = Organization(name="Test Org")
        db_session.add(org)
        await db_session.flush()
    prac = Practice(organization_id=org.id, name="Restore Clinic", practice_code="RST-01", is_active=True)
    db_session.add(prac)
    await db_session.commit()
    await db_session.refresh(prac)

    pat_res = await client.post(
        "/api/v1/patients",
        headers=adm_headers,
        json={"practice_id": str(prac.id), "full_name": "Restore Me", "phone_number": "555-777-8888"},
    )
    assert pat_res.status_code == 201
    pat_id = pat_res.json()["id"]

    dl = await client.get("/api/v1/admin/backup/download?format=json")
    assert dl.status_code == 200
    assert dl.headers["content-disposition"].endswith('.json.enc"')
    backup_bytes = dl.content

    # Corrupted file rejected cleanly
    bad_prev = await client.post(
        "/api/v1/admin/backup/restore/preview",
        headers=adm_headers,
        files={"file": ("bad.json.enc", b"PSHBK1corrupteddata00000000000000000000", "application/octet-stream")},
    )
    assert bad_prev.status_code == 400

    # Valid preview returns row counts and includes users
    prev = await client.post(
        "/api/v1/admin/backup/restore/preview",
        headers=adm_headers,
        files={"file": ("backup.json.enc", backup_bytes, "application/octet-stream")},
    )
    assert prev.status_code == 200
    prev_data = prev.json()
    assert prev_data["valid"] is True
    assert prev_data["encrypted"] is True
    assert prev_data["includes_users"] is True
    assert prev_data["total_rows"] >= 1

    # Restore requires exact RESTORE confirmation
    no_confirm = await client.post(
        "/api/v1/admin/backup/restore",
        headers=adm_headers,
        files={"file": ("backup.json.enc", backup_bytes, "application/octet-stream")},
        data={"mode": "merge", "confirmation": "wrong"},
    )
    assert no_confirm.status_code == 400

    # Delete patient from DB, then restore it via merge mode
    import uuid
    pat_obj = (await db_session.execute(select(Patient).where(Patient.id == uuid.UUID(pat_id)))).scalar_one()
    await db_session.delete(pat_obj)
    await db_session.commit()
    assert (await db_session.execute(select(Patient).where(Patient.id == uuid.UUID(pat_id)))).scalar_one_or_none() is None

    restore_res = await client.post(
        "/api/v1/admin/backup/restore",
        headers=adm_headers,
        files={"file": ("backup.json.enc", backup_bytes, "application/octet-stream")},
        data={"mode": "merge", "confirmation": "RESTORE"},
    )
    assert restore_res.status_code == 200, restore_res.text
    assert restore_res.json()["inserted"] >= 1

    # Patient is back and transparently decrypts phone_number
    fetched = await client.get(f"/api/v1/patients/{pat_id}")
    assert fetched.status_code == 200
    assert fetched.json()["full_name"] == "Restore Me"
    assert fetched.json()["phone_number"] == "+15557778888"

    # Config export JSON contains NO secret keys
    cfg_res = await client.get("/api/v1/admin/backup/config/export")
    assert cfg_res.status_code == 200
    cfg_json = cfg_res.json()
    assert cfg_json["secrets_included"] is False
    assert "SECRET_KEY" not in cfg_json["environment"]
    assert "ENCRYPTION_KEY_SECRET" not in cfg_json["environment"]
    assert "BLIND_INDEX_PEPPER" not in cfg_json["environment"]

    # Recovery .env rejects wrong password with 400 (not 401!) and succeeds with valid password
    bad_rec = await client.post(
        "/api/v1/admin/backup/config/export-recovery",
        headers=adm_headers,
        json={"current_password": "WrongPassword!"},
    )
    assert bad_rec.status_code == 400

    good_rec = await client.post(
        "/api/v1/admin/backup/config/export-recovery",
        headers=adm_headers,
        json={"current_password": "AdminPass123!"},
    )
    assert good_rec.status_code == 200
    assert "ENCRYPTION_KEY_SECRET=" in good_rec.text
    assert "BLIND_INDEX_PEPPER=" in good_rec.text
    assert "SECRET_KEY=" in good_rec.text

    # Audit events logged
    for action_name in ("ADMIN_BACKUP_RESTORED", "ADMIN_CONFIG_EXPORTED", "ADMIN_RECOVERY_CONFIG_DOWNLOADED"):
        row = (await db_session.execute(select(AuditLog).where(AuditLog.action == action_name))).scalars().first()
        assert row is not None, f"Missing audit log for {action_name}"
