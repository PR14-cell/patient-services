from datetime import date, datetime, timezone
from decimal import Decimal
import json
import logging
import os
import sqlite3
import subprocess
import tempfile
import time
from typing import Any, Dict, List, Optional, Tuple
import uuid
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy import Boolean, Date, DateTime, Integer, JSON, Numeric, Uuid, and_, func, insert, select, text, update
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_client_ip
from app.core.config import settings
from app.core.security import BACKUP_MAGIC, decrypt_bytes, encrypt_bytes, verify_password
from app.db.base import Base
from app.db.session import get_db
from app.models.audit import AuditLog
from app.models.note_template import NoteTemplate
from app.models.organization import OrganizationSettings
from app.models.patient import Patient
from app.models.practice import Practice
from app.models.production import ProductionTarget
from app.models.team import Team
from app.models.user import User
from app.permissions.rbac import require_role
from app.services.audit_service import record_audit_event
from app.services.rate_limit_service import check_login_rate_limit, record_login_attempt

router = APIRouter(prefix="/admin/backup", tags=["Admin Operations"])
logger = logging.getLogger(__name__)

MAX_RESTORE_UPLOAD_BYTES = 50 * 1024 * 1024  # 50 MB limit
SNAPSHOT_SCHEMA_VERSION = 2

# Ordered strictly by foreign-key dependencies (parents before children)
BACKUP_TABLE_ORDER: List[str] = [
    "permissions",
    "roles",
    "role_permissions",
    "organizations",
    "organization_settings",
    "practices",
    "teams",
    "users",
    "user_roles",
    "note_templates",
    "patients",
    "patient_interactions",
    "follow_up_tasks",
    "appointments",
    "appointment_history",
    "production_ledger",
    "production_targets",
    "production_corrections",
    "audit_logs",
]

ALLOWED_BACKUP_TABLES = set(BACKUP_TABLE_ORDER)

# Nullable columns participating in circular FK cycles (inserted as NULL in pass 1, linked in pass 2)
DEFERRED_FK_COLUMNS: Dict[str, Tuple[str, ...]] = {
    "teams": ("lead_user_id",),
    "patient_interactions": ("credited_interaction_id", "originating_follow_up_id", "appointment_id"),
    "follow_up_tasks": ("resolution_interaction_id",),
    "appointments": ("rescheduled_from_id",),
    "appointment_history": ("new_appointment_id",),
}

# Association tables without a single `id` PK column
COMPOSITE_PK_TABLES = {
    "role_permissions": ("role_id", "permission_id"),
    "user_roles": ("user_id", "role_id"),
}


class RecoveryConfigRequest(BaseModel):
    current_password: str = Field(..., min_length=1)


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


def _coerce_value(col_type: Any, value: Any, dialect_name: str) -> Any:
    """Coerces JSON-deserialized values back to Python types matching SQLAlchemy column definitions."""
    if value is None:
        return None
    if isinstance(col_type, Uuid):
        if isinstance(value, uuid.UUID):
            return value
        return uuid.UUID(str(value))
    if isinstance(col_type, DateTime):
        if isinstance(value, datetime):
            dt = value
        else:
            s = str(value).strip()
            if s.endswith("Z"):
                s = s[:-1] + "+00:00"
            dt = datetime.fromisoformat(s)
        if dt.tzinfo is None and col_type.timezone:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    if isinstance(col_type, Date):
        if isinstance(value, date):
            return value
        return date.fromisoformat(str(value).strip()[:10])
    if isinstance(col_type, Numeric):
        return Decimal(str(value))
    if isinstance(col_type, Boolean):
        if isinstance(value, bool):
            return value
        return str(value).strip().lower() in ("true", "1", "yes", "t")
    if isinstance(col_type, Integer):
        return int(value)
    if isinstance(col_type, JSON):
        if isinstance(value, (dict, list)):
            return value
        if isinstance(value, str):
            try:
                return json.loads(value)
            except Exception:
                return value
        return value
    return value


