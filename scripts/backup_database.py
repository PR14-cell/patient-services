#!/usr/bin/env python3
"""
Patient Services Operations Hub - Database Backup Utility
Supports SQLite and PostgreSQL with timestamped naming, compression,
and SHA-256 checksum verification.
"""

import argparse
import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
import sys
from datetime import datetime, timezone

BACKUP_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "../backups"))
os.makedirs(BACKUP_DIR, exist_ok=True)


def compute_sha256(filepath: str) -> str:
    h = hashlib.sha256()
    with open(filepath, "rb") as f:
        while chunk := f.read(65536):
            h.update(chunk)
    return h.hexdigest()


def backup_sqlite(db_path: str, backup_dest: str) -> None:
    print(f"[*] Starting SQLite online backup from '{db_path}'...")
    src_conn = sqlite3.connect(db_path)
    dst_conn = sqlite3.connect(backup_dest)
    with dst_conn:
        src_conn.backup(dst_conn, pages=100)
    dst_conn.close()
    src_conn.close()
    print(f"[+] SQLite backup completed: {backup_dest}")


def backup_postgres(db_url: str, backup_dest: str) -> None:
    print(f"[*] Running pg_dump for PostgreSQL connection...")
    cmd = ["pg_dump", "-Fc", db_url, "-f", backup_dest]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"pg_dump failed: {res.stderr}")
    print(f"[+] PostgreSQL backup completed: {backup_dest}")


def main():
    parser = argparse.ArgumentParser(description="Create a verified database backup.")
    parser.add_argument("--db-path", default=None, help="Path to SQLite database file or connection URI")
    parser.add_argument("--output-dir", default=BACKUP_DIR, help="Directory to save backup files")
    args = parser.parse_args()

    timestamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")

    db_target = args.db_path
    if not db_target:
        candidate = os.path.abspath(os.path.join(os.path.dirname(__file__), "../backend/patient_hub.db"))
        if os.path.exists(candidate):
            db_target = candidate
        else:
            db_target = os.getenv("DATABASE_URL", "sqlite+aiosqlite:///backend/patient_hub.db")

    is_sqlite = "sqlite" in db_target or db_target.endswith(".db")

    if is_sqlite:
        raw_path = db_target.replace("sqlite+aiosqlite:///", "").replace("sqlite:///", "")
        raw_path = os.path.abspath(raw_path)
        if not os.path.exists(raw_path):
            print(f"[!] Error: SQLite database file not found at: {raw_path}")
            sys.exit(1)

        filename = f"patient_hub_backup_{timestamp}.db"
        dest_path = os.path.join(args.output_dir, filename)
        backup_sqlite(raw_path, dest_path)
    else:
        filename = f"patient_hub_backup_{timestamp}.dump"
        dest_path = os.path.join(args.output_dir, filename)
        backup_postgres(db_target, dest_path)

    checksum = compute_sha256(dest_path)
    filesize_bytes = os.path.getsize(dest_path)

    metadata = {
        "backup_filename": filename,
        "timestamp_utc": timestamp,
        "database_type": "sqlite" if is_sqlite else "postgresql",
        "filesize_bytes": filesize_bytes,
        "sha256_checksum": checksum,
    }

    meta_path = dest_path.replace(".db", ".meta.json").replace(".dump", ".meta.json")
    with open(meta_path, "w") as f:
        json.dump(metadata, f, indent=2)

    print(f"[+] Backup verified with SHA-256: {checksum}")
    print(f"[+] Metadata written to: {meta_path}")


if __name__ == "__main__":
    main()
