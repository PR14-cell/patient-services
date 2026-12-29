from datetime import date, datetime, timezone
from typing import Dict, List, Optional
import uuid
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_client_ip
from app.api.v1.endpoints.patients import _decrypt_account_number
from app.db.session import get_db
from app.models.appointment import Appointment, AppointmentHistory
from app.models.interaction import PatientInteraction
from app.models.user import User
from app.permissions.rbac import get_user_permissions, require_permission
from app.schemas.appointment import (
    AppointmentHistoryRead,
    AppointmentNoteCreate,
    AppointmentQueueCounts,
    AppointmentQueueResponse,
    AppointmentRead,
    AppointmentRescheduleRequest,
    AppointmentStatusUpdate,
)
from app.services.audit_service import record_audit_event
from app.services.interaction_service import get_current_work_date

router = APIRouter(prefix="/appointments", tags=["Appointments"])

ACTIVE_APPT_STATUSES = {"Pending Confirmation", "Confirmed"}
COMPLETED_APPT_STATUSES = {"Attended", "No-Show", "Cancelled"}


def _normalize_status(raw: str) -> str:
    return "Pending Confirmation" if raw == "Booked" else raw


def _can_manage_all_appointments(user: User) -> bool:
    perms = get_user_permissions(user)
    return (
        "production:read:team" in perms
        or "production:read:all" in perms
        or "followups:manage" in perms
        or any(r.name.lower() in ("admin", "management", "manager", "supervisor") for r in user.roles)
    )


def _check_appointment_access(appt: Appointment, current_user: User) -> None:
    if _can_manage_all_appointments(current_user):
        return
    if appt.assigned_user_id == current_user.id or appt.created_by_id == current_user.id:
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Insufficient permissions to modify another employee's appointment.",
    )


def _to_appt_read(
    a: Appointment,
    *,
    today: Optional[date] = None,
    latest_interaction: Optional[PatientInteraction] = None,
    prev_appt: Optional[Appointment] = None,
    history_count: int = 0,
) -> AppointmentRead:
    ref_today = today or get_current_work_date()
    norm_status = _normalize_status(a.appointment_status)
    p = a.patient
    is_active = norm_status in ACTIVE_APPT_STATUSES
    is_awaiting = is_active and a.appointment_date < ref_today
    is_overdue = (
        is_active
        and a.appointment_date >= ref_today
        and a.next_follow_up_date is not None
        and a.next_follow_up_date < ref_today
    )

    owner = a.assigned_user or a.created_by
    return AppointmentRead(
        id=a.id,
        patient_id=a.patient_id,
        patient_record_code=p.record_code if p else None,
        patient_name=p.full_name if p else "Unknown",
        patient_phone=p.phone_number if p else "",
        patient_account_number=_decrypt_account_number(p) if p else None,
        patient_account_masked=f"***-**-{p.account_number_last4}" if p and p.account_number_last4 else None,
        insurance_name=p.insurance_name if p else None,
        practice_id=a.practice_id,
        practice_name=a.practice.name if a.practice else "Unknown",
        booked_by_interaction_id=a.booked_by_interaction_id,
        created_by_id=a.created_by_id,
        assigned_user_id=a.assigned_user_id or a.created_by_id,
        assigned_user_name=owner.full_name if owner else "Unassigned",
        booking_date=a.booking_date or (a.created_at.date() if a.created_at else None),
        appointment_date=a.appointment_date,
        appointment_time=a.appointment_time,
        appointment_status=norm_status,
        next_follow_up_date=a.next_follow_up_date,
        rescheduled_from_id=a.rescheduled_from_id,
        rescheduled_from_date=prev_appt.appointment_date if prev_appt else None,
        rescheduled_from_time=prev_appt.appointment_time if prev_appt else None,
        notes=a.notes,
        last_contact_date=latest_interaction.work_date if latest_interaction else None,
        last_outcome=latest_interaction.call_outcome if latest_interaction else None,
        is_awaiting_outcome=is_awaiting,
        is_overdue=is_overdue,
        history_count=history_count,
        outcome_recorded_at=a.outcome_recorded_at,
        outcome_recorded_by_name=a.outcome_recorded_by.full_name if a.outcome_recorded_by else None,
        created_at=a.created_at,
        updated_at=a.updated_at,
    )


