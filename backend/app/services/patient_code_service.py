"""Generates sequential non-PHI internal patient identifiers (e.g. PT-1001, PT-1002)."""
import re
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.patient import Patient

RECORD_CODE_PREFIX = "PT-"
RECORD_CODE_START = 1001
RECORD_CODE_LOCK_ID = 74190263


def _parse_code_number(code: str | None) -> int:
    if not code:
        return 0
    m = re.match(r"^PT-(\d+)$", code.strip().upper())
    return int(m.group(1)) if m else 0


async def allocate_next_record_code_number(db: AsyncSession) -> int:
    """Returns the next numeric suffix for PT-XXXX codes (starting at 1001), serialized on PostgreSQL."""
    bind = db.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        await db.execute(text(f"SELECT pg_advisory_xact_lock({RECORD_CODE_LOCK_ID})"))
    codes = (
        await db.execute(select(Patient.record_code).where(Patient.record_code.is_not(None)))
    ).scalars().all()
    max_num = max((_parse_code_number(c) for c in codes), default=0)
    return max(max_num + 1, RECORD_CODE_START)


async def generate_next_patient_code(db: AsyncSession) -> str:
    num = await allocate_next_record_code_number(db)
    return f"{RECORD_CODE_PREFIX}{num}"
