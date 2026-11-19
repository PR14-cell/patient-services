from typing import List
from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db.session import get_db
from app.models.rbac import Role
from app.models.user import User
from app.permissions.rbac import require_permission
from app.schemas.rbac import RoleRead

router = APIRouter(prefix="/roles", tags=["Role & Permission Management"])


@router.get("", response_model=List[RoleRead], summary="List Roles")
async def list_roles(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("roles:manage")),
):
    stmt = select(Role).options(selectinload(Role.permissions)).order_by(Role.name.asc())
    roles = (await db.execute(stmt)).scalars().all()
    return roles
