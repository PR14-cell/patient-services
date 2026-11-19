from datetime import date, timedelta
import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.patient import Patient
from app.models.user import User


@pytest.mark.asyncio
async def test_production_deduplication_and_metrics(
    client: AsyncClient,
    test_employee: User,
    test_employee_two: User,
    db_session: AsyncSession,
):
    # Log in Employee 1
    login1 = await client.post("/api/v1/auth/login", json={"email": "emp@test.example", "password": "EmpPass12345!"})
    csrf1 = login1.cookies.get("csrf_token")
    headers1 = {"X-CSRF-Token": csrf1}

    # Create Patient John Smith
    p_res = await client.post(
        "/api/v1/patients",
        headers=headers1,
        json={"full_name": "John Smith", "phone_number": "555-777-8888", "account_number": "ACC-JS-01"},
    )
    patient_id = p_res.json()["id"]

    # Test 13: First interaction today for John Smith by Employee 1 gets credit = 1.00
    int1 = (
        await client.post(
            "/api/v1/interactions",
            headers=headers1,
            json={
                "patient_id": patient_id,
                "call_direction": "Outgoing",
                "call_source": "Morning Queue",
                "call_outcome": "Voicemail",
                "follow_up_date": str(date.today()),
                "notes": "Left morning voicemail",
            },
        )
    ).json()
    assert int1["is_production_credited"] is True
    assert float(int1["credit_value"]) == 1.00

    # Test 14: Second interaction today for John Smith by Employee 1 gets credit = 0.00
    int2 = (
        await client.post(
            "/api/v1/interactions",
            headers=headers1,
            json={
                "patient_id": patient_id,
                "call_direction": "Incoming",
                "call_outcome": "Call Back",
                "callback_date": str(date.today() + timedelta(days=1)),
                "notes": "Patient called back asking for details",
            },
        )
    ).json()
    assert int2["is_production_credited"] is False
    assert float(int2["credit_value"]) == 0.00
    assert "Same-day duplicate patient interaction" in int2["credit_reason"]

    # Test 15: Cross-Employee Same-Day Deduplication
    # Employee 2 logs in and touches John Smith on the same day
    login2 = await client.post("/api/v1/auth/login", json={"email": "emp2@test.example", "password": "EmpPass12345!"})
    csrf2 = login2.cookies.get("csrf_token")
    headers2 = {"X-CSRF-Token": csrf2}

    int3 = (
        await client.post(
            "/api/v1/interactions",
            headers=headers2,
            json={
                "patient_id": patient_id,
                "call_direction": "Outgoing",
                "call_source": "Afternoon Review",
                "call_outcome": "Confirmed",
                "notes": "Confirmed patient info",
            },
        )
    ).json()
    assert int3["is_production_credited"] is False
    assert float(int3["credit_value"]) == 0.00
    assert "Same-day duplicate patient interaction" in int3["credit_reason"]

    # Test 19: Dashboard Disaggregation
    # Re-login Employee 1
    login1_again = await client.post("/api/v1/auth/login", json={"email": "emp@test.example", "password": "EmpPass12345!"})
    headers1_again = {"X-CSRF-Token": login1_again.cookies.get("csrf_token")}

    # Create another patient and record 1 interaction with Employee 1
    p2_res = await client.post(
        "/api/v1/patients",
        headers=headers1_again,
        json={"full_name": "Sarah Connor", "phone_number": "555-999-0000", "account_number": "ACC-SC-02"},
    )
    assert p2_res.status_code == 201
    p2 = p2_res.json()

    await client.post(
        "/api/v1/interactions",
        headers=headers1_again,
        json={
            "patient_id": p2["id"],
            "call_direction": "Outgoing",
            "call_source": "Lead Outreach",
            "call_outcome": "Appointment Booked",
            "appointment_date": str(date.today() + timedelta(days=3)),
            "notes": "Booked consult",
        },
    )

    metrics = (await client.get("/api/v1/production/employee/today")).json()
    # Employee 1 recorded: 2 touches on John Smith + 1 touch on Sarah Connor = 3 total interactions
    # Unique patients worked = 2 (John Smith, Sarah Connor)
    # Production credits earned = 2 (1 for John Smith, 1 for Sarah Connor)
    # Non-creditable additional interactions = 1 (second touch on John Smith)
    assert metrics["total_interactions"] == 3
    assert metrics["unique_patients_worked"] == 2
    assert metrics["patient_level_production_credits"] == 2
    assert metrics["non_creditable_additional_interactions"] == 1

    # Test 20: Historical Immutability
    # Verify that all 3 interactions for John Smith remain present in chronological order
    history = (await client.get(f"/api/v1/interactions/patient/{patient_id}")).json()
    assert len(history) == 3
    # Check that previous notes were not overwritten
    notes_set = {h["notes"] for h in history}
    assert "Left morning voicemail" in notes_set
    assert "Patient called back asking for details" in notes_set
    assert "Confirmed patient info" in notes_set
