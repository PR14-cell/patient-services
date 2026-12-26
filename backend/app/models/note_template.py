import uuid
from typing import Optional
from sqlalchemy import Boolean, ForeignKey, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin, UUIDPrimaryKeyMixin


class NoteTemplate(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Reusable quick-note templates (global admin defaults or per-user personal templates)."""
    __tablename__ = "note_templates"

    title: Mapped[str] = mapped_column(String(120), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    category: Mapped[Optional[str]] = mapped_column(String(60), nullable=True, default="General")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, index=True)
    # NULL = global/default template managed by admins; non-NULL = personal template owned by user
    user_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )

    owner: Mapped[Optional["User"]] = relationship("User", foreign_keys=[user_id])
