import csv
import io
import json
from typing import Dict, List, Optional, Tuple
import uuid
from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import sanitize_for_spreadsheet
from app.db.session import get_db
from app.models.audit import AuditLog
from app.models.user import User
from app.permissions.rbac import require_permission
from app.schemas.audit import AuditLogRead

router = APIRouter(prefix="/audit", tags=["Compliance & Audit Logs"])


async def _resolve_user_names(
    db: AsyncSession, logs: List[AuditLog]
) -> Dict[uuid.UUID, Tuple[str, str]]:
    user_ids = list({log.user_id for log in logs if log.user_id})
    if not user_ids:
        return {}
    rows = (
        await db.execute(select(User.id, User.full_name, User.email).where(User.id.in_(user_ids)))
    ).all()
    return {r.id: (r.full_name, r.email) for r in rows}


@router.get("/logs", response_model=List[AuditLogRead], summary="Query Audit Logs")
async def get_audit_logs(
    q: Optional[str] = Query(None, description="Search by action, user name, or email"),
    action: Optional[str] = Query(None),
    entity_type: Optional[str] = Query(None),
    limit: int = Query(50, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit:read")),
):
    stmt = (
        select(AuditLog)
        .outerjoin(User, AuditLog.user_id == User.id)
        .order_by(AuditLog.created_at.desc())
        .limit(limit)
    )
    if q and q.strip():
        term = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                AuditLog.action.ilike(term),
                User.full_name.ilike(term),
                User.email.ilike(term),
            )
        )
    if action and action.strip():
        stmt = stmt.where(AuditLog.action.ilike(f"%{action.strip()}%"))
    if entity_type and entity_type.strip():
        stmt = stmt.where(AuditLog.entity_type.ilike(f"%{entity_type.strip()}%"))

    logs = (await db.execute(stmt)).scalars().all()
    user_map = await _resolve_user_names(db, logs)

    results: List[AuditLogRead] = []
    for log in logs:
        user_info = user_map.get(log.user_id) if log.user_id else None
        results.append(
            AuditLogRead(
                id=log.id,
                user_id=log.user_id,
                user_name=user_info[0] if user_info else None,
                user_email=user_info[1] if user_info else None,
                target_user_id=log.target_user_id,
                action=log.action,
                entity_type=log.entity_type,
                entity_id=log.entity_id,
                old_values=log.old_values,
                new_values=log.new_values,
                ip_address=log.ip_address,
                user_agent=log.user_agent,
                request_id=log.request_id,
                created_at=log.created_at,
            )
        )
    return results


@router.get("/logs/export/csv", summary="Export Audit Logs (.csv)")
async def export_audit_logs_csv(
    q: Optional[str] = Query(None, description="Search by action, user name, or email"),
    action: Optional[str] = Query(None),
    entity_type: Optional[str] = Query(None),
    limit: int = Query(500, le=5000),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit:read")),
):
    stmt = (
        select(AuditLog)
        .outerjoin(User, AuditLog.user_id == User.id)
        .order_by(AuditLog.created_at.desc())
        .limit(limit)
    )
    if q and q.strip():
        term = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                AuditLog.action.ilike(term),
                User.full_name.ilike(term),
                User.email.ilike(term),
            )
        )
    if action and action.strip():
        stmt = stmt.where(AuditLog.action.ilike(f"%{action.strip()}%"))
    if entity_type and entity_type.strip():
        stmt = stmt.where(AuditLog.entity_type.ilike(f"%{entity_type.strip()}%"))

    logs = (await db.execute(stmt)).scalars().all()
    user_map = await _resolve_user_names(db, logs)

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Timestamp", "Action", "Changed By", "Entity Type", "Entity ID", "IP Address", "Details"])
    for log in logs:
        user_info = user_map.get(log.user_id) if log.user_id else None
        changed_by = user_info[0] if user_info else "System"
        writer.writerow([
            log.created_at.isoformat() if log.created_at else "",
            sanitize_for_spreadsheet(log.action),
            sanitize_for_spreadsheet(changed_by),
            sanitize_for_spreadsheet(log.entity_type),
            sanitize_for_spreadsheet(log.entity_id or ""),
            sanitize_for_spreadsheet(log.ip_address or ""),
            sanitize_for_spreadsheet(json.dumps(log.new_values) if log.new_values else ""),
        ])

    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="audit_logs.csv"'},
    )
