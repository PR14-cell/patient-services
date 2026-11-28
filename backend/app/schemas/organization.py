from datetime import date
from typing import Optional
import uuid
from pydantic import BaseModel, ConfigDict, Field


class OrganizationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: Optional[uuid.UUID] = None
    organization_name: str = "Patient Services Hub"
    organization_subtitle: Optional[str] = "Healthcare Operations & Production Portal"
    logo_url: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    reporting_timezone: str = "America/New_York"
    current_work_date: date


class OrganizationUpdate(BaseModel):
    organization_name: Optional[str] = Field(None, min_length=1, max_length=255)
    organization_subtitle: Optional[str] = Field(None, max_length=255)
    logo_url: Optional[str] = None
