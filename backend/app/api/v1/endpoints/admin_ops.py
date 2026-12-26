import json
import logging
import os
import sqlite3
import subprocess
import tempfile
import time
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_client_ip
from app.core.config import settings
from app.core.security import encrypt_bytes
from app.db.session import get_db
from app.models.user import User
from app.permissions.rbac import require_role
from app.services.audit_service import record_audit_event

router = APIRouter(prefix="/admin/backup", tags=["Admin Operations"])
logger = logging.getLogger(__name__)


def _get_backup_dir() -> str:
    env_dir = os.getenv("BACKUP_DIR")
    if env_dir:
        return env_dir
    return os.path.abspath(os.path.join(os.path.dirname(__file__), "../../../../../backups"))


def _get_latest_backup_info() -> dict:
    backup_dir = _get_backup_dir()
    if not os.path.isdir(backup_dir):
        return {"last_backup_at": None, "last_backup_size_bytes": None, "last_backup_filename": None}

    candidates = [
        os.path.join(backup_dir, f)
        for f in os.listdir(backup_dir)
        if f.endswith((".db", ".dump", ".sql", ".json", ".enc")) and os.path.isfile(os.path.join(backup_dir, f))
    ]
    if not candidates:
        return {"last_backup_at": None, "last_backup_size_bytes": None, "last_backup_filename": None}

    latest = max(candidates, key=os.path.getmtime)
    stat = os.stat(latest)
    return {
        "last_backup_at": datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat(),
        "last_backup_size_bytes": stat.st_size,
        "last_backup_filename": os.path.basename(latest),
    }


@router.get("/status", summary="Database Connectivity & Last Backup Status")
async def get_backup_status(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    start = time.monotonic()
    try:
        await db.execute(text("SELECT 1"))
        healthy = True
        latency_ms = round((time.monotonic() - start) * 1000, 2)
        msg = "Connected"
    except Exception:
        healthy = False
        latency_ms = None
        msg = "Database connection failed"

    bind = db.get_bind()
    dialect_name = bind.dialect.name if bind is not None else ("sqlite" if "sqlite" in settings.DATABASE_URL else "postgresql")
    return {
        "database_healthy": healthy,
        "database_type": dialect_name,
        "latency_ms": latency_ms,
        "message": msg,
        **_get_latest_backup_info(),
    }


@router.get("/download", summary="Download Safe Database Backup")
async def download_database_backup(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    bind = db.get_bind()
    dialect_name = bind.dialect.name if bind is not None else ("sqlite" if "sqlite" in settings.DATABASE_URL else "postgresql")
    is_sqlite = dialect_name == "sqlite"

    async def _log_backup_downloaded(backup_format: str) -> None:
        await record_audit_event(
            db=db,
            action="ADMIN_BACKUP_DOWNLOADED",
            entity_type="Database",
            entity_id="sqlite" if is_sqlite else "postgresql",
            user_id=current_user.id,
            ip_address=get_client_ip(request),
            request_id=getattr(request.state, "request_id", None),
            new_values={"timestamp": timestamp, "format": backup_format},
        )
        await db.commit()

    if is_sqlite:
        raw_path = None
        if bind is not None and getattr(bind, "url", None) and bind.url.database:
            raw_path = bind.url.database
        else:
            raw_path = settings.DATABASE_URL.replace("sqlite+aiosqlite:///", "").replace("sqlite:///", "")
        if not raw_path or raw_path == ":memory:" or not os.path.exists(raw_path):
            # In-memory or missing file: return safe JSON snapshot instead of 404
            is_sqlite_file = False
        else:
            is_sqlite_file = True
        if is_sqlite_file:
            tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
            tmp_path = tmp.name
            tmp.close()
            try:
                src = sqlite3.connect(raw_path)
                dst = sqlite3.connect(tmp_path)
                with dst:
                    src.backup(dst)
                dst.close()
                src.close()
                with open(tmp_path, "rb") as f:
                    content = f.read()
            finally:
                if os.path.exists(tmp_path):
                    os.unlink(tmp_path)

            await _log_backup_downloaded("sqlite_db")
            return Response(
                content=encrypt_bytes(content),
                media_type="application/octet-stream",
                headers={
                    "Content-Disposition": f'attachment; filename="patient_hub_backup_{timestamp}.db.enc"',
                },
            )
    else:
        # PostgreSQL: pass credentials via env vars (never argv) and apply a timeout
        pg_url = make_url(settings.DATABASE_URL_SYNC)
        pg_env = os.environ.copy()
        if pg_url.host:
            pg_env["PGHOST"] = pg_url.host
        if pg_url.port:
            pg_env["PGPORT"] = str(pg_url.port)
        if pg_url.username:
            pg_env["PGUSER"] = pg_url.username
        if pg_url.password:
            pg_env["PGPASSWORD"] = pg_url.password
        if pg_url.database:
            pg_env["PGDATABASE"] = pg_url.database

        tmp = tempfile.NamedTemporaryFile(suffix=".dump", delete=False)
        tmp_path = tmp.name
        tmp.close()
        try:
            proc = subprocess.run(
                ["pg_dump", "-Fc", "-f", tmp_path],
                env=pg_env,
                capture_output=True,
                text=True,
                timeout=120,
            )
            if proc.returncode == 0 and os.path.getsize(tmp_path) > 0:
                with open(tmp_path, "rb") as f:
                    content = f.read()
                await _log_backup_downloaded("pg_dump")
                return Response(
                    content=encrypt_bytes(content),
                    media_type="application/octet-stream",
                    headers={
                        "Content-Disposition": f'attachment; filename="patient_hub_backup_{timestamp}.dump.enc"',
                    },
                )
        except (FileNotFoundError, subprocess.TimeoutExpired):
            pass
        finally:
            if os.path.exists(tmp_path):
                os.unlink(tmp_path)

    # Fallback JSON export (operational tables, excluding secret hashes)
    safe_tables = [
        "organizations",
        "organization_settings",
        "practices",
        "teams",
        "patients",
        "patient_interactions",
        "follow_up_tasks",
        "appointments",
        "production_ledger",
        "production_targets",
        "note_templates",
        "audit_logs",
    ]
    snapshot: dict = {"exported_at_utc": timestamp, "database_type": dialect_name, "tables": {}, "table_errors": []}
    for tbl in safe_tables:
        try:
            res = await db.execute(text(f"SELECT * FROM {tbl}"))
            cols = list(res.keys())
            snapshot["tables"][tbl] = [dict(zip(cols, row)) for row in res.fetchall()]
        except Exception as exc:
            logger.error("Backup snapshot failed for table %s: %s", tbl, exc.__class__.__name__)
            snapshot["tables"][tbl] = []
            snapshot["table_errors"].append({"table": tbl, "error": exc.__class__.__name__})

    encrypted_snapshot = encrypt_bytes(json.dumps(snapshot, default=str, indent=2).encode("utf-8"))
    await _log_backup_downloaded("json_snapshot")
    return Response(
        content=encrypted_snapshot,
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": f'attachment; filename="patient_hub_backup_{timestamp}.json.enc"',
        },
    )