async def _enrich_appointments(
    db: AsyncSession, appts: List[Appointment]
) -> List[AppointmentRead]:
    if not appts:
        return []
    today = get_current_work_date()
    patient_ids = list({a.patient_id for a in appts if a.patient_id})
    appt_ids = [a.id for a in appts]
    prev_ids = list({a.rescheduled_from_id for a in appts if a.rescheduled_from_id})

    latest_by_patient: Dict[uuid.UUID, PatientInteraction] = {}
    if patient_ids:
        subq = (
            select(
                PatientInteraction.patient_id,
                PatientInteraction.work_date,
                PatientInteraction.call_outcome,
                func.row_number()
                .over(
                    partition_by=PatientInteraction.patient_id,
                    order_by=(PatientInteraction.interaction_timestamp.desc(), PatientInteraction.id.desc()),
                )
                .label("rn"),
            )
            .where(PatientInteraction.patient_id.in_(patient_ids))
            .subquery()
        )
        rows = (await db.execute(select(subq).where(subq.c.rn == 1))).all()
        for r in rows:
            latest_by_patient[r.patient_id] = PatientInteraction(
                patient_id=r.patient_id,
                work_date=r.work_date,
                call_outcome=r.call_outcome,
            )

    prev_map: Dict[uuid.UUID, Appointment] = {}
    if prev_ids:
        prev_rows = (
            await db.execute(select(Appointment).where(Appointment.id.in_(prev_ids)))
        ).scalars().all()
        prev_map = {pa.id: pa for pa in prev_rows}

    hist_counts: Dict[uuid.UUID, int] = {}
    hist_rows = (
        await db.execute(
            select(AppointmentHistory.appointment_id, func.count(AppointmentHistory.id))
            .where(AppointmentHistory.appointment_id.in_(appt_ids))
            .group_by(AppointmentHistory.appointment_id)
        )
    ).all()
    for aid, cnt in hist_rows:
        hist_counts[aid] = int(cnt or 0)

    return [
        _to_appt_read(
            a,
            today=today,
            latest_interaction=latest_by_patient.get(a.patient_id),
            prev_appt=prev_map.get(a.rescheduled_from_id) if a.rescheduled_from_id else None,
            history_count=hist_counts.get(a.id, 0),
        )
        for a in appts
    ]


