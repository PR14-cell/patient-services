from datetime import datetime, timezone
import time
from fastapi import APIRouter, Request, status
from fastapi.responses import JSONResponse

from app.core.config import settings
from app.db.session import check_db_connectivity
from app.schemas.health import (
    HealthStatusResponse,
    LivenessResponse,
    ReadinessDatabaseDetail,
    ReadinessResponse,
)

router = APIRouter(prefix="/health", tags=["Health & Diagnostics"])
BOOT_TIME = time.time()


@router.get("", response_model=HealthStatusResponse, summary="General System Health Check")
async def get_health(request: Request) -> HealthStatusResponse:
    req_id = getattr(request.state, "request_id", None)
    return HealthStatusResponse(
        status="ok",
        app_name=settings.APP_NAME,
        version=settings.APP_VERSION,
        environment=settings.APP_ENV,
        timezone=settings.REPORTING_TIMEZONE,
        timestamp=datetime.now(timezone.utc),
        request_id=req_id,
    )


@router.get("/ready", response_model=ReadinessResponse, summary="Readiness Probe")
async def get_readiness(request: Request):
    req_id = getattr(request.state, "request_id", None)
    is_healthy, latency_ms, message = await check_db_connectivity()

    db_detail = ReadinessDatabaseDetail(
        status="connected" if is_healthy else "unavailable",
        latency_ms=latency_ms,
        message=message,
    )
    overall_status = "ready" if is_healthy else "not_ready"
    response_data = ReadinessResponse(
        status=overall_status,
        database=db_detail,
        timestamp=datetime.now(timezone.utc),
        request_id=req_id,
    )

    if not is_healthy:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=response_data.model_dump(mode="json"),
        )
    return response_data


@router.get("/live", response_model=LivenessResponse, summary="Liveness Probe")
async def get_liveness(request: Request) -> LivenessResponse:
    req_id = getattr(request.state, "request_id", None)
    uptime = round(time.time() - BOOT_TIME, 2)
    return LivenessResponse(
        status="live",
        uptime_seconds=uptime,
        timestamp=datetime.now(timezone.utc),
        request_id=req_id,
    )
