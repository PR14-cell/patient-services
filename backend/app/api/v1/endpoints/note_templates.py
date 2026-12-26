from typing import List
import uuid
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_client_ip, get_current_active_user
from app.db.session import get_db
from app.models.note_template import NoteTemplate
from app.models.user import User
from app.permissions.rbac import require_role
from app.schemas.note_template import (
    NoteTemplateCreate,
    NoteTemplateRead,
    NoteTemplateUpdate,
)
from app.services.audit_service import record_audit_event

router = APIRouter(prefix="/note-templates", tags=["Note Templates"])


@router.get("", response_model=List[NoteTemplateRead], summary="List Note Templates")
async def list_note_templates(
    include_inactive: bool = Query(False),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    is_admin = any(r.name.lower() == "admin" for r in current_user.roles)
    stmt = select(NoteTemplate).order_by(NoteTemplate.category.asc(), NoteTemplate.title.asc())
    if not (include_inactive and is_admin):
        stmt = stmt.where(NoteTemplate.is_active.is_(True))
    return (await db.execute(stmt)).scalars().all()


@router.post("", response_model=NoteTemplateRead, status_code=status.HTTP_201_CREATED, summary="Create Note Template")
async def create_note_template(
    template_in: NoteTemplateCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    tpl = NoteTemplate(
        title=template_in.title.strip(),
        content=template_in.content.strip(),
        category=(template_in.category or "General").strip(),
        is_active=template_in.is_active,
    )
    db.add(tpl)
    await db.flush()
    await record_audit_event(
        db=db,
        action="NOTE_TEMPLATE_CREATED",
        entity_type="NoteTemplate",
        entity_id=str(tpl.id),
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"title": tpl.title, "category": tpl.category},
    )
    await db.commit()
    await db.refresh(tpl)
    return tpl


@router.patch("/{id}", response_model=NoteTemplateRead, summary="Update Note Template")
async def update_note_template(
    id: uuid.UUID,
    template_in: NoteTemplateUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    tpl = (await db.execute(select(NoteTemplate).where(NoteTemplate.id == id))).scalar_one_or_none()
    if not tpl:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Note template not found.")

    if template_in.title is not None:
        tpl.title = template_in.title.strip()
    if template_in.content is not None:
        tpl.content = template_in.content.strip()
    if template_in.category is not None:
        tpl.category = template_in.category.strip() or "General"
    if template_in.is_active is not None:
        tpl.is_active = template_in.is_active

    await record_audit_event(
        db=db,
        action="NOTE_TEMPLATE_UPDATED",
        entity_type="NoteTemplate",
        entity_id=str(tpl.id),
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"title": tpl.title, "is_active": tpl.is_active},
    )
    await db.commit()
    await db.refresh(tpl)
    return tpl


@router.delete("/{id}", summary="Delete Note Template")
async def delete_note_template(
    id: uuid.UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    tpl = (await db.execute(select(NoteTemplate).where(NoteTemplate.id == id))).scalar_one_or_none()
    if not tpl:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Note template not found.")

    title = tpl.title
    await db.delete(tpl)
    await record_audit_event(
        db=db,
        action="NOTE_TEMPLATE_DELETED",
        entity_type="NoteTemplate",
        entity_id=str(id),
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"title": title},
    )
    await db.commit()
    return {"status": "success", "message": "Note template deleted."}
