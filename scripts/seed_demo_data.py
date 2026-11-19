#!/usr/bin/env python3
"""
Seed initial demo accounts and patients for local testing.
"""
import asyncio
import os
import sys
from datetime import date, timedelta
from decimal import Decimal
import uuid

# Ensure backend path is on sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "backend")))

from app.core.security import hash_password, encrypt_field, compute_blind_index
from app.db.base import Base
from app.db.init_db import seed_roles_and_permissions
from app.db.session import AsyncSessionLocal, async_engine
from app.models.organization import Organization
from app.models.practice import Practice
from app.models.team import Team
from app.models.user import User
from app.models.rbac import Role
from app.models.patient import Patient
from app.models.follow_up import FollowUpTask
from app.models.interaction import PatientInteraction
from app.models.production import ProductionTarget, ProductionLedger
from sqlalchemy import select


async def seed():
    print("[*] Initializing tables in database...")
    async with async_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    async with AsyncSessionLocal() as db:
        await seed_roles_and_permissions(db)

        # 1. Fetch Organization & Practice
        org = (await db.execute(select(Organization).limit(1))).scalar_one()
        practice = (await db.execute(select(Practice).limit(1))).scalar_one()

        # 2. Roles
        admin_role = (await db.execute(select(Role).where(Role.name == "admin"))).scalar_one()
        manager_role = (await db.execute(select(Role).where(Role.name == "management"))).scalar_one()
        emp_role = (await db.execute(select(Role).where(Role.name == "employee"))).scalar_one()

        # 3. Create Team
        team_stmt = select(Team).where(Team.name == "Patient Services Team Alpha")
        team = (await db.execute(team_stmt)).scalar_one_or_none()
        if not team:
            team = Team(
                organization_id=org.id,
                name="Patient Services Team Alpha",
                description="Primary patient outreach and interaction handling team",
            )
            db.add(team)
            await db.flush()

        # 4. Create Users
        users_to_create = [
            ("admin@billingtree.com", "System Administrator", "AdminPass12345!", [admin_role], "ADM-001"),
            ("manager@billingtree.com", "Sarah Supervisor", "ManagerPass12345!", [manager_role], "MGR-001"),
            ("employee@billingtree.com", "John Operator", "EmpPass12345!", [emp_role], "EMP-101"),
        ]

        created_users = {}
        for email, full_name, raw_pwd, roles, code in users_to_create:
            stmt = select(User).where(User.email == email)
            existing = (await db.execute(stmt)).scalar_one_or_none()
            if not existing:
                u = User(
                    email=email,
                    full_name=full_name,
                    password_hash=hash_password(raw_pwd),
                    employee_code=code,
                    team_id=team.id,
                    is_active=True,
                    is_verified=True,
                    must_change_password=False,
                    mfa_enabled=False,
                    roles=roles,
                )
                db.add(u)
                await db.flush()
                created_users[email] = u
                print(f"[+] Created user: {email}")
            else:
                created_users[email] = existing

        # 5. Set Daily Production Target for Operator
        op_user = created_users.get("employee@billingtree.com")
        admin_user = created_users.get("admin@billingtree.com")
        if op_user and admin_user:
            t_stmt = select(ProductionTarget).where(ProductionTarget.user_id == op_user.id)
            if not (await db.execute(t_stmt)).scalar_one_or_none():
                target = ProductionTarget(
                    target_type="User",
                    user_id=op_user.id,
                    target_metric="completed_interactions",
                    target_period="Daily",
                    target_value=25,
                    effective_from=date.today(),
                    created_by_id=admin_user.id,
                )
                db.add(target)
                await db.flush()

        # 6. Create Sample Patients
        sample_patients = [
            ("Robert Taylor", "555-111-2222", "ACC-RT-1001", "robert@example.com", "124 Pine St, Springfield"),
            ("Maria Garcia", "555-333-4444", "ACC-MG-1002", "maria@example.com", "789 Oak Ave, Phoenix"),
            ("David Kim", "555-555-6666", None, "david@example.com", "432 Maple Rd, Scottsdale"),
            ("Emily Watson", "555-0199", "ACC-EW-1004", "emily@example.com", "550 Cedar Blvd, Tempe"),
            ("James Watson", "555-0199", "ACC-JW-1005", "james@example.com", "550 Cedar Blvd, Tempe"),
        ]

        patients_created = []
        for name, phone, acc, mail, addr in sample_patients:
            stmt = select(Patient).where(Patient.full_name == name)
            if not (await db.execute(stmt)).scalar_one_or_none():
                pat = Patient(
                    practice_id=practice.id,
                    full_name=name,
                    phone_number=phone,
                    email=mail,
                    address=addr,
                    account_number_encrypted=encrypt_field(acc) if acc else None,
                    account_number_bindex=compute_blind_index(acc) if acc else None,
                    account_number_last4=acc[-4:] if acc else None,
                    is_active=True,
                )
                db.add(pat)
                await db.flush()
                patients_created.append(pat)
                print(f"[+] Created patient: {name}")

        # 7. Create Sample Interactions and Follow-up Queue Tasks
        if patients_created and op_user:
            seq1 = uuid.uuid4()
            seq2 = uuid.uuid4()
            seq3 = uuid.uuid4()

            # Interaction 1: Callback Requested yesterday
            i1 = PatientInteraction(
                organization_id=org.id,
                practice_id=practice.id,
                patient_id=patients_created[0].id,
                employee_id=op_user.id,
                sequence_id=seq1,
                work_date=date.today() - timedelta(days=1),
                call_direction="Outgoing",
                call_source="General Outreach",
                attempt_number=1,
                call_outcome="Call Back Requested",
                notes="Patient requested callback yesterday regarding deductible",
                callback_date=date.today() - timedelta(days=1),
                callback_time="10:00",
                is_production_credited=True,
                credit_value=Decimal("1.00"),
                credit_reason="First interaction of work date",
            )
            # Interaction 2: Voicemail today
            i2 = PatientInteraction(
                organization_id=org.id,
                practice_id=practice.id,
                patient_id=patients_created[1].id,
                employee_id=op_user.id,
                sequence_id=seq2,
                work_date=date.today(),
                call_direction="Outgoing",
                call_source="Queue Callback",
                attempt_number=1,
                call_outcome="Voicemail",
                notes="Left voicemail yesterday, follow up on appointment availability",
                follow_up_date=date.today(),
                is_production_credited=True,
                credit_value=Decimal("1.00"),
                credit_reason="First interaction of work date",
            )
            # Interaction 3: Appointment Booked 2 days ago
            i3 = PatientInteraction(
                organization_id=org.id,
                practice_id=practice.id,
                patient_id=patients_created[2].id,
                employee_id=op_user.id,
                sequence_id=seq3,
                work_date=date.today() - timedelta(days=2),
                call_direction="Incoming",
                attempt_number=1,
                call_outcome="Appointment Booked",
                notes="Check in before scheduled visit",
                appointment_date=date.today() + timedelta(days=2),
                is_production_credited=True,
                credit_value=Decimal("1.00"),
                credit_reason="First interaction of work date",
            )
            db.add_all([i1, i2, i3])
            await db.flush()

            # Ledger entries
            l1 = ProductionLedger(
                organization_id=org.id,
                patient_id=patients_created[0].id,
                work_date=date.today() - timedelta(days=1),
                interaction_id=i1.id,
                credited_employee_id=op_user.id,
                practice_id=practice.id,
                credit_value=Decimal("1.00"),
                credit_status="Credited",
            )
            l2 = ProductionLedger(
                organization_id=org.id,
                patient_id=patients_created[1].id,
                work_date=date.today(),
                interaction_id=i2.id,
                credited_employee_id=op_user.id,
                practice_id=practice.id,
                credit_value=Decimal("1.00"),
                credit_status="Credited",
            )
            l3 = ProductionLedger(
                organization_id=org.id,
                patient_id=patients_created[2].id,
                work_date=date.today() - timedelta(days=2),
                interaction_id=i3.id,
                credited_employee_id=op_user.id,
                practice_id=practice.id,
                credit_value=Decimal("1.00"),
                credit_status="Credited",
            )
            db.add_all([l1, l2, l3])
            await db.flush()

            # Overdue task
            t1 = FollowUpTask(
                patient_id=patients_created[0].id,
                practice_id=practice.id,
                assigned_user_id=op_user.id,
                created_by_id=op_user.id,
                source_interaction_id=i1.id,
                sequence_id=seq1,
                follow_up_type="Callback",
                priority="High",
                status="Pending",
                due_date=date.today() - timedelta(days=1),
                due_time="10:00",
                notes="Patient requested callback yesterday regarding deductible",
            )
            # Due Today task
            t2 = FollowUpTask(
                patient_id=patients_created[1].id,
                practice_id=practice.id,
                assigned_user_id=op_user.id,
                created_by_id=op_user.id,
                source_interaction_id=i2.id,
                sequence_id=seq2,
                follow_up_type="Voicemail Follow-up",
                priority="Medium",
                status="Pending",
                due_date=date.today(),
                due_time="14:30",
                notes="Left voicemail yesterday, follow up on appointment availability",
            )
            # Upcoming task
            t3 = FollowUpTask(
                patient_id=patients_created[2].id,
                practice_id=practice.id,
                assigned_user_id=op_user.id,
                created_by_id=op_user.id,
                source_interaction_id=i3.id,
                sequence_id=seq3,
                follow_up_type="Appointment Verification",
                priority="Low",
                status="Pending",
                due_date=date.today() + timedelta(days=2),
                notes="Check in before scheduled visit",
            )
            db.add_all([t1, t2, t3])
            await db.flush()
            print("[+] Seeded interactions, production ledger, and follow-up tasks (Overdue, Due Today, Upcoming)")

        await db.commit()
        print("\n[SUCCESS] Seed data generated successfully.")


if __name__ == "__main__":
    asyncio.run(seed())
