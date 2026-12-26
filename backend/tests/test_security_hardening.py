import json
import pytest
from httpx import AsyncClient
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import ENC_PREFIX, BACKUP_MAGIC, decrypt_bytes, encrypt_field_versioned
from app.models.audit import AuditLog
from app.models.practice import Practice
from app.models.user import User


async def _login(client: AsyncClient, email: str, password: str) -> dict:
    res = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert res.status_code == 200, res.text
    csrf = res.cookies.get("csrf_token")
    return {"X-CSRF-Token": csrf} if csrf else {}


@pytest.mark.asyncio
async def test_phi_encrypted_at_rest_and_random_iv(
    client: AsyncClient,
    test_admin: User,
    db_session: AsyncSession,
):
    # Random IV produces different ciphertext each time
    c1 = encrypt_field_versioned("sensitive-note")
    c2 = encrypt_field_versioned("sensitive-note")
    assert c1.startswith(ENC_PREFIX) and c2.startswith(ENC_PREFIX)
    assert c1 != c2

    practice = (await db_session.execute(select(Practice))).scalars().first()
    if not practice:
        practice = Practice(name="Sec Clinic", practice_code="SEC-01", is_active=True)
        db_session.add(practice)
        await db_session.commit()
        await db_session.refresh(practice)

    headers = await _login(client, test_admin.email, "AdminPass123!")
    raw_phone = "555-888-9999"
    pat_res = await client.post(
        "/api/v1/patients",
        headers=headers,
        json={
            "practice_id": str(practice.id),
            "full_name": "Cipher Patient",
            "phone_number": raw_phone,
            "account_number": "ACC-SEC-77",
        },
    )
    assert pat_res.status_code == 201
    pat_id = pat_res.json()["id"]

    # Raw DB must store ciphertext for phone_number and a blind index
    row = (
        await db_session.execute(
            text("SELECT phone_number, phone_number_bindex, phone_number_last4 FROM patients WHERE id = :id"),
            {"id": pat_id.replace("-", "") if len(pat_id) == 36 else pat_id},
        )
    ).first()
    if row is None:
        row = (
            await db_session.execute(
                text("SELECT phone_number, phone_number_bindex, phone_number_last4 FROM patients WHERE id = :id"),
                {"id": pat_id},
            )
        ).first()
    assert row is not None
    stored_phone, phone_bindex, phone_last4 = row
    assert stored_phone.startswith(ENC_PREFIX)
    assert "888" not in stored_phone
    assert phone_bindex and len(phone_bindex) == 64
    assert phone_last4 == "9999"

    # Lookup via blind index still finds the patient
    lookup = await client.get(f"/api/v1/patients/lookup?phone_number={raw_phone}")
    assert lookup.status_code == 200
    assert any(p["id"] == pat_id for p in lookup.json())

    # Record interaction and verify raw DB notes are encrypted
    note_text = "Confidential callback regarding billing appeal"
    int_res = await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={
            "patient_id": pat_id,
            "practice_id": str(practice.id),
            "call_direction": "Outgoing",
            "call_source": "Outreach",
            "call_outcome": "Others",
            "notes": note_text,
        },
    )
    assert int_res.status_code == 201
    assert int_res.json()["notes"] == note_text  # transparently decrypted via API
    int_id = int_res.json()["id"]

    i_row = (
        await db_session.execute(
            text("SELECT notes FROM patient_interactions WHERE id = :id"),
            {"id": int_id.replace("-", "") if len(int_id) == 36 else int_id},
        )
    ).first()
    if i_row is None:
        i_row = (
            await db_session.execute(
                text("SELECT notes FROM patient_interactions WHERE id = :id"),
                {"id": int_id},
            )
        ).first()
    assert i_row is not None
    assert i_row[0].startswith(ENC_PREFIX)
    assert "Confidential callback" not in i_row[0]

    # Audit log for PATIENT_CREATED and PATIENT_INTERACTION_RECORDED must NOT contain raw PHI
    created_audit = (
        await db_session.execute(select(AuditLog).where(AuditLog.action == "PATIENT_CREATED", AuditLog.entity_id == pat_id))
    ).scalars().first()
    assert created_audit is not None
    assert "Cipher Patient" not in json.dumps(created_audit.new_values or {})
    assert "888" not in json.dumps(created_audit.new_values or {})

    int_audit = (
        await db_session.execute(select(AuditLog).where(AuditLog.action == "PATIENT_INTERACTION_RECORDED", AuditLog.entity_id == int_id))
    ).scalars().first()
    assert int_audit is not None
    assert "Cipher Patient" not in json.dumps(int_audit.new_values or {})
    assert "Confidential" not in json.dumps(int_audit.new_values or {})

    # Individual patient read logs PATIENT_VIEWED
    view_res = await client.get(f"/api/v1/patients/{pat_id}")
    assert view_res.status_code == 200
    view_audit = (
        await db_session.execute(select(AuditLog).where(AuditLog.action == "PATIENT_VIEWED", AuditLog.entity_id == pat_id))
    ).scalars().first()
    assert view_audit is not None


