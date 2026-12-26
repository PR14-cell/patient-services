"""One-time idempotent backfill script to encrypt legacy plaintext PHI fields at rest.

Run from backend/:
    python scripts/backfill_phi_encryption.py

Ensure ENCRYPTION_KEY_SECRET (or ENCRYPTION_KEY) and BLIND_INDEX_PEPPER (or BLIND_INDEX_KEY)
are configured in your environment before running. Always take a backup first.
"""
import asyncio
import re
import sys
import os

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from sqlalchemy import text
from app.core.security import (
    ENC_PREFIX,
    compute_blind_index,
    encrypt_field_versioned,
    normalize_phone_number,
)
from app.db.session import AsyncSessionLocal


async def backfill() -> None:
    async with AsyncSessionLocal() as db:
        # 1. Patients: encrypt phone_number + populate phone_number_bindex / phone_number_last4
        rows = (await db.execute(text("SELECT id, phone_number, phone_number_bindex, phone_number_last4 FROM patients"))).all()
        pat_updated = 0
        for row in rows:
            pid, raw_phone, bindex, last4 = row
            if not raw_phone:
                continue
            needs_enc = not raw_phone.startswith(ENC_PREFIX)
            if needs_enc:
                norm = normalize_phone_number(raw_phone)
                digits = re.sub(r"\D", "", norm or raw_phone)
                new_enc = encrypt_field_versioned(norm)
                new_bindex = compute_blind_index(norm) if norm else None
                new_last4 = digits[-4:] if len(digits) >= 4 else (digits or None)
                await db.execute(
                    text(
                        "UPDATE patients SET phone_number = :p, phone_number_bindex = :b, phone_number_last4 = :l WHERE id = :id"
                    ),
                    {"p": new_enc, "b": new_bindex, "l": new_last4, "id": pid},
                )
                pat_updated += 1
        print(f"Patients encrypted/indexed: {pat_updated}/{len(rows)}")

        # 2. Notes columns on patient_interactions, follow_up_tasks, appointments
        for table in ("patient_interactions", "follow_up_tasks", "appointments"):
            t_rows = (await db.execute(text(f"SELECT id, notes FROM {table} WHERE notes IS NOT NULL"))).all()
            updated = 0
            for rid, raw_notes in t_rows:
                if raw_notes and not raw_notes.startswith(ENC_PREFIX):
                    await db.execute(
                        text(f"UPDATE {table} SET notes = :n WHERE id = :id"),
                        {"n": encrypt_field_versioned(raw_notes), "id": rid},
                    )
                    updated += 1
            print(f"{table}.notes encrypted: {updated}/{len(t_rows)}")

        await db.commit()
        print("PHI encryption backfill complete.")


if __name__ == "__main__":
    asyncio.run(backfill())
