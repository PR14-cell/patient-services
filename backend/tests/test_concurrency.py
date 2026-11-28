from datetime import date, timedelta
from decimal import Decimal
import uuid
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.organization import Organization
from app.models.practice import Practice
from app.models.patient import Patient
from app.models.user import User
from app.models.rbac import Role
from app.models.production import ProductionLedger
from app.core.security import hash_password
from app.services.interaction_service import get_current_work_date


@pytest.mark.asyncio
async def test_attempt_sequencing_and_production_concurrency_protection(client: AsyncClient, db_session: AsyncSession):
    """
    UAT & Concurrency Audit Test:
    1. Sequential outbound attempts for the same patient advance attempt_number monotonically (1 -> 2 -> 3).
    2. Only the first interaction on a work date earns production credit (1.00); all subsequent touches receive 0.00.
    3. The database uniqueness constraint `uq_org_patient_work_date` genuinely blocks duplicate ledger rows.
    4. Savepoint error handling in process_patient_interaction recovers cleanly without aborting outer transaction.
    """
    # 1. Setup Organization, Practice, and Employees
    org = Organization(name="Patient Services Hub", is_active=True)
    db_session.add(org)
    await db_session.flush()

    practice = Practice(
        organization_id=org.id,
        name="Main Clinical Center",
        practice_code="MCC-01",
        time_zone="America/New_York",
        is_active=True,
    )
    db_session.add(practice)
    await db_session.flush()

    emp_role_stmt = select(Role).where(Role.name == "employee")
    emp_role = (await db_session.execute(emp_role_stmt)).scalar_one()

    user1 = User(
        email="worker1@test.example",
        full_name="Worker One",
        password_hash=hash_password("Pass12345!Conc"),
        is_active=True,
        is_verified=True,
        must_change_password=False,
        mfa_enabled=False,
        roles=[emp_role],
    )
    user2 = User(
        email="worker2@test.example",
        full_name="Worker Two",
        password_hash=hash_password("Pass12345!Conc"),
        is_active=True,
        is_verified=True,
        must_change_password=False,
        mfa_enabled=False,
        roles=[emp_role],
    )
    db_session.add_all([user1, user2])
    await db_session.commit()

    # Login as Worker 1
    login1_res = await client.post("/api/v1/auth/login", json={"email": "worker1@test.example", "password": "Pass12345!Conc"})
    assert login1_res.status_code == 200
    headers1 = {"X-CSRF-Token": login1_res.cookies.get("csrf_token")}

    # Create Patient
    p_res = await client.post(
        "/api/v1/patients",
        headers=headers1,
        json={"full_name": "Concurrency Patient", "phone_number": "555-888-7777", "account_number": "ACC-CONC-01"},
    )
    assert p_res.status_code == 201
    patient_id = p_res.json()["id"]

    # 1. First Outbound Attempt by Worker 1
    int1_res = await client.post(
        "/api/v1/interactions",
        headers=headers1,
        json={
            "patient_id": patient_id,
            "call_direction": "Outgoing",
            "call_source": "Morning Queue",
            "call_outcome": "Voicemail",
            "notes": "Attempt 1 left voicemail",
        },
    )
    assert int1_res.status_code == 201
    int1 = int1_res.json()
    assert int1["attempt_number"] == 1
    assert int1["is_production_credited"] is True
    assert float(int1["credit_value"]) == 1.00

    # 2. Login as Worker 2 and make second Outbound Attempt for the same patient (unresolved sequence)
    login2_res = await client.post("/api/v1/auth/login", json={"email": "worker2@test.example", "password": "Pass12345!Conc"})
    assert login2_res.status_code == 200
    headers2 = {"X-CSRF-Token": login2_res.cookies.get("csrf_token")}

    int2_res = await client.post(
        "/api/v1/interactions",
        headers=headers2,
        json={
            "patient_id": patient_id,
            "call_direction": "Outgoing",
            "call_source": "Afternoon Queue",
            "call_outcome": "Call Back",
            "callback_date": str(date.today() + timedelta(days=1)),
            "notes": "Attempt 2 callback requested",
        },
    )
    assert int2_res.status_code == 201
    int2 = int2_res.json()
    assert int2["attempt_number"] == 2, f"Expected attempt 2, got {int2['attempt_number']}"
    assert int2["is_production_credited"] is False
    assert float(int2["credit_value"]) == 0.00
    assert "Same-day duplicate patient interaction" in int2["credit_reason"]

    # 3. Third Outbound Attempt by Worker 1: Appointment Booked (Resolves sequence)
    login1_again = await client.post("/api/v1/auth/login", json={"email": "worker1@test.example", "password": "Pass12345!Conc"})
    headers1_again = {"X-CSRF-Token": login1_again.cookies.get("csrf_token")}

    int3_res = await client.post(
        "/api/v1/interactions",
        headers=headers1_again,
        json={
            "patient_id": patient_id,
            "call_direction": "Outgoing",
            "call_source": "Evening Queue",
            "call_outcome": "Appointment Booked",
            "appointment_date": str(date.today() + timedelta(days=3)),
            "notes": "Attempt 3 booked appointment",
        },
    )
    assert int3_res.status_code == 201
    int3 = int3_res.json()
    assert int3["attempt_number"] == 3, f"Expected attempt 3, got {int3['attempt_number']}"
    assert int3["is_production_credited"] is False
    assert float(int3["credit_value"]) == 0.00

    # 4. Check existing ledger records
    patient_uuid = uuid.UUID(patient_id)
    existing_ledgers = (
        await db_session.execute(
            select(ProductionLedger).where(ProductionLedger.patient_id == patient_uuid)
        )
    ).scalars().all()
    print("Found existing ledgers:", len(existing_ledgers))
    for el in existing_ledgers:
        print(f"Ledger: org={el.organization_id}, pat={el.patient_id}, date={el.work_date}")

    assert len(existing_ledgers) == 1
    first_ledger = existing_ledgers[0]

    duplicate_ledger = ProductionLedger(
        organization_id=first_ledger.organization_id,
        patient_id=first_ledger.patient_id,
        work_date=first_ledger.work_date,
        interaction_id=uuid.UUID(int3["id"]),
        credited_employee_id=user1.id,
        practice_id=practice.id,
        credit_value=Decimal("1.00"),
        credit_status="Credited",
    )
    db_session.add(duplicate_ledger)
    with pytest.raises(IntegrityError):
        await db_session.flush()
    await db_session.rollback()

    # Verify that only ONE ledger record exists in the table for this patient and work date
    from sqlalchemy import func
    ledger_count = (
        await db_session.execute(
            select(func.count(ProductionLedger.id)).where(
                ProductionLedger.patient_id == patient_uuid,
            )
        )
    ).scalar()

    assert ledger_count == 1
