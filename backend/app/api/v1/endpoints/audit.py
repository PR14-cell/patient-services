import csv
import io
import json
from typing import Dict, List, Optional
import uuid
from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_client_ip
from app.core.security import sanitize_for_spreadsheet
from app.db.session import get_db
from app.models.audit import AuditLog
from app.models.interaction import PatientInteraction
from app.models.patient import Patient
from app.models.user import User
from app.permissions.rbac import require_permission
from app.schemas.audit import AuditLogRead
from app.services.audit_service import record_audit_event
from app.services.export_service import format_local_datetime

router = APIRouter(prefix="/audit", tags=["Compliance & Audit Logs"])


async def _resolve_patient_codes(db: AsyncSession, logs: List[AuditLog]) -> Dict[str, str]:
    patient_uuids: set[uuid.UUID] = set()
    for log in logs:
        raw_pid = None
        if log.entity_type == "Patient" and log.entity_id:
            raw_pid = log.entity_id
        elif isinstance(log.new_values, dict) and log.new_values.get("patient_id"):
            raw_pid = str(log.new_values["patient_id"])
        if raw_pid:
            try:
                patient_uuids.add(uuid.UUID(raw_pid))
            except ValueError:
                pass
    if not patient_uuids:
        return {}
    rows = (
        await db.execute(select(Patient.id, Patient.record_code).where(Patient.id.in_(list(patient_uuids))))
    ).all()
    return {str(r.id): r.record_code for r in rows if r.record_code}


def _enrich_new_values(log: AuditLog, patient_codes: Dict[str, str]) -> Optional[dict]:
    vals = dict(log.new_values) if isinstance(log.new_values, dict) else {}
    if not vals.get("patient_code"):
        raw_pid = log.entity_id if log.entity_type == "Patient" else vals.get("patient_id")
        if raw_pid and str(raw_pid) in patient_codes:
            vals["patient_code"] = patient_codes[str(raw_pid)]
    return vals or log.new_values


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


@router.get("/logs", response_model=List[AuditLogRead], summary="Query Audit Logs")
async def get_audit_logs(
    q: Optional[str] = Query(None, description="Search by action, user name, email, or PT-XXXX code"),
    action: Optional[str] = Query(None),
    entity_type: Optional[str] = Query(None),
    limit: int = Query(50, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit:read")),
):
    stmt = (
        select(AuditLog, User.full_name, User.email)
        .outerjoin(User, AuditLog.user_id == User.id)
        .order_by(AuditLog.created_at.desc())
        .limit(limit)
    )
    if q and q.strip():
        clean_q = _escape_like(q.strip())
        term = f"%{clean_q}%"
        conds = [
            AuditLog.action.ilike(term, escape="\\"),
            User.full_name.ilike(term, escape="\\"),
            User.email.ilike(term, escape="\\"),
        ]
        # Allow searching audit logs directly by non-PHI internal record code (e.g. PT-1001)
        matched_pids = (
            await db.execute(select(Patient.id).where(Patient.record_code.ilike(term, escape="\\")))
        ).scalars().all()
        if matched_pids:
            entity_ids = [str(pid) for pid in matched_pids]
            int_ids = (
                await db.execute(select(PatientInteraction.id).where(PatientInteraction.patient_id.in_(matched_pids)))
            ).scalars().all()
            entity_ids.extend(str(iid) for iid in int_ids)
            conds.append(AuditLog.entity_id.in_(entity_ids))
        stmt = stmt.where(or_(*conds))
    if action and action.strip():
        stmt = stmt.where(AuditLog.action.ilike(f"%{_escape_like(action.strip())}%", escape="\\"))
    if entity_type and entity_type.strip():
        stmt = stmt.where(AuditLog.entity_type.ilike(f"%{_escape_like(entity_type.strip())}%", escape="\\"))

    rows = (await db.execute(stmt)).all()
    logs = [r[0] for r in rows]
    patient_codes = await _resolve_patient_codes(db, logs)

    results: List[AuditLogRead] = []
    for log, user_full_name, user_email in rows:
        results.append(
            AuditLogRead(
                id=log.id,
                user_id=log.user_id,
                user_name=user_full_name,
                user_email=user_email,
                target_user_id=log.target_user_id,
                action=log.action,
                entity_type=log.entity_type,
                entity_id=log.entity_id,
                old_values=log.old_values,
                new_values=_enrich_new_values(log, patient_codes),
                ip_address=log.ip_address,
                user_agent=log.user_agent,
                request_id=log.request_id,
                created_at=log.created_at,
            )
        )
    return results


@router.get("/logs/export/csv", summary="Export Audit Logs (.csv)")
async def export_audit_logs_csv(
    request: Request,
    q: Optional[str] = Query(None, description="Search by action, user name, email, or PT-XXXX code"),
    action: Optional[str] = Query(None),
    entity_type: Optional[str] = Query(None),
    limit: int = Query(500, le=5000),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit:read")),
):
    stmt = (
        select(AuditLog, User.full_name, User.email)
        .outerjoin(User, AuditLog.user_id == User.id)
        .order_by(AuditLog.created_at.desc())
        .limit(limit)
    )
    if q and q.strip():
        clean_q = _escape_like(q.strip())
        term = f"%{clean_q}%"
        conds = [
            AuditLog.action.ilike(term, escape="\\"),
            User.full_name.ilike(term, escape="\\"),
            User.email.ilike(term, escape="\\"),
        ]
        matched_pids = (
            await db.execute(select(Patient.id).where(Patient.record_code.ilike(term, escape="\\")))
        ).scalars().all()
        if matched_pids:
            entity_ids = [str(pid) for pid in matched_pids]
            int_ids = (
                await db.execute(select(PatientInteraction.id).where(PatientInteraction.patient_id.in_(matched_pids)))
            ).scalars().all()
            entity_ids.extend(str(iid) for iid in int_ids)
            conds.append(AuditLog.entity_id.in_(entity_ids))
        stmt = stmt.where(or_(*conds))
    if action and action.strip():
        stmt = stmt.where(AuditLog.action.ilike(f"%{_escape_like(action.strip())}%", escape="\\"))
    if entity_type and entity_type.strip():
        stmt = stmt.where(AuditLog.entity_type.ilike(f"%{_escape_like(entity_type.strip())}%", escape="\\"))

    rows = (await db.execute(stmt)).all()
    logs = [r[0] for r in rows]

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Timestamp", "Action", "Changed By", "Entity Type", "Entity ID", "IP Address", "Details"])
    for log, user_full_name, _ in rows:
        changed_by = user_full_name or "System"
        writer.writerow([
            format_local_datetime(log.created_at),
            sanitize_for_spreadsheet(log.action),
            sanitize_for_spreadsheet(changed_by),
            sanitize_for_spreadsheet(log.entity_type),
            sanitize_for_spreadsheet(log.entity_id or ""),
            sanitize_for_spreadsheet(log.ip_address or ""),
            sanitize_for_spreadsheet(json.dumps(log.new_values) if log.new_values else ""),
        ])

    await record_audit_event(
        db=db,
        action="AUDIT_LOG_EXPORTED",
        entity_type="AuditLog",
        entity_id="csv",
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"row_count": len(logs)},
    )
    await db.commit()

    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="audit_logs.csv"'},
    )
