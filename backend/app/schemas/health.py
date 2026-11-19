from datetime import datetime
from typing import Optional
from pydantic import BaseModel, Field


class ReadinessDatabaseDetail(BaseModel):
    status: str
    latency_ms: float
    message: str


class ReadinessResponse(BaseModel):
    status: str
    database: ReadinessDatabaseDetail
    timestamp: datetime
    request_id: Optional[str] = None


class LivenessResponse(BaseModel):
    status: str
    uptime_seconds: float
    timestamp: datetime
    request_id: Optional[str] = None


class HealthStatusResponse(BaseModel):
    status: str = "ok"
    app_name: str
    version: str
    environment: str
    timezone: str
    timestamp: datetime
    request_id: Optional[str] = None
