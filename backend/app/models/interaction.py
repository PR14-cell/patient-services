from datetime import date, datetime, timezone
from decimal import Decimal
import uuid
from typing import Optional
from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    String,
    Text,
    Time,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.db.base import Base, UUIDPrimaryKeyMixin, TimestampMixin
from app.db.encrypted_types import EncryptedText


class PatientInteraction(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Auditable record of every incoming or outgoing patient contact."""
    __tablename__ = "patient_interactions"

    organization_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("organizations.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    practice_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("practices.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    patient_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("patients.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    employee_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    sequence_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        nullable=False,
        index=True,
    )

    work_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    interaction_timestamp: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
        index=True,
    )

    call_direction: Mapped[str] = mapped_column(String(20), nullable=False, index=True)  # Incoming, Outgoing
    call_source: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)  # Mandatory when Outgoing
    attempt_number: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    call_outcome: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    notes: Mapped[str] = mapped_column(EncryptedText(), nullable=False)

    # Conditional outcome fields
    appointment_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    appointment_time: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    callback_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    callback_time: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    follow_up_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)

    # Organization-wide patient daily production attribution
    is_production_credited: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    credit_value: Mapped[Decimal] = mapped_column(Numeric(3, 2), default=Decimal("0.00"), nullable=False)
    credit_reason: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    credited_interaction_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("patient_interactions.id", ondelete="SET NULL"),
        nullable=True,
    )

    originating_follow_up_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("follow_up_tasks.id", ondelete="SET NULL"),
        nullable=True,
    )
    appointment_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("appointments.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )

    # Relationships (loaded explicitly via selectinload where needed to avoid over-fetching)
    patient: Mapped["Patient"] = relationship("Patient", back_populates="interactions")
    employee: Mapped["User"] = relationship("User", foreign_keys=[employee_id])
    practice: Mapped["Practice"] = relationship("Practice")
    appointment: Mapped[Optional["Appointment"]] = relationship("Appointment", foreign_keys=[appointment_id])
