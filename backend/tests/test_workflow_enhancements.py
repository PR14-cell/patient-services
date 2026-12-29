from datetime import timedelta
import io
import uuid
import openpyxl
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.appointment import Appointment
from app.models.patient import Patient
from app.models.practice import Practice
from app.models.user import User
from app.services.interaction_service import get_current_work_date


async def _login_headers(client: AsyncClient, email: str, password: str) -> dict[str, str]:
    res = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert res.status_code == 200, res.text
    return {"X-CSRF-Token": res.cookies.get("csrf_token") or ""}


@pytest.mark.asyncio
async def test_insurance_name_replaces_address_and_preserves_practice_address(
    client: AsyncClient,
    test_admin: User,
    db_session: AsyncSession,
):
    practice = (await db_session.execute(select(Practice).limit(1))).scalar_one()
    practice.address = "500 Medical Plaza"
    await db_session.commit()

    headers = await _login_headers(client, "admin@test.example", "AdminPass123!")

    # Create patient with insurance_name (any legacy address field is ignored)
    res = await client.post(
        "/api/v1/patients",
        headers=headers,
        json={
            "practice_id": str(practice.id),
            "full_name": "Insurance Test Patient",
            "phone_number": "(555) 401-2233",
            "account_number": "INS-9001",
            "email": "ins@example.com",
            "insurance_name": "Blue Cross Blue Shield",
            "address": "999 Legacy St",
        },
    )
    assert res.status_code == 201, res.text
    pat = res.json()
    assert pat["insurance_name"] == "Blue Cross Blue Shield"
    assert "address" not in pat
    assert "city" not in pat
    assert "state" not in pat
    assert "zip_code" not in pat

    # Verify DB did not copy legacy address or overwrite insurance_name
    db_pat = (await db_session.execute(select(Patient).where(Patient.id == uuid.UUID(pat["id"])))).scalar_one()
    assert db_pat.insurance_name == "Blue Cross Blue Shield"
    assert db_pat.address is None

    # Search by insurance name
    search_res = await client.get("/api/v1/patients?q=Blue Cross")
    assert search_res.status_code == 200
    assert any(p["id"] == pat["id"] for p in search_res.json())

    # Update insurance_name
    upd_res = await client.patch(
        f"/api/v1/patients/{pat['id']}",
        headers=headers,
        json={"insurance_name": "Medicare"},
    )
    assert upd_res.status_code == 200
    assert upd_res.json()["insurance_name"] == "Medicare"

    # Lookup returns insurance_name and no address
    lookup_res = await client.get("/api/v1/patients/lookup?q=INS-9001")
    assert lookup_res.status_code == 200
    assert lookup_res.json()[0]["insurance_name"] == "Medicare"
    assert "address" not in lookup_res.json()[0]

    # Practice address stays untouched
    prac_res = await client.get("/api/v1/practices")
    assert prac_res.status_code == 200
    matched_prac = [pr for pr in prac_res.json() if pr["id"] == str(practice.id)][0]
    assert matched_prac["address"] == "500 Medical Plaza"


