from typing import List
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_client_ip, get_current_active_user
from app.db.session import get_db
from app.models.user import User
from app.services.audit_service import record_audit_event

router = APIRouter(prefix="/call-sources", tags=["User Call Sources"])

DEFAULT_CALL_SOURCES: List[str] = [
    "Phone",
    "Queue",
    "Outreach",
    "Callback List",
    "Voicemail Follow-up",
    "Referral",
    "Portal",
    "Other",
]

MAX_CALL_SOURCES = 50


class CallSourceAddRequest(BaseModel):
    label: str = Field(..., min_length=1, max_length=80)


class CallSourcesResponse(BaseModel):
    sources: List[str]
    defaults: List[str]
    is_customized: bool


def _effective_sources(user: User) -> List[str]:
    if user.custom_call_sources is None:
        return list(DEFAULT_CALL_SOURCES)
    return [str(s) for s in user.custom_call_sources if str(s).strip()]


@router.get("", response_model=CallSourcesResponse, summary="Get Current User's Call Sources")
async def get_my_call_sources(
    current_user: User = Depends(get_current_active_user),
):
    return CallSourcesResponse(
        sources=_effective_sources(current_user),
        defaults=DEFAULT_CALL_SOURCES,
        is_customized=current_user.custom_call_sources is not None,
    )


@router.post("", response_model=CallSourcesResponse, status_code=status.HTTP_201_CREATED, summary="Add Personal Call Source")
async def add_my_call_source(
    payload: CallSourceAddRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    label = payload.label.strip()
    if not label:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Call source label is required.")

    sources = _effective_sources(current_user)
    if any(s.lower() == label.lower() for s in sources):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f'"{label}" is already in your list.')
    if len(sources) >= MAX_CALL_SOURCES:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Maximum {MAX_CALL_SOURCES} call sources allowed.")

    updated = [*sources, label]
    current_user.custom_call_sources = updated
    await record_audit_event(
        db=db,
        action="CALL_SOURCE_ADDED",
        entity_type="CallSource",
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"label": label},
    )
    await db.commit()
    return CallSourcesResponse(sources=updated, defaults=DEFAULT_CALL_SOURCES, is_customized=True)


@router.delete("", response_model=CallSourcesResponse, summary="Remove Personal Call Source")
async def remove_my_call_source(
    request: Request,
    label: str = Query(..., min_length=1, max_length=80),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    target = label.strip().lower()
    sources = _effective_sources(current_user)
    updated = [s for s in sources if s.lower() != target]
    if len(updated) == len(sources):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Call source not found in your list.")

    current_user.custom_call_sources = updated
    await record_audit_event(
        db=db,
        action="CALL_SOURCE_REMOVED",
        entity_type="CallSource",
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"label": label.strip()},
    )
    await db.commit()
    return CallSourcesResponse(sources=updated, defaults=DEFAULT_CALL_SOURCES, is_customized=True)


@router.post("/reset", response_model=CallSourcesResponse, summary="Reset Personal Call Sources to Defaults")
async def reset_my_call_sources(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    current_user.custom_call_sources = None
    await record_audit_event(
        db=db,
        action="CALL_SOURCES_RESET",
        entity_type="CallSource",
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
    )
    await db.commit()
    return CallSourcesResponse(
        sources=list(DEFAULT_CALL_SOURCES),
        defaults=DEFAULT_CALL_SOURCES,
        is_customized=False,
    )
