from datetime import date
import math
from typing import List, Optional
import uuid
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_client_ip
from app.api.v1.endpoints.patients import _build_patient_search_conditions, _decrypt_account_number
from app.db.session import get_db
from app.models.follow_up import FollowUpTask
from app.models.interaction import PatientInteraction
from app.models.patient import Patient
from app.models.user import User
from app.permissions.rbac import get_user_permissions, require_permission
from app.schemas.interaction import (
    InteractionCreate,
    InteractionRead,
    OutcomeDrilldownResponse,
    OutcomeInteractionRow,
)
from app.services.audit_service import record_audit_event
from app.services.interaction_service import get_current_work_date, process_patient_interaction

router = APIRouter(prefix="/interactions", tags=["Patient Interactions"])


def _to_interaction_read(i: PatientInteraction) -> InteractionRead:
    emp_name = i.employee.full_name if getattr(i, "employee", None) else "Unknown"
    patient_name = i.patient.full_name if getattr(i, "patient", None) else None
    patient_record_code = i.patient.record_code if getattr(i, "patient", None) else None
    return InteractionRead(
        id=i.id,
        patient_id=i.patient_id,
        patient_record_code=patient_record_code,
        patient_name=patient_name,
        practice_id=i.practice_id,
        employee_id=i.employee_id,
        employee_name=emp_name,
        sequence_id=i.sequence_id,
        work_date=i.work_date,
        interaction_timestamp=i.interaction_timestamp,
        call_direction=i.call_direction,
        call_source=i.call_source,
        attempt_number=i.attempt_number,
        call_outcome=i.call_outcome,
        notes=i.notes,
        appointment_date=i.appointment_date,
        appointment_time=i.appointment_time,
        callback_date=i.callback_date,
        callback_time=i.callback_time,
        follow_up_date=i.follow_up_date,
        is_production_credited=i.is_production_credited,
        credit_value=i.credit_value,
        credit_reason=i.credit_reason,
        credited_interaction_id=i.credited_interaction_id,
        originating_follow_up_id=i.originating_follow_up_id,
        appointment_id=i.appointment_id,
    )


@router.post("", response_model=InteractionRead, status_code=status.HTTP_201_CREATED, summary="Record New Interaction")
async def record_interaction(
    interaction_in: InteractionCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("interactions:create")),
):
    ip = get_client_ip(request)
    req_id = getattr(request.state, "request_id", None)

    try:
        interaction = await process_patient_interaction(
            db=db,
            interaction_in=interaction_in,
            current_user=current_user,
            ip_address=ip,
            request_id=req_id,
        )
        await db.commit()
    except ValueError as e:
        await db.rollback()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))

    # Eagerly reload with employee and patient
    reloaded = (
        await db.execute(
            select(PatientInteraction)
            .options(
                selectinload(PatientInteraction.employee),
                selectinload(PatientInteraction.patient),
            )
            .where(PatientInteraction.id == interaction.id)
        )
    ).scalar_one()

    return _to_interaction_read(reloaded)


_OUTCOME_ALIASES = {
    "booked": "appointment booked",
    "appointment booked": "appointment booked",
    "cancelled": "cancellation",
    "cancellation": "cancellation",
    "callback": "call back",
    "call back": "call back",
    "voicemail": "voicemail",
    "confirmed": "confirmed",
    "rescheduled": "rescheduled",
    "others": "others",
}


