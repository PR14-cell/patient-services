from datetime import date, datetime
import uuid
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, ConfigDict, EmailStr


class PatientBase(BaseModel):
    full_name: str
    phone_number: str
    email: Optional[EmailStr] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    zip_code: Optional[str] = None
    account_number: Optional[str] = None


class PatientCreate(PatientBase):
    practice_id: Optional[uuid.UUID] = None


class PatientUpdate(BaseModel):
    full_name: Optional[str] = None
    phone_number: Optional[str] = None
    email: Optional[EmailStr] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    zip_code: Optional[str] = None
    account_number: Optional[str] = None
    is_active: Optional[bool] = None


class PatientRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    practice_id: uuid.UUID
    full_name: str
    phone_number: str
    email: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    zip_code: Optional[str] = None
    account_number_masked: Optional[str] = None
    is_active: bool
    created_at: datetime
    updated_at: datetime


class OpenFollowUpSummary(BaseModel):
    id: uuid.UUID
    follow_up_type: str
    priority: str
    due_date: date
    due_time: Optional[str] = None
    notes: Optional[str] = None


class LastInteractionSummary(BaseModel):
    id: uuid.UUID
    work_date: date
    call_direction: str
    attempt_number: int
    call_outcome: str
    notes: str
    employee_name: str
    interaction_timestamp: datetime


class PatientLookupResult(BaseModel):
    id: uuid.UUID
    practice_id: uuid.UUID
    practice_name: Optional[str] = None
    full_name: str
    phone_number: str
    email: Optional[str] = None
    address: Optional[str] = None
    account_number_masked: Optional[str] = None
    open_follow_ups: List[OpenFollowUpSummary] = []
    last_interaction: Optional[LastInteractionSummary] = None
