from datetime import date, datetime
import uuid
from typing import Any, List, Optional
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class AppointmentHistoryRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    appointment_id: uuid.UUID
    new_appointment_id: Optional[uuid.UUID] = None
    event_type: str
    previous_status: Optional[str] = None
    new_status: str
    old_appointment_date: Optional[date] = None
    old_appointment_time: Optional[str] = None
    new_appointment_date: Optional[date] = None
    new_appointment_time: Optional[str] = None
    reason: Optional[str] = None
    changed_by_id: uuid.UUID
    changed_by_name: Optional[str] = None
    changed_at: datetime


class AppointmentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    patient_id: uuid.UUID
    patient_record_code: Optional[str] = None
    patient_name: Optional[str] = None
    patient_phone: Optional[str] = None
    patient_account_number: Optional[str] = None
    patient_account_masked: Optional[str] = None
    insurance_name: Optional[str] = None
    practice_id: uuid.UUID
    practice_name: Optional[str] = None
    booked_by_interaction_id: uuid.UUID
    created_by_id: uuid.UUID
    assigned_user_id: Optional[uuid.UUID] = None
    assigned_user_name: Optional[str] = None
    booking_date: Optional[date] = None
    appointment_date: date
    appointment_time: Optional[str] = None
    appointment_status: str
    next_follow_up_date: Optional[date] = None
    rescheduled_from_id: Optional[uuid.UUID] = None
    rescheduled_from_date: Optional[date] = None
    rescheduled_from_time: Optional[str] = None
    notes: Optional[str] = None
    last_contact_date: Optional[date] = None
    last_outcome: Optional[str] = None
    is_awaiting_outcome: bool = False
    is_overdue: bool = False
    history_count: int = 0
    outcome_recorded_at: Optional[datetime] = None
    outcome_recorded_by_name: Optional[str] = None
    created_at: datetime
    updated_at: Optional[datetime] = None


class AppointmentStatusUpdate(BaseModel):
    status: str = Field(..., pattern="^(Pending Confirmation|Confirmed|Attended|No-Show|Cancelled)$")
    notes: Optional[str] = None
    next_follow_up_date: Optional[date] = None

    @model_validator(mode="before")
    @classmethod
    def clean_empty(cls, data: Any) -> Any:
        if isinstance(data, dict):
            for k in ("notes", "next_follow_up_date"):
                if k in data and isinstance(data[k], str) and not data[k].strip():
                    data[k] = None
        return data


class AppointmentRescheduleRequest(BaseModel):
    new_appointment_date: date
    new_appointment_time: Optional[str] = None
    reason: Optional[str] = None
    next_follow_up_date: Optional[date] = None

    @model_validator(mode="before")
    @classmethod
    def clean_empty(cls, data: Any) -> Any:
        if isinstance(data, dict):
            for k in ("new_appointment_time", "reason", "next_follow_up_date"):
                if k in data and isinstance(data[k], str) and not data[k].strip():
                    data[k] = None
        return data


class AppointmentNoteCreate(BaseModel):
    note: str = Field(..., min_length=1, max_length=2000)
    next_follow_up_date: Optional[date] = None

    @field_validator("note")
    @classmethod
    def validate_note(cls, v: str) -> str:
        cleaned = (v or "").strip()
        if not cleaned:
            raise ValueError("Note cannot be blank.")
        return cleaned

    @model_validator(mode="before")
    @classmethod
    def clean_empty(cls, data: Any) -> Any:
        if isinstance(data, dict) and "next_follow_up_date" in data:
            v = data["next_follow_up_date"]
            if isinstance(v, str) and not v.strip():
                data["next_follow_up_date"] = None
        return data


class AppointmentQueueCounts(BaseModel):
    all: int = 0
    pending_confirmation: int = 0
    confirmed: int = 0
    due_today: int = 0
    upcoming: int = 0
    awaiting_outcome: int = 0
    completed: int = 0
    overdue: int = 0


class AppointmentQueueResponse(BaseModel):
    pending_confirmation: List[AppointmentRead] = []
    confirmed: List[AppointmentRead] = []
    due_today: List[AppointmentRead] = []
    upcoming: List[AppointmentRead] = []
    awaiting_outcome: List[AppointmentRead] = []
    completed: List[AppointmentRead] = []
    overdue: List[AppointmentRead] = []
    all_items: List[AppointmentRead] = []
    counts: AppointmentQueueCounts = AppointmentQueueCounts()