@router.get("/queue", response_model=AppointmentQueueResponse, summary="Get Categorized Appointment Follow-up Queue")
async def get_appointment_queue(
    scope: str = Query("mine", pattern="^(mine|team|all)$"),
    practice_id: Optional[uuid.UUID] = Query(None),
    assigned_user_id: Optional[uuid.UUID] = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("appointments:read")),
):
    can_view_all = _can_manage_all_appointments(current_user)

    stmt = (
        select(Appointment)
        .options(
            selectinload(Appointment.patient),
            selectinload(Appointment.practice),
            selectinload(Appointment.created_by),
            selectinload(Appointment.assigned_user),
            selectinload(Appointment.outcome_recorded_by),
        )
        .where(Appointment.appointment_status != "Rescheduled")
    )

    if assigned_user_id and can_view_all:
        stmt = stmt.where(func.coalesce(Appointment.assigned_user_id, Appointment.created_by_id) == assigned_user_id)
    elif scope in ("team", "all") and can_view_all:
        pass
    else:
        stmt = stmt.where(func.coalesce(Appointment.assigned_user_id, Appointment.created_by_id) == current_user.id)

    if practice_id:
        stmt = stmt.where(Appointment.practice_id == practice_id)

    appts = (await db.execute(stmt.order_by(Appointment.appointment_date.asc(), Appointment.created_at.desc()))).scalars().all()
    items = await _enrich_appointments(db, appts)
    today = get_current_work_date()

    pending_confirmation: List[AppointmentRead] = []
    confirmed: List[AppointmentRead] = []
    due_today: List[AppointmentRead] = []
    upcoming: List[AppointmentRead] = []
    awaiting_outcome: List[AppointmentRead] = []
    completed: List[AppointmentRead] = []
    overdue: List[AppointmentRead] = []

    for item in items:
        if item.appointment_status in COMPLETED_APPT_STATUSES:
            completed.append(item)
            continue

        # Active appointment (Pending Confirmation or Confirmed)
        if item.appointment_date < today:
            # Never auto-mark Attended or No-Show; stays Awaiting Outcome until updated
            awaiting_outcome.append(item)
            continue

        if item.appointment_status == "Pending Confirmation":
            pending_confirmation.append(item)
        elif item.appointment_status == "Confirmed":
            confirmed.append(item)

        if item.appointment_date == today:
            due_today.append(item)
        else:
            upcoming.append(item)

        if item.is_overdue:
            overdue.append(item)

    due_today.sort(key=lambda x: (x.appointment_time or "23:59", x.patient_name or ""))
    upcoming.sort(key=lambda x: (x.appointment_date, x.appointment_time or "23:59"))
    awaiting_outcome.sort(key=lambda x: (x.appointment_date, x.appointment_time or "23:59"))
    overdue.sort(key=lambda x: (x.next_follow_up_date or x.appointment_date))
    completed.sort(
        key=lambda x: (x.outcome_recorded_at or x.updated_at or x.created_at),
        reverse=True,
    )
    completed = completed[:200]

    all_items = awaiting_outcome + overdue + [x for x in due_today if not x.is_overdue] + [x for x in upcoming if not x.is_overdue] + completed

    counts = AppointmentQueueCounts(
        all=len(all_items),
        pending_confirmation=len(pending_confirmation),
        confirmed=len(confirmed),
        due_today=len(due_today),
        upcoming=len(upcoming),
        awaiting_outcome=len(awaiting_outcome),
        completed=len(completed),
        overdue=len(overdue),
    )
    return AppointmentQueueResponse(
        pending_confirmation=pending_confirmation,
        confirmed=confirmed,
        due_today=due_today,
        upcoming=upcoming,
        awaiting_outcome=awaiting_outcome,
        completed=completed,
        overdue=overdue,
        all_items=all_items,
        counts=counts,
    )


@router.get("/{id}/history", response_model=List[AppointmentHistoryRead], summary="Get Full Appointment Lifecycle History")
async def get_appointment_history(
    id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("appointments:read")),
):
    target = (await db.execute(select(Appointment).where(Appointment.id == id))).scalar_one_or_none()
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Appointment not found.")

    # Walk rescheduled_from_id chain backwards to show full lifecycle history
    chain_ids: List[uuid.UUID] = []
    seen: set[uuid.UUID] = set()
    cur: Optional[Appointment] = target
    for _ in range(25):
        if not cur or cur.id in seen:
            break
        seen.add(cur.id)
        chain_ids.append(cur.id)
        if not cur.rescheduled_from_id:
            break
        cur = (
            await db.execute(select(Appointment).where(Appointment.id == cur.rescheduled_from_id))
        ).scalar_one_or_none()

    rows = (
        await db.execute(
            select(AppointmentHistory)
            .options(selectinload(AppointmentHistory.changed_by))
            .where(AppointmentHistory.appointment_id.in_(chain_ids))
            .order_by(AppointmentHistory.changed_at.desc())
        )
    ).scalars().all()

    return [
        AppointmentHistoryRead(
            id=h.id,
            appointment_id=h.appointment_id,
            new_appointment_id=h.new_appointment_id,
            event_type=h.event_type,
            previous_status=h.previous_status,
            new_status=h.new_status,
            old_appointment_date=h.old_appointment_date,
            old_appointment_time=h.old_appointment_time,
            new_appointment_date=h.new_appointment_date,
            new_appointment_time=h.new_appointment_time,
            reason=h.reason,
            changed_by_id=h.changed_by_id,
            changed_by_name=h.changed_by.full_name if h.changed_by else "System",
            changed_at=h.changed_at,
        )
        for h in rows
    ]