@pytest.mark.asyncio
async def test_security_headers_failed_login_audit_and_encrypted_backup(
    client: AsyncClient,
    test_admin: User,
    db_session: AsyncSession,
):
    # Failed login logs USER_LOGIN_FAILED
    bad = await client.post("/api/v1/auth/login", json={"email": test_admin.email, "password": "WrongPassword!"})
    assert bad.status_code == 401
    assert bad.headers.get("X-Frame-Options") == "DENY"
    assert bad.headers.get("X-Content-Type-Options") == "nosniff"
    assert bad.headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"
    assert "no-store" in (bad.headers.get("Cache-Control") or "")
    assert "Content-Security-Policy" in bad.headers

    fail_audit = (
        await db_session.execute(select(AuditLog).where(AuditLog.action == "USER_LOGIN_FAILED"))
    ).scalars().first()
    assert fail_audit is not None

    # Encrypted backup download round-trips through decrypt_bytes() without exposing cipher tags in headers
    await _login(client, test_admin.email, "AdminPass123!")
    dl = await client.get("/api/v1/admin/backup/download")
    assert dl.status_code == 200
    assert "x-backup-encrypted" not in {k.lower() for k in dl.headers.keys()}
    assert "x-response-time-ms" not in {k.lower() for k in dl.headers.keys()}
    assert dl.content.startswith(BACKUP_MAGIC)
    assert dl.headers.get("Content-Disposition", "").endswith('.enc"')
    decrypted = decrypt_bytes(dl.content)
    assert len(decrypted) > 0


