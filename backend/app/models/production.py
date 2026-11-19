from datetime import date, datetime, timezone
from decimal import Decimal
import uuid
from typing import Optional
from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.db.base import Base, UUIDPrimaryKeyMixin, TimestampMixin


class ProductionLedger(UUIDPrimaryKeyMixin, Base):
    """
    Organization-wide patient daily production credit ledger.
    Enforces the critical business rule:
    ONE patient can generate a maximum of ONE patient-level production credit per organization work date.
    """
    __tablename__ = "production_ledger"
    __table_args__ = (
        UniqueConstraint("organization_id", "patient_id", "work_date", name="uq_org_patient_work_date"),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("organizations.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    patient_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("patients.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    work_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    interaction_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("patient_interactions.id", ondelete="RESTRICT"),
        unique=True,
        nullable=False,
        index=True,
    )
    credited_employee_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    practice_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("practices.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    credit_value: Mapped[Decimal] = mapped_column(Numeric(3, 2), default=Decimal("1.00"), nullable=False)
    credit_status: Mapped[str] = mapped_column(String(30), default="Credited", nullable=False, index=True)
    reversal_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    reversed_by_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    # Relationships
    interaction: Mapped["PatientInteraction"] = relationship("PatientInteraction", foreign_keys=[interaction_id])
    credited_employee: Mapped["User"] = relationship("User", foreign_keys=[credited_employee_id])
    patient: Mapped["Patient"] = relationship("Patient", foreign_keys=[patient_id])
    practice: Mapped["Practice"] = relationship("Practice", foreign_keys=[practice_id])


class ProductionTarget(UUIDPrimaryKeyMixin, Base):
    """Configurable employee and team production targets."""
    __tablename__ = "production_targets"
    __table_args__ = (
        CheckConstraint(
            "(target_type = 'User' AND user_id IS NOT NULL AND team_id IS NULL) OR "
            "(target_type = 'Team' AND team_id IS NOT NULL AND user_id IS NULL)",
            name="chk_target_assignment",
        ),
    )

    target_type: Mapped[str] = mapped_column(String(20), nullable=False)  # User, Team
    user_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    team_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("teams.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )

    target_metric: Mapped[str] = mapped_column(String(50), default="completed_interactions", nullable=False)
    target_period: Mapped[str] = mapped_column(String(20), default="Daily", nullable=False)  # Daily, Weekly, Monthly
    target_value: Mapped[int] = mapped_column(Integer, nullable=False)

    effective_from: Mapped[date] = mapped_column(Date, nullable=False)
    effective_to: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    created_by_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )


class ProductionCorrectionLog(UUIDPrimaryKeyMixin, Base):
    """Forensic audit log for managerial modifications to production attribution."""
    __tablename__ = "production_corrections"

    ledger_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("production_ledger.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    previous_employee_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    new_employee_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    corrected_by_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    corrected_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )
