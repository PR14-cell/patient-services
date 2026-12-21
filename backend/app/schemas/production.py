from datetime import date, datetime
from decimal import Decimal
import uuid
from typing import List, Optional
from pydantic import BaseModel, ConfigDict, Field


class DailyProductionSummary(BaseModel):
    work_date: date
    employee_id: Optional[uuid.UUID] = None
    employee_name: Optional[str] = None
    team_id: Optional[uuid.UUID] = None
    team_name: Optional[str] = None

    total_interactions: int = 0
    unique_patients_worked: int = 0
    patient_level_production_credits: int = 0
    non_creditable_additional_interactions: int = 0

    incoming_calls: int = 0
    outgoing_calls: int = 0
    appointments_booked: int = 0
    appointments_confirmed: int = 0
    cancellations: int = 0
    rescheduled: int = 0
    voicemails: int = 0
    callbacks_logged: int = 0
    others: int = 0
    period_days: int = 1

    callbacks_due_today: int = 0
    follow_ups_due_today: int = 0
    overdue_follow_ups: int = 0
    completed_follow_ups_today: int = 0

    target_value: Optional[int] = None
    target_percentage: Optional[float] = None


class EmployeeProductionItem(BaseModel):
    employee_id: uuid.UUID
    employee_name: str
    employee_code: Optional[str] = None
    team_id: Optional[uuid.UUID] = None
    team_name: Optional[str] = None
    total_interactions: int = 0
    unique_patients_worked: int = 0
    production_credits: int = 0
    non_creditable_interactions: int = 0
    target_value: Optional[int] = None
    target_percentage: Optional[float] = None


class ManagerMetricsResponse(BaseModel):
    work_date: date
    summary: DailyProductionSummary
    employee_breakdown: List[EmployeeProductionItem] = []


class ProductionTargetCreate(BaseModel):
    target_type: str = Field(..., pattern="^(User|Team)$")
    user_id: Optional[uuid.UUID] = None
    team_id: Optional[uuid.UUID] = None
    target_metric: str = "completed_interactions"
    target_period: str = "Daily"
    target_value: int = Field(..., gt=0)
    effective_from: date
    effective_to: Optional[date] = None


class ProductionTargetRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    target_type: str
    user_id: Optional[uuid.UUID] = None
    team_id: Optional[uuid.UUID] = None
    target_metric: str
    target_period: str
    target_value: int
    effective_from: date
    effective_to: Optional[date] = None
    created_at: datetime


class ProductionCorrectionCreate(BaseModel):
    ledger_id: Optional[uuid.UUID] = None
    interaction_id: Optional[uuid.UUID] = None
    new_employee_id: uuid.UUID
    reason: str = Field(..., min_length=5)
