from typing import List
import uuid
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.security import hash_password, validate_password_strength
from app.db.session import get_db
from app.models.rbac import Role
from app.models.user import User
from app.permissions.rbac import get_user_permissions, require_permission
from app.schemas.user import RoleSummary, UserCreate, UserRead, UserUpdate

router = APIRouter(prefix="/users", tags=["User Management"])


def _to_user_read(u: User) -> UserRead:
    perms = sorted(list(get_user_permissions(u)))
    roles_summary = [RoleSummary(id=r.id, name=r.name, description=r.description) for r in u.roles]
    return UserRead(
        id=u.id,
        email=u.email,
        full_name=u.full_name,
        employee_code=u.employee_code,
        team_id=u.team_id,
        is_active=u.is_active,
        is_verified=u.is_verified,
        must_change_password=u.must_change_password,
        mfa_enabled=u.mfa_enabled,
        last_login_at=u.last_login_at,
        roles=roles_summary,
        permissions=perms,
        created_at=u.created_at,
        updated_at=u.updated_at,
    )


@router.get("", response_model=List[UserRead], summary="List Users")
async def list_users(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("users:read")),
):
    stmt = (
        select(User)
        .options(selectinload(User.roles).selectinload(Role.permissions))
        .order_by(User.full_name.asc())
    )
    users = (await db.execute(stmt)).scalars().all()
    return [_to_user_read(u) for u in users]


@router.post("", response_model=UserRead, status_code=status.HTTP_201_CREATED, summary="Create User")
async def create_user(
    user_in: UserCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("users:manage")),
):
    clean_email = user_in.email.lower().strip()
    existing = (await db.execute(select(User).where(User.email == clean_email))).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Email already registered.")

    valid, err_msg = validate_password_strength(user_in.password)
    if not valid:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=err_msg)

    # Resolve roles
    role_objs = (
        await db.execute(select(Role).where(Role.name.in_(user_in.role_names)))
    ).scalars().all()

    new_user = User(
        email=clean_email,
        full_name=user_in.full_name.strip(),
        password_hash=hash_password(user_in.password),
        employee_code=user_in.employee_code,
        team_id=user_in.team_id,
        is_active=True,
        is_verified=True,
        roles=list(role_objs),
    )
    db.add(new_user)
    await db.commit()

    reloaded = (
        await db.execute(
            select(User)
            .options(selectinload(User.roles).selectinload(Role.permissions))
            .where(User.id == new_user.id)
        )
    ).scalar_one()
    return _to_user_read(reloaded)


@router.patch("/{id}", response_model=UserRead, summary="Update User")
async def update_user(
    id: uuid.UUID,
    user_in: UserUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("users:manage")),
):
    stmt = select(User).options(selectinload(User.roles)).where(User.id == id)
    user = (await db.execute(stmt)).scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    if user_in.full_name is not None:
        user.full_name = user_in.full_name.strip()
    if user_in.employee_code is not None:
        user.employee_code = user_in.employee_code.strip()
    if user_in.team_id is not None:
        user.team_id = user_in.team_id
    if user_in.is_active is not None:
        user.is_active = user_in.is_active

    if user_in.role_names is not None:
        role_objs = (
            await db.execute(select(Role).where(Role.name.in_(user_in.role_names)))
        ).scalars().all()
        user.roles = list(role_objs)

    await db.commit()
    reloaded = (
        await db.execute(
            select(User)
            .options(selectinload(User.roles).selectinload(Role.permissions))
            .where(User.id == user.id)
        )
    ).scalar_one()
    return _to_user_read(reloaded)
