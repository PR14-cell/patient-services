import base64
import os
from typing import Any, ClassVar, List, Optional, Union
from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def get_default_upload_dir() -> str:
    env_dir = os.getenv("UPLOAD_DIR")
    if env_dir:
        return env_dir
    if os.path.exists("/app") and not os.path.exists("backend"):
        return "/app/uploads"
    return os.path.abspath(os.path.join(os.path.dirname(__file__), "../../../uploads"))


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore",
    )

    # Core Application Metadata
    APP_NAME: str = "Patient Services Operations Hub"
    APP_ENV: str = Field(default="development", description="development | staging | production | testing")
    APP_VERSION: str = "1.0.0"
    DEBUG: bool = False
    API_V1_STR: str = "/api/v1"

    # Storage Configuration
    UPLOAD_DIR: str = Field(
        default_factory=get_default_upload_dir,
        description="Persistent directory for document uploads and temporary files",
    )

    # Database Configuration
    DATABASE_URL: str = Field(
        default="postgresql+asyncpg://hub_admin:ChangeMeInProductionPassword123!@localhost:5432/patient_hub_db",
        description="Async PostgreSQL connection URI for SQLAlchemy",
    )
    DATABASE_URL_SYNC: str = Field(
        default="postgresql+psycopg2://hub_admin:ChangeMeInProductionPassword123!@localhost:5432/patient_hub_db",
        description="Sync PostgreSQL connection URI for Alembic migrations",
    )
    DB_POOL_SIZE: int = 10
    DB_MAX_OVERFLOW: int = 20
    DB_POOL_TIMEOUT_SECONDS: int = 30

    # Cryptography & Security Keys
    SECRET_KEY: str = Field(
        default="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        description="Application secret key for session signatures",
    )
    ENCRYPTION_KEY_SECRET: str = Field(
        default="MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
        description="Base64-encoded 256-bit AES key for PHI field encryption (also accepts ENCRYPTION_KEY)",
    )
    BLIND_INDEX_PEPPER: str = Field(
        default="abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
        description="Keyed HMAC pepper for exact match blind indexes (also accepts BLIND_INDEX_KEY)",
    )

    @field_validator("ENCRYPTION_KEY_SECRET", mode="before")
    @classmethod
    def fallback_encryption_key(cls, v: Any) -> Any:
        if v and v != DEFAULT_ENCRYPTION_KEY:
            return v
        return os.getenv("ENCRYPTION_KEY") or v

    @field_validator("BLIND_INDEX_PEPPER", mode="before")
    @classmethod
    def fallback_blind_index_key(cls, v: Any) -> Any:
        if v and v != DEFAULT_BLIND_INDEX_PEPPER:
            return v
        return os.getenv("BLIND_INDEX_KEY") or v

    # Operational Timezone & Rules
    REPORTING_TIMEZONE: str = "America/New_York"

    # Network & CORS
    TRUSTED_PROXY_IPS: str = Field(
        default="127.0.0.1,::1",
        description="Comma-separated IPs/CIDRs allowed to supply X-Forwarded-For / X-Forwarded-Proto",
    )
    CORS_ORIGINS: Union[List[str], str] = [
        "http://localhost:3100",
        "http://127.0.0.1:3100",
    ]
    DEFAULT_RFC1918_ORIGIN_REGEX: ClassVar[str] = (
        r"^https?://(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$"
    )
    CORS_ORIGIN_REGEX: Optional[str] = Field(
        default=r"^https?://(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$",
        description="Regex pattern for allowed origins (supports localhost and all private RFC-1918 LAN subnets)",
    )

    # Cookie & HTTPS Enforcement Configuration
    FORCE_HTTPS: bool = False
    COOKIE_DOMAIN: Union[str, None] = None
    COOKIE_SECURE: Union[bool, None] = None
    COOKIE_SAMESITE: str = "lax"

    @field_validator("CORS_ORIGINS", mode="before")
    @classmethod
    def assemble_cors_origins(cls, v: Union[str, List[str]]) -> List[str]:
        if isinstance(v, str) and not v.startswith("["):
            return [i.strip() for i in v.split(",") if i.strip()]
        elif isinstance(v, list):
            return v
        return ["http://localhost:3100"]


DEFAULT_SECRET_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
DEFAULT_ENCRYPTION_KEY = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY="
DEFAULT_BLIND_INDEX_PEPPER = "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"


def validate_production_secrets(cfg: "Settings") -> None:
    """Refuses to start in production mode if placeholder cryptographic secrets are still configured."""
    if cfg.APP_ENV.lower() != "production":
        return
    insecure = []
    if not cfg.SECRET_KEY or cfg.SECRET_KEY == DEFAULT_SECRET_KEY or len(cfg.SECRET_KEY) < 32:
        insecure.append("SECRET_KEY")
    if not cfg.ENCRYPTION_KEY_SECRET or cfg.ENCRYPTION_KEY_SECRET == DEFAULT_ENCRYPTION_KEY:
        insecure.append("ENCRYPTION_KEY_SECRET")
    else:
        try:
            decoded_key = base64.b64decode(cfg.ENCRYPTION_KEY_SECRET, validate=True)
            if len(decoded_key) != 32:
                insecure.append("ENCRYPTION_KEY_SECRET (must decode to 32 bytes)")
        except Exception:
            insecure.append("ENCRYPTION_KEY_SECRET (must be valid base64)")
    if not cfg.BLIND_INDEX_PEPPER or cfg.BLIND_INDEX_PEPPER == DEFAULT_BLIND_INDEX_PEPPER or len(cfg.BLIND_INDEX_PEPPER) < 32:
        insecure.append("BLIND_INDEX_PEPPER")
    if "ChangeMeInProductionPassword123!" in cfg.DATABASE_URL:
        insecure.append("DATABASE_URL password")
    if insecure:
        raise RuntimeError(
            f"Refusing to start in production with insecure default configuration: {', '.join(insecure)}"
        )


settings = Settings()