@pytest.mark.asyncio
async def test_clickable_outcome_counters_match_database_records_and_exports(
    client: AsyncClient,
    test_admin: User,
    db_session: AsyncSession,
):
    practice = (await db_session.execute(select(Practice).limit(1))).scalar_one()
    today = get_current_work_date()
    headers = await _login_headers(client, "admin@test.example", "AdminPass123!")

    p1 = (
        await client.post(
            "/api/v1/patients",
            headers=headers,
            json={
                "practice_id": str(practice.id),
                "full_name": "Alice Outcome",
                "phone_number": "5552220001",
                "account_number": "OUT-001",
                "insurance_name": "Aetna",
            },
        )
    ).json()
    p2 = (
        await client.post(
            "/api/v1/patients",
            headers=headers,
            json={
                "practice_id": str(practice.id),
                "full_name": "Bob Outcome",
                "phone_number": "5552220002",
                "account_number": "OUT-002",
                "insurance_name": "Cigna",
            },
        )
    ).json()

    await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={
            "patient_id": p1["id"],
            "call_direction": "Incoming",
            "call_outcome": "Confirmed",
            "notes": "Alice confirmed appointment",
        },
    )
    await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={
            "patient_id": p2["id"],
            "call_direction": "Outgoing",
            "call_source": "Outreach",
            "call_outcome": "Voicemail",
            "notes": "Left voicemail for Bob",
        },
    )
    await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={
            "patient_id": p2["id"],
            "call_direction": "Outgoing",
            "call_source": "Queue",
            "call_outcome": "Appointment Booked",
            "appointment_date": str(today + timedelta(days=3)),
            "appointment_time": "10:30",
            "notes": "Booked follow-up visit",
        },
    )

    metrics = (
        await client.get(f"/api/v1/production/management/metrics?start_date={today}&end_date={today}")
    ).json()["summary"]

    # Confirmed matches dashboard count
    conf = (
        await client.get(f"/api/v1/interactions/by-outcome?outcome=Confirmed&start_date={today}&end_date={today}")
    ).json()
    assert conf["total"] == metrics["appointments_confirmed"] == 1
    assert conf["items"][0]["patient_name"] == "Alice Outcome"
    assert conf["items"][0]["insurance_name"] == "Aetna"
    assert conf["items"][0]["call_direction"] == "Incoming"

    # Incoming / Outgoing directions
    inc = (
        await client.get(f"/api/v1/interactions/by-outcome?call_direction=Incoming&start_date={today}&end_date={today}")
    ).json()
    out = (
        await client.get(f"/api/v1/interactions/by-outcome?call_direction=Outgoing&start_date={today}&end_date={today}")
    ).json()
    assert inc["total"] == metrics["incoming_calls"] == 1
    assert out["total"] == metrics["outgoing_calls"] == 2

    # Booked alias + search by account #
    booked = (
        await client.get(
            f"/api/v1/interactions/by-outcome?outcome=Booked&q=OUT-002&start_date={today}&end_date={today}"
        )
    ).json()
    assert booked["total"] == metrics["appointments_booked"] == 1
    assert booked["items"][0]["current_status"] == "Pending Confirmation"
    assert booked["items"][0]["insurance_name"] == "Cigna"

    # Reports exports include Insurance Name and omit Address
    xlsx_res = await client.get(f"/api/v1/reports/export/interactions?start_date={today}&end_date={today}")
    assert xlsx_res.status_code == 200
    wb = openpyxl.load_workbook(io.BytesIO(xlsx_res.content))
    headers_row = [c.value for c in wb.active[1]]
    assert "Insurance Name" in headers_row
    assert "Address" not in headers_row

    csv_res = await client.get(f"/api/v1/reports/export/interactions/csv?start_date={today}&end_date={today}")
    assert csv_res.status_code == 200
    csv_header = csv_res.text.splitlines()[0]
    assert "Insurance Name" in csv_header
    assert "Address" not in csv_header

    prod_csv = await client.get(f"/api/v1/reports/export/daily-production/csv?start_date={today}&end_date={today}")
    assert prod_csv.status_code == 200
    assert "Insurance Name" in prod_csv.text.splitlines()[0]


