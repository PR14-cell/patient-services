import csv
import io
import json
from typing import List, Optional
from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import sanitize_for_spreadsheet
from app.db.session import get_db
from app.models.audit import AuditLog
from app.models.user import User
from app.permissions.rbac import require_permission
from app.schemas.audit import AuditLogRead

router = APIRouter(prefix="/audit", tags=["Compliance & Audit Logs"])


@router.get("/logs", response_model=List[AuditLogRead], summary="Query Audit Logs")
async def get_audit_logs(
    action: Optional[str] = Query(None),
    entity_type: Optional[str] = Query(None),
    limit: int = Query(50, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit:read")),
):
    stmt = select(AuditLog).order_by(AuditLog.created_at.desc()).limit(limit)
    if action:
        stmt = stmt.where(AuditLog.action == action)
    if entity_type:
        stmt = stmt.where(AuditLog.entity_type == entity_type)

    logs = (await db.execute(stmt)).scalars().all()
    return logs


@router.get("/logs/export/csv", summary="Export Audit Logs (.csv)")
async def export_audit_logs_csv(
    action: Optional[str] = Query(None),
    entity_type: Optional[str] = Query(None),
    limit: int = Query(500, le=5000),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit:read")),
):
    stmt = select(AuditLog).order_by(AuditLog.created_at.desc()).limit(limit)
    if action:
        stmt = stmt.where(AuditLog.action == action)
    if entity_type:
        stmt = stmt.where(AuditLog.entity_type == entity_type)

    logs = (await db.execute(stmt)).scalars().all()
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Timestamp", "Action", "Entity Type", "Entity ID", "User ID", "IP Address", "Details"])
    for log in logs:
        writer.writerow([
            log.created_at.isoformat() if log.created_at else "",
            sanitize_for_spreadsheet(log.action),
            sanitize_for_spreadsheet(log.entity_type),
            sanitize_for_spreadsheet(log.entity_id or ""),
            str(log.user_id) if log.user_id else "",
            sanitize_for_spreadsheet(log.ip_address or ""),
            sanitize_for_spreadsheet(json.dumps(log.new_values) if log.new_values else ""),
        ])

    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="audit_logs.csv"'},
    )
