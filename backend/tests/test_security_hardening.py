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
