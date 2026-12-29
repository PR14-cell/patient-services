from datetime import datetime, timezone
import uuid
from typing import List, Optional
from sqlalchemy import Boolean, DateTime, ForeignKey, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.db.base import Base, UUIDPrimaryKeyMixin, TimestampMixin
from app.db.encrypted_types import EncryptedString


class Patient(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Patient demographics and identification record."""
    __tablename__ = "patients"

    practice_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("practices.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    full_name: Mapped[str] = mapped_column(String(150), nullable=False, index=True)
    # Non-PHI internal identifier for safe communication and audit logging (e.g. PT-1001)
    record_code: Mapped[Optional[str]] = mapped_column(String(20), unique=True, index=True, nullable=True)
    # Encrypted at rest (AES-256-GCM) with keyed HMAC blind index for exact search
    phone_number: Mapped[str] = mapped_column(EncryptedString(512), nullable=False)
    phone_number_bindex: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    phone_number_last4: Mapped[Optional[str]] = mapped_column(String(4), nullable=True, index=True)
    email: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    insurance_name: Mapped[Optional[str]] = mapped_column(String(150), nullable=True, index=True)
    # Legacy address columns preserved for historical data integrity; no longer exposed in UI/exports
    address: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    city: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    state: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    zip_code: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)

    # Encrypted Optional Account Number (AES-256-GCM)
    account_number_encrypted: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    account_number_bindex: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    account_number_last4: Mapped[Optional[str]] = mapped_column(String(4), nullable=True)

    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, index=True)

    # Relationships
    practice: Mapped["Practice"] = relationship("Practice", back_populates="patients")
    interactions: Mapped[List["PatientInteraction"]] = relationship(
        "PatientInteraction",
        back_populates="patient",
        passive_deletes=True,
        order_by="PatientInteraction.interaction_timestamp.desc()",
    )
    follow_up_tasks: Mapped[List["FollowUpTask"]] = relationship(
        "FollowUpTask",
        back_populates="patient",
        passive_deletes=True,
        order_by="FollowUpTask.due_date.asc()",
    )
    appointments: Mapped[List["Appointment"]] = relationship(
        "Appointment",
        back_populates="patient",
        passive_deletes=True,
        order_by="Appointment.appointment_date.asc()",
    )
