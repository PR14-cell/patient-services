from datetime import datetime
import uuid
from typing import List, Optional
from pydantic import BaseModel, EmailStr, Field


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=1)
    remember_me: bool = False


class LoginResponse(BaseModel):
    status: str
    requires_otp: bool = False
    requires_mfa: bool = False
    must_change_password: bool = False
    message: str
    user: Optional[dict] = None


class UnlockRequest(BaseModel):
    password: str = Field(..., min_length=1)


class UnlockResponse(BaseModel):
    status: str = "unlocked"
    message: str = "Workstation successfully unlocked."


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str


class OTPVerifyRequest(BaseModel):
    email: EmailStr
    otp_code: str = Field(..., min_length=6, max_length=6)


class MFAEnrollResponse(BaseModel):
    provisioning_uri: str
    manual_entry_key: str
    recovery_codes: List[str]


class MFAVerifyEnrollmentRequest(BaseModel):
    code: str = Field(..., min_length=6, max_length=6)


class MFARecoveryRequest(BaseModel):
    email: EmailStr
    recovery_code: str


class BackupCodesStatusResponse(BaseModel):
    remaining_count: int
    total_count: int
    last_generated_at: Optional[datetime] = None


class BackupCodesGenerateResponse(BaseModel):
    codes: List[str]
    remaining_count: int


class ResetPasswordWithBackupCodeRequest(BaseModel):
    email: EmailStr
    backup_code: str = Field(..., min_length=4, max_length=32)
    new_password: str = Field(..., min_length=1)


class ResetPasswordWithTokenRequest(BaseModel):
    token: str = Field(..., min_length=16)
    new_password: str = Field(..., min_length=1)


class AdminResetPasswordRequest(BaseModel):
    mode: str = Field(..., pattern="^(temporary|link)$")
    temporary_password: Optional[str] = None
    require_change_on_login: bool = True
    invalidate_backup_codes: bool = False


class AdminResetPasswordResponse(BaseModel):
    status: str = "success"
    mode: str
    message: str
    reset_token: Optional[str] = None
    expires_at: Optional[datetime] = None
    must_change_password: bool = False
