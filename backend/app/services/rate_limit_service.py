from datetime import datetime, timedelta, timezone
from typing import Optional, Tuple
import uuid
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.otp import LoginOTPChallenge
from app.models.user import LoginAttempt

MAX_FAILED_ATTEMPTS = 5          # Per (identifier, ip) pair
MAX_IP_FAILED_ATTEMPTS = 15      # Per source IP (stops stuffing while reducing NAT false lockouts)
MAX_ID_FAILED_ATTEMPTS = 20      # Per identifier across all IPs (mitigates 5-try account lockout DoS)
WINDOW_MINUTES = 15

MAX_OTP_REQUESTS = 3
OTP_WINDOW_MINUTES = 15


async def check_login_rate_limit(
    db: AsyncSession,
    identifier: str,
    ip_address: str,
) -> Tuple[bool, int]:
    """Checks failed login attempts across (identifier, ip), per-IP, and per-identifier windows."""
    cutoff = datetime.now(timezone.utc) - timedelta(minutes=WINDOW_MINUTES)
    clean_id = identifier.lower().strip()

    pair_query = select(func.count(LoginAttempt.id)).where(
        LoginAttempt.identifier == clean_id,
        LoginAttempt.ip_address == ip_address,
        LoginAttempt.is_successful.is_(False),
        LoginAttempt.attempted_at >= cutoff,
    )
    pair_failed_count = (await db.execute(pair_query)).scalar() or 0

    id_query = select(func.count(LoginAttempt.id)).where(
        LoginAttempt.identifier == clean_id,
        LoginAttempt.is_successful.is_(False),
        LoginAttempt.attempted_at >= cutoff,
    )
    id_failed_count = (await db.execute(id_query)).scalar() or 0

    ip_query = select(func.count(LoginAttempt.id)).where(
        LoginAttempt.ip_address == ip_address,
        LoginAttempt.is_successful.is_(False),
        LoginAttempt.attempted_at >= cutoff,
    )
    ip_failed_count = (await db.execute(ip_query)).scalar() or 0

    if (
        pair_failed_count >= MAX_FAILED_ATTEMPTS
        or ip_failed_count >= MAX_IP_FAILED_ATTEMPTS
        or id_failed_count >= MAX_ID_FAILED_ATTEMPTS
    ):
        return False, WINDOW_MINUTES * 60

    return True, 0


async def record_login_attempt(
    db: AsyncSession,
    identifier: str,
    ip_address: str,
    is_successful: bool,
    failure_reason: Optional[str] = None,
) -> LoginAttempt:
    """Records a login attempt into login_attempts table."""
    attempt = LoginAttempt(
        identifier=identifier.lower().strip(),
        ip_address=ip_address,
        attempted_at=datetime.now(timezone.utc),
        is_successful=is_successful,
        failure_reason=failure_reason,
    )
    db.add(attempt)
    return attempt


async def check_otp_rate_limit(
    db: AsyncSession,
    user_id: uuid.UUID,
    max_requests: int = MAX_OTP_REQUESTS,
    window_minutes: int = OTP_WINDOW_MINUTES,
) -> Tuple[bool, int]:
    """Checks whether OTP generation requests for this user exceed the rate limit."""
    cutoff = datetime.now(timezone.utc) - timedelta(minutes=window_minutes)

    query = select(func.count(LoginOTPChallenge.id)).where(
        LoginOTPChallenge.user_id == user_id,
        LoginOTPChallenge.created_at >= cutoff,
    )
    otp_count = (await db.execute(query)).scalar() or 0

    if otp_count >= max_requests:
        return False, window_minutes * 60

    return True, 0
