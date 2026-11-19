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
