from typing import List
import uuid
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.models.organization import Organization
from app.models.practice import Practice
from app.models.user import User
from app.permissions.rbac import require_permission
from app.schemas.practice import PracticeCreate, PracticeRead, PracticeUpdate

router = APIRouter(prefix="/practices", tags=["Practices"])


@router.get("", response_model=List[PracticeRead], summary="List Practices")
async def list_practices(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("practices:read")),
):
    stmt = select(Practice).where(Practice.is_active.is_(True)).order_by(Practice.name.asc())
    practices = (await db.execute(stmt)).scalars().all()
    return practices


@router.post("", response_model=PracticeRead, status_code=status.HTTP_201_CREATED, summary="Create Practice")
async def create_practice(
    practice_in: PracticeCreate,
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
    await db.commit()
    await db.refresh(new_practice)
    return new_practice
