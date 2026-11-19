from datetime import datetime
import uuid
from typing import Optional
from pydantic import BaseModel, ConfigDict


class TeamBase(BaseModel):
    name: str
    description: Optional[str] = None
    lead_user_id: Optional[uuid.UUID] = None
    is_active: bool = True


class TeamCreate(TeamBase):
    organization_id: Optional[uuid.UUID] = None


class TeamUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    lead_user_id: Optional[uuid.UUID] = None
    is_active: Optional[bool] = None


class TeamRead(TeamBase):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    organization_id: uuid.UUID
    created_at: datetime
    updated_at: datetime
