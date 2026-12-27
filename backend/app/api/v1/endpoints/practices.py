from typing import List
import uuid
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_client_ip
from app.db.session import get_db
from app.models.organization import Organization
from app.models.practice import Practice
from app.models.user import User
from app.permissions.rbac import require_permission
from app.schemas.practice import PracticeCreate, PracticeRead, PracticeUpdate
from app.services.audit_service import record_audit_event

router = APIRouter(prefix="/practices", tags=["Practices"])


@router.get("", response_model=List[PracticeRead], summary="List Practices")
async def list_practices(
    include_inactive: bool = Query(False),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("practices:read")),
):
    stmt = select(Practice).order_by(Practice.name.asc())
    if not include_inactive:
        stmt = stmt.where(Practice.is_active.is_(True))
    practices = (await db.execute(stmt)).scalars().all()
    return practices


@router.post("", response_model=PracticeRead, status_code=status.HTTP_201_CREATED, summary="Create Practice")
async def create_practice(
    practice_in: PracticeCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("practices:manage")),
):
    org_id = practice_in.organization_id
    if not org_id:
        org_stmt = select(Organization.id).limit(1)
        org_id = (await db.execute(org_stmt)).scalar_one_or_none()

    new_practice = Practice(
        organization_id=org_id,
        name=practice_in.name.strip(),
        practice_code=practice_in.practice_code.strip().upper(),
        npi=practice_in.npi,
        contact_person=practice_in.contact_person,
        phone=practice_in.phone,
        email=practice_in.email,
        address=practice_in.address,
        city=practice_in.city,
        state=practice_in.state,
        zip_code=practice_in.zip_code,
        time_zone=practice_in.time_zone,
    )
    db.add(new_practice)
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Practice code '{new_practice.practice_code}' already exists.",
        )
    await record_audit_event(
        db=db,
        action="PRACTICE_CREATED",
        entity_type="Practice",
        entity_id=str(new_practice.id),
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"name": new_practice.name, "practice_code": new_practice.practice_code},
    )
    await db.commit()
    await db.refresh(new_practice)
    return new_practice


@router.patch("/{id}", response_model=PracticeRead, summary="Update Practice")
async def update_practice(
    id: uuid.UUID,
    practice_in: PracticeUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("practices:manage")),
):
    practice = (await db.execute(select(Practice).where(Practice.id == id))).scalar_one_or_none()
    if not practice:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Practice not found.")

    if practice_in.name is not None:
        practice.name = practice_in.name.strip()
    if "contact_person" in practice_in.model_fields_set:
        practice.contact_person = practice_in.contact_person.strip() if practice_in.contact_person and practice_in.contact_person.strip() else None
    if "phone" in practice_in.model_fields_set:
        practice.phone = practice_in.phone.strip() if practice_in.phone and practice_in.phone.strip() else None
    if "email" in practice_in.model_fields_set:
        practice.email = practice_in.email.strip() if practice_in.email and practice_in.email.strip() else None
    if practice_in.is_active is not None:
        practice.is_active = practice_in.is_active

    await record_audit_event(
        db=db,
        action="PRACTICE_UPDATED",
        entity_type="Practice",
        entity_id=str(practice.id),
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"name": practice.name, "is_active": practice.is_active},
    )
    await db.commit()
    await db.refresh(practice)
    return practice
