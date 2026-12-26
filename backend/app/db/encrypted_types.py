from typing import Optional
from sqlalchemy import String, Text
from sqlalchemy.types import TypeDecorator

from app.core.security import decrypt_field_versioned, encrypt_field_versioned


class EncryptedString(TypeDecorator):
    """Transparently AES-256-GCM encrypts string columns on write and decrypts on read."""
    impl = String
    cache_ok = True

    def process_bind_param(self, value: Optional[str], dialect) -> Optional[str]:
        if value is None:
            return None
        return encrypt_field_versioned(value)

    def process_result_value(self, value: Optional[str], dialect) -> Optional[str]:
        if value is None:
            return None
        return decrypt_field_versioned(value)


class EncryptedText(TypeDecorator):
    """Transparently AES-256-GCM encrypts text columns on write and decrypts on read."""
    impl = Text
    cache_ok = True

    def process_bind_param(self, value: Optional[str], dialect) -> Optional[str]:
        if value is None:
            return None
        return encrypt_field_versioned(value)

    def process_result_value(self, value: Optional[str], dialect) -> Optional[str]:
        if value is None:
            return None
        return decrypt_field_versioned(value)
