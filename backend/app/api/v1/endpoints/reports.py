import asyncio
import csv
from datetime import date
import io
from typing import Optional
import uuid
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_client_ip, get_current_active_user
from app.core.security import sanitize_for_spreadsheet
from app.db.session import get_db
from app.models.interaction import PatientInteraction
from app.models.patient import Patient
from app.models.production import ProductionLedger
from app.models.user import User
from app.permissions.rbac import get_user_permissions
from app.services.audit_service import record_audit_event
from app.services.export_service import (
    _format_local_time,
    format_export_account_number,
    generate_daily_production_excel,
    generate_interaction_history_excel,
)
from app.services.interaction_service import get_current_work_date

router = APIRouter(prefix="/reports", tags=["Reports & Excel Exports"])

MAX_EXPORT_ROWS = 10000


@router.get("/export/interactions", summary="Export Full Interaction History (.xlsx)")
async def export_interaction_history(
    request: Request,
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    employee_id: Optional[uuid.UUID] = Query(None),
    practice_id: Optional[uuid.UUID] = Query(None),
    team_id: Optional[uuid.UUID] = Query(None),
    call_direction: Optional[str] = Query(None),
    call_outcome: Optional[str] = Query(None),
    attempt_number: Optional[int] = Query(None, ge=1),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    user_perms = get_user_permissions(current_user)
    can_export_all = "reports:export" in user_perms or any(r.name.lower() == "admin" for r in current_user.roles)

    stmt = (
        select(PatientInteraction)
        .options(
            selectinload(PatientInteraction.patient),
            selectinload(PatientInteraction.employee),
        )
        .order_by(PatientInteraction.work_date.desc(), PatientInteraction.interaction_timestamp.desc())
    )

    if not can_export_all:
        stmt = stmt.where(PatientInteraction.employee_id == current_user.id)
    elif employee_id:
        stmt = stmt.where(PatientInteraction.employee_id == employee_id)

    if start_date:
        stmt = stmt.where(PatientInteraction.work_date >= start_date)
    if end_date:
        stmt = stmt.where(PatientInteraction.work_date <= end_date)
    if practice_id:
        stmt = stmt.where(PatientInteraction.practice_id == practice_id)
    if team_id and can_export_all:
        stmt = stmt.join(User, PatientInteraction.employee_id == User.id).where(User.team_id == team_id)
    if call_direction:
        stmt = stmt.where(PatientInteraction.call_direction == call_direction)
    if call_outcome:
        stmt = stmt.where(PatientInteraction.call_outcome == call_outcome)
    if attempt_number is not None:
        stmt = stmt.where(PatientInteraction.attempt_number == attempt_number)

    interactions = (await db.execute(stmt.limit(MAX_EXPORT_ROWS + 1))).scalars().all()
    if len(interactions) > MAX_EXPORT_ROWS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Export exceeds {MAX_EXPORT_ROWS:,} rows. Narrow the date range or add filters.",
        )
    excel_stream = await asyncio.to_thread(
        generate_interaction_history_excel, interactions, can_export_all
    )
    await record_audit_event(
        db=db,
        action="REPORT_EXPORTED",
        entity_type="Report",
        entity_id="interactions_xlsx",
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"format": "xlsx", "row_count": len(interactions), "start_date": str(start_date) if start_date else None, "end_date": str(end_date) if end_date else None},
    )
    await db.commit()

    filename = f"interaction_history_{get_current_work_date().strftime('%Y%m%d')}.xlsx"
    return Response(
        content=excel_stream.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/export/daily-production", summary="Export Deduplicated Daily Production (.xlsx)")
async def export_daily_production(
    request: Request,
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    employee_id: Optional[uuid.UUID] = Query(None),
    practice_id: Optional[uuid.UUID] = Query(None),
    team_id: Optional[uuid.UUID] = Query(None),
    attempt_number: Optional[int] = Query(None, ge=1),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    user_perms = get_user_permissions(current_user)
    can_export_all = "reports:export" in user_perms or any(r.name.lower() == "admin" for r in current_user.roles)

    stmt = (
        select(ProductionLedger)
        .options(
            selectinload(ProductionLedger.patient),
            selectinload(ProductionLedger.credited_employee),
            selectinload(ProductionLedger.interaction),
        )
        .order_by(ProductionLedger.work_date.desc(), ProductionLedger.created_at.desc())
    )

    if not can_export_all:
        stmt = stmt.where(ProductionLedger.credited_employee_id == current_user.id)
    elif employee_id:
        stmt = stmt.where(ProductionLedger.credited_employee_id == employee_id)

    if start_date:
        stmt = stmt.where(ProductionLedger.work_date >= start_date)
    if end_date:
        stmt = stmt.where(ProductionLedger.work_date <= end_date)
    if practice_id:
        stmt = stmt.where(ProductionLedger.practice_id == practice_id)
    if team_id and can_export_all:
        stmt = stmt.join(User, ProductionLedger.credited_employee_id == User.id).where(User.team_id == team_id)
    if attempt_number is not None:
        stmt = stmt.join(PatientInteraction, ProductionLedger.interaction_id == PatientInteraction.id).where(
            PatientInteraction.attempt_number == attempt_number
        )

    ledgers = (await db.execute(stmt.limit(MAX_EXPORT_ROWS + 1))).scalars().all()
    if len(ledgers) > MAX_EXPORT_ROWS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Export exceeds {MAX_EXPORT_ROWS:,} rows. Narrow the date range or add filters.",
        )
    excel_stream = await asyncio.to_thread(generate_daily_production_excel, ledgers, can_export_all)
    await record_audit_event(
        db=db,
        action="REPORT_EXPORTED",
        entity_type="Report",
        entity_id="daily_production_xlsx",
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"format": "xlsx", "row_count": len(ledgers), "start_date": str(start_date) if start_date else None, "end_date": str(end_date) if end_date else None},
    )
    await db.commit()

    filename = f"daily_production_{get_current_work_date().strftime('%Y%m%d')}.xlsx"
    return Response(
        content=excel_stream.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/export/interactions/csv", summary="Export Full Interaction History (.csv)")
async def export_interaction_history_csv(
    request: Request,
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    employee_id: Optional[uuid.UUID] = Query(None),
    practice_id: Optional[uuid.UUID] = Query(None),
    team_id: Optional[uuid.UUID] = Query(None),
    call_direction: Optional[str] = Query(None),
    call_outcome: Optional[str] = Query(None),
    attempt_number: Optional[int] = Query(None, ge=1),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    user_perms = get_user_permissions(current_user)
    can_export_all = "reports:export" in user_perms or any(r.name.lower() == "admin" for r in current_user.roles)

    stmt = (
        select(PatientInteraction)
        .options(
            selectinload(PatientInteraction.patient),
            selectinload(PatientInteraction.employee),
        )
        .order_by(PatientInteraction.work_date.desc(), PatientInteraction.interaction_timestamp.desc())
    )
    if not can_export_all:
        stmt = stmt.where(PatientInteraction.employee_id == current_user.id)
    elif employee_id:
        stmt = stmt.where(PatientInteraction.employee_id == employee_id)
    if start_date:
        stmt = stmt.where(PatientInteraction.work_date >= start_date)
    if end_date:
        stmt = stmt.where(PatientInteraction.work_date <= end_date)
    if practice_id:
        stmt = stmt.where(PatientInteraction.practice_id == practice_id)
    if team_id and can_export_all:
        stmt = stmt.join(User, PatientInteraction.employee_id == User.id).where(User.team_id == team_id)
    if call_direction:
        stmt = stmt.where(PatientInteraction.call_direction == call_direction)
    if call_outcome:
        stmt = stmt.where(PatientInteraction.call_outcome == call_outcome)
    if attempt_number is not None:
        stmt = stmt.where(PatientInteraction.attempt_number == attempt_number)

    interactions = (await db.execute(stmt.limit(MAX_EXPORT_ROWS + 1))).scalars().all()
    if len(interactions) > MAX_EXPORT_ROWS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Export exceeds {MAX_EXPORT_ROWS:,} rows. Narrow the date range or add filters.",
        )
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "Work Date", "Time", "Record ID", "Patient Name", "Account Number", "Phone", "Employee",
        "Direction", "Attempt", "Source", "Outcome", "Notes", "Production Credit",
    ])
    for item in interactions:
        p = item.patient
        e = item.employee
        raw_phone = p.phone_number if p else ""
        phone_out = raw_phone if can_export_all else (f"***-{raw_phone[-4:]}" if len(raw_phone) >= 4 else "")
        acc = format_export_account_number(p, include_full=can_export_all)
        writer.writerow([
            item.work_date.strftime("%m/%d/%Y") if item.work_date else "",
            _format_local_time(item.interaction_timestamp),
            sanitize_for_spreadsheet(p.record_code if p and p.record_code else ""),
            sanitize_for_spreadsheet(p.full_name if p else "Unknown"),
            sanitize_for_spreadsheet(acc),
            sanitize_for_spreadsheet(phone_out),
            sanitize_for_spreadsheet(e.email if e else "Unknown"),
            item.call_direction,
            item.attempt_number,
            sanitize_for_spreadsheet(item.call_source or ""),
            item.call_outcome,
            sanitize_for_spreadsheet(item.notes),
            "Yes" if item.is_production_credited else "No",
        ])

    await record_audit_event(
        db=db,
        action="REPORT_EXPORTED",
        entity_type="Report",
        entity_id="interactions_csv",
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"format": "csv", "row_count": len(interactions), "start_date": str(start_date) if start_date else None, "end_date": str(end_date) if end_date else None},
    )
    await db.commit()
    filename = f"interaction_history_{get_current_work_date().strftime('%Y%m%d')}.csv"
    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/export/daily-production/csv", summary="Export Daily Production (.csv)")
