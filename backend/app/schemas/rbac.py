from datetime import datetime
import uuid
from typing import List, Optional
from pydantic import BaseModel, ConfigDict


class PermissionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    permission_key: str
    description: Optional[str] = None
    created_at: datetime


class RoleRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    description: Optional[str] = None
    is_system_role: bool
    permissions: List[PermissionRead] = []
    created_at: datetime
