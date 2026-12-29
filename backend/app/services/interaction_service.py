from datetime import date, datetime, timezone
from decimal import Decimal
import uuid
from typing import Optional
from zoneinfo import ZoneInfo
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.exc import IntegrityError

from app.core.config import settings
from app.models.appointment import Appointment, AppointmentHistory
from app.models.follow_up import FollowUpTask
from app.models.interaction import PatientInteraction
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
    if not practice:
        raise ValueError(f"Practice with ID {practice_id} not found.")

    organization_id = practice.organization_id
    work_date = get_current_work_date()
    now_utc = datetime.now(timezone.utc)

    if interaction_in.appointment_id:
        linked_appt = (
            await db.execute(select(Appointment).where(Appointment.id == interaction_in.appointment_id))
        ).scalar_one_or_none()
        if not linked_appt:
            raise ValueError("Linked appointment not found.")
        if linked_appt.patient_id != patient.id:
            raise ValueError("Appointment does not belong to the selected patient.")

    # 2. Determine Follow-up Sequence
    sequence_id = uuid.uuid4()
    originating_task = None

    if interaction_in.originating_follow_up_id:
        task_query = select(FollowUpTask).where(FollowUpTask.id == interaction_in.originating_follow_up_id)
        originating_task = (await db.execute(task_query)).scalar_one_or_none()
        if not originating_task:
            raise ValueError("Originating follow-up task not found.")
        if originating_task.patient_id != patient.id:
            raise ValueError("Follow-up task does not belong to the selected patient.")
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
            if last_interaction and (
                last_interaction.work_date == work_date
                or last_interaction.call_outcome.strip().lower() not in resolving_outcomes
            ):
                sequence_id = last_interaction.sequence_id

    # 3. Calculate Sequential Attempt Number (Backend Enforced)
    if interaction_in.call_direction == "Incoming":
        attempt_number = 1  # Inbound does not increment sequence
    else:
        attempt_query = (
            select(func.coalesce(func.max(PatientInteraction.attempt_number), 0))
            .where(
                PatientInteraction.patient_id == patient.id,
                PatientInteraction.call_direction == "Outgoing",
                (
                    (PatientInteraction.sequence_id == sequence_id)
                    | (PatientInteraction.work_date == work_date)
                ),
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
        credited_time_label = ""
        if existing_ledger.created_at is not None:
            try:
                tz = ZoneInfo(settings.REPORTING_TIMEZONE)
                ts = existing_ledger.created_at
                if ts.tzinfo is None:
                    ts = ts.replace(tzinfo=timezone.utc)
                local_ts = ts.astimezone(tz)
                credited_time_label = f" at {local_ts.strftime('%I:%M %p').lstrip('0')}"
            except Exception:
                credited_time_label = ""
        credit_reason = f"Same-day duplicate patient interaction (credited earlier today{credited_time_label})"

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
        appointment_id=interaction_in.appointment_id,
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
            winner = (
                await db.execute(
                    select(ProductionLedger.interaction_id).where(
                        ProductionLedger.organization_id == organization_id,
                        ProductionLedger.patient_id == patient.id,
                        ProductionLedger.work_date == work_date,
                    )
                )
            ).scalar_one_or_none()
            interaction.is_production_credited = False
            interaction.credit_value = Decimal("0.00")
            interaction.credited_interaction_id = winner
            interaction.credit_reason = "Same-day duplicate patient interaction (caught by concurrency constraint)"
            await db.flush()

    # 7. Complete Originating Follow-up if applicable
    if originating_task and originating_task.status == "Pending" and interaction_in.complete_follow_up:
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
    elif interaction_in.follow_up_date:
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

    # 9. Create Appointment & Follow-up Lifecycle History if booked or rescheduled (prevent duplicates)
    if outcome_lower in ("appointment booked", "rescheduled") and interaction_in.appointment_date:
        clean_appt_time = (interaction_in.appointment_time or "").strip() or None
        if outcome_lower == "appointment booked":
            dup_stmt = select(Appointment).where(
                Appointment.patient_id == patient.id,
                Appointment.practice_id == practice_id,
                Appointment.appointment_date == interaction_in.appointment_date,
                Appointment.appointment_status.in_(("Pending Confirmation", "Confirmed", "Booked")),
            )
            if clean_appt_time is not None:
                dup_stmt = dup_stmt.where(Appointment.appointment_time == clean_appt_time)
            else:
                dup_stmt = dup_stmt.where(Appointment.appointment_time.is_(None))
            existing_appt = (await db.execute(dup_stmt.limit(1))).scalar_one_or_none()
            if existing_appt:
                interaction.appointment_id = existing_appt.id
                await db.flush()
            else:
                appointment = Appointment(
                    patient_id=patient.id,
                    practice_id=practice_id,
                    booked_by_interaction_id=interaction.id,
                    created_by_id=current_user.id,
                    assigned_user_id=current_user.id,
                    booking_date=work_date,
                    appointment_date=interaction_in.appointment_date,
                    appointment_time=clean_appt_time,
                    appointment_status="Pending Confirmation",
                    next_follow_up_date=interaction_in.appointment_date,
                    notes=interaction_in.notes,
                    created_at=now_utc,
                )
                db.add(appointment)
                await db.flush()
                interaction.appointment_id = appointment.id
                db.add(
                    AppointmentHistory(
                        appointment_id=appointment.id,
                        event_type="BOOKED",
                        previous_status=None,
                        new_status="Pending Confirmation",
                        new_appointment_date=appointment.appointment_date,
                        new_appointment_time=appointment.appointment_time,
                        reason=interaction_in.notes,
                        changed_by_id=current_user.id,
                        changed_at=now_utc,
                    )
                )
                await db.flush()
        else:
            # Rescheduled: preserve prior appointment record if one is active
            prev_appt = None
            if interaction_in.appointment_id:
                prev_appt = (
                    await db.execute(
                        select(Appointment)
                        .where(
                            Appointment.id == interaction_in.appointment_id,
                            Appointment.patient_id == patient.id,
                            Appointment.appointment_status.in_(("Pending Confirmation", "Confirmed", "Booked")),
                        )
                        .with_for_update()
                    )
                ).scalar_one_or_none()
            if prev_appt is None:
                prev_appt = (
                    await db.execute(
                        select(Appointment)
                        .where(
                            Appointment.patient_id == patient.id,
                            Appointment.appointment_status.in_(("Pending Confirmation", "Confirmed", "Booked")),
                        )
                        .order_by(Appointment.created_at.desc())
                        .limit(1)
                        .with_for_update()
                    )
                ).scalar_one_or_none()

            new_appt = Appointment(
                patient_id=patient.id,
                practice_id=practice_id,
                booked_by_interaction_id=prev_appt.booked_by_interaction_id if prev_appt else interaction.id,
                created_by_id=current_user.id,
                assigned_user_id=(prev_appt.assigned_user_id if prev_appt and prev_appt.assigned_user_id else current_user.id),
                booking_date=(prev_appt.booking_date if prev_appt and prev_appt.booking_date else work_date),
                appointment_date=interaction_in.appointment_date,
                appointment_time=clean_appt_time,
                appointment_status="Pending Confirmation",
                next_follow_up_date=interaction_in.appointment_date,
                rescheduled_from_id=prev_appt.id if prev_appt else None,
                notes=interaction_in.notes,
                created_at=now_utc,
            )
            db.add(new_appt)
            await db.flush()
            interaction.appointment_id = new_appt.id

            old_status: Optional[str] = None
            if prev_appt:
                old_status = "Pending Confirmation" if prev_appt.appointment_status == "Booked" else prev_appt.appointment_status
                prev_appt.appointment_status = "Rescheduled"
                prev_appt.next_follow_up_date = None
                prev_appt.outcome_recorded_at = now_utc
                prev_appt.outcome_recorded_by_id = current_user.id
                db.add(
                    AppointmentHistory(
                        appointment_id=prev_appt.id,
                        new_appointment_id=new_appt.id,
                        event_type="RESCHEDULED",
                        previous_status=old_status,
                        new_status="Rescheduled",
                        old_appointment_date=prev_appt.appointment_date,
                        old_appointment_time=prev_appt.appointment_time,
                        new_appointment_date=new_appt.appointment_date,
                        new_appointment_time=new_appt.appointment_time,
                        reason=interaction_in.notes,
                        changed_by_id=current_user.id,
                        changed_at=now_utc,
                    )
                )

            db.add(
                AppointmentHistory(
                    appointment_id=new_appt.id,
                    event_type="BOOKED",
                    previous_status=old_status,
                    new_status="Pending Confirmation",
                    old_appointment_date=prev_appt.appointment_date if prev_appt else None,
                    old_appointment_time=prev_appt.appointment_time if prev_appt else None,
                    new_appointment_date=new_appt.appointment_date,
                    new_appointment_time=new_appt.appointment_time,
                    reason=interaction_in.notes,
                    changed_by_id=current_user.id,
                    changed_at=now_utc,
                )
            )
            await db.flush()

    # 10. Audit Event (no raw PHI values such as name, phone, or notes)
    await record_audit_event(
        db=db,
        action="PATIENT_INTERACTION_RECORDED",
        entity_type="PatientInteraction",
        entity_id=str(interaction.id),
        user_id=current_user.id,
        ip_address=ip_address,
        request_id=request_id,
        new_values={
            "patient_code": patient.record_code,
            "patient_id": str(patient.id),
            "call_direction": interaction.call_direction,
            "call_outcome": interaction.call_outcome,
            "attempt_number": interaction.attempt_number,
            "is_production_credited": interaction.is_production_credited,
            "work_date": str(interaction.work_date),
        },
    )

    return interaction
