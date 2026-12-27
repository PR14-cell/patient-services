from typing import List
import uuid
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_client_ip
from app.db.session import get_db
from app.models.organization import Organization
from app.models.team import Team
from app.models.user import User
from app.permissions.rbac import require_permission
from app.schemas.team import TeamCreate, TeamRead, TeamUpdate
from app.services.audit_service import record_audit_event

router = APIRouter(prefix="/teams", tags=["Teams"])


@router.get("", response_model=List[TeamRead], summary="List Teams")
async def list_teams(
    include_inactive: bool = Query(False),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("teams:read")),
):
    stmt = select(Team).order_by(Team.name.asc())
    if not include_inactive:
        stmt = stmt.where(Team.is_active.is_(True))
    teams = (await db.execute(stmt)).scalars().all()
    return teams


@router.post("", response_model=TeamRead, status_code=status.HTTP_201_CREATED, summary="Create Team")
async def create_team(
    team_in: TeamCreate,
    request: Request,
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
    await db.flush()
    await record_audit_event(
        db=db,
        action="TEAM_CREATED",
        entity_type="Team",
        entity_id=str(new_team.id),
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"name": new_team.name},
    )
    await db.commit()
    await db.refresh(new_team)
    return new_team


@router.patch("/{id}", response_model=TeamRead, summary="Update Team")
async def update_team(
    id: uuid.UUID,
    team_in: TeamUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("teams:manage")),
):
    team = (await db.execute(select(Team).where(Team.id == id))).scalar_one_or_none()
    if not team:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Team not found.")

    if team_in.name is not None:
        team.name = team_in.name.strip()
    if "description" in team_in.model_fields_set:
        team.description = team_in.description.strip() if team_in.description and team_in.description.strip() else None
    if "lead_user_id" in team_in.model_fields_set:
        team.lead_user_id = team_in.lead_user_id
    if team_in.is_active is not None:
        team.is_active = team_in.is_active

    await record_audit_event(
        db=db,
        action="TEAM_UPDATED",
        entity_type="Team",
        entity_id=str(team.id),
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"name": team.name, "is_active": team.is_active},
    )
    await db.commit()
    await db.refresh(team)
    return team
