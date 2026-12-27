from datetime import datetime
import uuid
from typing import Optional
from pydantic import BaseModel, ConfigDict, field_validator


class TeamBase(BaseModel):
    name: str
    description: Optional[str] = None
    lead_user_id: Optional[uuid.UUID] = None
    is_active: bool = True

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        cleaned = (v or "").strip()
        if not cleaned:
            raise ValueError("Team name cannot be blank.")
        return cleaned


class TeamCreate(TeamBase):
    organization_id: Optional[uuid.UUID] = None


class TeamUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    lead_user_id: Optional[uuid.UUID] = None
    is_active: Optional[bool] = None

    @field_validator("name")
    @classmethod
    def validate_update_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Team name cannot be blank.")
        return cleaned


class TeamRead(TeamBase):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    organization_id: uuid.UUID
    created_at: datetime
    updated_at: datetime
