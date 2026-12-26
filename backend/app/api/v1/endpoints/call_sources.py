from typing import List
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_active_user
from app.db.session import get_db
from app.models.user import User

router = APIRouter(prefix="/call-sources", tags=["User Call Sources"])

DEFAULT_CALL_SOURCES: List[str] = [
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
    await db.commit()
    return CallSourcesResponse(sources=updated, defaults=DEFAULT_CALL_SOURCES, is_customized=True)


@router.delete("", response_model=CallSourcesResponse, summary="Remove Personal Call Source")
async def remove_my_call_source(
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
    await db.commit()
    return CallSourcesResponse(sources=updated, defaults=DEFAULT_CALL_SOURCES, is_customized=True)


@router.post("/reset", response_model=CallSourcesResponse, summary="Reset Personal Call Sources to Defaults")
async def reset_my_call_sources(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    current_user.custom_call_sources = None
    await db.commit()
    return CallSourcesResponse(
        sources=list(DEFAULT_CALL_SOURCES),
        defaults=DEFAULT_CALL_SOURCES,
        is_customized=False,
    )
