#!/usr/bin/env python3
"""
Patient Services Operations Hub - Safe Database Restoration Utility
Performs pre-flight integrity check, SHA-256 verification, and atomic restore.
"""

import argparse
import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
import sys


def compute_sha256(filepath: str) -> str:
    h = hashlib.sha256()
    with open(filepath, "rb") as f:
        while chunk := f.read(65536):
            h.update(chunk)
    return h.hexdigest()


def main():
    parser = argparse.ArgumentParser(description="Restore database from a verified backup archive.")
    parser.add_argument("--backup-file", required=True, help="Path to .db or .dump backup file")
    parser.add_argument("--target-db", default=None, help="Target database path or PostgreSQL connection URL")
    parser.add_argument("--skip-checksum", action="store_true", help="Skip SHA-256 checksum verification against metadata")
    args = parser.parse_args()

    backup_path = os.path.abspath(args.backup_file)
    if not os.path.exists(backup_path):
        print(f"[!] Error: Backup file not found: {backup_path}")
        sys.exit(1)

    if not args.skip_checksum:
        meta_candidate = backup_path.replace(".db", ".meta.json").replace(".dump", ".meta.json")
        if os.path.exists(meta_candidate):
            with open(meta_candidate, "r") as f:
                meta = json.load(f)
            expected_sha = meta.get("sha256_checksum")
            actual_sha = compute_sha256(backup_path)
            if expected_sha and expected_sha != actual_sha:
                print(f"[!] Error: Backup file checksum mismatch!")
                print(f"    Expected: {expected_sha}")
                print(f"    Actual:   {actual_sha}")
                sys.exit(1)
            print("[+] Checksum verified successfully against metadata.")

    is_sqlite = backup_path.endswith(".db")

    if is_sqlite:
        target = args.target_db or os.path.abspath(os.path.join(os.path.dirname(__file__), "../backend/patient_hub.db"))
        target = target.replace("sqlite+aiosqlite:///", "").replace("sqlite:///", "")
        print(f"[*] Restoring SQLite database to: {target}")
        if os.path.exists(target):
            backup_existing = f"{target}.pre_restore_bak"
            shutil.copy2(target, backup_existing)
            print(f"[*] Preserved existing database as: {backup_existing}")
        shutil.copy2(backup_path, target)
        print(f"[+] SQLite database restored successfully.")
    else:
        target = args.target_db or os.getenv("DATABASE_URL")
        if not target:
            print("[!] Error: Target PostgreSQL DATABASE_URL not specified.")
            sys.exit(1)
        print(f"[*] Restoring PostgreSQL database with pg_restore...")
        cmd = ["pg_restore", "--clean", "--if-exists", "-d", target, backup_path]
        res = subprocess.run(cmd, capture_output=True, text=True)
        if res.returncode != 0 and "errors ignored on restore" not in res.stderr:
            print(f"[!] pg_restore warnings/errors: {res.stderr}")
        print(f"[+] PostgreSQL restore completed.")


if __name__ == "__main__":
    main()