@router.patch("/{id}/status", response_model=AppointmentRead, summary="Update Appointment Status or Outcome")
async def update_appointment_status(
    id: uuid.UUID,
    payload: AppointmentStatusUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("appointments:manage")),
):
    stmt = (
        select(Appointment)
        .options(
            selectinload(Appointment.patient),
            selectinload(Appointment.practice),
            selectinload(Appointment.created_by),
            selectinload(Appointment.assigned_user),
            selectinload(Appointment.outcome_recorded_by),
        )
        .where(Appointment.id == id)
        .with_for_update()
    )
    appt = (await db.execute(stmt)).scalar_one_or_none()
    if not appt:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Appointment not found.")

    _check_appointment_access(appt, current_user)
    prev_status = _normalize_status(appt.appointment_status)
    if prev_status == "Rescheduled":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot update a superseded rescheduled appointment. Update the active appointment instead.",
        )

    now_utc = datetime.now(timezone.utc)
    new_status = payload.status
    appt.appointment_status = new_status

    if new_status in COMPLETED_APPT_STATUSES:
        appt.outcome_recorded_at = now_utc
        appt.outcome_recorded_by_id = current_user.id
        appt.next_follow_up_date = None
    else:
        appt.outcome_recorded_at = None
        appt.outcome_recorded_by_id = None
        if payload.next_follow_up_date is not None:
            appt.next_follow_up_date = payload.next_follow_up_date
        elif appt.next_follow_up_date is None:
            appt.next_follow_up_date = appt.appointment_date

    event_map = {
        "Pending Confirmation": "REVERTED",
        "Confirmed": "CONFIRMED",
        "Attended": "ATTENDED",
        "No-Show": "NO_SHOW",
        "Cancelled": "CANCELLED",
    }
    clean_notes = payload.notes.strip() if payload.notes and payload.notes.strip() else None
    if clean_notes:
        appt.notes = f"{appt.notes}\n{clean_notes}".strip() if appt.notes else clean_notes

    db.add(
        AppointmentHistory(
            appointment_id=appt.id,
            event_type=event_map[new_status],
            previous_status=prev_status,
            new_status=new_status,
            old_appointment_date=appt.appointment_date,
            old_appointment_time=appt.appointment_time,
            new_appointment_date=appt.appointment_date,
            new_appointment_time=appt.appointment_time,
            reason=clean_notes,
            changed_by_id=current_user.id,
            changed_at=now_utc,
        )
    )
    await record_audit_event(
        db=db,
        action="APPOINTMENT_STATUS_UPDATED",
        entity_type="Appointment",
        entity_id=str(appt.id),
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={
            "patient_code": appt.patient.record_code if appt.patient else None,
            "previous_status": prev_status,
            "new_status": new_status,
            "appointment_date": str(appt.appointment_date),
        },
    )
    await db.commit()

    reloaded = (
        await db.execute(
            select(Appointment)
            .options(
                selectinload(Appointment.patient),
                selectinload(Appointment.practice),
                selectinload(Appointment.created_by),
                selectinload(Appointment.assigned_user),
                selectinload(Appointment.outcome_recorded_by),
            )
            .where(Appointment.id == appt.id)
        )
    ).scalar_one()
    return (await _enrich_appointments(db, [reloaded]))[0]


