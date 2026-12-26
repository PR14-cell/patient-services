from typing import List, Optional
import uuid
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_client_ip, get_current_active_user
from app.db.session import get_db
from app.models.note_template import NoteTemplate
from app.models.user import User
from app.schemas.note_template import (
    NoteTemplateCreate,
    NoteTemplateRead,
    NoteTemplateUpdate,
)
from app.services.audit_service import record_audit_event

router = APIRouter(prefix="/note-templates", tags=["Note Templates"])


def _is_admin(user: User) -> bool:
    return any(r.name.lower() == "admin" for r in user.roles)


def _hidden_ids(user: User) -> set[str]:
    if not user.hidden_note_template_ids:
        return set()
    return {str(x) for x in user.hidden_note_template_ids}


def _to_read(tpl: NoteTemplate) -> NoteTemplateRead:
    owner_name = tpl.owner.full_name if getattr(tpl, "owner", None) else None
    return NoteTemplateRead(
        id=tpl.id,
        title=tpl.title,
        content=tpl.content,
        category=tpl.category,
        is_active=tpl.is_active,
        user_id=tpl.user_id,
        owner_name=owner_name,
        is_global=tpl.user_id is None,
        created_at=tpl.created_at,
        updated_at=tpl.updated_at,
    )


@router.get("", response_model=List[NoteTemplateRead], summary="List Note Templates")
async def list_note_templates(
    include_inactive: bool = Query(False),
    include_all: bool = Query(False, description="Admin only: list templates across all users"),
    scope: Optional[str] = Query(None, pattern="^(global|personal|all)$"),
    user_id: Optional[uuid.UUID] = Query(None, description="Admin only: filter by owner user_id"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    is_admin = _is_admin(current_user)
    admin_management_view = is_admin and (include_all or scope in ("global", "all"))
    stmt = select(NoteTemplate).options(selectinload(NoteTemplate.owner))

    if is_admin and (include_all or scope == "all"):
        if user_id is not None:
            stmt = stmt.where(NoteTemplate.user_id == user_id)
    elif scope == "global":
        stmt = stmt.where(NoteTemplate.user_id.is_(None))
    elif scope == "personal":
        if is_admin and user_id is not None:
            stmt = stmt.where(NoteTemplate.user_id == user_id)
        else:
            stmt = stmt.where(NoteTemplate.user_id == current_user.id)
    else:
        # Default: global defaults + caller's own personal templates
        stmt = stmt.where(
            or_(
                NoteTemplate.user_id.is_(None),
                NoteTemplate.user_id == current_user.id,
            )
        )

    if not include_inactive:
        stmt = stmt.where(NoteTemplate.is_active.is_(True))
    elif not is_admin:
        # Non-admins may see their own inactive personal templates, never inactive global ones
        stmt = stmt.where(
            or_(
                NoteTemplate.is_active.is_(True),
                NoteTemplate.user_id == current_user.id,
            )
        )

    stmt = stmt.order_by(
        NoteTemplate.user_id.is_(None).asc(),  # personal first, then global
        NoteTemplate.category.asc(),
        NoteTemplate.title.asc(),
    )
    rows = (await db.execute(stmt)).scalars().all()
    if not admin_management_view:
        hidden = _hidden_ids(current_user)
        if hidden:
            rows = [t for t in rows if not (t.user_id is None and str(t.id) in hidden)]
    return [_to_read(t) for t in rows]


@router.post("/reset-defaults", summary="Restore Hidden Default Note Templates for Current User")
async def reset_my_note_template_defaults(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    current_user.hidden_note_template_ids = None
    await record_audit_event(
        db=db,
        action="NOTE_TEMPLATES_RESET",
        entity_type="NoteTemplate",
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
    )
    await db.commit()
    return {"status": "success", "message": "Default note templates restored for your login."}


@router.post("/{id}/hide", summary="Hide a Global Default Template for Current User Only")
async def hide_global_note_template(
    id: uuid.UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    tpl = (await db.execute(select(NoteTemplate).where(NoteTemplate.id == id))).scalar_one_or_none()
    if not tpl or tpl.user_id is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Global note template not found.")

    hidden = _hidden_ids(current_user)
    hidden.add(str(tpl.id))
    current_user.hidden_note_template_ids = sorted(hidden)
    await record_audit_event(
        db=db,
        action="NOTE_TEMPLATE_HIDDEN",
        entity_type="NoteTemplate",
        entity_id=str(tpl.id),
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"title": tpl.title},
    )
    await db.commit()
    return {"status": "success", "message": "Template removed from your list."}


@router.post("/{id}/override", response_model=NoteTemplateRead, status_code=status.HTTP_201_CREATED, summary="Customize a Global Default Template for Current User Only")
async def override_global_note_template(
    id: uuid.UUID,
    template_in: NoteTemplateUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    tpl = (await db.execute(select(NoteTemplate).where(NoteTemplate.id == id))).scalar_one_or_none()
    if not tpl or tpl.user_id is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Global note template not found.")

    # Hide global original for THIS user only and create their own personal copy
    hidden = _hidden_ids(current_user)
    hidden.add(str(tpl.id))
    current_user.hidden_note_template_ids = sorted(hidden)

    personal = NoteTemplate(
        title=(template_in.title if template_in.title is not None else tpl.title).strip(),
        content=(template_in.content if template_in.content is not None else tpl.content).strip(),
        category=((template_in.category if template_in.category is not None else tpl.category) or "General").strip(),
        is_active=(template_in.is_active if template_in.is_active is not None else tpl.is_active),
        user_id=current_user.id,
    )
    db.add(personal)
    await db.flush()
    await record_audit_event(
        db=db,
        action="NOTE_TEMPLATE_CREATED",
        entity_type="NoteTemplate",
        entity_id=str(personal.id),
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"title": personal.title, "is_global": False, "overrides_global_id": str(tpl.id)},
    )
    await db.commit()
    reloaded = (
        await db.execute(
            select(NoteTemplate)
            .options(selectinload(NoteTemplate.owner))
            .where(NoteTemplate.id == personal.id)
        )
    ).scalar_one()
    return _to_read(reloaded)


@router.post("", response_model=NoteTemplateRead, status_code=status.HTTP_201_CREATED, summary="Create Note Template")
async def create_note_template(
    template_in: NoteTemplateCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    is_admin = _is_admin(current_user)
    if template_in.is_global and not is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only administrators can create global note templates.",
        )

    owner_id = None if (template_in.is_global and is_admin) else current_user.id
    tpl = NoteTemplate(
        title=template_in.title.strip(),
        content=template_in.content.strip(),
        category=(template_in.category or "General").strip(),
        is_active=template_in.is_active,
        user_id=owner_id,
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
        new_values={
            "title": tpl.title,
            "category": tpl.category,
            "is_global": owner_id is None,
        },
    )
    await db.commit()
    reloaded = (
        await db.execute(
            select(NoteTemplate)
            .options(selectinload(NoteTemplate.owner))
            .where(NoteTemplate.id == tpl.id)
        )
    ).scalar_one()
    return _to_read(reloaded)


@router.patch("/{id}", response_model=NoteTemplateRead, summary="Update Note Template")
async def update_note_template(
    id: uuid.UUID,
    template_in: NoteTemplateUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    tpl = (
        await db.execute(
            select(NoteTemplate)
            .options(selectinload(NoteTemplate.owner))
            .where(NoteTemplate.id == id)
        )
    ).scalar_one_or_none()
    if not tpl:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Note template not found.")

    is_admin = _is_admin(current_user)
    if tpl.user_id is None and not is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only administrators can edit global note templates.",
        )
    if tpl.user_id is not None and tpl.user_id != current_user.id and not is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only edit your own note templates.",
        )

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
        new_values={
            "title": tpl.title,
            "is_active": tpl.is_active,
            "is_global": tpl.user_id is None,
        },
    )
    await db.commit()
    reloaded = (
        await db.execute(
            select(NoteTemplate)
            .options(selectinload(NoteTemplate.owner))
            .where(NoteTemplate.id == tpl.id)
        )
    ).scalar_one()
    return _to_read(reloaded)


@router.delete("/{id}", summary="Delete Note Template")
async def delete_note_template(
    id: uuid.UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    tpl = (await db.execute(select(NoteTemplate).where(NoteTemplate.id == id))).scalar_one_or_none()
    if not tpl:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Note template not found.")

    is_admin = _is_admin(current_user)
    if tpl.user_id is None and not is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only administrators can delete global note templates.",
        )
    if tpl.user_id is not None and tpl.user_id != current_user.id and not is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only delete your own note templates.",
        )

    title = tpl.title
    is_global = tpl.user_id is None
    await db.delete(tpl)
    await record_audit_event(
        db=db,
        action="NOTE_TEMPLATE_DELETED",
        entity_type="NoteTemplate",
        entity_id=str(id),
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"title": title, "is_global": is_global},
    )
    await db.commit()
    return {"status": "success", "message": "Note template deleted."}
