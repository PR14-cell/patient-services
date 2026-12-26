import base64
import hashlib
import hmac
import os
import re
import secrets
from typing import Any, List, Optional, Tuple
import argon2
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
import pyotp

from app.core.config import settings

# Argon2id password hasher configured with memory-hard parameters (HIPAA/OWASP aligned)
password_hasher = argon2.PasswordHasher(
    time_cost=3,
    memory_cost=65536,  # 64 MiB
    parallelism=4,
    hash_len=32,
    salt_len=16,
    type=argon2.Type.ID,
)

COMMON_PASSWORDS_BLACKLIST = {
    "password123!", "admin123456!", "welcome1234!", "healthcare12!",
    "medical12345!", "letmein12345!", "changeme123!", "summer20261!",
    "winter20261!", "qwerty12345!", "hospital1234!", "doctor12345!",
}


def hash_password(password: str) -> str:
    """Hashes a plaintext password using Argon2id."""
    return password_hasher.hash(password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verifies a plaintext password against an Argon2id hash."""
    try:
        return password_hasher.verify(hashed_password, plain_password)
    except (argon2.exceptions.VerifyMismatchError, argon2.exceptions.VerificationError, argon2.exceptions.InvalidHashError):
        return False


def validate_password_strength(password: str) -> Tuple[bool, str]:
    """
    Enforces strong password rules:
    - Minimum 12 characters
    - Must contain uppercase, lowercase, digit, and symbol
    - Must not match common compromised patterns
    """
    if len(password) < 12:
        return False, "Password must be at least 12 characters long."
    if not re.search(r"[A-Z]", password):
        return False, "Password must contain at least one uppercase letter."
    if not re.search(r"[a-z]", password):
        return False, "Password must contain at least one lowercase letter."
    if not re.search(r"\d", password):
        return False, "Password must contain at least one numerical digit."
    if not re.search(r"[!@#$%^&*(),.?\":{}|<>\-_+=\[\]]", password):
        return False, "Password must contain at least one special character."
    if password.lower() in COMMON_PASSWORDS_BLACKLIST:
        return False, "Password is too common or known to be compromised. Please choose a more complex phrase."
    return True, ""


def generate_session_token() -> str:
    """Generates an unpredictable cryptographically secure session token (256-bit entropy)."""
    return secrets.token_urlsafe(32)


def hash_session_token(token: str) -> str:
    """Returns SHA-256 hash of the session token for database persistence."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


# ------------------------------------------------------------------------------
# AES-256-GCM Field-Level Encryption for PHI & Secrets
# ------------------------------------------------------------------------------
def _get_aes_key() -> bytes:
    key_b64 = settings.ENCRYPTION_KEY_SECRET
    try:
        key = base64.b64decode(key_b64)
        if len(key) != 32:
            key = hashlib.sha256(key_b64.encode()).digest()
    except Exception:
        key = hashlib.sha256(key_b64.encode()).digest()
    return key


ENC_PREFIX = "enc:v1:"
BACKUP_MAGIC = b"PSHBK1"


def encrypt_field(plain_value: str) -> str:
    """Encrypts a string value using AES-256-GCM with a 12-byte random nonce."""
    if not plain_value:
        return ""
    key = _get_aes_key()
    aesgcm = AESGCM(key)
    nonce = os.urandom(12)
    ciphertext = aesgcm.encrypt(nonce, plain_value.encode("utf-8"), None)
    payload = nonce + ciphertext
    return base64.b64encode(payload).decode("utf-8")


def decrypt_field(encrypted_b64: str) -> str:
    """Decrypts an AES-256-GCM payload and returns the original plaintext."""
    if not encrypted_b64:
        return ""
    raw = encrypted_b64[len(ENC_PREFIX):] if encrypted_b64.startswith(ENC_PREFIX) else encrypted_b64
    key = _get_aes_key()
    aesgcm = AESGCM(key)
    payload = base64.b64decode(raw)
    nonce = payload[:12]
    ciphertext = payload[12:]
    decrypted_bytes = aesgcm.decrypt(nonce, ciphertext, None)
    return decrypted_bytes.decode("utf-8")


def encrypt_field_versioned(plain_value: Optional[str]) -> Optional[str]:
    """Encrypts a string with an `enc:v1:` prefix (idempotent if already encrypted)."""
    if plain_value is None or plain_value == "":
        return plain_value
    if plain_value.startswith(ENC_PREFIX):
        return plain_value
    return f"{ENC_PREFIX}{encrypt_field(plain_value)}"


def decrypt_field_versioned(stored_value: Optional[str]) -> Optional[str]:
    """Decrypts `enc:v1:` payloads; returns legacy plaintext unchanged during migration."""
    if stored_value is None or stored_value == "":
        return stored_value
    if not stored_value.startswith(ENC_PREFIX):
        return stored_value
    try:
        return decrypt_field(stored_value)
    except Exception:
        # Avoid taking down list/search endpoints if a row was encrypted with a rotated/mismatched key
        import logging
        logging.getLogger(__name__).warning("Failed to decrypt stored field value; check ENCRYPTION_KEY_SECRET.")
        return "[Unable to decrypt]"


def encrypt_bytes(data: bytes) -> bytes:
    """Encrypts binary data (e.g. database backups) with AES-256-GCM + magic header."""
    key = _get_aes_key()
    aesgcm = AESGCM(key)
    nonce = os.urandom(12)
    ciphertext = aesgcm.encrypt(nonce, data, BACKUP_MAGIC)
    return BACKUP_MAGIC + nonce + ciphertext


def decrypt_bytes(payload: bytes) -> bytes:
    """Decrypts a backup payload produced by encrypt_bytes."""
    if not payload.startswith(BACKUP_MAGIC) or len(payload) < len(BACKUP_MAGIC) + 12 + 16:
        raise ValueError("Invalid or corrupted encrypted backup format.")
    offset = len(BACKUP_MAGIC)
    nonce = payload[offset:offset + 12]
    ciphertext = payload[offset + 12:]
    key = _get_aes_key()
    return AESGCM(key).decrypt(nonce, ciphertext, BACKUP_MAGIC)


encrypt_secret = encrypt_field
decrypt_secret = decrypt_field
encrypt_totp_secret = encrypt_field
decrypt_totp_secret = decrypt_field


# ------------------------------------------------------------------------------
# TOTP Multi-Factor Authentication Utilities (RFC 6238)
# ------------------------------------------------------------------------------
def generate_totp_secret() -> str:
    """Generates a random 32-character base32 secret for TOTP."""
    return pyotp.random_base32()


def get_totp_provisioning_uri(secret: str, user_email: str) -> str:
    """Generates an otpauth:// URI compatible with authenticator apps."""
    totp = pyotp.TOTP(secret)
    return totp.provisioning_uri(name=user_email, issuer_name="PatientServicesHub")


def verify_totp_code(secret: str, code: str) -> bool:
    """Verifies a 6-digit TOTP code with a ±1 time step window."""
    if not code or not code.isdigit() or len(code) != 6:
        return False
    totp = pyotp.TOTP(secret)
    return totp.verify(code, valid_window=1)


def generate_recovery_codes(count: int = 8) -> Tuple[List[str], List[str]]:
    """Generates single-use recovery codes in XXXX-XXXX format."""
    plain_codes = []
    hashed_codes = []
    for _ in range(count):
        part1 = secrets.token_hex(2).upper()
        part2 = secrets.token_hex(2).upper()
        code = f"{part1}-{part2}"
        plain_codes.append(code)
        hashed_codes.append(hash_recovery_code(code))
    return plain_codes, hashed_codes


def hash_recovery_code(code: str) -> str:
    normalized = code.replace("-", "").strip().upper()
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def normalize_backup_code(code: str) -> str:
    """Normalizes XXXX-XXXX backup recovery code input for hashing/verification."""
    return code.replace("-", "").replace(" ", "").strip().upper()


def generate_backup_codes(count: int = 8) -> Tuple[List[str], List[str]]:
    """Generates single-use XXXX-XXXX backup recovery codes hashed with Argon2id."""
    plain_codes: List[str] = []
    hashed_codes: List[str] = []
    for _ in range(count):
        part1 = secrets.token_hex(2).upper()
        part2 = secrets.token_hex(2).upper()
        code = f"{part1}-{part2}"
        plain_codes.append(code)
        hashed_codes.append(hash_password(normalize_backup_code(code)))
    return plain_codes, hashed_codes


def verify_backup_code(plain_code: str, code_hash: str) -> bool:
    """Verifies a backup recovery code against an Argon2id hash."""
    normalized = normalize_backup_code(plain_code)
    if not normalized:
        return False
    return verify_password(normalized, code_hash)


# ------------------------------------------------------------------------------
# Numeric OTP Utilities
# ------------------------------------------------------------------------------
def generate_numeric_otp(length: int = 6) -> str:
    min_val = 10 ** (length - 1)
    max_val = 10 ** length
    return str(secrets.randbelow(max_val - min_val) + min_val)


def hash_otp(otp: str) -> str:
    key = settings.SECRET_KEY.encode("utf-8")
    return hmac.new(key, otp.strip().encode("utf-8"), hashlib.sha256).hexdigest()


def verify_otp(plain_otp: str, hashed_otp: str) -> bool:
    computed_hmac = hash_otp(plain_otp)
    legacy_sha256 = hashlib.sha256(plain_otp.strip().encode("utf-8")).hexdigest()
    return hmac.compare_digest(computed_hmac, hashed_otp) or hmac.compare_digest(legacy_sha256, hashed_otp)


# ------------------------------------------------------------------------------
# Blind Indexing, Masking & Phone Normalization
# ------------------------------------------------------------------------------
def compute_blind_index(raw_value: str) -> str:
    """Computes a deterministic keyed HMAC-SHA256 blind index for exact PHI searches."""
    if not raw_value:
        return ""
    normalized = raw_value.strip().upper()
    pepper = settings.BLIND_INDEX_PEPPER.encode("utf-8")
    return hmac.new(pepper, normalized.encode("utf-8"), hashlib.sha256).hexdigest()


def mask_identifier(raw_value: Optional[str], visible_digits: int = 4, prefix: str = "***-**-") -> str:
    """Masks a sensitive identifier, displaying only trailing characters."""
    if not raw_value:
        return ""
    cleaned = raw_value.strip()
    if len(cleaned) <= visible_digits:
        return f"{prefix}{cleaned}"
    return f"{prefix}{cleaned[-visible_digits:]}"


def normalize_phone_number(phone: str) -> str:
    """Normalizes a phone number by stripping formatting characters into digits."""
    if not phone:
        return ""
    cleaned = re.sub(r"[^\d+]", "", phone.strip())
    # Prepend +1 if standard 10 digit US number
    if len(cleaned) == 10 and cleaned.isdigit():
        return f"+1{cleaned}"
    if len(cleaned) == 11 and cleaned.startswith("1"):
        return f"+{cleaned}"
    return cleaned


# ------------------------------------------------------------------------------
# Formula Injection Guard (CWE-1236)
# ------------------------------------------------------------------------------
def sanitize_for_spreadsheet(value: Any) -> Any:
    """Guards against CSV/Formula Injection by prepending ' if text begins with a formula operator."""
    if isinstance(value, str) and value:
        stripped = value.lstrip(" \t\r\n")
        if value[0] in ("=", "+", "-", "@", "\t", "\r", "\n") or (
            stripped and stripped[0] in ("=", "+", "-", "@")
        ):
            return f"'{value}"
    return value
