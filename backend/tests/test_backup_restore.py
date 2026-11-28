import json
import os
import sqlite3
import subprocess
import sys
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
import pytest

from app.core.security import encrypt_field, decrypt_field, compute_blind_index


def test_controlled_backup_and_restore_cycle(tmp_path):
    """
    Controlled Backup & Restoration UAT:
    1. Populates a separate test database with encrypted patient records, interactions,
       production ledger records, and follow-up tasks.
    2. Executes backup_database.py to create a verified, checksummed backup archive.
    3. Executes restore_database.py to restore into a separate destination test database.
    4. Validates that all data is fully restored and that AES-256-GCM encrypted patient data
       can be decrypted using the environment's encryption key.
    """
    source_db = str(tmp_path / "test_source.db")
    restored_db = str(tmp_path / "test_restored.db")
    backup_dir = str(tmp_path / "backups")
    os.makedirs(backup_dir, exist_ok=True)

    # 1. Create Source Database Schema & Data
    conn = sqlite3.connect(source_db)
    cur = conn.cursor()

    cur.execute("""
    CREATE TABLE organizations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        is_active BOOLEAN NOT NULL
    );
    """)
    cur.execute("""
    CREATE TABLE practices (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        name TEXT NOT NULL,
        practice_code TEXT NOT NULL,
        time_zone TEXT NOT NULL,
        is_active BOOLEAN NOT NULL
    );
    """)
    cur.execute("""
    CREATE TABLE users (
        id TEXT PRIMARY KEY,
        full_name TEXT NOT NULL,
        email TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        is_active BOOLEAN NOT NULL
    );
    """)
    cur.execute("""
    CREATE TABLE patients (
        id TEXT PRIMARY KEY,
        practice_id TEXT NOT NULL,
        full_name TEXT NOT NULL,
        phone_number TEXT NOT NULL,
        account_number_encrypted TEXT,
        account_number_bindex TEXT,
        account_number_last4 TEXT,
        is_active BOOLEAN NOT NULL
    );
    """)
    cur.execute("""
    CREATE TABLE patient_interactions (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        practice_id TEXT NOT NULL,
        patient_id TEXT NOT NULL,
        employee_id TEXT NOT NULL,
        sequence_id TEXT NOT NULL,
        work_date TEXT NOT NULL,
        call_direction TEXT NOT NULL,
        attempt_number INTEGER NOT NULL,
        call_outcome TEXT NOT NULL,
        notes TEXT NOT NULL,
        is_production_credited BOOLEAN NOT NULL,
        credit_value NUMERIC(3, 2) NOT NULL
    );
    """)
    cur.execute("""
    CREATE TABLE production_ledger (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        patient_id TEXT NOT NULL,
        work_date TEXT NOT NULL,
        interaction_id TEXT NOT NULL,
        credited_employee_id TEXT NOT NULL,
        credit_value NUMERIC(3, 2) NOT NULL,
        credit_status TEXT NOT NULL,
        CONSTRAINT uq_org_patient_work_date UNIQUE (organization_id, patient_id, work_date)
    );
    """)
    cur.execute("""
    CREATE TABLE follow_up_tasks (
        id TEXT PRIMARY KEY,
        patient_id TEXT NOT NULL,
        practice_id TEXT NOT NULL,
        assigned_user_id TEXT NOT NULL,
        follow_up_type TEXT NOT NULL,
        priority TEXT NOT NULL,
        status TEXT NOT NULL,
        due_date TEXT NOT NULL,
        notes TEXT
    );
    """)

    org_id = str(uuid.uuid4())
    practice_id = str(uuid.uuid4())
    user_id = str(uuid.uuid4())
    patient_id = str(uuid.uuid4())
    interaction_id = str(uuid.uuid4())
    ledger_id = str(uuid.uuid4())
    task_id = str(uuid.uuid4())

    cur.execute("INSERT INTO organizations VALUES (?, ?, ?)", (org_id, "Patient Services Hub", 1))
    cur.execute("INSERT INTO practices VALUES (?, ?, ?, ?, ?, ?)", (practice_id, org_id, "Main Practice", "MP-01", "America/New_York", 1))
    cur.execute("INSERT INTO users VALUES (?, ?, ?, ?, ?)", (user_id, "Auditor User", "audit@billingtree.com", "hash123", 1))

    # Encrypt sensitive account number: ACC-TEST-8899
    plain_account = "ACC-TEST-8899"
    enc_account = encrypt_field(plain_account)
    bindex_account = compute_blind_index(plain_account)

    cur.execute(
        "INSERT INTO patients VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (patient_id, practice_id, "Restoration Test Patient", "555-123-9999", enc_account, bindex_account, "8899", 1)
    )
    cur.execute(
        "INSERT INTO patient_interactions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (interaction_id, org_id, practice_id, patient_id, user_id, str(uuid.uuid4()), "2026-11-19", "Outgoing", 1, "Voicemail", "Initial outreach touch", 1, 1.00)
    )
    cur.execute(
        "INSERT INTO production_ledger VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (ledger_id, org_id, patient_id, "2026-11-19", interaction_id, user_id, 1.00, "Credited")
    )
    cur.execute(
        "INSERT INTO follow_up_tasks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (task_id, patient_id, practice_id, user_id, "Voicemail Callback", "Medium", "Pending", "2026-11-20", "Follow-up due tomorrow")
    )

    conn.commit()
    conn.close()

    # 2. Execute backup_database.py
    python_exe = sys.executable
    backup_script = os.path.abspath(os.path.join(os.path.dirname(__file__), "../../scripts/backup_database.py"))
    res_backup = subprocess.run(
        [python_exe, backup_script, "--db-path", source_db, "--output-dir", backup_dir],
        capture_output=True,
        text=True,
    )
    assert res_backup.returncode == 0, f"Backup failed: {res_backup.stderr}\nOutput: {res_backup.stdout}"

    # Verify backup archive and metadata were created
    backup_files = [f for f in os.listdir(backup_dir) if f.endswith(".db")]
    assert len(backup_files) == 1
    backup_file = os.path.join(backup_dir, backup_files[0])
    meta_file = backup_file.replace(".db", ".meta.json")
    assert os.path.exists(meta_file)

    with open(meta_file, "r") as mf:
        meta = json.load(mf)
    assert "sha256_checksum" in meta
    assert meta["filesize_bytes"] > 0

    # 3. Execute restore_database.py
    restore_script = os.path.abspath(os.path.join(os.path.dirname(__file__), "../../scripts/restore_database.py"))
    res_restore = subprocess.run(
        [python_exe, restore_script, "--backup-file", backup_file, "--target-db", restored_db],
        capture_output=True,
        text=True,
    )
    assert res_restore.returncode == 0, f"Restore failed: {res_restore.stderr}\nOutput: {res_restore.stdout}"
    assert os.path.exists(restored_db)

    # 4. Verify Restored Database Records & Cryptography
    r_conn = sqlite3.connect(restored_db)
    r_cur = r_conn.cursor()

    # Verify Patient & Decryption
    r_cur.execute("SELECT id, full_name, phone_number, account_number_encrypted, account_number_last4 FROM patients WHERE id = ?", (patient_id,))
    row = r_cur.fetchone()
    assert row is not None
    assert row[1] == "Restoration Test Patient"
    assert row[2] == "555-123-9999"
    assert row[4] == "8899"

    # Decrypt account number using system key
    restored_plain_account = decrypt_field(row[3])
    assert restored_plain_account == plain_account

    # Verify Interactions
    r_cur.execute("SELECT COUNT(*) FROM patient_interactions WHERE patient_id = ?", (patient_id,))
    assert r_cur.fetchone()[0] == 1

    # Verify Production Ledger
    r_cur.execute("SELECT credit_value, credit_status FROM production_ledger WHERE patient_id = ?", (patient_id,))
    ledger_row = r_cur.fetchone()
    assert ledger_row is not None
    assert float(ledger_row[0]) == 1.00
    assert ledger_row[1] == "Credited"

    # Verify Follow-up task
    r_cur.execute("SELECT follow_up_type, priority, status FROM follow_up_tasks WHERE patient_id = ?", (patient_id,))
    task_row = r_cur.fetchone()
    assert task_row is not None
    assert task_row[0] == "Voicemail Callback"
    assert task_row[2] == "Pending"

    # Verify that Unique Constraint remains active
    with pytest.raises(sqlite3.IntegrityError):
        r_cur.execute(
            "INSERT INTO production_ledger VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (str(uuid.uuid4()), org_id, patient_id, "2026-11-19", str(uuid.uuid4()), user_id, 1.00, "Duplicate")
        )

    r_conn.close()