async def export_daily_production_csv(
    request: Request,
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    employee_id: Optional[uuid.UUID] = Query(None),
    practice_id: Optional[uuid.UUID] = Query(None),
    team_id: Optional[uuid.UUID] = Query(None),
    attempt_number: Optional[int] = Query(None, ge=1),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    user_perms = get_user_permissions(current_user)
    can_export_all = "reports:export" in user_perms or any(r.name.lower() == "admin" for r in current_user.roles)

    stmt = (
        select(ProductionLedger)
        .options(
            selectinload(ProductionLedger.patient),
            selectinload(ProductionLedger.credited_employee),
            selectinload(ProductionLedger.interaction),
        )
        .order_by(ProductionLedger.work_date.desc(), ProductionLedger.created_at.desc())
    )
    if not can_export_all:
        stmt = stmt.where(ProductionLedger.credited_employee_id == current_user.id)
    elif employee_id:
        stmt = stmt.where(ProductionLedger.credited_employee_id == employee_id)
    if start_date:
        stmt = stmt.where(ProductionLedger.work_date >= start_date)
    if end_date:
        stmt = stmt.where(ProductionLedger.work_date <= end_date)
    if practice_id:
        stmt = stmt.where(ProductionLedger.practice_id == practice_id)
    if team_id and can_export_all:
        stmt = stmt.join(User, ProductionLedger.credited_employee_id == User.id).where(User.team_id == team_id)
    if attempt_number is not None:
        stmt = stmt.join(PatientInteraction, ProductionLedger.interaction_id == PatientInteraction.id).where(
            PatientInteraction.attempt_number == attempt_number
        )

    ledgers = (await db.execute(stmt.limit(MAX_EXPORT_ROWS + 1))).scalars().all()
    if len(ledgers) > MAX_EXPORT_ROWS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Export exceeds {MAX_EXPORT_ROWS:,} rows. Narrow the date range or add filters.",
        )
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Work Date", "Employee", "Record ID", "Patient Name", "Account Number", "Outcome", "Attempt", "Credit", "Notes"])
    for item in ledgers:
        p = item.patient
        e = item.credited_employee
        inter = item.interaction
        acc = format_export_account_number(p, include_full=can_export_all)
        writer.writerow([
            item.work_date.strftime("%m/%d/%Y") if item.work_date else "",
            sanitize_for_spreadsheet(e.email if e else "Unknown"),
            sanitize_for_spreadsheet(p.record_code if p and p.record_code else ""),
            sanitize_for_spreadsheet(p.full_name if p else "Unknown"),
            sanitize_for_spreadsheet(acc),
            inter.call_outcome if inter else "",
            inter.attempt_number if inter else "",
            float(item.credit_value),
            sanitize_for_spreadsheet(inter.notes if inter else ""),
        ])

    await record_audit_event(
        db=db,
        action="REPORT_EXPORTED",
        entity_type="Report",
        entity_id="daily_production_csv",
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"format": "csv", "row_count": len(ledgers), "start_date": str(start_date) if start_date else None, "end_date": str(end_date) if end_date else None},
    )
    await db.commit()
    filename = f"daily_production_{get_current_work_date().strftime('%Y%m%d')}.csv"
    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