@router.get("/by-outcome", response_model=OutcomeDrilldownResponse, summary="List Interactions by Outcome, Direction, Credit, or Unique Patient")
async def get_interactions_by_outcome(
    outcome: Optional[str] = Query(None, description="Outcome name or alias (e.g. Confirmed, Booked, Voicemail)"),
    call_direction: Optional[str] = Query(None, pattern="^(Incoming|Outgoing)$"),
    credited: Optional[bool] = Query(None, description="Filter by production credit status"),
    unique_patients: bool = Query(False, description="Return only the latest interaction per unique patient"),
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    practice_id: Optional[uuid.UUID] = Query(None),
    employee_id: Optional[uuid.UUID] = Query(None),
    team_id: Optional[uuid.UUID] = Query(None),
    q: Optional[str] = Query(None, description="Search by patient name, record ID, phone, account #, or insurance"),
    sort: str = Query("desc", pattern="^(asc|desc)$"),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("interactions:read")),
):
    perms = get_user_permissions(current_user)
    can_view_all = "production:read:team" in perms or "production:read:all" in perms

    if employee_id and employee_id != current_user.id and not can_view_all:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Insufficient permissions to view another employee's interactions.",
        )

    range_start = start_date or get_current_work_date()
    range_end = end_date or range_start
    if range_start > range_end:
        range_start, range_end = range_end, range_start

    filters = [PatientInteraction.work_date.between(range_start, range_end)]
    if not can_view_all:
        filters.append(PatientInteraction.employee_id == current_user.id)
    elif employee_id:
        filters.append(PatientInteraction.employee_id == employee_id)

    if practice_id:
        filters.append(PatientInteraction.practice_id == practice_id)
    if call_direction:
        filters.append(PatientInteraction.call_direction == call_direction)
    if credited is not None:
        filters.append(PatientInteraction.is_production_credited.is_(credited))
    if outcome and outcome.strip():
        norm_outcome = _OUTCOME_ALIASES.get(outcome.strip().lower(), outcome.strip().lower())
        filters.append(func.lower(PatientInteraction.call_outcome) == norm_outcome)

    join_user = bool(team_id and can_view_all)
    join_patient = bool(q and q.strip())

    count_stmt = select(func.count(PatientInteraction.id)).select_from(PatientInteraction)
    data_stmt = (
        select(PatientInteraction)
        .options(
            selectinload(PatientInteraction.patient),
            selectinload(PatientInteraction.practice),
            selectinload(PatientInteraction.employee),
            selectinload(PatientInteraction.appointment),
        )
    )

    if join_user:
        count_stmt = count_stmt.join(User, PatientInteraction.employee_id == User.id)
        data_stmt = data_stmt.join(User, PatientInteraction.employee_id == User.id)
        filters.append(User.team_id == team_id)

    if join_patient:
        pat_conds = or_(*_build_patient_search_conditions(q.strip()))
        count_stmt = count_stmt.join(Patient, PatientInteraction.patient_id == Patient.id)
        data_stmt = data_stmt.join(Patient, PatientInteraction.patient_id == Patient.id)
        filters.append(pat_conds)

    order_cols = (
        (PatientInteraction.work_date.asc(), PatientInteraction.interaction_timestamp.asc(), PatientInteraction.id.asc())
        if sort == "asc"
        else (PatientInteraction.work_date.desc(), PatientInteraction.interaction_timestamp.desc(), PatientInteraction.id.desc())
    )
    offset = (page - 1) * page_size

    if unique_patients:
        rn_stmt = select(
            PatientInteraction.id.label("int_id"),
            func.row_number()
            .over(
                partition_by=PatientInteraction.patient_id,
                order_by=(
                    PatientInteraction.work_date.desc(),
                    PatientInteraction.interaction_timestamp.desc(),
                    PatientInteraction.id.desc(),
                ),
            )
            .label("rn"),
        ).select_from(PatientInteraction)
        if join_user:
            rn_stmt = rn_stmt.join(User, PatientInteraction.employee_id == User.id)
        if join_patient:
            rn_stmt = rn_stmt.join(Patient, PatientInteraction.patient_id == Patient.id)
        rn_subq = rn_stmt.where(*filters).subquery()

        total = int(
            (await db.execute(select(func.count()).select_from(rn_subq).where(rn_subq.c.rn == 1))).scalar() or 0
        )
        interactions = (
            await db.execute(
                select(PatientInteraction)
                .join(rn_subq, PatientInteraction.id == rn_subq.c.int_id)
                .options(
                    selectinload(PatientInteraction.patient),
                    selectinload(PatientInteraction.practice),
                    selectinload(PatientInteraction.employee),
                    selectinload(PatientInteraction.appointment),
                )
                .where(rn_subq.c.rn == 1)
                .order_by(*order_cols)
                .offset(offset)
                .limit(page_size)
            )
        ).scalars().all()
    else:
        count_stmt = count_stmt.where(*filters)
        total = int((await db.execute(count_stmt)).scalar() or 0)
        interactions = (
            await db.execute(data_stmt.where(*filters).order_by(*order_cols).offset(offset).limit(page_size))
        ).scalars().all()

    # Load latest linked FollowUpTask status for non-appointment interactions in one query
    follow_up_status_by_int: dict[uuid.UUID, str] = {}
    int_ids_without_appt = [i.id for i in interactions if not i.appointment]
    if int_ids_without_appt:
        fu_rows = (
            await db.execute(
                select(FollowUpTask.source_interaction_id, FollowUpTask.status)
                .where(FollowUpTask.source_interaction_id.in_(int_ids_without_appt))
                .order_by(FollowUpTask.created_at.asc(), FollowUpTask.id.asc())
            )
        ).all()
        for src_id, fu_status in fu_rows:
            follow_up_status_by_int[src_id] = fu_status

    items: List[OutcomeInteractionRow] = []
    for i in interactions:
        p = i.patient
        appt = i.appointment
        if appt:
            current_status = "Pending Confirmation" if appt.appointment_status == "Booked" else appt.appointment_status
        elif i.id in follow_up_status_by_int:
            current_status = f"Follow-up: {follow_up_status_by_int[i.id]}"
        else:
            current_status = i.call_outcome

        items.append(
            OutcomeInteractionRow(
                interaction_id=i.id,
                patient_id=i.patient_id,
                patient_record_code=p.record_code if p else None,
                patient_name=p.full_name if p else "Unknown",
                phone_number=p.phone_number if p else "",
                account_number=_decrypt_account_number(p) if p else None,
                account_number_masked=f"***-**-{p.account_number_last4}" if p and p.account_number_last4 else None,
                practice_id=i.practice_id,
                practice_name=i.practice.name if i.practice else None,
                insurance_name=p.insurance_name if p else None,
                work_date=i.work_date,
                interaction_timestamp=i.interaction_timestamp,
                call_direction=i.call_direction,
                call_source=i.call_source,
                attempt_number=i.attempt_number,
                call_outcome=i.call_outcome,
                employee_id=i.employee_id,
                employee_name=i.employee.full_name if i.employee else "Unknown",
                notes=i.notes,
                current_status=current_status,
                appointment_id=appt.id if appt else None,
                appointment_date=appt.appointment_date if appt else i.appointment_date,
                appointment_time=appt.appointment_time if appt else i.appointment_time,
                is_production_credited=i.is_production_credited,
                credit_value=i.credit_value,
            )
        )

    total_pages = max(math.ceil(total / page_size), 1) if total > 0 else 1
    return OutcomeDrilldownResponse(
        items=items,
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages,
    )