@pytest.mark.asyncio
async def test_appointment_lifecycle_reschedule_awaiting_outcome_dedupe_and_rbac(
    client: AsyncClient,
    test_admin: User,
    test_employee: User,
    db_session: AsyncSession,
):
    practice = (await db_session.execute(select(Practice).limit(1))).scalar_one()
    today = get_current_work_date()

    emp_headers = await _login_headers(client, "emp@test.example", "EmpPass12345!")

    pat = (
        await client.post(
            "/api/v1/patients",
            headers=emp_headers,
            json={
                "practice_id": str(practice.id),
                "full_name": "Appt Workflow Patient",
                "phone_number": "5553339999",
                "insurance_name": "Humana",
            },
        )
    ).json()

    # 1. Employee books appointment -> Pending Confirmation automatically
    appt_date = today + timedelta(days=2)
    b1 = await client.post(
        "/api/v1/interactions",
        headers=emp_headers,
        json={
            "patient_id": pat["id"],
            "call_direction": "Outgoing",
            "call_source": "Outreach",
            "call_outcome": "Appointment Booked",
            "appointment_date": str(appt_date),
            "appointment_time": "09:00",
            "notes": "Initial booking",
        },
    )
    assert b1.status_code == 201, b1.text
    appt_id = b1.json()["appointment_id"]
    assert appt_id is not None

    # Duplicate booking same patient/date/time does not create a second appointment
    await client.post(
        "/api/v1/interactions",
        headers=emp_headers,
        json={
            "patient_id": pat["id"],
            "call_direction": "Incoming",
            "call_outcome": "Appointment Booked",
            "appointment_date": str(appt_date),
            "appointment_time": "09:00",
            "notes": "Duplicate booking log",
        },
    )
    appts_db = (
        await db_session.execute(select(Appointment).where(Appointment.patient_id == uuid.UUID(pat["id"])))
    ).scalars().all()
    assert len(appts_db) == 1

    q1 = (await client.get("/api/v1/appointments/queue?scope=mine")).json()
    assert any(a["id"] == appt_id for a in q1["pending_confirmation"])
    assert any(a["id"] == appt_id for a in q1["upcoming"])
    assert not any(a["id"] == appt_id for a in q1["confirmed"])

    # 2. Employee confirms own appointment
    c_res = await client.patch(
        f"/api/v1/appointments/{appt_id}/status",
        headers=emp_headers,
        json={"status": "Confirmed", "notes": "Patient confirmed via phone"},
    )
    assert c_res.status_code == 200, c_res.text
    assert c_res.json()["appointment_status"] == "Confirmed"

    q2 = (await client.get("/api/v1/appointments/queue?scope=mine")).json()
    assert any(a["id"] == appt_id for a in q2["confirmed"])
    assert not any(a["id"] == appt_id for a in q2["pending_confirmation"])

    # 3. Reschedule preserves original row and creates linked new appointment
    new_date = today + timedelta(days=5)
    r_res = await client.post(
        f"/api/v1/appointments/{appt_id}/reschedule",
        headers=emp_headers,
        json={
            "new_appointment_date": str(new_date),
            "new_appointment_time": "14:15",
            "reason": "Work conflict",
        },
    )
    assert r_res.status_code == 201, r_res.text
    new_appt = r_res.json()
    assert new_appt["id"] != appt_id
    assert new_appt["rescheduled_from_id"] == appt_id
    assert new_appt["rescheduled_from_date"] == str(appt_date)
    assert new_appt["appointment_status"] == "Pending Confirmation"

    # Re-rescheduling old superseded appointment is rejected (409)
    dup_r = await client.post(
        f"/api/v1/appointments/{appt_id}/reschedule",
        headers=emp_headers,
        json={"new_appointment_date": str(today + timedelta(days=7))},
    )
    assert dup_r.status_code == 409

    # History walks full chain
    hist = (await client.get(f"/api/v1/appointments/{new_appt['id']}/history")).json()
    events = {h["event_type"] for h in hist}
    assert {"BOOKED", "CONFIRMED", "RESCHEDULED"}.issubset(events)

    # 4. Past-date appointment stays in Awaiting Outcome (never auto-marked Attended/No-Show)
    past_res = await client.post(
        "/api/v1/interactions",
        headers=emp_headers,
        json={
            "patient_id": pat["id"],
            "call_direction": "Outgoing",
            "call_source": "Outreach",
            "call_outcome": "Appointment Booked",
            "appointment_date": str(today - timedelta(days=2)),
            "appointment_time": "11:00",
            "notes": "Past booking test",
        },
    )
    past_id = past_res.json()["appointment_id"]
    q3 = (await client.get("/api/v1/appointments/queue?scope=mine")).json()
    assert any(a["id"] == past_id for a in q3["awaiting_outcome"])
    assert not any(a["id"] == past_id for a in q3["completed"])
    assert not any(a["id"] == past_id for a in q3["upcoming"])

    # Sidebar counts include awaiting outcome
    counts_res = (await client.get("/api/v1/follow-ups/counts")).json()
    assert counts_res["awaiting_outcome_count"] == 1

    # Mark Attended -> moves to Completed
    att_res = await client.patch(
        f"/api/v1/appointments/{past_id}/status",
        headers=emp_headers,
        json={"status": "Attended"},
    )
    assert att_res.status_code == 200
    assert att_res.json()["appointment_status"] == "Attended"

    # Mark new appointment No-Show -> moves to Completed
    ns_res = await client.patch(
        f"/api/v1/appointments/{new_appt['id']}/status",
        headers=emp_headers,
        json={"status": "No-Show", "notes": "Did not arrive"},
    )
    assert ns_res.status_code == 200

    # Add note
    note_res = await client.post(
        f"/api/v1/appointments/{new_appt['id']}/notes",
        headers=emp_headers,
        json={"note": "Left follow-up voicemail after no-show"},
    )
    assert note_res.status_code == 200

    q4 = (await client.get("/api/v1/appointments/queue?scope=mine")).json()
    completed_ids = {a["id"] for a in q4["completed"]}
    assert {past_id, new_appt["id"]}.issubset(completed_ids)
    assert not any(a["id"] == past_id for a in q4["awaiting_outcome"])

    # 5. RBAC: employee cannot modify another user's (admin's) appointment
    admin_headers = await _login_headers(client, "admin@test.example", "AdminPass123!")
    admin_book = await client.post(
        "/api/v1/interactions",
        headers=admin_headers,
        json={
            "patient_id": pat["id"],
            "call_direction": "Incoming",
            "call_outcome": "Appointment Booked",
            "appointment_date": str(today + timedelta(days=9)),
            "notes": "Admin-owned booking",
        },
    )
    admin_appt_id = admin_book.json()["appointment_id"]

    await _login_headers(client, "emp@test.example", "EmpPass12345!")
    forbidden_res = await client.patch(
        f"/api/v1/appointments/{admin_appt_id}/status",
        headers=emp_headers,
        json={"status": "Cancelled"},
    )
    assert forbidden_res.status_code == 403


