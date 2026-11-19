from datetime import datetime
from typing import List, Optional
import uuid
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_client_ip, get_current_active_user
from app.db.session import get_db
from app.models.interaction import PatientInteraction
from app.models.user import User
from app.permissions.rbac import require_permission
from app.schemas.interaction import InteractionCreate, InteractionRead
from app.services.interaction_service import get_current_work_date, process_patient_interaction

router = APIRouter(prefix="/interactions", tags=["Patient Interactions"])


def _to_interaction_read(i: PatientInteraction) -> InteractionRead:
    emp_name = i.employee.full_name if i.employee else "Unknown"
    return InteractionRead(
        id=i.id,
        patient_id=i.patient_id,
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

    # Eagerly reload with employee
    reloaded = (
        await db.execute(
            select(PatientInteraction)
            .options(selectinload(PatientInteraction.employee))
            .where(PatientInteraction.id == interaction.id)
        )
    ).scalar_one()

    return _to_interaction_read(reloaded)


@router.get("/patient/{id}", response_model=List[InteractionRead], summary="Get Patient Interaction History")
async def get_patient_interactions(
    id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("interactions:read")),
):
    stmt = (
        select(PatientInteraction)
        .options(selectinload(PatientInteraction.employee))
        .where(PatientInteraction.patient_id == id)
        .order_by(PatientInteraction.interaction_timestamp.desc())
    )
    interactions = (await db.execute(stmt)).scalars().all()
    return [_to_interaction_read(i) for i in interactions]


@router.get("/today", response_model=List[InteractionRead], summary="Get Today's Interactions")
async def get_todays_interactions(
    employee_id: Optional[uuid.UUID] = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("interactions:read")),
):
    work_date = get_current_work_date()
    target_emp = employee_id or current_user.id

    stmt = (
        select(PatientInteraction)
        .options(selectinload(PatientInteraction.employee))
        .where(
            PatientInteraction.employee_id == target_emp,
            PatientInteraction.work_date == work_date,
        )
        .order_by(PatientInteraction.interaction_timestamp.desc())
    )
    interactions = (await db.execute(stmt)).scalars().all()
    return [_to_interaction_read(i) for i in interactions]
