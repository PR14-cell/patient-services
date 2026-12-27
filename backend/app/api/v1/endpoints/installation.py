from datetime import datetime, timezone
import logging
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, EmailStr
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_password, validate_password_strength
from app.db.init_db import seed_roles_and_permissions
from app.db.session import get_db
from app.models.rbac import Role
from app.models.user import User
from app.services.audit_service import record_audit_event

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/installation", tags=["Installation & Setup"])


class SetupStatusResponse(BaseModel):
    is_installed: bool
    message: str


class InitialSetupRequest(BaseModel):
    email: EmailStr
    full_name: str
    password: str


@router.get("/status", response_model=SetupStatusResponse, summary="Check First-Run Setup Status")
async def get_setup_status(db: AsyncSession = Depends(get_db)):
    admin_query = select(func.count(User.id)).join(User.roles).where(Role.name == "admin")
    admin_count = (await db.execute(admin_query)).scalar() or 0
    if admin_count > 0:
        return SetupStatusResponse(is_installed=True, message="System is already configured.")
    return SetupStatusResponse(is_installed=False, message="System requires first-time administrator initialization.")


@router.post("/setup", summary="First-Time Administrator Setup")
async def execute_initial_setup(setup_in: InitialSetupRequest, db: AsyncSession = Depends(get_db)):
    bind = db.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        await db.execute(text("SELECT pg_advisory_xact_lock(74190261)"))

    admin_query = select(func.count(User.id)).join(User.roles).where(Role.name == "admin")
    admin_count = (await db.execute(admin_query)).scalar() or 0
    if admin_count > 0:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="System is already configured. First-time setup is permanently locked.",
        )

    if not setup_in.full_name.strip():
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Administrator full name is required.")

    valid, err_msg = validate_password_strength(setup_in.password)
    if not valid:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=err_msg)

    # Ensure permissions and roles exist
    await seed_roles_and_permissions(db)

    admin_role = (await db.execute(select(Role).where(Role.name == "admin"))).scalar_one_or_none()
    if not admin_role:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Admin role not found.")

    new_admin = User(
        full_name=setup_in.full_name.strip(),
        email=setup_in.email.lower().strip(),
        password_hash=hash_password(setup_in.password),
        employee_code="ADMIN-001",
        is_active=True,
        is_verified=True,
        must_change_password=False,
        mfa_enabled=False,
        roles=[admin_role],
    )
    db.add(new_admin)
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="System is already configured. First-time setup is permanently locked.",
        )

    await record_audit_event(
        db,
        action="ADMIN_SETUP_WIZARD",
        entity_type="User",
        entity_id=str(new_admin.id),
        user_id=new_admin.id,
        target_user_id=new_admin.id,
        new_values={"email": new_admin.email, "full_name": new_admin.full_name},
    )
    await db.commit()

    return {"status": "success", "message": "Initial administrator provisioned successfully."}