@pytest.mark.asyncio
async def test_appointment_integrity_guards_and_reschedule_history_status(
    client: AsyncClient,
    test_admin: User,
    db_session: AsyncSession,
):
    practice = (await db_session.execute(select(Practice).limit(1))).scalar_one()
    today = get_current_work_date()
    headers = await _login_headers(client, "admin@test.example", "AdminPass123!")

    p1 = (
        await client.post(
            "/api/v1/patients",
            headers=headers,
            json={"practice_id": str(practice.id), "full_name": "Guard Pat 1", "phone_number": "5556660001"},
        )
    ).json()
    p2 = (
        await client.post(
            "/api/v1/patients",
            headers=headers,
            json={"practice_id": str(practice.id), "full_name": "Guard Pat 2", "phone_number": "5556660002"},
        )
    ).json()

    # Book two distinct active appointments for p1
    d1 = today + timedelta(days=3)
    d2 = today + timedelta(days=4)
    b1 = (
        await client.post(
            "/api/v1/interactions",
            headers=headers,
            json={
                "patient_id": p1["id"],
                "call_direction": "Incoming",
                "call_outcome": "Appointment Booked",
                "appointment_date": str(d1),
                "appointment_time": "10:00",
                "notes": "Slot 1",
            },
        )
    ).json()
    b2 = (
        await client.post(
            "/api/v1/interactions",
            headers=headers,
            json={
                "patient_id": p1["id"],
                "call_direction": "Incoming",
                "call_outcome": "Appointment Booked",
                "appointment_date": str(d2),
                "appointment_time": "11:00",
                "notes": "Slot 2",
            },
        )
    ).json()
    a1_id = b1["appointment_id"]
    a2_id = b2["appointment_id"]

    # 1. Cross-patient appointment_id is rejected (400)
    cross_res = await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={
            "patient_id": p2["id"],
            "appointment_id": a1_id,
            "call_direction": "Incoming",
            "call_outcome": "Confirmed",
            "notes": "Should fail cross-patient link",
        },
    )
    assert cross_res.status_code == 400

    # 2. Nonexistent appointment_id is rejected (400)
    missing_res = await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={
            "patient_id": p1["id"],
            "appointment_id": str(uuid.uuid4()),
            "call_direction": "Incoming",
            "call_outcome": "Confirmed",
            "notes": "Should fail missing appointment",
        },
    )
    assert missing_res.status_code == 400

    # 3. Rescheduling a2 onto a1's exact active date/time is rejected (409)
    dup_slot = await client.post(
        f"/api/v1/appointments/{a2_id}/reschedule",
        headers=headers,
        json={"new_appointment_date": str(d1), "new_appointment_time": "10:00"},
    )
    assert dup_slot.status_code == 409

    # 4. Confirm a1, then reschedule via interaction outcome='Rescheduled' -> new BOOKED history preserves 'Confirmed'
    await client.patch(f"/api/v1/appointments/{a1_id}/status", headers=headers, json={"status": "Confirmed"})
    rs_int = await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={
            "patient_id": p1["id"],
            "appointment_id": a1_id,
            "call_direction": "Incoming",
            "call_outcome": "Rescheduled",
            "appointment_date": str(today + timedelta(days=8)),
            "appointment_time": "15:00",
            "notes": "Moved via interaction log",
        },
    )
    assert rs_int.status_code == 201, rs_int.text
    new_a_id = rs_int.json()["appointment_id"]
    hist = (await client.get(f"/api/v1/appointments/{new_a_id}/history")).json()
    new_booked = [h for h in hist if h["appointment_id"] == new_a_id and h["event_type"] == "BOOKED"]
    assert len(new_booked) == 1
    assert new_booked[0]["previous_status"] == "Confirmed"
    assert new_booked[0]["new_status"] == "Pending Confirmation"