def _serialize_row(row_dict: Dict[str, Any]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for k, v in row_dict.items():
        if isinstance(v, (datetime, date)):
            out[k] = v.isoformat()
        elif isinstance(v, (uuid.UUID, Decimal)):
            out[k] = str(v)
        elif isinstance(v, bytes):
            out[k] = v.decode("utf-8", errors="replace")
        else:
            out[k] = v
    return out


def _parse_uploaded_backup(raw_bytes: bytes) -> Tuple[dict, bool]:
    """Decrypts (if PSHBK1-encrypted) and validates an uploaded JSON backup snapshot."""
    if not raw_bytes:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded backup file is empty.")

    is_encrypted = raw_bytes.startswith(BACKUP_MAGIC)
    if is_encrypted:
        try:
            plain_bytes = decrypt_bytes(raw_bytes)
        except Exception:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Could not decrypt backup file. Ensure ENCRYPTION_KEY_SECRET matches the server that created this backup.",
            )
    else:
        plain_bytes = raw_bytes

    try:
        payload = json.loads(plain_bytes.decode("utf-8"))
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid backup file format. Upload a .json.enc or decrypted .json backup exported from this app.",
        )

    if not isinstance(payload, dict) or not isinstance(payload.get("tables"), dict):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Backup file is missing required 'tables' snapshot data.",
        )

    return payload, is_encrypted


