from datetime import date, datetime, timezone
import uuid
from typing import List, Optional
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
    """Appointment bookings, confirmations, outcomes, and rescheduling chains."""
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
        index=True,
    )
    created_by_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    assigned_user_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )

    booking_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True, index=True)
    appointment_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    appointment_time: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    # Valid statuses: Pending Confirmation, Confirmed, Attended, No-Show, Cancelled, Rescheduled
    appointment_status: Mapped[str] = mapped_column(
        String(30), default="Pending Confirmation", nullable=False, index=True
    )
    next_follow_up_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True, index=True)
    rescheduled_from_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("appointments.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    notes: Mapped[Optional[str]] = mapped_column(EncryptedText(), nullable=True)
    outcome_recorded_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    outcome_recorded_by_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Relationships
    patient: Mapped["Patient"] = relationship("Patient", back_populates="appointments")
    practice: Mapped["Practice"] = relationship("Practice")
    created_by: Mapped["User"] = relationship("User", foreign_keys=[created_by_id])
    assigned_user: Mapped[Optional["User"]] = relationship("User", foreign_keys=[assigned_user_id])
    outcome_recorded_by: Mapped[Optional["User"]] = relationship("User", foreign_keys=[outcome_recorded_by_id])
    rescheduled_from: Mapped[Optional["Appointment"]] = relationship(
        "Appointment", remote_side="Appointment.id", foreign_keys=[rescheduled_from_id]
    )
    history: Mapped[List["AppointmentHistory"]] = relationship(
        "AppointmentHistory",
        back_populates="appointment",
        foreign_keys="AppointmentHistory.appointment_id",
        order_by="AppointmentHistory.changed_at.desc()",
    )


class AppointmentHistory(UUIDPrimaryKeyMixin, Base):
    """Immutable audit timeline for appointment bookings, status updates, notes, and reschedules."""
    __tablename__ = "appointment_history"

    appointment_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("appointments.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    new_appointment_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("appointments.id", ondelete="SET NULL"),
        nullable=True,
    )
    event_type: Mapped[str] = mapped_column(String(30), nullable=False, index=True)
    previous_status: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    new_status: Mapped[str] = mapped_column(String(30), nullable=False)
    old_appointment_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    old_appointment_time: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    new_appointment_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    new_appointment_time: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    reason: Mapped[Optional[str]] = mapped_column(EncryptedText(), nullable=True)
    changed_by_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    changed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
        index=True,
    )

    appointment: Mapped["Appointment"] = relationship(
        "Appointment", back_populates="history", foreign_keys=[appointment_id]
    )
    changed_by: Mapped["User"] = relationship("User", foreign_keys=[changed_by_id])