@router.post("/{id}/reschedule", response_model=AppointmentRead, status_code=status.HTTP_201_CREATED, summary="Reschedule Appointment (Preserves History)")
async def reschedule_appointment(
    id: uuid.UUID,
    payload: AppointmentRescheduleRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("appointments:manage")),
):
    stmt = (
        select(Appointment)
        .options(
            selectinload(Appointment.patient),
            selectinload(Appointment.practice),
            selectinload(Appointment.created_by),
            selectinload(Appointment.assigned_user),
        )
        .where(Appointment.id == id)
        .with_for_update()
    )
    old_appt = (await db.execute(stmt)).scalar_one_or_none()
    if not old_appt:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Appointment not found.")

    _check_appointment_access(old_appt, current_user)
    prev_status = _normalize_status(old_appt.appointment_status)
    if prev_status == "Rescheduled":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This appointment has already been rescheduled. Open the latest appointment record instead.",
        )
    if prev_status in COMPLETED_APPT_STATUSES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot reschedule an appointment already marked {prev_status}.",
        )

    now_utc = datetime.now(timezone.utc)
    clean_time = payload.new_appointment_time.strip() if payload.new_appointment_time and payload.new_appointment_time.strip() else None
    clean_reason = payload.reason.strip() if payload.reason and payload.reason.strip() else None

    # Prevent duplicate active appointment for the same patient/practice/date/time
    dup_stmt = select(Appointment.id).where(
        Appointment.id != old_appt.id,
        Appointment.patient_id == old_appt.patient_id,
        Appointment.practice_id == old_appt.practice_id,
        Appointment.appointment_date == payload.new_appointment_date,
        Appointment.appointment_status.in_(("Pending Confirmation", "Confirmed", "Booked")),
    )
    if clean_time is not None:
        dup_stmt = dup_stmt.where(Appointment.appointment_time == clean_time)
    else:
        dup_stmt = dup_stmt.where(Appointment.appointment_time.is_(None))
    if (await db.execute(dup_stmt.limit(1))).scalar_one_or_none() is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An active appointment already exists for this patient at the selected date and time.",
        )

    # Create new linked appointment (preserves original row intact)
    new_appt = Appointment(
        patient_id=old_appt.patient_id,
        practice_id=old_appt.practice_id,
        booked_by_interaction_id=old_appt.booked_by_interaction_id,
        created_by_id=current_user.id,
        assigned_user_id=old_appt.assigned_user_id or current_user.id,
        booking_date=old_appt.booking_date or (old_appt.created_at.date() if old_appt.created_at else get_current_work_date()),
        appointment_date=payload.new_appointment_date,
        appointment_time=clean_time,
        appointment_status="Pending Confirmation",
        next_follow_up_date=payload.next_follow_up_date or payload.new_appointment_date,
        rescheduled_from_id=old_appt.id,
        notes=clean_reason or old_appt.notes,
        created_at=now_utc,
    )
    db.add(new_appt)
    await db.flush()

    old_appt.appointment_status = "Rescheduled"
    old_appt.next_follow_up_date = None
    old_appt.outcome_recorded_at = now_utc
    old_appt.outcome_recorded_by_id = current_user.id

    db.add(
        AppointmentHistory(
            appointment_id=old_appt.id,
            new_appointment_id=new_appt.id,
            event_type="RESCHEDULED",
            previous_status=prev_status,
            new_status="Rescheduled",
            old_appointment_date=old_appt.appointment_date,
            old_appointment_time=old_appt.appointment_time,
            new_appointment_date=new_appt.appointment_date,
            new_appointment_time=new_appt.appointment_time,
            reason=clean_reason,
            changed_by_id=current_user.id,
            changed_at=now_utc,
        )
    )
    db.add(
        AppointmentHistory(
            appointment_id=new_appt.id,
            event_type="BOOKED",
            previous_status=prev_status,
            new_status="Pending Confirmation",
            old_appointment_date=old_appt.appointment_date,
            old_appointment_time=old_appt.appointment_time,
            new_appointment_date=new_appt.appointment_date,
            new_appointment_time=new_appt.appointment_time,
            reason=clean_reason or "Rescheduled from previous appointment",
            changed_by_id=current_user.id,
            changed_at=now_utc,
        )
    )
    await record_audit_event(
        db=db,
        action="APPOINTMENT_RESCHEDULED",
        entity_type="Appointment",
        entity_id=str(new_appt.id),
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={
            "patient_code": old_appt.patient.record_code if old_appt.patient else None,
            "old_appointment_id": str(old_appt.id),
            "old_date": str(old_appt.appointment_date),
            "new_date": str(new_appt.appointment_date),
        },
    )
    await db.commit()

    reloaded = (
        await db.execute(
            select(Appointment)
            .options(
                selectinload(Appointment.patient),
                selectinload(Appointment.practice),
                selectinload(Appointment.created_by),
                selectinload(Appointment.assigned_user),
                selectinload(Appointment.outcome_recorded_by),
            )
            .where(Appointment.id == new_appt.id)
        )
    ).scalar_one()
    return (await _enrich_appointments(db, [reloaded]))[0]


