"""Ensures the database schema is up to date before Uvicorn starts.

Safe and idempotent for:
1. Fresh databases (creates tables via SQLAlchemy metadata + stamps Alembic head).
2. Existing Alembic-managed databases (runs `alembic upgrade head`).
3. Legacy databases originally initialized via `create_all` (no `alembic_version` row):
   adds any missing tables/columns idempotently and stamps Alembic head.
"""
import asyncio
import logging
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from alembic import command
from alembic.config import Config
from sqlalchemy import inspect, pool, text
from sqlalchemy.ext.asyncio import create_async_engine

from app.core.config import settings
from app.db.base import Base
import app.models  # noqa: F401 - register all ORM models

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] [ensure_schema]: %(message)s")
logger = logging.getLogger(__name__)


def _column_names(sync_conn, table_name: str) -> set[str]:
    insp = inspect(sync_conn)
    if table_name not in insp.get_table_names():
        return set()
    return {col["name"] for col in insp.get_columns(table_name)}


def _ensure_missing_columns(sync_conn) -> None:
    """Idempotently adds columns introduced in migrations 0003–0008 if absent."""
    dialect = sync_conn.dialect.name
    json_type = "JSONB" if dialect == "postgresql" else "JSON"
    uuid_type = "UUID" if dialect == "postgresql" else "VARCHAR(36)"

    # Ensure any newly introduced tables exist (e.g. note_templates, backup_codes, password_reset_tokens)
    Base.metadata.create_all(bind=sync_conn)

    migrations: list[tuple[str, str, str]] = [
        ("users", "custom_call_sources", f"ALTER TABLE users ADD COLUMN custom_call_sources {json_type}"),
        ("users", "hidden_note_template_ids", f"ALTER TABLE users ADD COLUMN hidden_note_template_ids {json_type}"),
        ("users", "ui_preferences", f"ALTER TABLE users ADD COLUMN ui_preferences {json_type}"),
        ("note_templates", "user_id", f"ALTER TABLE note_templates ADD COLUMN user_id {uuid_type}"),
        ("patients", "record_code", "ALTER TABLE patients ADD COLUMN record_code VARCHAR(20)"),
        ("patients", "insurance_name", "ALTER TABLE patients ADD COLUMN insurance_name VARCHAR(150)"),
        ("patients", "phone_number_bindex", "ALTER TABLE patients ADD COLUMN phone_number_bindex VARCHAR(64)"),
        ("patients", "phone_number_last4", "ALTER TABLE patients ADD COLUMN phone_number_last4 VARCHAR(4)"),
        ("appointments", "assigned_user_id", f"ALTER TABLE appointments ADD COLUMN assigned_user_id {uuid_type}"),
        ("appointments", "booking_date", "ALTER TABLE appointments ADD COLUMN booking_date DATE"),
        ("appointments", "next_follow_up_date", "ALTER TABLE appointments ADD COLUMN next_follow_up_date DATE"),
        ("appointments", "outcome_recorded_at", f"ALTER TABLE appointments ADD COLUMN outcome_recorded_at {'TIMESTAMPTZ' if dialect == 'postgresql' else 'DATETIME'}"),
        ("appointments", "outcome_recorded_by_id", f"ALTER TABLE appointments ADD COLUMN outcome_recorded_by_id {uuid_type}"),
        ("patient_interactions", "appointment_id", f"ALTER TABLE patient_interactions ADD COLUMN appointment_id {uuid_type}"),
        ("organization_settings", "inactivity_timeout_minutes", "ALTER TABLE organization_settings ADD COLUMN inactivity_timeout_minutes INTEGER NOT NULL DEFAULT 15"),
    ]

    for table, col, ddl in migrations:
        cols = _column_names(sync_conn, table)
        if cols and col not in cols:
            logger.info("Adding missing column %s.%s", table, col)
            sync_conn.execute(text(ddl))

    # Backfill missing patient record_code values (PT-1001, PT-1002, ...)
    pat_cols = _column_names(sync_conn, "patients")
    if "record_code" in pat_cols:
        existing_codes = [
            r[0] for r in sync_conn.execute(text("SELECT record_code FROM patients WHERE record_code IS NOT NULL")).fetchall()
        ]
        max_num = 1000
        for c in existing_codes:
            if isinstance(c, str) and c.upper().startswith("PT-") and c[3:].isdigit():
                max_num = max(max_num, int(c[3:]))
        missing_rows = sync_conn.execute(
            text("SELECT id FROM patients WHERE record_code IS NULL ORDER BY created_at ASC")
        ).fetchall()
        if missing_rows:
            logger.info("Backfilling record_code for %d existing patient(s)", len(missing_rows))
            for idx, row in enumerate(missing_rows, start=max_num + 1):
                sync_conn.execute(
                    text("UPDATE patients SET record_code = :code WHERE id = :id"),
                    {"code": f"PT-{idx}", "id": row[0]},
                )

    # Backfill legacy appointment lifecycle defaults safely (never auto-mark Attended or No-Show)
    appt_cols = _column_names(sync_conn, "appointments")
    if appt_cols and {"assigned_user_id", "booking_date", "next_follow_up_date"}.issubset(appt_cols):
        sync_conn.execute(text("UPDATE appointments SET assigned_user_id = created_by_id WHERE assigned_user_id IS NULL"))
        sync_conn.execute(
            text("UPDATE appointments SET appointment_status = 'Pending Confirmation' WHERE appointment_status = 'Booked'")
        )
        sync_conn.execute(
            text(
                "UPDATE appointments SET next_follow_up_date = appointment_date "
                "WHERE next_follow_up_date IS NULL AND appointment_status IN ('Pending Confirmation', 'Confirmed')"
            )
        )
        booking_date_expr = "CAST(created_at AS DATE)" if dialect == "postgresql" else "SUBSTR(created_at, 1, 10)"
        sync_conn.execute(
            text(f"UPDATE appointments SET booking_date = {booking_date_expr} WHERE booking_date IS NULL")
        )

    # Widen patients.phone_number to VARCHAR(512) on PostgreSQL for AES-256-GCM ciphertext
    if dialect == "postgresql":
        insp = inspect(sync_conn)
        if "patients" in insp.get_table_names():
            for c in insp.get_columns("patients"):
                if c["name"] == "phone_number":
                    length = getattr(c["type"], "length", None)
                    if length is not None and length < 512:
                        logger.info("Widening patients.phone_number from %s to 512", length)
                        sync_conn.execute(text("ALTER TABLE patients ALTER COLUMN phone_number TYPE VARCHAR(512)"))
                    break

        for idx_ddl in (
            "CREATE INDEX IF NOT EXISTS ix_note_templates_user_id ON note_templates (user_id)",
            "CREATE UNIQUE INDEX IF NOT EXISTS ix_patients_record_code ON patients (record_code)",
            "CREATE INDEX IF NOT EXISTS ix_patients_phone_number_bindex ON patients (phone_number_bindex)",
            "CREATE INDEX IF NOT EXISTS ix_patients_phone_number_last4 ON patients (phone_number_last4)",
            "CREATE INDEX IF NOT EXISTS ix_patients_insurance_name ON patients (insurance_name)",
            "CREATE INDEX IF NOT EXISTS ix_appointments_assigned_user_id ON appointments (assigned_user_id)",
            "CREATE INDEX IF NOT EXISTS ix_appointments_booking_date ON appointments (booking_date)",
            "CREATE INDEX IF NOT EXISTS ix_appointments_next_follow_up_date ON appointments (next_follow_up_date)",
            "CREATE INDEX IF NOT EXISTS ix_patient_interactions_appointment_id ON patient_interactions (appointment_id)",
            "CREATE INDEX IF NOT EXISTS ix_appointments_rescheduled_from_id ON appointments (rescheduled_from_id)",
            "CREATE INDEX IF NOT EXISTS ix_appointments_booked_by_interaction_id ON appointments (booked_by_interaction_id)",
        ):
            sync_conn.execute(text(idx_ddl))

    # Composite performance indexes (PostgreSQL & SQLite)
    for idx_ddl in (
        "CREATE INDEX IF NOT EXISTS ix_interactions_patient_ts_id ON patient_interactions (patient_id, interaction_timestamp, id)",
        "CREATE INDEX IF NOT EXISTS ix_interactions_work_date_emp ON patient_interactions (work_date, employee_id)",
        "CREATE INDEX IF NOT EXISTS ix_interactions_work_date_outcome ON patient_interactions (work_date, call_outcome)",
        "CREATE INDEX IF NOT EXISTS ix_appointments_status_date ON appointments (appointment_status, appointment_date)",
        "CREATE INDEX IF NOT EXISTS ix_appointments_assigned_status_date ON appointments (assigned_user_id, appointment_status, appointment_date)",
        "CREATE INDEX IF NOT EXISTS ix_followups_status_due ON follow_up_tasks (status, due_date)",
        "CREATE INDEX IF NOT EXISTS ix_followups_assigned_status_due ON follow_up_tasks (assigned_user_id, status, due_date)",
        "CREATE INDEX IF NOT EXISTS ix_audit_entity_action_created ON audit_logs (entity_type, entity_id, action, created_at)",
    ):
        table_token = idx_ddl.split(" ON ", 1)[1].split(" ", 1)[0]
        if _column_names(sync_conn, table_token):
            sync_conn.execute(text(idx_ddl))


