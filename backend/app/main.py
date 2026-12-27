from contextlib import asynccontextmanager
import logging
from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.api.deps import validate_csrf
from app.api.v1.router import api_router
from app.core.config import settings, validate_production_secrets
from app.core.logging import setup_logging
from app.core.middleware import RequestIDMiddleware, SecurityHeadersMiddleware
from app.db.base import Base
from app.db.init_db import seed_roles_and_permissions
from app.db.session import AsyncSessionLocal, async_engine

# Initialize PHI-redacting structured logging
setup_logging(debug=settings.DEBUG)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Initializing Patient Services Operations Hub (%s)...", settings.APP_ENV)
    validate_production_secrets(settings)
    try:
        # Create tables and seed permissions on startup
        if settings.APP_ENV.lower() != "production" or "sqlite" in settings.DATABASE_URL:
            async with async_engine.begin() as conn:
                await conn.run_sync(Base.metadata.create_all)

        async with AsyncSessionLocal() as session:
            await seed_roles_and_permissions(session)
        logger.info("Database schemas and roles successfully initialized.")
    except Exception as exc:
        if settings.APP_ENV.lower() == "production":
            logger.error("Startup database initialization failed in production: %s", str(exc))
            raise
        logger.warning("Startup database check notice: %s", str(exc))

    yield
    logger.info("Shutting down Patient Services Operations Hub...")
    await async_engine.dispose()


_is_prod = settings.APP_ENV.lower() == "production"

app = FastAPI(
    title=settings.APP_NAME,
    version=settings.APP_VERSION,
    openapi_url=None if _is_prod else f"{settings.API_V1_STR}/openapi.json",
    docs_url=None if _is_prod else f"{settings.API_V1_STR}/docs",
    redoc_url=None if _is_prod else f"{settings.API_V1_STR}/redoc",
    lifespan=lifespan,
)

_CSRF_EXEMPT_PATHS = {
    "/api/v1/auth/login",
    "/api/v1/auth/otp/verify",
    "/api/v1/auth/otp/resend",
    "/api/v1/auth/forgot-password",
    "/api/v1/auth/verify-email",
    "/api/v1/auth/reset-password/backup-code",
    "/api/v1/auth/reset-password/token",
    "/api/v1/installation/setup",
    "/api/v1/health",
    "/api/v1/health/live",
    "/api/v1/health/ready",
    "/api/v1/openapi.json",
    "/api/v1/docs",
    "/api/v1/redoc",
}


class CSRFMiddleware(BaseHTTPMiddleware):
    """Global Double Submit Cookie CSRF check for mutating requests."""

    async def dispatch(self, request: Request, call_next):
        if request.url.path not in _CSRF_EXEMPT_PATHS:
            try:
                validate_csrf(request)
            except Exception as exc:
                return JSONResponse(
                    status_code=status.HTTP_403_FORBIDDEN,
                    content={"detail": str(exc.detail) if hasattr(exc, "detail") else "CSRF validation failed."},
                )
        return await call_next(request)


# Middleware execution order (outermost -> innermost; Starlette runs add_middleware LIFO):
# CORSMiddleware -> RequestIDMiddleware -> SecurityHeadersMiddleware -> CSRFMiddleware -> Routes
# This ensures CSRF 403 rejections still carry X-Request-ID and strict security/no-store headers.
app.add_middleware(CSRFMiddleware)
app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(RequestIDMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS if isinstance(settings.CORS_ORIGINS, list) else [settings.CORS_ORIGINS],
    allow_origin_regex=settings.CORS_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-CSRF-Token", "X-Requested-With", "X-Request-ID"],
)


# 4. Global Exception Sanitization
@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    req_id = getattr(request.state, "request_id", "system")
    logger.error("Unhandled error [req_id=%s]: %s", req_id, str(exc), exc_info=True)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "detail": "An internal server error occurred. Please contact system support.",
            "request_id": req_id,
        },
    )


# 5. Include API V1 Router
app.include_router(api_router, prefix=settings.API_V1_STR)
