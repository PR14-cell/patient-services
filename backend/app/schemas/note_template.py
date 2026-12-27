from datetime import datetime
import uuid
from typing import Optional
from pydantic import BaseModel, ConfigDict, Field, field_validator


class NoteTemplateBase(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    content: str = Field(..., min_length=1, max_length=2000)
    category: Optional[str] = Field(default="General", max_length=60)
    is_active: bool = True

    @field_validator("title", "content")
    @classmethod
    def validate_non_blank(cls, v: str) -> str:
        cleaned = (v or "").strip()
        if not cleaned:
            raise ValueError("Field cannot be blank.")
        return cleaned


class NoteTemplateCreate(NoteTemplateBase):
    is_global: bool = False


class NoteTemplateUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=120)
    content: Optional[str] = Field(default=None, min_length=1, max_length=2000)
    category: Optional[str] = Field(default=None, max_length=60)
    is_active: Optional[bool] = None

    @field_validator("title", "content")
    @classmethod
    def validate_optional_non_blank(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank.")
        return cleaned


class NoteTemplateRead(NoteTemplateBase):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    user_id: Optional[uuid.UUID] = None
    owner_name: Optional[str] = None
    is_global: bool = True
    created_at: datetime
    updated_at: datetime
