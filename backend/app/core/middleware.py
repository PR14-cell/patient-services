import contextvars
import time
import uuid
import logging
from typing import Callable
from fastapi import Request, Response
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.config import settings

request_id_ctx_var: contextvars.ContextVar[str] = contextvars.ContextVar("request_id", default="system")
logger = logging.getLogger(__name__)


class RequestContextFilter(logging.Filter):
    """Injects current request_id into standard log records."""

    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = request_id_ctx_var.get()
        return True


class RequestIDMiddleware(BaseHTTPMiddleware):
    """Assigns and propagates a unique correlation ID to every incoming request."""

    async def dispatch(self, request: Request, call_next: Callable) -> Response:
        incoming_id = request.headers.get("X-Request-ID")
        req_id = incoming_id if incoming_id else f"req_{uuid.uuid4().hex}"

        request.state.request_id = req_id
        token = request_id_ctx_var.set(req_id)

        try:
            response = await call_next(request)
            response.headers["X-Request-ID"] = req_id
            return response
        finally:
            request_id_ctx_var.reset(token)


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Enforces strict security, transport, CSP, and no-store privacy HTTP headers."""

    async def dispatch(self, request: Request, call_next: Callable) -> Response:
        # Reject explicitly-forwarded plain HTTP requests when FORCE_HTTPS is enabled
        forwarded_proto = request.headers.get("X-Forwarded-Proto", "").split(",")[0].strip().lower()
        if (
            settings.FORCE_HTTPS
            and forwarded_proto == "http"
            and not request.url.path.startswith("/api/v1/health")
        ):
            return JSONResponse(
                status_code=403,
                content={"detail": "HTTPS is required. Plain HTTP access is disabled."},
            )

        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
        response.headers["Content-Security-Policy"] = (
            "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
        )
        # Send HSTS over HTTPS or behind a TLS-terminating reverse proxy
        proto = request.headers.get("X-Forwarded-Proto", request.url.scheme).split(",")[0].strip().lower()
        if proto == "https":
            response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
        # Prevent shared browsers or proxies from caching PHI API responses
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, private"
            response.headers["Pragma"] = "no-cache"
            response.headers["Expires"] = "0"
        return response