@router.get("/patient/{id}", response_model=List[InteractionRead], summary="Get Patient Interaction History")
async def get_patient_interactions(
    id: uuid.UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("interactions:read")),
):
    stmt = (
        select(PatientInteraction)
        .options(
            selectinload(PatientInteraction.employee),
            selectinload(PatientInteraction.patient),
        )
        .where(PatientInteraction.patient_id == id)
        .order_by(PatientInteraction.interaction_timestamp.desc())
    )
    interactions = (await db.execute(stmt)).scalars().all()

    pat_code = None
    if interactions and interactions[0].patient:
        pat_code = interactions[0].patient.record_code
    else:
        pat_code = (await db.execute(select(Patient.record_code).where(Patient.id == id))).scalar_one_or_none()
    if pat_code is not None or interactions:
        await record_audit_event(
            db=db,
            action="PATIENT_VIEWED",
            entity_type="Patient",
            entity_id=str(id),
            user_id=current_user.id,
            ip_address=get_client_ip(request),
            request_id=getattr(request.state, "request_id", None),
            new_values={"patient_code": pat_code} if pat_code else None,
        )
        await db.commit()

    return [_to_interaction_read(i) for i in interactions]


async def _fetch_employee_interactions(
    db: AsyncSession,
    target_emp: uuid.UUID,
    start_date: date,
    end_date: Optional[date] = None,
    limit: int = 500,
) -> List[InteractionRead]:
    range_start = start_date
    range_end = end_date or start_date
    if range_start > range_end:
        range_start, range_end = range_end, range_start
    stmt = (
        select(PatientInteraction)
        .options(
            selectinload(PatientInteraction.employee),
            selectinload(PatientInteraction.patient),
        )
        .where(
            PatientInteraction.employee_id == target_emp,
            PatientInteraction.work_date.between(range_start, range_end),
        )
        .order_by(PatientInteraction.interaction_timestamp.desc(), PatientInteraction.id.desc())
        .limit(limit)
    )
    interactions = (await db.execute(stmt)).scalars().all()
    return [_to_interaction_read(i) for i in interactions]


@router.get("/today", response_model=List[InteractionRead], summary="Get Today's Interactions")
@router.get("/my/today", response_model=List[InteractionRead], summary="Get Current Employee's Today Interactions")
async def get_todays_interactions(
    employee_id: Optional[uuid.UUID] = Query(None),
    work_date: Optional[date] = Query(None),
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("interactions:read")),
):
    if employee_id and employee_id != current_user.id:
        perms = get_user_permissions(current_user)
        if "production:read:team" not in perms and "production:read:all" not in perms:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Insufficient permissions to inspect another employee's activity.",
            )
    range_start = start_date or work_date or get_current_work_date()
    range_end = end_date or work_date or range_start
    target_emp = employee_id or current_user.id
    return await _fetch_employee_interactions(db, target_emp=target_emp, start_date=range_start, end_date=range_end)


@router.get("/employee/{employee_id}", response_model=List[InteractionRead], summary="Get Employee Interactions for Work Date")
async def get_employee_interactions_by_date(
    employee_id: uuid.UUID,
    work_date: Optional[date] = Query(None),
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("interactions:read")),
):
    if employee_id != current_user.id:
        perms = get_user_permissions(current_user)
        if "production:read:team" not in perms and "production:read:all" not in perms:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Insufficient permissions to inspect another employee's activity.",
            )
    range_start = start_date or work_date or get_current_work_date()
    range_end = end_date or work_date or range_start
    return await _fetch_employee_interactions(db, target_emp=employee_id, start_date=range_start, end_date=range_end)
