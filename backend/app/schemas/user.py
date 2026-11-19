from datetime import datetime
import uuid
from typing import List, Optional
from pydantic import BaseModel, ConfigDict, EmailStr


class RoleSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    description: Optional[str] = None


class UserBase(BaseModel):
    email: EmailStr
    full_name: str
    employee_code: Optional[str] = None
    team_id: Optional[uuid.UUID] = None


class UserCreate(UserBase):
    password: str
    role_names: List[str] = ["employee"]


class UserUpdate(BaseModel):
    full_name: Optional[str] = None
    employee_code: Optional[str] = None
    team_id: Optional[uuid.UUID] = None
    is_active: Optional[bool] = None
    role_names: Optional[List[str]] = None


class UserRead(UserBase):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    is_active: bool
    is_verified: bool
    must_change_password: bool
    mfa_enabled: bool
    last_login_at: Optional[datetime] = None
    roles: List[RoleSummary] = []
    permissions: List[str] = []
    created_at: datetime
    updated_at: datetime
