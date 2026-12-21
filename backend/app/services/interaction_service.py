from datetime import date, datetime, timezone
from decimal import Decimal
import uuid
from typing import Optional
from zoneinfo import ZoneInfo
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.exc import IntegrityError

from app.core.config import settings
from app.models.appointment import Appointment
from app.models.follow_up import FollowUpTask
from app.models.interaction import PatientInteraction
from app.models.organization import Organization
from app.models.patient import Patient
from app.models.practice import Practice
from app.models.production import ProductionLedger
from app.models.user import User
from app.schemas.interaction import InteractionCreate
from app.services.audit_service import record_audit_event


def get_current_work_date() -> date:
    """Returns today's date in the organization's configured timezone (America/New_York)."""
    try:
        tz = ZoneInfo(settings.REPORTING_TIMEZONE)
        return datetime.now(tz).date()
    except Exception:
        return datetime.now(timezone.utc).date()


async def process_patient_interaction(
    db: AsyncSession,
    interaction_in: InteractionCreate,
    current_user: User,
    ip_address: Optional[str] = None,
    request_id: Optional[str] = None,
) -> PatientInteraction:
    """
    Transactionally processes a patient interaction, computing sequential attempt counts,
    enforcing organization-wide patient daily production deduplication, and updating follow-up queues.
    """
    # 1. Fetch Patient & Practice (with row lock for concurrency serialization)
    patient_query = select(Patient).where(Patient.id == interaction_in.patient_id).with_for_update()
    patient = (await db.execute(patient_query)).scalar_one_or_none()
    if not patient:
        raise ValueError(f"Patient with ID {interaction_in.patient_id} not found.")

    practice_id = interaction_in.practice_id or patient.practice_id
    practice_query = select(Practice).where(Practice.id == practice_id)
    practice = (await db.execute(practice_query)).scalar_one_or_none()
    if not practice or not practice.is_active:
        raise ValueError(f"Practice with ID {practice_id} not found or inactive.")

    # Never trust a practice_id supplied by the browser: interactions must use
    # the active practice assigned to the patient.
    if practice.id != patient.practice_id:
        raise ValueError("Selected practice does not match the patient's assigned practice.")

    organization = (await db.execute(
        select(Organization).where(Organization.id == practice.organization_id)
    )).scalar_one_or_none()
    if not organization or not organization.is_active:
        raise ValueError("The patient's organization is not active.")

    organization_id = practice.organization_id
    try:
        work_date = datetime.now(ZoneInfo(practice.time_zone)).date()
    except Exception as exc:
        raise ValueError(f"Invalid timezone configured for practice {practice.id}.") from exc
    now_utc = datetime.now(timezone.utc)

    # 2. Determine Follow-up Sequence
    sequence_id = uuid.uuid4()
    originating_task = None

    if interaction_in.originating_follow_up_id:
        task_query = select(FollowUpTask).where(
            FollowUpTask.id == interaction_in.originating_follow_up_id
        ).with_for_update()
        originating_task = (await db.execute(task_query)).scalar_one_or_none()
        if not originating_task:
            raise ValueError("Originating follow-up task was not found.")
        if (
            originating_task.patient_id != patient.id
            or originating_task.practice_id != practice.id
        ):
            raise ValueError("Originating follow-up task does not belong to this patient and practice.")
        sequence_id = originating_task.sequence_id
    else:
        # Check if there is an active sequence for this patient
        active_task_query = (
            select(FollowUpTask.sequence_id)
            .where(
                FollowUpTask.patient_id == patient.id,
                FollowUpTask.status == "Pending",
            )
            .order_by(FollowUpTask.created_at.desc())
            .limit(1)
        )
        existing_seq = (await db.execute(active_task_query)).scalar_one_or_none()
        if existing_seq:
            sequence_id = existing_seq
        else:
            # Check if previous interaction was unresolved (e.g. Voicemail, Call Back)
            last_int_query = (
                select(PatientInteraction)
                .where(PatientInteraction.patient_id == patient.id)
                .order_by(PatientInteraction.interaction_timestamp.desc(), PatientInteraction.created_at.desc())
                .limit(1)
            )
            last_interaction = (await db.execute(last_int_query)).scalar_one_or_none()
            resolving_outcomes = {"appointment booked", "confirmed", "cancellation"}
            if last_interaction and last_interaction.call_outcome.strip().lower() not in resolving_outcomes:
                sequence_id = last_interaction.sequence_id

    # 3. Calculate Sequential Attempt Number (Backend Enforced)
    if interaction_in.call_direction == "Incoming":
        attempt_number = 1  # Inbound does not increment sequence
    else:
        attempt_query = (
            select(func.coalesce(func.max(PatientInteraction.attempt_number), 0))
            .where(
                PatientInteraction.patient_id == patient.id,
                PatientInteraction.sequence_id == sequence_id,
                PatientInteraction.call_direction == "Outgoing",
            )
        )
        max_attempt = (await db.execute(attempt_query)).scalar() or 0
        attempt_number = max_attempt + 1

    # 4. Critical Production Deduplication Check (organization_id + patient_id + work_date)
    existing_ledger_query = select(ProductionLedger).where(
        ProductionLedger.organization_id == organization_id,
        ProductionLedger.patient_id == patient.id,
        ProductionLedger.work_date == work_date,
    )
    existing_ledger = (await db.execute(existing_ledger_query)).scalar_one_or_none()

    new_interaction_id = uuid.uuid4()

    if existing_ledger is None:
        is_credited = True
        credit_val = Decimal("1.00")
        credit_reason = "First qualifying patient interaction of work date"
        credited_int_id = None
    else:
        is_credited = False
        credit_val = Decimal("0.00")
        credited_int_id = existing_ledger.interaction_id
        credit_reason = f"Same-day duplicate patient interaction (already credited on interaction {existing_ledger.interaction_id})"

    # 5. Create PatientInteraction Record
    interaction = PatientInteraction(
        id=new_interaction_id,
        organization_id=organization_id,
        practice_id=practice_id,
        patient_id=patient.id,
        employee_id=current_user.id,
        sequence_id=sequence_id,
        work_date=work_date,
        interaction_timestamp=now_utc,
        call_direction=interaction_in.call_direction,
        call_source=interaction_in.call_source,
        attempt_number=attempt_number,
        call_outcome=interaction_in.call_outcome,
        notes=interaction_in.notes,
        appointment_date=interaction_in.appointment_date,
        appointment_time=interaction_in.appointment_time,
        callback_date=interaction_in.callback_date,
        callback_time=interaction_in.callback_time,
        follow_up_date=interaction_in.follow_up_date,
        is_production_credited=is_credited,
        credit_value=credit_val,
        credit_reason=credit_reason,
        credited_interaction_id=credited_int_id,
        originating_follow_up_id=interaction_in.originating_follow_up_id,
    )
    db.add(interaction)
    await db.flush()

    # 6. Insert into ProductionLedger if credited (nested transaction savepoint)
    if is_credited:
        try:
            async with db.begin_nested():
                ledger_entry = ProductionLedger(
                    organization_id=organization_id,
                    patient_id=patient.id,
                    work_date=work_date,
                    interaction_id=interaction.id,
                    credited_employee_id=current_user.id,
                    practice_id=practice_id,
                    credit_value=Decimal("1.00"),
                    credit_status="Credited",
                    created_at=now_utc,
                )
                db.add(ledger_entry)
                await db.flush()
        except IntegrityError:
            # Concurrency race condition caught by database unique constraint
            # Nested savepoint was rolled back automatically without aborting main transaction
            interaction.is_production_credited = False
            interaction.credit_value = Decimal("0.00")
            interaction.credit_reason = "Same-day duplicate patient interaction (caught by concurrency constraint)"
            await db.flush()

    # 7. Complete Originating Follow-up if applicable
    if originating_task and originating_task.status == "Pending":
        originating_task.status = "Completed"
        originating_task.completed_at = now_utc
        originating_task.completed_by_id = current_user.id
        originating_task.resolution_interaction_id = interaction.id
        await db.flush()

    # 8. Create New Follow-up / Callback if required by Outcome
    outcome_lower = interaction_in.call_outcome.strip().lower()
    if outcome_lower == "call back" and interaction_in.callback_date:
        callback_task = FollowUpTask(
            patient_id=patient.id,
            practice_id=practice_id,
            assigned_user_id=current_user.id,
            created_by_id=current_user.id,
            source_interaction_id=interaction.id,
            sequence_id=sequence_id,
            follow_up_type="Callback",
            priority="High",
            status="Pending",
            due_date=interaction_in.callback_date,
            due_time=interaction_in.callback_time,
            notes=f"Callback requested: {interaction_in.notes}",
            created_at=now_utc,
        )
        db.add(callback_task)
        await db.flush()
    elif outcome_lower == "voicemail" and interaction_in.follow_up_date:
        voicemail_task = FollowUpTask(
            patient_id=patient.id,
            practice_id=practice_id,
            assigned_user_id=current_user.id,
            created_by_id=current_user.id,
            source_interaction_id=interaction.id,
            sequence_id=sequence_id,
            follow_up_type="Voicemail Follow-up",
            priority="Medium",
            status="Pending",
            due_date=interaction_in.follow_up_date,
            notes=f"Voicemail left: {interaction_in.notes}",
            created_at=now_utc,
        )
        db.add(voicemail_task)
        await db.flush()
    elif interaction_in.follow_up_date and outcome_lower not in ("appointment booked", "confirmed", "cancellation"):
        general_task = FollowUpTask(
            patient_id=patient.id,
            practice_id=practice_id,
            assigned_user_id=current_user.id,
            created_by_id=current_user.id,
            source_interaction_id=interaction.id,
            sequence_id=sequence_id,
            follow_up_type="General Follow-up",
            priority="Medium",
            status="Pending",
            due_date=interaction_in.follow_up_date,
            notes=interaction_in.notes,
            created_at=now_utc,
        )
        db.add(general_task)
        await db.flush()

    # 9. Create Appointment if booked or rescheduled
    if outcome_lower in ("appointment booked", "rescheduled") and interaction_in.appointment_date:
        appt_status = "Rescheduled" if outcome_lower == "rescheduled" else "Booked"
        appointment = Appointment(
            patient_id=patient.id,
            practice_id=practice_id,
            booked_by_interaction_id=interaction.id,
            created_by_id=current_user.id,
            appointment_date=interaction_in.appointment_date,
            appointment_time=interaction_in.appointment_time,
            appointment_status=appt_status,
            notes=interaction_in.notes,
            created_at=now_utc,
        )
        db.add(appointment)
        await db.flush()

    # 10. Audit Event
    await record_audit_event(
        db=db,
        action="PATIENT_INTERACTION_RECORDED",
        entity_type="PatientInteraction",
        entity_id=str(interaction.id),
        user_id=current_user.id,
        ip_address=ip_address,
        request_id=request_id,
        new_values={
            "patient_id": str(patient.id),
            "patient_name": patient.full_name,
            "call_direction": interaction.call_direction,
            "call_outcome": interaction.call_outcome,
            "attempt_number": interaction.attempt_number,
            "is_production_credited": interaction.is_production_credited,
            "work_date": str(interaction.work_date),
        },
    )

    return interaction
