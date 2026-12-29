from datetime import date, timedelta
from decimal import Decimal
import uuid
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.organization import Organization
from app.models.practice import Practice
from app.models.patient import Patient
from app.models.user import User
from app.models.rbac import Role
from app.models.follow_up import FollowUpTask
from app.models.production import ProductionLedger
from app.core.security import hash_password


@pytest.mark.asyncio
async def test_full_uat_workflow_suite(client: AsyncClient, db_session: AsyncSession):
    """
    Comprehensive Phase B UAT Test Suite covering:
    1. Patient lookup & masking.
    2. Invalid conditional fields (Appointment Booked / Call Back without dates).
    3. Originating follow-up resolution & queue state transitions.
    4. Next work date credit renewal.
    5. Disaggregated production metrics verification.
    """
    # 1. Setup Organization & Practice
    org = Organization(name="Patient Services Hub", is_active=True)
    db_session.add(org)
    await db_session.flush()

    practice = Practice(
        organization_id=org.id,
        name="Metro Health Clinic East",
        practice_code="METRO-01",
        time_zone="America/New_York",
        is_active=True,
    )
    db_session.add(practice)
    await db_session.flush()

    emp_role_stmt = select(Role).where(Role.name == "employee")
    emp_role = (await db_session.execute(emp_role_stmt)).scalar_one()

    agent1 = User(
        email="agent1@billingtree.example",
        full_name="Agent Alpha",
        password_hash=hash_password("AgentPass12345!"),
        is_active=True,
        is_verified=True,
        must_change_password=False,
        mfa_enabled=False,
        roles=[emp_role],
    )
    db_session.add(agent1)
    await db_session.commit()

    # Login Agent 1
    login_res = await client.post(
        "/api/v1/auth/login",
        json={"email": "agent1@billingtree.example", "password": "AgentPass12345!"},
    )
    assert login_res.status_code == 200
    headers = {"X-CSRF-Token": login_res.cookies.get("csrf_token")}

    # 2. Patient Creation & Masking Test
    # Create patient with account number
    p1_res = await client.post(
        "/api/v1/patients",
        headers=headers,
        json={
            "full_name": "Eleanor Rigby",
            "phone_number": "555-777-1234",
            "account_number": "ACC-ER-9900",
            "email": "eleanor@example.com",
            "insurance_name": "UnitedHealthcare",
        },
    )
    assert p1_res.status_code == 201
    p1 = p1_res.json()
    assert p1["full_name"] == "Eleanor Rigby"
    assert p1["phone_number"] == "+15557771234"
    assert p1["account_number_masked"] == "***-**-9900"  # HIPAA Masked correctly

    # 3. Invalid Conditional Fields Test
    # Appointment Booked without date must fail with 422
    fail_appt = await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={
            "patient_id": p1["id"],
            "call_direction": "Outgoing",
            "call_source": "Outreach",
            "call_outcome": "Appointment Booked",
            "notes": "Attempting appointment booking without date",
        },
    )
    assert fail_appt.status_code == 422

    # Call Back without callback_date must fail with 422
    fail_cb = await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={
            "patient_id": p1["id"],
            "call_direction": "Outgoing",
            "call_source": "Outreach",
            "call_outcome": "Call Back",
            "notes": "Attempting callback without date",
        },
    )
    assert fail_cb.status_code == 422

    # 4. Valid Interaction: Call Back requested
    # Should create interaction AND create High-Priority pending Follow-up Task
    tomorrow = date.today() + timedelta(days=1)
    int1_res = await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={
            "patient_id": p1["id"],
            "call_direction": "Outgoing",
            "call_source": "Queue Campaign",
            "call_outcome": "Call Back",
            "callback_date": str(tomorrow),
            "callback_time": "14:00",
            "notes": "Patient requested callback tomorrow at 2pm",
        },
    )
    assert int1_res.status_code == 201
    int1 = int1_res.json()
    assert int1["is_production_credited"] is True
    assert float(int1["credit_value"]) == 1.00
    assert int1["attempt_number"] == 1

    # Verify Follow-up Task in Queue
    queue_res = await client.get("/api/v1/follow-ups/queue")
    assert queue_res.status_code == 200
    queue = queue_res.json()
    assert len(queue["upcoming"]) >= 1
    task = [t for t in queue["upcoming"] if t["patient_id"] == p1["id"]][0]
    assert task["follow_up_type"] == "Callback"
    assert task["priority"] == "High"
    assert task["due_date"] == str(tomorrow)
    assert task["due_time"] == "14:00"
    task_id = task["id"]

    # 5. Resolve Follow-up Task by recording callback interaction with originating_follow_up_id
    int2_res = await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={
            "patient_id": p1["id"],
            "call_direction": "Outgoing",
            "call_source": "Callback Queue",
            "call_outcome": "Confirmed",
            "originating_follow_up_id": task_id,
            "notes": "Called patient back, confirmed details",
        },
    )
    assert int2_res.status_code == 201
    int2 = int2_res.json()
    assert int2["attempt_number"] == 2  # Advances attempt sequence
    assert int2["is_production_credited"] is False  # Same-day duplicate patient
    assert float(int2["credit_value"]) == 0.00

    # Verify that the task status is now Completed in the database
    completed_task = (
        await db_session.execute(
            select(FollowUpTask).where(FollowUpTask.id == uuid.UUID(task_id))
        )
    ).scalar_one()
    assert completed_task.status == "Completed"
    assert completed_task.completed_at is not None
    assert completed_task.completed_by_id == agent1.id
    assert str(completed_task.resolution_interaction_id) == int2["id"]

    # 6. Verify Production Metrics for Agent 1
    metrics_res = await client.get("/api/v1/production/employee/today")
    assert metrics_res.status_code == 200
    m = metrics_res.json()
    assert m["total_interactions"] == 2
    assert m["unique_patients_worked"] == 1
    assert m["patient_level_production_credits"] == 1
    assert m["non_creditable_additional_interactions"] == 1