@pytest.mark.asyncio
async def test_patient_chart_edit_audit_and_unified_history(
    client: AsyncClient,
    test_admin: User,
    db_session: AsyncSession,
):
    from app.models.audit import AuditLog

    practice = (await db_session.execute(select(Practice).limit(1))).scalar_one()
    today = get_current_work_date()
    headers = await _login_headers(client, "admin@test.example", "AdminPass123!")

    created = (
        await client.post(
            "/api/v1/patients",
            headers=headers,
            json={
                "practice_id": str(practice.id),
                "full_name": "Chart History Patient",
                "phone_number": "5553334444",
                "account_number": "CHT-100",
                "email": "chart@example.com",
                "insurance_name": "Aetna",
            },
        )
    )
    assert created.status_code == 201, created.text
    pat = created.json()
    pat_id = pat["id"]

    # Saving unchanged values should NOT create a redundant PATIENT_UPDATED audit log
    unchanged = await client.patch(
        f"/api/v1/patients/{pat_id}",
        headers=headers,
        json={
            "full_name": "Chart History Patient",
            "phone_number": "5553334444",
            "account_number": "CHT-100",
            "email": "chart@example.com",
            "insurance_name": "Aetna",
        },
    )
    assert unchanged.status_code == 200
    logs_after_noop = (
        await db_session.execute(
            select(AuditLog).where(
                AuditLog.entity_type == "Patient",
                AuditLog.entity_id == pat_id,
                AuditLog.action == "PATIENT_UPDATED",
            )
        )
    ).scalars().all()
    assert len(logs_after_noop) == 0

    # Updating PHI + non-PHI fields logs updated_fields and non-PHI before/after WITHOUT raw PHI
    updated = await client.patch(
        f"/api/v1/patients/{pat_id}",
        headers=headers,
        json={
            "full_name": "Chart History Renamed",
            "phone_number": "5553339999",
            "account_number": "CHT-200",
            "email": None,
            "insurance_name": "Medicare",
        },
    )
    assert updated.status_code == 200, updated.text
    upd_json = updated.json()
    assert upd_json["full_name"] == "Chart History Renamed"
    assert upd_json["insurance_name"] == "Medicare"
    assert upd_json["email"] is None

    logs_after_edit = (
        await db_session.execute(
            select(AuditLog).where(
                AuditLog.entity_type == "Patient",
                AuditLog.entity_id == pat_id,
                AuditLog.action == "PATIENT_UPDATED",
            )
        )
    ).scalars().all()
    assert len(logs_after_edit) == 1
    log = logs_after_edit[0]
    assert set(log.new_values["updated_fields"]) == {
        "full_name",
        "phone_number",
        "account_number",
        "email",
        "insurance_name",
    }
    assert log.old_values["insurance_name"] == "Aetna"
    assert log.new_values["insurance_name"] == "Medicare"
    serialized = str(log.old_values) + str(log.new_values)
    assert "Chart History Renamed" not in serialized
    assert "5553339999" not in serialized
    assert "CHT-200" not in serialized
    assert "chart@example.com" not in serialized

    # Book an appointment to verify unified timeline combines chart + appointment events
    appt_int = await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={
            "patient_id": pat_id,
            "call_direction": "Outgoing",
            "call_source": "Queue",
            "call_outcome": "Appointment Booked",
            "appointment_date": str(today + timedelta(days=2)),
            "appointment_time": "11:00",
            "notes": "Booked from chart test",
        },
    )
    assert appt_int.status_code == 201, appt_int.text
    appt_id = appt_int.json()["appointment_id"]
    await client.patch(f"/api/v1/appointments/{appt_id}/status", headers=headers, json={"status": "Confirmed"})

    hist_res = await client.get(f"/api/v1/patients/{pat_id}/history")
    assert hist_res.status_code == 200, hist_res.text
    hist = hist_res.json()
    event_types = {h["event_type"] for h in hist}
    assert "PATIENT_CREATED" in event_types
    assert "PATIENT_UPDATED" in event_types
    assert "BOOKED" in event_types
    assert "CONFIRMED" in event_types

    upd_evt = next(h for h in hist if h["event_type"] == "PATIENT_UPDATED")
    assert upd_evt["category"] == "chart"
    assert "Insurance Name" in upd_evt["summary"]
    assert "Aetna -> Medicare" in (upd_evt["details"] or "")
    assert "Chart History Renamed" not in (upd_evt["summary"] + (upd_evt["details"] or ""))


