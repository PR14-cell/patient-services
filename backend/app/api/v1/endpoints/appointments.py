from typing import List
import uuid
from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db.session import get_db
from app.models.appointment import Appointment
from app.models.patient import Patient
from app.models.practice import Practice
from app.models.user import User
from app.permissions.rbac import require_permission
from app.schemas.appointment import AppointmentRead

router = APIRouter(prefix="/appointments", tags=["Appointments"])


def _to_appt_read(a: Appointment) -> AppointmentRead:
    return AppointmentRead(
        id=a.id,
        patient_id=a.patient_id,
        patient_name=a.patient.full_name if a.patient else "Unknown",
        practice_id=a.practice_id,
        practice_name=a.practice.name if a.practice else "Unknown",
        booked_by_interaction_id=a.booked_by_interaction_id,
        created_by_id=a.created_by_id,
        appointment_date=a.appointment_date,
        appointment_time=a.appointment_time,
        appointment_status=a.appointment_status,
        notes=a.notes,
        created_at=a.created_at,
    )


@router.get("/patient/{id}", response_model=List[AppointmentRead], summary="Get Patient Appointments")
async def get_patient_appointments(
    id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("appointments:read")),
):
    stmt = (
        select(Appointment)
        .options(selectinload(Appointment.patient), selectinload(Appointment.practice))
        .where(Appointment.patient_id == id)
        .order_by(Appointment.appointment_date.desc())
    )
    appts = (await db.execute(stmt)).scalars().all()
    return [_to_appt_read(a) for a in appts]


@router.get("/practice/{id}", response_model=List[AppointmentRead], summary="Get Practice Appointments")
async def get_practice_appointments(
    id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("appointments:read")),
):
    stmt = (
        select(Appointment)
        .options(selectinload(Appointment.patient), selectinload(Appointment.practice))
        .where(Appointment.practice_id == id)
        .order_by(Appointment.appointment_date.desc())
    )
    appts = (await db.execute(stmt)).scalars().all()
    return [_to_appt_read(a) for a in appts]
