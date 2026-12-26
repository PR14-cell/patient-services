from typing import Optional
from sqlalchemy import Boolean, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin, UUIDPrimaryKeyMixin


class NoteTemplate(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Reusable quick-note templates for patient interaction logging."""
    __tablename__ = "note_templates"

    title: Mapped[str] = mapped_column(String(120), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    category: Mapped[Optional[str]] = mapped_column(String(60), nullable=True, default="General")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, index=True)