def _has_alembic_version(sync_conn) -> bool:
    insp = inspect(sync_conn)
    if "alembic_version" not in insp.get_table_names():
        return False
    row = sync_conn.execute(text("SELECT version_num FROM alembic_version LIMIT 1")).first()
    return row is not None


async def _check_has_version() -> bool:
    engine = create_async_engine(settings.DATABASE_URL, poolclass=pool.NullPool)
    try:
        async with engine.begin() as conn:
            return await conn.run_sync(_has_alembic_version)
    finally:
        await engine.dispose()


async def _sync_schema() -> None:
    engine = create_async_engine(settings.DATABASE_URL, poolclass=pool.NullPool)
    try:
        async with engine.begin() as conn:
            await conn.run_sync(_ensure_missing_columns)
    finally:
        await engine.dispose()


def main() -> None:
    backend_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    alembic_cfg = Config(os.path.join(backend_root, "alembic.ini"))
    alembic_cfg.set_main_option("script_location", os.path.join(backend_root, "migrations"))

    # Note: command.upgrade/stamp run migrations/env.py which calls asyncio.run(),
    # so they must be invoked outside any running event loop.
    has_version = asyncio.run(_check_has_version())

    if has_version:
        logger.info("Running alembic upgrade head...")
        command.upgrade(alembic_cfg, "head")
        # Double-check all expected columns/tables exist even if version was previously stamped manually
        asyncio.run(_sync_schema())
    else:
        logger.info("No alembic_version found; syncing schema and stamping head...")
        asyncio.run(_sync_schema())
        command.stamp(alembic_cfg, "head")

    logger.info("Database schema is up to date.")


if __name__ == "__main__":
    main()