@pytest.mark.asyncio
async def test_audit_hardening_regressions(
    client: AsyncClient,
    test_admin: User,
    test_employee: User,
    db_session: AsyncSession,
):
    from unittest.mock import MagicMock
    from app.api.deps import get_client_ip
    from app.core.security import sanitize_for_spreadsheet
    from app.models.follow_up import FollowUpTask
    from app.models.interaction import PatientInteraction
    from app.models.patient import Patient
    from datetime import date
    import uuid

    # 1. Formula injection guard catches leading whitespace and newlines
    assert sanitize_for_spreadsheet(" =SUM(A1:A2)").startswith("'")
    assert sanitize_for_spreadsheet("\n=CMD()").startswith("'")
    assert sanitize_for_spreadsheet("normal text") == "normal text"

    # 2. Untrusted peer cannot spoof X-Forwarded-For
    fake_req = MagicMock()
    fake_req.client.host = "203.0.113.50"
    fake_req.headers = {"X-Forwarded-For": "10.0.0.1"}
    assert get_client_ip(fake_req) == "203.0.113.50"

    # 3. Deactivated user with wrong password returns 401 (no account status enumeration)
    test_employee.is_active = False
    await db_session.commit()
    enum_res = await client.post(
        "/api/v1/auth/login",
        json={"email": test_employee.email, "password": "WrongPassword123!"},
    )
    assert enum_res.status_code == 401
    test_employee.is_active = True
    await db_session.commit()

    # 4. must_change_password enforced server-side
    test_employee.must_change_password = True
    await db_session.commit()
    emp_headers = await _login(client, test_employee.email, "EmpPass12345!")
    blocked_res = await client.get("/api/v1/patients", headers=emp_headers)
    assert blocked_res.status_code == 403
    me_res = await client.get("/api/v1/auth/me", headers=emp_headers)
    assert me_res.status_code == 200
    assert me_res.json()["must_change_password"] is True
    test_employee.must_change_password = False
    await db_session.commit()

    # 5. logo_url rejects SVG data URIs, javascript:, and external URLs
    adm_headers = await _login(client, test_admin.email, "AdminPass123!")
    for bad_logo in (
        "javascript:alert(1)",
        "https://evil.example/tracker.png",
        "data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+",
        "//evil.example/logo.png",
    ):
        r = await client.patch("/api/v1/organization", headers=adm_headers, json={"logo_url": bad_logo})
        assert r.status_code == 422, f"Expected 422 for {bad_logo}, got {r.status_code}"

    ok_logo = await client.patch(
        "/api/v1/organization",
        headers=adm_headers,
        json={"logo_url": "data:image/png;base64,iVBORw0KGgo="},
    )
    assert ok_logo.status_code == 200

    # 6. Cross-patient originating_follow_up_id is rejected
    practice = (await db_session.execute(select(Practice))).scalars().first()
    if not practice:
        practice = Practice(name="Hard Clinic", practice_code="HRD-01", is_active=True)
        db_session.add(practice)
        await db_session.commit()
        await db_session.refresh(practice)

    p1 = (await client.post("/api/v1/patients", headers=adm_headers, json={"practice_id": str(practice.id), "full_name": "Pat One", "phone_number": "555-111-2222"})).json()
    p2 = (await client.post("/api/v1/patients", headers=adm_headers, json={"practice_id": str(practice.id), "full_name": "Pat Two", "phone_number": "555-333-4444"})).json()
    i1 = (await client.post("/api/v1/interactions", headers=adm_headers, json={"patient_id": p1["id"], "practice_id": str(practice.id), "call_direction": "Outgoing", "call_source": "Outreach", "call_outcome": "Call Back", "callback_date": str(date.today()), "notes": "cb"})).json()
    task_p1 = (await db_session.execute(select(FollowUpTask).where(FollowUpTask.source_interaction_id == uuid.UUID(i1["id"])))).scalar_one()

    cross = await client.post(
        "/api/v1/interactions",
        headers=adm_headers,
        json={
            "patient_id": p2["id"],
            "practice_id": str(practice.id),
            "call_direction": "Outgoing",
            "call_source": "Outreach",
            "call_outcome": "Others",
            "notes": "trying cross-patient task",
            "originating_follow_up_id": str(task_p1.id),
        },
    )
    assert cross.status_code == 400

    # 7. Chart history fetch records PATIENT_VIEWED
    hist = await client.get(f"/api/v1/interactions/patient/{p1['id']}", headers=adm_headers)
    assert hist.status_code == 200
    pv = (await db_session.execute(select(AuditLog).where(AuditLog.action == "PATIENT_VIEWED", AuditLog.entity_id == p1["id"]))).scalars().first()
    assert pv is not None

    # 8. Audit log CSV export records AUDIT_LOG_EXPORTED
    exp = await client.get("/api/v1/audit/logs/export/csv", headers=adm_headers)
    assert exp.status_code == 200
    ae = (await db_session.execute(select(AuditLog).where(AuditLog.action == "AUDIT_LOG_EXPORTED"))).scalars().first()
    assert ae is not None
