from datetime import date
import re
from typing import Optional
import uuid
from pydantic import BaseModel, ConfigDict, Field, field_validator

MAX_LOGO_URL_LENGTH = 2_900_000  # ~2MB binary image encoded as base64 data URI
_SAFE_DATA_IMAGE_RE = re.compile(r"^data:image/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$")


class OrganizationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: Optional[uuid.UUID] = None
    organization_name: str = "Patient Services Hub"
    organization_subtitle: Optional[str] = "Healthcare Operations & Production Portal"
    logo_url: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    reporting_timezone: str = "America/New_York"
    current_work_date: date
    inactivity_timeout_minutes: int = 15


class OrganizationUpdate(BaseModel):
    organization_name: Optional[str] = Field(None, min_length=1, max_length=255)
    organization_subtitle: Optional[str] = Field(None, max_length=255)
    logo_url: Optional[str] = None
    inactivity_timeout_minutes: Optional[int] = Field(None, ge=5, le=120)

    @field_validator("logo_url")
    @classmethod
    def validate_logo_url(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            return ""
        if len(cleaned) > MAX_LOGO_URL_LENGTH:
            raise ValueError("Logo image is too large (max 2MB).")
        # Allow local relative asset paths (disallow protocol-relative //host)
        if cleaned.startswith("/") and not cleaned.startswith("//"):
            if ".." in cleaned or "\\" in cleaned:
                raise ValueError("Invalid logo path.")
            return cleaned
        # Allow only raster base64 data URIs (blocks SVG scripts, javascript:, and external tracking URLs)
        if _SAFE_DATA_IMAGE_RE.match(cleaned):
            return cleaned
        raise ValueError("Logo must be a PNG, JPG, or WebP image (or a local path).")
