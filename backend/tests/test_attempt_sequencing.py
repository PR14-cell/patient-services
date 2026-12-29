from datetime import date, timedelta
import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.patient import Patient
from app.models.user import User


@pytest.mark.asyncio
async def test_attempt_sequencing_and_conditional_outcomes(client: AsyncClient, test_employee: User, db_session: AsyncSession):
    login_res = await client.post("/api/v1/auth/login", json={"email": "emp@test.example", "password": "EmpPass12345!"})
    csrf_token = login_res.cookies.get("csrf_token")
    headers = {"X-CSRF-Token": csrf_token}

    # Create patient
    p_res = await client.post(
        "/api/v1/patients",
        headers=headers,
        json={"full_name": "Charlie Davis", "phone_number": "555-444-1111", "account_number": "ACC-5544"},
    )
    patient_id = p_res.json()["id"]

    # Test 6: Outgoing call without source fails validation
    fail_res = await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={
            "patient_id": patient_id,
            "call_direction": "Outgoing",
            "call_source": None,
            "call_outcome": "Voicemail",
            "notes": "Attempt without source",
        },
    )
    assert fail_res.status_code == 422

    # Test 7: Outgoing attempt 1
    int1_res = await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={
            "patient_id": patient_id,
            "call_direction": "Outgoing",
            "call_source": "Clinic Referral",
            "call_outcome": "Voicemail",
            "follow_up_date": str(date.today() + timedelta(days=1)),
            "notes": "Left voicemail",
        },
    )
    assert int1_res.status_code == 201
    int1 = int1_res.json()
    assert int1["attempt_number"] == 1
    assert int1["is_production_credited"] is True

    # Test 8: Incoming call does NOT increment outbound attempt
    inbound_res = await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={
            "patient_id": patient_id,
            "call_direction": "Incoming",
            "call_outcome": "Call Back",
            "callback_date": str(date.today() + timedelta(days=2)),
            "notes": "Patient called back asking for schedule",
        },
    )
    assert inbound_res.status_code == 201
    inbound = inbound_res.json()
    assert inbound["attempt_number"] == 1  # Inbound does not increment sequence

    # Next outgoing call should be Attempt 2
    int2_res = await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={
            "patient_id": patient_id,
            "call_direction": "Outgoing",
            "call_source": "Follow-up Queue",
            "call_outcome": "Voicemail",
            "follow_up_date": str(date.today() + timedelta(days=1)),
            "notes": "Second outbound attempt",
        },
    )
    assert int2_res.status_code == 201
    int2 = int2_res.json()
    assert int2["attempt_number"] == 2

    # Test 10: Callback requires date
    bad_cb = await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={
            "patient_id": patient_id,
            "call_direction": "Outgoing",
            "call_source": "Follow-up Queue",
            "call_outcome": "Call Back",
            "callback_date": None,
            "notes": "Missing callback date",
        },
    )
    assert bad_cb.status_code == 422

    # Test 11: Appointment booked requires date and books appointment
    appt_date = str(date.today() + timedelta(days=7))
    appt_res = await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={
            "patient_id": patient_id,
            "call_direction": "Outgoing",
            "call_source": "Follow-up Queue",
            "call_outcome": "Appointment Booked",
            "appointment_date": appt_date,
            "appointment_time": "10:30 AM",
            "notes": "Booked consult for next week",
        },
    )
    assert appt_res.status_code == 201
    assert appt_res.json()["attempt_number"] == 3

    # Verify appointment appears in appointments endpoint
    appts = (await client.get(f"/api/v1/appointments/patient/{patient_id}")).json()
    assert len(appts) >= 1
    assert appts[0]["appointment_date"] == appt_date
    assert appts[0]["appointment_status"] == "Pending Confirmation"
