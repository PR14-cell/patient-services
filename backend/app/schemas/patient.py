import re
from datetime import date, datetime
import uuid
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, ConfigDict, EmailStr, field_validator, model_validator


class PatientBase(BaseModel):
    full_name: str
    phone_number: str
    email: Optional[EmailStr] = None
    insurance_name: Optional[str] = None
    account_number: Optional[str] = None

    @model_validator(mode="before")
    @classmethod
    def clean_empty_strings(cls, data: Any) -> Any:
        if isinstance(data, dict):
            for k in ["email", "insurance_name", "account_number", "practice_id"]:
                if k in data and isinstance(data[k], str) and not data[k].strip():
                    data[k] = None
        return data

    @field_validator("full_name")
    @classmethod
    def validate_full_name(cls, v: str) -> str:
        cleaned = (v or "").strip()
        if not cleaned:
            raise ValueError("Full name is required.")
        return cleaned

    @field_validator("phone_number")
    @classmethod
    def validate_phone(cls, v: str) -> str:
        digits = re.sub(r"[^\d]", "", v or "")
        if len(digits) < 10:
            raise ValueError("Phone number must contain at least 10 digits.")
        return v.strip()


class PatientCreate(PatientBase):
    practice_id: Optional[uuid.UUID] = None


class PatientUpdate(BaseModel):
    practice_id: Optional[uuid.UUID] = None
    full_name: Optional[str] = None
    phone_number: Optional[str] = None
    email: Optional[EmailStr] = None
    insurance_name: Optional[str] = None
    account_number: Optional[str] = None
    is_active: Optional[bool] = None

    @field_validator("full_name")
    @classmethod
    def validate_update_full_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Full name cannot be blank.")
        return cleaned

    @model_validator(mode="before")
    @classmethod
    def clean_empty_update_strings(cls, data: Any) -> Any:
        if isinstance(data, dict):
            for k in ["email", "insurance_name", "practice_id"]:
                if k in data and isinstance(data[k], str) and not data[k].strip():
                    data[k] = None
        return data


class PatientRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    record_code: Optional[str] = None
    practice_id: uuid.UUID
    practice_name: Optional[str] = None
    full_name: str
    phone_number: str
    email: Optional[str] = None
    insurance_name: Optional[str] = None
    account_number: Optional[str] = None
    account_number_masked: Optional[str] = None
    is_active: bool
    created_at: datetime
    updated_at: datetime
    last_interaction_date: Optional[date] = None
    last_interaction_outcome: Optional[str] = None
    last_interaction_timestamp: Optional[datetime] = None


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
    record_code: Optional[str] = None
    practice_id: uuid.UUID
    practice_name: Optional[str] = None
    full_name: str
    phone_number: str
    email: Optional[str] = None
    insurance_name: Optional[str] = None
    account_number: Optional[str] = None
    account_number_masked: Optional[str] = None
    open_follow_ups: List[OpenFollowUpSummary] = []
    last_interaction: Optional[LastInteractionSummary] = None


class PatientChartHistoryItem(BaseModel):
    id: str
    category: str  # "chart" | "appointment"
    event_type: str
    summary: str
    details: Optional[str] = None
    changed_by_name: Optional[str] = None
    timestamp: datetime
    appointment_id: Optional[uuid.UUID] = None

