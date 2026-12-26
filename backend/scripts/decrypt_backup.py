"""Decrypt an AES-256-GCM encrypted backup (.enc) downloaded from Admin > Database Backup.

Usage:
    python scripts/decrypt_backup.py input.enc output_file
"""
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.core.security import decrypt_bytes


def main() -> None:
    if len(sys.argv) != 3:
        print("Usage: python scripts/decrypt_backup.py <input.enc> <output_file>")
        sys.exit(1)
    src, dst = sys.argv[1], sys.argv[2]
    with open(src, "rb") as f:
        encrypted = f.read()
    decrypted = decrypt_bytes(encrypted)
    with open(dst, "wb") as f:
        f.write(decrypted)
    print(f"Decrypted backup written to {dst} ({len(decrypted)} bytes).")


if __name__ == "__main__":
    main()
