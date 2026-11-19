from datetime import datetime
import uuid
from typing import Optional
from pydantic import BaseModel, ConfigDict


class PracticeBase(BaseModel):
    name: str
    practice_code: str
    npi: Optional[str] = None
    contact_person: Optional[str] = None
    phone: Optional[str] = None
    fax: Optional[str] = None
    email: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    zip_code: Optional[str] = None
    time_zone: str = "America/New_York"
    is_active: bool = True


class PracticeCreate(PracticeBase):
    organization_id: Optional[uuid.UUID] = None


class PracticeUpdate(BaseModel):
    name: Optional[str] = None
    contact_person: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    is_active: Optional[bool] = None


class PracticeRead(PracticeBase):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    organization_id: uuid.UUID
    created_at: datetime
    updated_at: datetime