@router.post("/{id}/notes", response_model=AppointmentRead, summary="Add Follow-up Note to Appointment")
async def add_appointment_note(
    id: uuid.UUID,
    payload: AppointmentNoteCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("appointments:manage")),
):
    stmt = (
        select(Appointment)
        .options(
            selectinload(Appointment.patient),
            selectinload(Appointment.practice),
            selectinload(Appointment.created_by),
            selectinload(Appointment.assigned_user),
            selectinload(Appointment.outcome_recorded_by),
        )
        .where(Appointment.id == id)
        .with_for_update()
    )
    appt = (await db.execute(stmt)).scalar_one_or_none()
    if not appt:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Appointment not found.")

    _check_appointment_access(appt, current_user)
    now_utc = datetime.now(timezone.utc)
    clean_note = payload.note.strip()
    appt.notes = f"{appt.notes}\n{clean_note}".strip() if appt.notes else clean_note
    if payload.next_follow_up_date is not None and _normalize_status(appt.appointment_status) in ACTIVE_APPT_STATUSES:
        appt.next_follow_up_date = payload.next_follow_up_date

    db.add(
        AppointmentHistory(
            appointment_id=appt.id,
            event_type="NOTE_ADDED",
            previous_status=_normalize_status(appt.appointment_status),
            new_status=_normalize_status(appt.appointment_status),
            old_appointment_date=appt.appointment_date,
            old_appointment_time=appt.appointment_time,
            new_appointment_date=appt.appointment_date,
            new_appointment_time=appt.appointment_time,
            reason=clean_note,
            changed_by_id=current_user.id,
            changed_at=now_utc,
        )
    )
    await record_audit_event(
        db=db,
        action="APPOINTMENT_NOTE_ADDED",
        entity_type="Appointment",
        entity_id=str(appt.id),
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={
            "patient_code": appt.patient.record_code if appt.patient else None,
            "updated_next_follow_up_date": str(payload.next_follow_up_date) if payload.next_follow_up_date else None,
        },
    )
    await db.commit()

    reloaded = (
        await db.execute(
            select(Appointment)
            .options(
                selectinload(Appointment.patient),
                selectinload(Appointment.practice),
                selectinload(Appointment.created_by),
                selectinload(Appointment.assigned_user),
                selectinload(Appointment.outcome_recorded_by),
            )
            .where(Appointment.id == appt.id)
        )
    ).scalar_one()
    return (await _enrich_appointments(db, [reloaded]))[0]


@router.get("/patient/{id}", response_model=List[AppointmentRead], summary="Get Patient Appointments")
async def get_patient_appointments(
    id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("appointments:read")),
):
    stmt = (
        select(Appointment)
        .options(
            selectinload(Appointment.patient),
            selectinload(Appointment.practice),
            selectinload(Appointment.created_by),
            selectinload(Appointment.assigned_user),
            selectinload(Appointment.outcome_recorded_by),
        )
        .where(Appointment.patient_id == id)
        .order_by(Appointment.appointment_date.desc(), Appointment.created_at.desc())
    )
    appts = (await db.execute(stmt)).scalars().all()
    return await _enrich_appointments(db, appts)


@router.get("/practice/{id}", response_model=List[AppointmentRead], summary="Get Practice Appointments")
async def get_practice_appointments(
    id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("appointments:read")),
):
    stmt = (
        select(Appointment)
        .options(
            selectinload(Appointment.patient),
            selectinload(Appointment.practice),
            selectinload(Appointment.created_by),
            selectinload(Appointment.assigned_user),
            selectinload(Appointment.outcome_recorded_by),
        )
        .where(Appointment.practice_id == id)
        .order_by(Appointment.appointment_date.desc(), Appointment.created_at.desc())
    )
    appts = (await db.execute(stmt)).scalars().all()
    return await _enrich_appointments(db, appts)
