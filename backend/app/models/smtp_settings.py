from datetime import datetime, timezone
import uuid
from typing import Optional
from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin, UUIDPrimaryKeyMixin
from app.db.encrypted_types import EncryptedText


class SMTPSettings(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Stores encrypted SMTP configuration (e.g., Gmail App Password) managed from Admin."""
    __tablename__ = "smtp_settings"

    is_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    host: Mapped[str] = mapped_column(String(255), default="smtp.gmail.com", nullable=False)
    port: Mapped[int] = mapped_column(Integer, default=587, nullable=False)
    use_tls: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    use_ssl: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    username: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    # Encrypted at rest with AES-256-GCM; never returned by API
    password_encrypted: Mapped[Optional[str]] = mapped_column(EncryptedText(), nullable=True)
    from_email: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    from_name: Mapped[str] = mapped_column(String(150), default="Patient Services Hub", nullable=False)
    app_base_url: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

    # Feature toggles
    enable_login_otp: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    enable_password_reset_email: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    enable_email_verification: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    enable_notifications: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class EmailVerificationToken(UUIDPrimaryKeyMixin, Base):
    """Single-use hashed token for verifying a user's email address."""
    __tablename__ = "email_verification_tokens"

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    used_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
