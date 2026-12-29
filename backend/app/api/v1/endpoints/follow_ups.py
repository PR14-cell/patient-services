from typing import Dict, Optional
import uuid
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_client_ip
from app.core.security import decrypt_field
from app.db.session import get_db
from app.models.appointment import Appointment
from app.models.follow_up import FollowUpTask
from app.models.interaction import PatientInteraction
from app.models.patient import Patient
from app.models.user import User
from app.permissions.rbac import get_user_permissions, require_permission
from app.schemas.follow_up import FollowUpCountsResponse, FollowUpQueueResponse, FollowUpTaskRead
from app.services.audit_service import record_audit_event
from app.services.interaction_service import get_current_work_date

router = APIRouter(prefix="/follow-ups", tags=["Follow-up & Callback Queue"])


def _to_task_read(
    t: FollowUpTask,
    latest_interaction: Optional[PatientInteraction] = None,
) -> FollowUpTaskRead:
    p = t.patient
    masked = f"***-**-{p.account_number_last4}" if p and p.account_number_last4 else None
    full_account = None
    if p and p.account_number_encrypted:
        try:
            full_account = decrypt_field(p.account_number_encrypted)
        except Exception:
            full_account = None
    assigned_name = t.assigned_user.full_name if t.assigned_user else "Unassigned"

    last_date = latest_interaction.work_date if latest_interaction else None
    last_outcome = latest_interaction.call_outcome if latest_interaction else None
    last_attempt = latest_interaction.attempt_number if latest_interaction else None

    return FollowUpTaskRead(
        id=t.id,
        patient_id=t.patient_id,
        patient_record_code=p.record_code if p else None,
        patient_name=p.full_name if p else "Unknown",
        patient_phone=p.phone_number if p else "",
        patient_account_number=full_account,
        patient_account_masked=masked,
        practice_id=t.practice_id,
        practice_name=p.practice.name if p and getattr(p, "practice", None) else None,
        insurance_name=p.insurance_name if p else None,
        assigned_user_id=t.assigned_user_id,
        assigned_user_name=assigned_name,
        source_interaction_id=t.source_interaction_id,
        sequence_id=t.sequence_id,
        follow_up_type=t.follow_up_type,
        priority=t.priority,
        status=t.status,
        due_date=t.due_date,
        due_time=t.due_time,
        notes=t.notes,
        last_interaction_date=last_date,
        last_outcome=last_outcome,
        current_attempt_number=last_attempt,
        completed_at=t.completed_at,
        resolution_interaction_id=t.resolution_interaction_id,
        created_at=t.created_at,
    )


