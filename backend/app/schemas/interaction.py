from datetime import date, datetime
from decimal import Decimal
import uuid
from typing import Any, Optional
from pydantic import BaseModel, ConfigDict, Field, model_validator


class InteractionCreate(BaseModel):
    patient_id: uuid.UUID
    practice_id: Optional[uuid.UUID] = None
    call_direction: str = Field(..., pattern="^(Incoming|Outgoing)$")
    call_source: Optional[str] = None
    call_outcome: str
    notes: str = Field(..., min_length=1)

    # Conditional outcome fields
    appointment_date: Optional[date] = None
    appointment_time: Optional[str] = None
    callback_date: Optional[date] = None
    callback_time: Optional[str] = None
    follow_up_date: Optional[date] = None

    originating_follow_up_id: Optional[uuid.UUID] = None
    appointment_id: Optional[uuid.UUID] = None
    complete_follow_up: bool = True

    @model_validator(mode="before")
    @classmethod
    def clean_empty_strings(cls, data: Any) -> Any:
        if isinstance(data, dict):
            for k, v in list(data.items()):
                if isinstance(v, str) and not v.strip():
                    if k in {
                        "appointment_date",
                        "appointment_time",
                        "callback_date",
                        "callback_time",
                        "follow_up_date",
                        "originating_follow_up_id",
                        "appointment_id",
                        "practice_id",
                        "call_source",
                    }:
                        data[k] = None
        return data

    @model_validator(mode="after")
    def validate_conditional_fields(self) -> "InteractionCreate":
        if self.call_direction == "Outgoing" and not self.call_source:
            raise ValueError("Call source is mandatory when call direction is Outgoing.")
        if not (self.notes or "").strip():
            raise ValueError("Interaction notes cannot be blank.")
        self.notes = self.notes.strip()

        outcome = self.call_outcome.strip().lower()
        if outcome == "appointment booked" and not self.appointment_date:
            raise ValueError("Appointment date is required when outcome is 'Appointment Booked'.")

        if outcome == "rescheduled" and not self.appointment_date:
            raise ValueError("New appointment date is required when outcome is 'Rescheduled'.")

        if outcome == "call back" and not self.callback_date:
            raise ValueError("Callback date is required when outcome is 'Call Back'.")

        return self


class InteractionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    patient_id: uuid.UUID
    patient_record_code: Optional[str] = None
    patient_name: Optional[str] = None
    practice_id: uuid.UUID
    employee_id: uuid.UUID
    employee_name: Optional[str] = None
    sequence_id: uuid.UUID
    work_date: date
    interaction_timestamp: datetime
    call_direction: str
    call_source: Optional[str] = None
    attempt_number: int
    call_outcome: str
    notes: str
    appointment_date: Optional[date] = None
    appointment_time: Optional[str] = None
    callback_date: Optional[date] = None
    callback_time: Optional[str] = None
    follow_up_date: Optional[date] = None
    is_production_credited: bool
    credit_value: Decimal
    credit_reason: Optional[str] = None
    credited_interaction_id: Optional[uuid.UUID] = None
    originating_follow_up_id: Optional[uuid.UUID] = None
    appointment_id: Optional[uuid.UUID] = None


class OutcomeInteractionRow(BaseModel):
    interaction_id: uuid.UUID
    patient_id: uuid.UUID
    patient_record_code: Optional[str] = None
    patient_name: str
    phone_number: str
    account_number: Optional[str] = None
    account_number_masked: Optional[str] = None
    practice_id: uuid.UUID
    practice_name: Optional[str] = None
    insurance_name: Optional[str] = None
    work_date: date
    interaction_timestamp: datetime
    call_direction: str
    call_source: Optional[str] = None
    attempt_number: int
    call_outcome: str
    employee_id: uuid.UUID
    employee_name: Optional[str] = None
    notes: str
    current_status: str
    appointment_id: Optional[uuid.UUID] = None
    appointment_date: Optional[date] = None
    appointment_time: Optional[str] = None
    is_production_credited: bool
    credit_value: Decimal


class OutcomeDrilldownResponse(BaseModel):
    items: list[OutcomeInteractionRow] = []
    total: int = 0
    page: int = 1
    page_size: int = 20
    total_pages: int = 1
