from datetime import date, datetime
import uuid
from typing import Optional
from pydantic import BaseModel, ConfigDict


class AppointmentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    patient_id: uuid.UUID
    patient_name: Optional[str] = None
    practice_id: uuid.UUID
    practice_name: Optional[str] = None
    booked_by_interaction_id: uuid.UUID
    created_by_id: uuid.UUID
    appointment_date: date
    appointment_time: Optional[str] = None
    appointment_status: str
    notes: Optional[str] = None
    created_at: datetime