@pytest.mark.asyncio
async def test_phase2_attempt_increment_credit_reason_reports_preview_csv_preview_and_timeout(
    client: AsyncClient,
    test_admin: User,
    db_session: AsyncSession,
):
    import re

    practice = (await db_session.execute(select(Practice).limit(1))).scalar_one()
    today = get_current_work_date()
    headers = await _login_headers(client, "admin@test.example", "AdminPass123!")

    pat = (
        await client.post(
            "/api/v1/patients",
            headers=headers,
            json={
                "practice_id": str(practice.id),
                "full_name": "Attempt Test Patient",
                "phone_number": "5558881234",
                "account_number": "ATT-999",
                "insurance_name": "Cigna",
            },
        )
    ).json()

    # 1. First same-day Outgoing call with resolving outcome 'Confirmed' -> Attempt #1, Credit 1.00
    i1 = (
        await client.post(
            "/api/v1/interactions",
            headers=headers,
            json={
                "patient_id": pat["id"],
                "call_direction": "Outgoing",
                "call_source": "Phone",
                "call_outcome": "Confirmed",
                "notes": "First call confirmed",
            },
        )
    ).json()
    assert i1["attempt_number"] == 1
    assert i1["is_production_credited"] is True

    # 2. Second same-day Outgoing call -> Attempt #2, Credit 0.00, readable credit_reason (no raw UUID)
    i2 = (
        await client.post(
            "/api/v1/interactions",
            headers=headers,
            json={
                "patient_id": pat["id"],
                "call_direction": "Outgoing",
                "call_source": "Phone",
                "call_outcome": "Voicemail",
                "notes": "Second same-day outreach",
            },
        )
    ).json()
    assert i2["attempt_number"] == 2
    assert i2["is_production_credited"] is False
    assert "credited earlier today" in i2["credit_reason"]
    assert not re.search(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", i2["credit_reason"])

    # 3. Patients list includes Last Touch fields
    plist = (await client.get("/api/v1/patients?q=ATT-999")).json()
    assert len(plist) == 1
    assert plist[0]["last_interaction_outcome"] == "Voicemail"
    assert plist[0]["last_interaction_date"] == str(today)

    # 4. Reports preview matches interaction count & attempt filter
    prev_all = (
        await client.get(f"/api/v1/reports/preview?report_type=interactions&start_date={today}&end_date={today}")
    ).json()
    assert prev_all["total_rows"] >= 2
    assert prev_all["credited_rows"] >= 1
    prev_att2 = (
        await client.get(
            f"/api/v1/reports/preview?report_type=interactions&start_date={today}&end_date={today}&attempt_number=2"
        )
    ).json()
    assert prev_att2["total_rows"] == 1
    assert prev_att2["preview_rows"][0]["attempt_number"] == 2

    # 5. CSV import preview detects existing duplicate phone & account
    csv_prev = (
        await client.post(
            "/api/v1/patients/import/csv/preview",
            headers=headers,
            json={
                "rows": [
                    {"full_name": "Dup Account", "phone_number": "5551112222", "account_number": "ATT-999"},
                    {"full_name": "Dup Phone", "phone_number": "(555) 888-1234", "account_number": "NEW-1"},
                    {"full_name": "Fresh Patient", "phone_number": "5559990001", "account_number": "NEW-2"},
                ]
            },
        )
    ).json()
    assert csv_prev["new_count"] == 1
    assert csv_prev["duplicate_count"] == 2
    assert csv_prev["invalid_count"] == 0

    # 6. Organization inactivity_timeout_minutes persists
    org_upd = await client.patch(
        "/api/v1/organization",
        headers=headers,
        json={"inactivity_timeout_minutes": 20},
    )
    assert org_upd.status_code == 200, org_upd.text
    assert org_upd.json()["inactivity_timeout_minutes"] == 20
    org_get = (await client.get("/api/v1/organization")).json()
    assert org_get["inactivity_timeout_minutes"] == 20


@pytest.mark.asyncio
async def test_saved_user_ui_preferences_per_login_and_rbac_clamp(
    client: AsyncClient,
    test_admin: User,
    test_employee: User,
    db_session: AsyncSession,
):
    practice = (await db_session.execute(select(Practice).limit(1))).scalar_one()

    # Admin saves team queue, practice filter, outcome, and +2 business days voicemail offset
    adm_headers = await _login_headers(client, "admin@test.example", "AdminPass123!")
    d_adm = (await client.get("/api/v1/users/me/preferences")).json()
    assert d_adm["default_queue_scope"] == "mine"
    assert d_adm["default_call_outcome"] == "Voicemail"
    assert d_adm["voicemail_followup_business_days"] == 1

    upd_adm = await client.patch(
        "/api/v1/users/me/preferences",
        headers=adm_headers,
        json={
            "default_queue_scope": "team",
            "default_practice_id": str(practice.id),
            "default_call_outcome": "Confirmed",
            "voicemail_followup_business_days": 2,
            "callback_default_business_days": 3,
        },
    )
    assert upd_adm.status_code == 200, upd_adm.text
    saved_adm = upd_adm.json()
    assert saved_adm["default_queue_scope"] == "team"
    assert saved_adm["default_practice_id"] == str(practice.id)
    assert saved_adm["default_call_outcome"] == "Confirmed"
    assert saved_adm["voicemail_followup_business_days"] == 2
    assert saved_adm["callback_default_business_days"] == 3

    # Validation rejects unsupported outcome and out-of-range days
    bad_out = await client.patch(
        "/api/v1/users/me/preferences",
        headers=adm_headers,
        json={"default_call_outcome": "InvalidOutcome"},
    )
    assert bad_out.status_code == 422
    bad_days = await client.patch(
        "/api/v1/users/me/preferences",
        headers=adm_headers,
        json={"voicemail_followup_business_days": 99},
    )
    assert bad_days.status_code == 422

    # Employee login has isolated defaults and cannot force default_queue_scope='team'
    emp_headers = await _login_headers(client, test_employee.email, "EmpPass12345!")
    emp_get = (await client.get("/api/v1/users/me/preferences")).json()
    assert emp_get["default_queue_scope"] == "mine"
    assert emp_get["default_practice_id"] is None
    assert emp_get["default_call_outcome"] == "Voicemail"

    emp_upd = await client.patch(
        "/api/v1/users/me/preferences",
        headers=emp_headers,
        json={"default_queue_scope": "team", "voicemail_followup_business_days": 4},
    )
    assert emp_upd.status_code == 200
    assert emp_upd.json()["default_queue_scope"] == "mine"
    assert emp_upd.json()["voicemail_followup_business_days"] == 4


@pytest.mark.asyncio
async def test_clickable_kpi_cards_drilldown_parity(
    client: AsyncClient,
    test_admin: User,
    db_session: AsyncSession,
):
    practice = (await db_session.execute(select(Practice).limit(1))).scalar_one()
    today = get_current_work_date()
    headers = await _login_headers(client, "admin@test.example", "AdminPass123!")

    p1 = (
        await client.post(
            "/api/v1/patients",
            headers=headers,
            json={"practice_id": str(practice.id), "full_name": "KPI One", "phone_number": "5556010001"},
        )
    ).json()
    p2 = (
        await client.post(
            "/api/v1/patients",
            headers=headers,
            json={"practice_id": str(practice.id), "full_name": "KPI Two", "phone_number": "5556010002"},
        )
    ).json()

    # 2 touches on p1 (1 credited + 1 additional) + 1 touch on p2 (1 credited) = 3 total, 2 unique, 2 credited, 1 additional
    await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={"patient_id": p1["id"], "call_direction": "Outgoing", "call_source": "Phone", "call_outcome": "Voicemail", "notes": "KPI 1a"},
    )
    await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={"patient_id": p1["id"], "call_direction": "Outgoing", "call_source": "Phone", "call_outcome": "Confirmed", "notes": "KPI 1b"},
    )
    await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={"patient_id": p2["id"], "call_direction": "Incoming", "call_outcome": "Others", "notes": "KPI 2"},
    )

    summary = (
        await client.get(f"/api/v1/production/management/metrics?start_date={today}&end_date={today}")
    ).json()["summary"]

    all_rows = (
        await client.get(f"/api/v1/interactions/by-outcome?start_date={today}&end_date={today}")
    ).json()
    uniq_rows = (
        await client.get(f"/api/v1/interactions/by-outcome?unique_patients=true&start_date={today}&end_date={today}")
    ).json()
    cred_rows = (
        await client.get(f"/api/v1/interactions/by-outcome?credited=true&start_date={today}&end_date={today}")
    ).json()
    add_rows = (
        await client.get(f"/api/v1/interactions/by-outcome?credited=false&start_date={today}&end_date={today}")
    ).json()

    assert all_rows["total"] == summary["total_interactions"] == 3
    assert uniq_rows["total"] == summary["unique_patients_worked"] == 2
    assert cred_rows["total"] == summary["patient_level_production_credits"] == 2
    assert add_rows["total"] == summary["non_creditable_additional_interactions"] == 1
    assert len({r["patient_id"] for r in uniq_rows["items"]}) == 2