@router.get("/counts", response_model=FollowUpCountsResponse, summary="Get Lightweight Follow-up Queue Counts")
async def get_follow_up_counts(
    practice_id: Optional[uuid.UUID] = Query(None),
    scope: str = Query("mine", pattern="^(mine|team|all)$"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("followups:read")),
):
    """Returns overdue / due-today / upcoming / appointment lifecycle counts in SQL without loading PHI."""
    today = get_current_work_date()
    perms = get_user_permissions(current_user)
    can_view_all = "production:read:team" in perms or "production:read:all" in perms or "followups:manage" in perms

    stmt = select(
        func.coalesce(func.sum(case((FollowUpTask.due_date < today, 1), else_=0)), 0).label("overdue_count"),
        func.coalesce(func.sum(case((FollowUpTask.due_date == today, 1), else_=0)), 0).label("due_today_count"),
        func.coalesce(func.sum(case((FollowUpTask.due_date > today, 1), else_=0)), 0).label("upcoming_count"),
        func.count(FollowUpTask.id).label("total_count"),
    ).where(FollowUpTask.status == "Pending")

    appt_stmt = select(
        func.coalesce(
            func.sum(
                case(
                    (
                        (Appointment.appointment_date >= today)
                        & (Appointment.next_follow_up_date.is_not(None))
                        & (Appointment.next_follow_up_date < today),
                        1,
                    ),
                    else_=0,
                )
            ),
            0,
        ).label("appt_overdue"),
        func.coalesce(
            func.sum(case((Appointment.appointment_date == today, 1), else_=0)), 0
        ).label("appt_due_today"),
        func.coalesce(
            func.sum(case((Appointment.appointment_date > today, 1), else_=0)), 0
        ).label("appt_upcoming"),
        func.coalesce(
            func.sum(case((Appointment.appointment_date < today, 1), else_=0)), 0
        ).label("appt_awaiting"),
        func.coalesce(
            func.sum(
                case(
                    (
                        (Appointment.appointment_date >= today)
                        & (Appointment.appointment_status.in_(("Pending Confirmation", "Booked"))),
                        1,
                    ),
                    else_=0,
                )
            ),
            0,
        ).label("appt_pending"),
        func.coalesce(
            func.sum(
                case(
                    (
                        (Appointment.appointment_date >= today)
                        & (Appointment.appointment_status == "Confirmed"),
                        1,
                    ),
                    else_=0,
                )
            ),
            0,
        ).label("appt_confirmed"),
        func.count(Appointment.id).label("appt_total"),
    ).where(Appointment.appointment_status.in_(("Pending Confirmation", "Confirmed", "Booked")))

    if not (scope in ("team", "all") and can_view_all):
        stmt = stmt.where(FollowUpTask.assigned_user_id == current_user.id)
        appt_stmt = appt_stmt.where(
            func.coalesce(Appointment.assigned_user_id, Appointment.created_by_id) == current_user.id
        )
    if practice_id:
        stmt = stmt.where(FollowUpTask.practice_id == practice_id)
        appt_stmt = appt_stmt.where(Appointment.practice_id == practice_id)

    row = (await db.execute(stmt)).one()
    arow = (await db.execute(appt_stmt)).one()
    return FollowUpCountsResponse(
        overdue_count=int(row.overdue_count or 0) + int(arow.appt_overdue or 0),
        due_today_count=int(row.due_today_count or 0) + int(arow.appt_due_today or 0),
        upcoming_count=int(row.upcoming_count or 0) + int(arow.appt_upcoming or 0),
        awaiting_outcome_count=int(arow.appt_awaiting or 0),
        pending_confirmation_count=int(arow.appt_pending or 0),
        confirmed_count=int(arow.appt_confirmed or 0),
        total_count=int(row.total_count or 0) + int(arow.appt_total or 0),
    )


