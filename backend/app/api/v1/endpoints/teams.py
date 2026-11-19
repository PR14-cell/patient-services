from typing import List
import uuid
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.models.organization import Organization
from app.models.team import Team
from app.models.user import User
from app.permissions.rbac import require_permission
from app.schemas.team import TeamCreate, TeamRead, TeamUpdate

router = APIRouter(prefix="/teams", tags=["Teams"])


@router.get("", response_model=List[TeamRead], summary="List Teams")
async def list_teams(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("teams:read")),
):
    stmt = select(Team).where(Team.is_active.is_(True)).order_by(Team.name.asc())
    teams = (await db.execute(stmt)).scalars().all()
    return teams


@router.post("", response_model=TeamRead, status_code=status.HTTP_201_CREATED, summary="Create Team")
async def create_team(
    team_in: TeamCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("teams:manage")),
):
    org_id = team_in.organization_id
    if not org_id:
        org_stmt = select(Organization.id).limit(1)
        org_id = (await db.execute(org_stmt)).scalar_one_or_none()

    new_team = Team(
        organization_id=org_id,
        name=team_in.name.strip(),
        description=team_in.description,
        lead_user_id=team_in.lead_user_id,
    )
    db.add(new_team)
    await db.commit()
    await db.refresh(new_team)
    return new_team
