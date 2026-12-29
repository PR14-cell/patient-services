from datetime import date, datetime
import uuid
from typing import Optional
from pydantic import BaseModel, ConfigDict, Field


class FollowUpTaskCreate(BaseModel):
    patient_id: uuid.UUID
    practice_id: Optional[uuid.UUID] = None
    assigned_user_id: Optional[uuid.UUID] = None
    follow_up_type: str = "General Follow-up"
    priority: str = "Medium"
    due_date: date
    due_time: Optional[str] = None
    notes: Optional[str] = None


class FollowUpTaskRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    patient_id: uuid.UUID
    patient_record_code: Optional[str] = None
    patient_name: Optional[str] = None
    patient_phone: Optional[str] = None
    patient_account_number: Optional[str] = None
    patient_account_masked: Optional[str] = None
    practice_id: uuid.UUID
    practice_name: Optional[str] = None
    insurance_name: Optional[str] = None
    assigned_user_id: uuid.UUID
    assigned_user_name: Optional[str] = None
    source_interaction_id: uuid.UUID
    sequence_id: uuid.UUID
    follow_up_type: str
    priority: str
    status: str
    due_date: date
    due_time: Optional[str] = None
    notes: Optional[str] = None
    last_interaction_date: Optional[date] = None
    last_outcome: Optional[str] = None
    current_attempt_number: Optional[int] = None
    completed_at: Optional[datetime] = None
    resolution_interaction_id: Optional[uuid.UUID] = None
    created_at: datetime


class FollowUpQueueResponse(BaseModel):
    overdue: list[FollowUpTaskRead] = []
    due_today: list[FollowUpTaskRead] = []
    upcoming: list[FollowUpTaskRead] = []
    total_count: int = 0


class FollowUpCountsResponse(BaseModel):
    overdue_count: int = 0
    due_today_count: int = 0
    upcoming_count: int = 0
    awaiting_outcome_count: int = 0
    pending_confirmation_count: int = 0
    confirmed_count: int = 0
    total_count: int = 0
