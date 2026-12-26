from datetime import date, datetime, timezone
import uuid
from typing import Optional
from sqlalchemy import (
    Date,
    DateTime,
    ForeignKey,
    String,
    Text,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.db.base import Base, UUIDPrimaryKeyMixin, TimestampMixin
from app.db.encrypted_types import EncryptedText


class Appointment(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Appointment bookings and rescheduling dates recorded from patient interactions."""
    __tablename__ = "appointments"

    patient_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("patients.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    practice_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("practices.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    booked_by_interaction_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("patient_interactions.id", ondelete="RESTRICT"),
        nullable=False,
    )
    created_by_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )

    appointment_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    appointment_time: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    appointment_status: Mapped[str] = mapped_column(String(30), default="Booked", nullable=False, index=True)
    rescheduled_from_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("appointments.id", ondelete="SET NULL"),
        nullable=True,
    )
    notes: Mapped[Optional[str]] = mapped_column(EncryptedText(), nullable=True)

    # Relationships
    patient: Mapped["Patient"] = relationship("Patient", back_populates="appointments")
    practice: Mapped["Practice"] = relationship("Practice")
    created_by: Mapped["User"] = relationship("User", foreign_keys=[created_by_id])
