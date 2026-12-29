from datetime import datetime, timezone
import uuid
from typing import List, Optional
from sqlalchemy import Boolean, DateTime, Integer, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.db.base import Base, UUIDPrimaryKeyMixin, TimestampMixin


class Organization(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Represents the operating organization entity."""
    __tablename__ = "organizations"

    name: Mapped[str] = mapped_column(String(255), nullable=False, default="Patient Services Hub")
    subtitle: Mapped[Optional[str]] = mapped_column(String(255), nullable=True, default="Healthcare Operations & Production Portal")
    logo_url: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    tax_id_encrypted: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    tax_id_last4: Mapped[Optional[str]] = mapped_column(String(4), nullable=True)
    primary_contact_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    phone: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    email: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    address: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    city: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    state: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    zip_code: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    practices: Mapped[List["Practice"]] = relationship("Practice", back_populates="organization", cascade="all, delete-orphan")
    teams: Mapped[List["Team"]] = relationship("Team", back_populates="organization", cascade="all, delete-orphan")


class OrganizationSettings(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Configurable organization branding, tagline, and logo settings."""
    __tablename__ = "organization_settings"

    organization_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid(as_uuid=True),
        nullable=True,
        index=True,
    )
    organization_name: Mapped[str] = mapped_column(String(255), nullable=False, default="Patient Services Hub")
    organization_subtitle: Mapped[Optional[str]] = mapped_column(String(255), nullable=True, default="Healthcare Operations & Production Portal")
    logo_url: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    inactivity_timeout_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=15)