def _env_quote(value: str) -> str:
    """Safely formats a value for a .env file."""
    if any(ch in value for ch in (' ', '\t', '#', '"', "'", '\n', '\r')):
        escaped = value.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")
        return f'"{escaped}"'
    return value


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
    info = _get_latest_backup_info()

    # If no server-side file exists, surface the latest downloaded/restored audit timestamp
    last_download_at = None
    last_restore_at = None
    try:
        dl_row = (
            await db.execute(
                select(AuditLog.created_at)
                .where(AuditLog.action == "ADMIN_BACKUP_DOWNLOADED")
                .order_by(AuditLog.created_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if dl_row:
            last_download_at = dl_row.isoformat()

        rs_row = (
            await db.execute(
                select(AuditLog.created_at)
                .where(AuditLog.action == "ADMIN_BACKUP_RESTORED")
                .order_by(AuditLog.created_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if rs_row:
            last_restore_at = rs_row.isoformat()
    except Exception as exc:
        logger.warning("Could not fetch backup audit timestamps: %s", exc.__class__.__name__)

    return {
        "database_healthy": healthy,
        "database_type": dialect_name,
        "latency_ms": latency_ms,
        "message": msg,
        "last_download_at": last_download_at,
        "last_restore_at": last_restore_at,
        **info,
    }


@router.get("/download", summary="Download Encrypted Restorable Backup")
async def download_database_backup(
    request: Request,
    format: str = "json",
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

    # Optional native dump export for CLI ops (pg_dump / raw SQLite file copy)
    if format == "native":
        if is_sqlite:
            raw_path = (
                bind.url.database
                if (bind is not None and getattr(bind, "url", None) and bind.url.database)
                else settings.DATABASE_URL.replace("sqlite+aiosqlite:///", "").replace("sqlite:///", "")
            )
            if raw_path and raw_path != ":memory:" and os.path.exists(raw_path):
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

    # Full restorable encrypted JSON snapshot (raw DB values preserve enc:v1: ciphertext verbatim)
    snapshot: dict = {
        "schema_version": SNAPSHOT_SCHEMA_VERSION,
        "format": "patient_hub_snapshot",
        "app_version": settings.APP_VERSION,
        "exported_at_utc": datetime.now(timezone.utc).isoformat(),
        "database_type": dialect_name,
        "tables": {},
        "table_errors": [],
    }
    for tbl in BACKUP_TABLE_ORDER:
        if tbl not in Base.metadata.tables:
            continue
        try:
            res = await db.execute(text(f"SELECT * FROM {tbl}"))
            cols = list(res.keys())
            snapshot["tables"][tbl] = [_serialize_row(dict(zip(cols, row))) for row in res.fetchall()]
        except Exception as exc:
            logger.error("Backup snapshot failed for table %s: %s", tbl, exc.__class__.__name__)
            snapshot["tables"][tbl] = []
            snapshot["table_errors"].append({"table": tbl, "error": exc.__class__.__name__})

    encrypted_snapshot = encrypt_bytes(json.dumps(snapshot, indent=2).encode("utf-8"))
    await _log_backup_downloaded("json_snapshot")
    return Response(
        content=encrypted_snapshot,
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": f'attachment; filename="patient_hub_backup_{timestamp}.json.enc"',
        },
    )


@router.post("/restore/preview", summary="Validate and Preview a Backup File Before Restore")
async def preview_backup_restore(
    file: UploadFile = File(...),
    current_user: User = Depends(require_role("admin")),
):
    raw_bytes = await file.read(MAX_RESTORE_UPLOAD_BYTES + 1)
    if len(raw_bytes) > MAX_RESTORE_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Backup file exceeds the 50 MB upload limit.",
        )

    payload, is_encrypted = _parse_uploaded_backup(raw_bytes)
    tables_data: dict = payload.get("tables", {})
    table_counts = []
    total_rows = 0
    for tbl in BACKUP_TABLE_ORDER:
        rows = tables_data.get(tbl)
        if isinstance(rows, list):
            count = len(rows)
            total_rows += count
            table_counts.append({"table": tbl, "rows": count})

    return {
        "valid": True,
        "encrypted": is_encrypted,
        "schema_version": payload.get("schema_version", 1),
        "app_version": payload.get("app_version"),
        "exported_at_utc": payload.get("exported_at_utc"),
        "database_type": payload.get("database_type"),
        "total_rows": total_rows,
        "table_counts": table_counts,
        "table_errors": payload.get("table_errors") or [],
        "includes_users": bool(tables_data.get("users")),
    }


@router.post("/restore", summary="Restore Database From Uploaded Backup")
async def restore_database_backup(
    request: Request,
    file: UploadFile = File(...),
    mode: str = Form("merge"),
    confirmation: str = Form(""),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    if confirmation.strip().upper() != "RESTORE":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail='Type "RESTORE" to confirm restoring from backup.',
        )
    if mode not in ("merge", "overwrite"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Restore mode must be 'merge' or 'overwrite'.",
        )

    raw_bytes = await file.read(MAX_RESTORE_UPLOAD_BYTES + 1)
    if len(raw_bytes) > MAX_RESTORE_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Backup file exceeds the 50 MB upload limit.",
        )

    payload, _ = _parse_uploaded_backup(raw_bytes)
    tables_data: dict = payload.get("tables", {})
    bind = db.get_bind()
    dialect_name = bind.dialect.name if bind is not None else "sqlite"

    stats: Dict[str, Dict[str, int]] = {}
    deferred_updates: List[Tuple[str, Any, Dict[str, Any]]] = []
    total_inserted = 0
    total_updated = 0
    total_skipped = 0

    # Pass 1: Insert/update rows in FK dependency order with circular FKs deferred to NULL
    for tbl_name in BACKUP_TABLE_ORDER:
        rows = tables_data.get(tbl_name)
        if not isinstance(rows, list) or not rows:
            continue
        table = Base.metadata.tables.get(tbl_name)
        if table is None:
            continue

        valid_cols = {c.name: c for c in table.columns}
        deferred_cols = DEFERRED_FK_COLUMNS.get(tbl_name, ())
        comp_pk = COMPOSITE_PK_TABLES.get(tbl_name)
        t_inserted = 0
        t_updated = 0
        t_skipped = 0

        for raw_row in rows:
            if not isinstance(raw_row, dict):
                continue

            coerced: Dict[str, Any] = {}
            deferred_vals: Dict[str, Any] = {}
            for col_name, col_obj in valid_cols.items():
                if col_name not in raw_row:
                    continue
                val = _coerce_value(col_obj.type, raw_row[col_name], dialect_name)
                if col_name in deferred_cols and val is not None:
                    deferred_vals[col_name] = val
                    coerced[col_name] = None
                else:
                    coerced[col_name] = val

            if not coerced:
                continue

            # Determine if a matching primary-key row already exists using SQLAlchemy Core Table bindings
            exists = False
            pk_conds = []
            if comp_pk and all(k in coerced for k in comp_pk):
                pk_conds = [table.c[k] == coerced[k] for k in comp_pk]
            elif "id" in coerced and coerced["id"] is not None:
                pk_conds = [table.c["id"] == coerced["id"]]

            if pk_conds:
                found = (
                    await db.execute(select(1).select_from(table).where(and_(*pk_conds)).limit(1))
                ).first()
                exists = found is not None

            try:
                async with db.begin_nested():
                    if exists:
                        # Audit logs are strictly append-only; never overwrite existing rows
                        if mode == "overwrite" and tbl_name != "audit_logs" and not comp_pk and "id" in coerced:
                            upd_vals = {k: v for k, v in coerced.items() if k != "id"}
                            if upd_vals:
                                await db.execute(
                                    update(table).where(table.c["id"] == coerced["id"]).values(**upd_vals)
                                )
                                t_updated += 1
                                total_updated += 1
                            else:
                                t_skipped += 1
                                total_skipped += 1
                        else:
                            t_skipped += 1
                            total_skipped += 1
                    else:
                        await db.execute(insert(table).values(**coerced))
                        t_inserted += 1
                        total_inserted += 1

                    if deferred_vals and "id" in coerced and (not exists or (mode == "overwrite" and tbl_name != "audit_logs")):
                        deferred_updates.append((tbl_name, coerced["id"], deferred_vals))
            except IntegrityError as exc:
                logger.warning("Restore skipped conflicting row in %s: %s", tbl_name, exc.__class__.__name__)
                t_skipped += 1
                total_skipped += 1

        stats[tbl_name] = {"inserted": t_inserted, "updated": t_updated, "skipped": t_skipped}

    # Pass 2: Link circular FK references now that all target rows exist
    for tbl_name, row_id, fk_vals in deferred_updates:
        table = Base.metadata.tables.get(tbl_name)
        if table is None:
            continue
        try:
            async with db.begin_nested():
                await db.execute(
                    update(table).where(table.c["id"] == row_id).values(**fk_vals)
                )
        except IntegrityError as exc:
            logger.warning("Restore could not link deferred FK on %s.%s: %s", tbl_name, row_id, exc.__class__.__name__)

    await record_audit_event(
        db=db,
        action="ADMIN_BACKUP_RESTORED",
        entity_type="Database",
        entity_id=dialect_name,
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={
            "mode": mode,
            "exported_at_utc": payload.get("exported_at_utc"),
            "inserted": total_inserted,
            "updated": total_updated,
            "skipped": total_skipped,
        },
    )
    await db.commit()

    return {
        "status": "success",
        "mode": mode,
        "inserted": total_inserted,
        "updated": total_updated,
        "skipped": total_skipped,
        "tables": stats,
    }


@router.get("/config/export", summary="Download Non-Secret App Configuration Settings (.json)")
async def export_config_settings(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    org_settings = (await db.execute(select(OrganizationSettings).limit(1))).scalar_one_or_none()
    practices = (await db.execute(select(Practice))).scalars().all()
    teams = (await db.execute(select(Team))).scalars().all()
    templates = (await db.execute(select(NoteTemplate).where(NoteTemplate.user_id.is_(None)))).scalars().all()
    targets = (await db.execute(select(ProductionTarget))).scalars().all()
    patient_count = (await db.execute(select(func.count(Patient.id)))).scalar() or 0
    user_count = (await db.execute(select(func.count(User.id)))).scalar() or 0

    config_bundle = {
        "format": "patient_hub_config",
        "schema_version": 1,
        "exported_at_utc": datetime.now(timezone.utc).isoformat(),
        "app_version": settings.APP_VERSION,
        "secrets_included": False,
        "note": (
            "This file contains non-secret application settings and organization setup. "
            "To decrypt database backups on a new server, also download the password-protected Recovery .env file."
        ),
        "environment": {
            "APP_NAME": settings.APP_NAME,
            "APP_ENV": settings.APP_ENV,
            "REPORTING_TIMEZONE": settings.REPORTING_TIMEZONE,
            "CORS_ORIGINS": settings.CORS_ORIGINS,
            "CORS_ORIGIN_REGEX": settings.CORS_ORIGIN_REGEX,
            "TRUSTED_PROXY_IPS": settings.TRUSTED_PROXY_IPS,
            "COOKIE_DOMAIN": settings.COOKIE_DOMAIN,
            "COOKIE_SAMESITE": settings.COOKIE_SAMESITE,
            "COOKIE_SECURE": settings.COOKIE_SECURE,
            "DB_POOL_SIZE": settings.DB_POOL_SIZE,
            "DB_MAX_OVERFLOW": settings.DB_MAX_OVERFLOW,
            "UPLOAD_DIR": settings.UPLOAD_DIR,
        },
        "branding": {
            "organization_name": org_settings.organization_name if org_settings else "Patient Services Hub",
            "organization_subtitle": org_settings.organization_subtitle if org_settings else "",
            "has_logo": bool(org_settings and org_settings.logo_url),
        },
        "summary": {
            "practices_count": len(practices),
            "teams_count": len(teams),
            "global_note_templates_count": len(templates),
            "production_targets_count": len(targets),
            "users_count": user_count,
            "patients_count": patient_count,
        },
        "practices": [
            {
                "name": p.name,
                "practice_code": p.practice_code,
                "time_zone": p.time_zone,
                "is_active": p.is_active,
            }
            for p in practices
        ],
        "teams": [
            {"name": t.name, "description": t.description, "is_active": t.is_active}
            for t in teams
        ],
        "global_note_templates": [
            {"title": nt.title, "content": nt.content, "category": nt.category, "is_active": nt.is_active}
            for nt in templates
        ],
    }

    await record_audit_event(
        db=db,
        action="ADMIN_CONFIG_EXPORTED",
        entity_type="Configuration",
        entity_id="app_config",
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"timestamp": timestamp, "secrets_included": False},
    )
    await db.commit()

    return Response(
        content=json.dumps(config_bundle, indent=2).encode("utf-8"),
        media_type="application/json",
        headers={
            "Content-Disposition": f'attachment; filename="patient_hub_config_{timestamp}.json"',
        },
    )


@router.post("/config/export-recovery", summary="Download Recovery .env With Encryption Keys (Password Required)")
async def export_recovery_env(
    body: RecoveryConfigRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    ip = get_client_ip(request)
    is_allowed, retry_after = await check_login_rate_limit(db, f"recovery_env:{current_user.email}", ip)
    if not is_allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many attempts. Please try again in {retry_after} seconds.",
        )

    if not verify_password(body.current_password, current_user.password_hash):
        await record_login_attempt(
            db, f"recovery_env:{current_user.email}", ip, is_successful=False, failure_reason="Invalid admin password"
        )
        await db.commit()
        # Return 400 (not 401) so frontend apiClient doesn't treat wrong password as expired session
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Incorrect password.")

    await record_login_attempt(db, f"recovery_env:{current_user.email}", ip, is_successful=True)
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    cors_str = (
        ",".join(settings.CORS_ORIGINS)
        if isinstance(settings.CORS_ORIGINS, list)
        else str(settings.CORS_ORIGINS)
    )

    lines = [
        "# Patient Services Operations Hub - Disaster Recovery Environment File",
        f"# Exported (UTC): {datetime.now(timezone.utc).isoformat()}",
        "# STORE THIS FILE IN A PASSWORD MANAGER OR ENCRYPTED VAULT.",
        "# These exact encryption keys are REQUIRED to restore and decrypt your backups on a new server.",
        "",
        f"APP_NAME={_env_quote(settings.APP_NAME)}",
        f"APP_ENV={_env_quote(settings.APP_ENV)}",
        f"REPORTING_TIMEZONE={_env_quote(settings.REPORTING_TIMEZONE)}",
        "",
        "# Cryptographic keys (DO NOT LOSE OR SHARE)",
        f"SECRET_KEY={_env_quote(settings.SECRET_KEY)}",
        f"ENCRYPTION_KEY_SECRET={_env_quote(settings.ENCRYPTION_KEY_SECRET)}",
        f"BLIND_INDEX_PEPPER={_env_quote(settings.BLIND_INDEX_PEPPER)}",
        "",
        "# Networking & Cookie Settings",
        f"CORS_ORIGINS={_env_quote(cors_str)}",
        f"CORS_ORIGIN_REGEX={_env_quote(settings.CORS_ORIGIN_REGEX or '')}",
        f"TRUSTED_PROXY_IPS={_env_quote(settings.TRUSTED_PROXY_IPS)}",
        f"COOKIE_DOMAIN={_env_quote(settings.COOKIE_DOMAIN or '')}",
        f"COOKIE_SAMESITE={_env_quote(settings.COOKIE_SAMESITE)}",
        f"COOKIE_SECURE={str(bool(settings.COOKIE_SECURE)).lower() if settings.COOKIE_SECURE is not None else ''}",
        "",
        "# Database Connection (set these to your target server credentials)",
        "# POSTGRES_DB=patient_hub_db",
        "# POSTGRES_USER=hub_admin",
        "# POSTGRES_PASSWORD=<set-your-db-password>",
        "# BACKEND_PORT=8100",
        "# FRONTEND_PORT=3100",
        "",
    ]

    await record_audit_event(
        db=db,
        action="ADMIN_RECOVERY_CONFIG_DOWNLOADED",
        entity_type="Configuration",
        entity_id="recovery_env",
        user_id=current_user.id,
        ip_address=ip,
        request_id=getattr(request.state, "request_id", None),
        new_values={"timestamp": timestamp},
    )
    await db.commit()

    return Response(
        content="\n".join(lines).encode("utf-8"),
        media_type="text/plain; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="patient_hub_recovery_{timestamp}.env"',
        },
    )