@router.get("/queue", response_model=FollowUpQueueResponse, summary="Get Prioritized Follow-up Queue")
async def get_follow_up_queue(
    assigned_user_id: Optional[uuid.UUID] = Query(None),
    practice_id: Optional[uuid.UUID] = Query(None),
    scope: str = Query("mine", pattern="^(mine|team|all)$"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("followups:read")),
):
    """
    Returns prioritized follow-up queue:
    1. Overdue tasks (due_date < today)
    2. Due today tasks (due_date == today)
    3. Upcoming tasks (due_date > today)
    """
    today = get_current_work_date()
    perms = get_user_permissions(current_user)
    can_view_all = "production:read:team" in perms or "production:read:all" in perms or "followups:manage" in perms

    stmt = (
        select(FollowUpTask)
        .options(
            selectinload(FollowUpTask.patient).selectinload(Patient.practice),
            selectinload(FollowUpTask.assigned_user),
        )
        .where(FollowUpTask.status == "Pending")
    )

    if assigned_user_id and can_view_all:
        stmt = stmt.where(FollowUpTask.assigned_user_id == assigned_user_id)
    elif scope in ("team", "all") and can_view_all:
        pass
    else:
        stmt = stmt.where(FollowUpTask.assigned_user_id == current_user.id)

    if practice_id:
        stmt = stmt.where(FollowUpTask.practice_id == practice_id)

    tasks = (await db.execute(stmt)).scalars().all()

    # Fetch only the latest interaction per patient in one lightweight query
    latest_by_patient: Dict[uuid.UUID, PatientInteraction] = {}
    patient_ids = list({t.patient_id for t in tasks if t.patient_id})
    if patient_ids:
        subq = (
            select(
                PatientInteraction.patient_id,
                PatientInteraction.work_date,
                PatientInteraction.call_outcome,
                PatientInteraction.attempt_number,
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
        latest_rows = (
            await db.execute(select(subq).where(subq.c.rn == 1))
        ).all()
        for r in latest_rows:
            latest_by_patient[r.patient_id] = PatientInteraction(
                patient_id=r.patient_id,
                work_date=r.work_date,
                call_outcome=r.call_outcome,
                attempt_number=r.attempt_number,
            )

    overdue = []
    due_today = []
    upcoming = []

    for t in tasks:
        item = _to_task_read(t, latest_by_patient.get(t.patient_id))
        if t.due_date < today:
            overdue.append(item)
        elif t.due_date == today:
            due_today.append(item)
        else:
            upcoming.append(item)

    # Sort overdue by oldest due date first
    overdue.sort(key=lambda x: x.due_date)
    # Sort due today by due_time
    due_today.sort(key=lambda x: (x.due_time or "23:59"))
    # Sort upcoming nearest date first
    upcoming.sort(key=lambda x: x.due_date)

    return FollowUpQueueResponse(
        overdue=overdue,
        due_today=due_today,
        upcoming=upcoming,
        total_count=len(tasks),
    )


@router.patch("/{id}/cancel", summary="Cancel Follow-up Task")
async def cancel_follow_up_task(
    id: uuid.UUID,
    reason: str = Query(..., min_length=3),
    request: Request = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("followups:manage")),
):
    task = (await db.execute(select(FollowUpTask).where(FollowUpTask.id == id))).scalar_one_or_none()
    if not task:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Follow-up task not found.")

    task.status = "Cancelled"
    task.cancellation_reason = reason.strip()

    ip = get_client_ip(request) if request else None
    req_id = getattr(request.state, "request_id", None) if request and hasattr(request, "state") else None

    await record_audit_event(
        db=db,
        action="FOLLOW_UP_TASK_CANCELLED",
        entity_type="FollowUpTask",
        entity_id=str(task.id),
        user_id=current_user.id,
        ip_address=ip,
        request_id=req_id,
        new_values={"reason": reason},
    )
    await db.commit()
    return {"status": "success", "message": "Follow-up task cancelled."}


@router.patch("/{id}/reassign", summary="Reassign Follow-up Task")
async def reassign_follow_up_task(
    id: uuid.UUID,
    assigned_user_id: uuid.UUID = Query(...),
    request: Request = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("followups:manage")),
):
    task = (await db.execute(select(FollowUpTask).where(FollowUpTask.id == id))).scalar_one_or_none()
    if not task:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Follow-up task not found.")

    target_user = (await db.execute(select(User).where(User.id == assigned_user_id, User.is_active.is_(True)))).scalar_one_or_none()
    if not target_user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target user not found or inactive.")

    prev_user_id = task.assigned_user_id
    task.assigned_user_id = target_user.id

    await record_audit_event(
        db=db,
        action="FOLLOW_UP_TASK_REASSIGNED",
        entity_type="FollowUpTask",
        entity_id=str(task.id),
        user_id=current_user.id,
        ip_address=get_client_ip(request) if request else None,
        request_id=getattr(request.state, "request_id", None) if request and hasattr(request, "state") else None,
        new_values={"previous_user_id": str(prev_user_id), "new_user_id": str(target_user.id)},
    )
    await db.commit()
    return {"status": "success", "assigned_user_id": str(target_user.id), "assigned_user_name": target_user.full_name}
