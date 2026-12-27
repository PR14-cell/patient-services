from datetime import datetime, timedelta, timezone
import hmac
import ipaddress
import logging
from typing import Optional
from fastapi import Depends, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.core.security import hash_session_token
from app.db.session import get_db
from app.models.rbac import Role
from app.models.user import User, UserSession

logger = logging.getLogger(__name__)

SESSION_COOKIE_NAME = "hub_session"
CSRF_COOKIE_NAME = "csrf_token"
CSRF_HEADER_NAME = "x-csrf-token"


def ensure_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def _is_trusted_proxy(ip_str: str) -> bool:
    raw = getattr(settings, "TRUSTED_PROXY_IPS", "127.0.0.1,::1") or ""
    if not ip_str or not raw.strip():
        return False
    try:
        addr = ipaddress.ip_address(ip_str.strip())
    except ValueError:
        return False
    for entry in raw.split(","):
        token = entry.strip()
        if not token:
            continue
        try:
            if "/" in token:
                if addr in ipaddress.ip_network(token, strict=False):
                    return True
            elif addr == ipaddress.ip_address(token):
                return True
        except ValueError:
            continue
    return False


def get_client_ip(request: Request) -> str:
    peer_ip = request.client.host if request.client else "127.0.0.1"
    if _is_trusted_proxy(peer_ip):
        forwarded = request.headers.get("X-Forwarded-For")
        if forwarded:
            hops = [h.strip() for h in forwarded.split(",") if h.strip()]
            # Walk right-to-left and return the first hop that is not a trusted proxy
            for hop in reversed(hops):
                if not _is_trusted_proxy(hop):
                    return hop
            if hops:
                return hops[0]
    return peer_ip


def get_session_token(request: Request) -> Optional[str]:
    cookie_token = request.cookies.get(SESSION_COOKIE_NAME)
    if cookie_token:
        return cookie_token

    auth_header = request.headers.get("Authorization")
    if auth_header and auth_header.startswith("Bearer "):
        return auth_header[7:].strip()

    return None


def set_auth_cookies(
    response: Response,
    raw_session_token: str,
    csrf_token: str,
    request: Optional[Request] = None,
) -> None:
    proto = ""
    if request is not None:
        proto = request.headers.get("X-Forwarded-Proto", request.url.scheme).split(",")[0].strip().lower()
    is_https = proto == "https"
    if settings.COOKIE_SECURE is None:
        secure = is_https or settings.APP_ENV.lower() == "production"
    else:
        secure = bool(settings.COOKIE_SECURE) or is_https
    if secure and proto == "http":
        logger.warning(
            "Setting Secure auth cookie over plain HTTP request; browsers will drop the cookie. "
            "Serve over HTTPS or set COOKIE_SECURE=false for HTTP-only LAN access."
        )
    samesite = settings.COOKIE_SAMESITE or "lax"

    cookie_kwargs = {}
    if getattr(settings, "COOKIE_DOMAIN", None):
        cookie_kwargs["domain"] = settings.COOKIE_DOMAIN

    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_session_token,
        max_age=8 * 3600,  # 8 hours absolute expiry
        httponly=True,
        secure=secure,
        samesite=samesite,
        path="/",
        **cookie_kwargs,
    )

    response.set_cookie(
        key=CSRF_COOKIE_NAME,
        value=csrf_token,
        max_age=8 * 3600,
        httponly=False,
        secure=secure,
        samesite=samesite,
        path="/",
        **cookie_kwargs,
    )


def clear_auth_cookies(response: Response) -> None:
    cookie_kwargs = {}
    if getattr(settings, "COOKIE_DOMAIN", None):
        cookie_kwargs["domain"] = settings.COOKIE_DOMAIN
    samesite = settings.COOKIE_SAMESITE or "lax"
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/", httponly=True, samesite=samesite, **cookie_kwargs)
    response.delete_cookie(key=CSRF_COOKIE_NAME, path="/", httponly=False, samesite=samesite, **cookie_kwargs)


def validate_csrf(request: Request) -> None:
    """Enforces Double Submit Cookie verification for mutating requests."""
    if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
        cookie_session = request.cookies.get(SESSION_COOKIE_NAME)
        if cookie_session:
            csrf_cookie = request.cookies.get(CSRF_COOKIE_NAME)
            csrf_header = request.headers.get(CSRF_HEADER_NAME)

            if csrf_cookie and csrf_header and hmac.compare_digest(csrf_cookie, csrf_header):
                return

            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="CSRF validation failed: Missing or invalid X-CSRF-Token header.",
            )


async def get_current_user(
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> User:
    """Validates session token, checks expiry, user activation, and 60-min workstation lock."""
    token = get_session_token(request)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Please log in.",
        )

    token_hash = hash_session_token(token)
    now = datetime.now(timezone.utc)

    stmt = (
        select(UserSession)
        .options(
            selectinload(UserSession.user)
            .selectinload(User.roles)
            .selectinload(Role.permissions)
        )
        .where(
            UserSession.session_token_hash == token_hash,
            UserSession.revoked_at.is_(None),
            UserSession.expires_at > now,
        )
    )
    result = await db.execute(stmt)
    user_session = result.scalar_one_or_none()

    if not user_session:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired session. Please log in again.",
        )

    user = user_session.user
    if not user or not user.is_active or user.deactivated_at is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is deactivated. Please contact management.",
        )

    # 60-Minute Inactivity Workstation Lock
    inactivity_threshold = timedelta(minutes=60)
    is_unlock_or_logout = request.url.path.endswith("/auth/unlock") or request.url.path.endswith("/auth/logout")

    if user_session.is_locked and not is_unlock_or_logout:
        request.state.current_user = user
        request.state.current_session = user_session
        raise HTTPException(
            status_code=status.HTTP_423_LOCKED,
            detail="Workstation locked due to 60 minutes of inactivity. Enter password to unlock.",
        )

    last_active = ensure_utc(user_session.last_activity_at) or now
    if (now - last_active > inactivity_threshold) and not is_unlock_or_logout:
        user_session.is_locked = True
        user_session.locked_at = now
        # Commit explicitly because raising HTTPException triggers rollback in get_db()
        await db.commit()
        request.state.current_user = user
        request.state.current_session = user_session
        raise HTTPException(
            status_code=status.HTTP_423_LOCKED,
            detail="Workstation locked after 60 minutes of inactivity. Enter password to unlock.",
        )

    if not user_session.is_locked:
        user_session.last_activity_at = now

    # Enforce temporary-password change on the backend (not just frontend redirect)
    if user.must_change_password:
        req_path = request.url.path.rstrip("/")
        allowed_suffixes = (
            "/auth/me",
            "/auth/change-password",
            "/auth/logout",
            "/auth/lock",
            "/auth/unlock",
        )
        is_allowed_org_read = request.method == "GET" and req_path.endswith("/organization")
        if not is_allowed_org_read and not any(req_path.endswith(suffix) for suffix in allowed_suffixes):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Password change required before accessing this resource.",
            )

    request.state.current_user = user
    request.state.current_session = user_session
    return user


async def get_current_active_user(
    current_user: User = Depends(get_current_user),
) -> User:
    return current_user
