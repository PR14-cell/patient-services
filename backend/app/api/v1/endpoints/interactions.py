from datetime import date, datetime
from typing import List, Optional
import uuid
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_client_ip, get_current_active_user
from app.db.session import get_db
from app.models.interaction import PatientInteraction
from app.models.patient import Patient
from app.models.user import User
from app.permissions.rbac import get_user_permissions, require_permission
from app.schemas.interaction import InteractionCreate, InteractionRead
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
) -> List[InteractionRead]:
    range_end = end_date or start_date
    stmt = (
        select(PatientInteraction)
        .options(
            selectinload(PatientInteraction.employee),
            selectinload(PatientInteraction.patient),
        )
        .where(
            PatientInteraction.employee_id == target_emp,
            PatientInteraction.work_date.between(start_date, range_end),
        )
        .order_by(PatientInteraction.interaction_timestamp.desc())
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
