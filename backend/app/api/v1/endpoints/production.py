from datetime import date, datetime, timezone
from decimal import Decimal
from typing import List, Optional
import uuid
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_client_ip, get_current_active_user
from app.db.session import get_db
from app.models.follow_up import FollowUpTask
from app.models.interaction import PatientInteraction
from app.models.production import ProductionCorrectionLog, ProductionLedger, ProductionTarget
from app.models.user import User
from app.permissions.rbac import require_permission
from app.schemas.production import (
    DailyProductionSummary,
    EmployeeProductionItem,
    ManagerMetricsResponse,
    ProductionCorrectionCreate,
    ProductionTargetCreate,
    ProductionTargetRead,
)
from app.services.audit_service import record_audit_event
from app.services.interaction_service import get_current_work_date

router = APIRouter(prefix="/production", tags=["Daily Production Engine & Targets"])


async def _calculate_metrics_for_scope(
    db: AsyncSession,
    target_date: date,
    employee_id: Optional[uuid.UUID] = None,
    team_id: Optional[uuid.UUID] = None,
) -> DailyProductionSummary:
    """Calculates disaggregated metrics: total interactions, unique patients, and production credits."""
    # 1. Base query for interactions
    int_stmt = select(PatientInteraction).where(PatientInteraction.work_date == target_date)
    if employee_id:
        int_stmt = int_stmt.where(PatientInteraction.employee_id == employee_id)
    if team_id:
        int_stmt = int_stmt.join(User, PatientInteraction.employee_id == User.id).where(User.team_id == team_id)

    interactions = (await db.execute(int_stmt)).scalars().all()

    total_interactions = len(interactions)
    unique_patients = len({i.patient_id for i in interactions})

    # 2. Production credits from production_ledger
    ledger_stmt = select(func.count(ProductionLedger.id)).where(ProductionLedger.work_date == target_date)
    if employee_id:
        ledger_stmt = ledger_stmt.where(ProductionLedger.credited_employee_id == employee_id)
    if team_id:
        ledger_stmt = ledger_stmt.join(User, ProductionLedger.credited_employee_id == User.id).where(User.team_id == team_id)

    production_credits = (await db.execute(ledger_stmt)).scalar() or 0
    non_creditable = max(total_interactions - production_credits, 0)

    # 3. Categorized call & outcome volumes
    incoming = sum(1 for i in interactions if i.call_direction == "Incoming")
    outgoing = sum(1 for i in interactions if i.call_direction == "Outgoing")
    appt_booked = sum(1 for i in interactions if i.call_outcome.lower() == "appointment booked")
    appt_confirmed = sum(1 for i in interactions if i.call_outcome.lower() == "confirmed")
    cancellations = sum(1 for i in interactions if i.call_outcome.lower() == "cancellation")
    rescheduled = sum(1 for i in interactions if i.call_outcome.lower() == "rescheduled")

    # 4. Follow-up metrics
    task_stmt = select(FollowUpTask)
    if employee_id:
        task_stmt = task_stmt.where(FollowUpTask.assigned_user_id == employee_id)
    if team_id:
        task_stmt = task_stmt.join(User, FollowUpTask.assigned_user_id == User.id).where(User.team_id == team_id)

    all_tasks = (await db.execute(task_stmt)).scalars().all()
    callbacks_due = sum(1 for t in all_tasks if t.status == "Pending" and t.due_date == target_date and t.follow_up_type == "Callback")
    followups_due = sum(1 for t in all_tasks if t.status == "Pending" and t.due_date == target_date)
    overdue = sum(1 for t in all_tasks if t.status == "Pending" and t.due_date < target_date)
    completed_today = sum(1 for t in all_tasks if t.status == "Completed" and t.completed_at and t.completed_at.date() == target_date)

    # 5. Target lookup
    target_val = None
    target_pct = None
    if employee_id:
        target_stmt = select(ProductionTarget).where(
            ProductionTarget.target_type == "User",
            ProductionTarget.user_id == employee_id,
            ProductionTarget.effective_from <= target_date,
        ).order_by(ProductionTarget.created_at.desc()).limit(1)
        target_obj = (await db.execute(target_stmt)).scalar_one_or_none()
        if target_obj:
            target_val = target_obj.target_value
            target_pct = round((production_credits / target_val) * 100, 1) if target_val > 0 else 0.0

    return DailyProductionSummary(
        work_date=target_date,
        employee_id=employee_id,
        team_id=team_id,
        total_interactions=total_interactions,
        unique_patients_worked=unique_patients,
        patient_level_production_credits=production_credits,
        non_creditable_additional_interactions=non_creditable,
        incoming_calls=incoming,
        outgoing_calls=outgoing,
        appointments_booked=appt_booked,
        appointments_confirmed=appt_confirmed,
        cancellations=cancellations,
        rescheduled=rescheduled,
        callbacks_due_today=callbacks_due,
        follow_ups_due_today=followups_due,
        overdue_follow_ups=overdue,
        completed_follow_ups_today=completed_today,
        target_value=target_val,
        target_percentage=target_pct,
    )


@router.get("/employee/today", response_model=DailyProductionSummary, summary="Get Employee Daily Production")
async def get_employee_today(
    employee_id: Optional[uuid.UUID] = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("production:read:own")),
):
    target_emp = employee_id or current_user.id
    target_date = get_current_work_date()
    return await _calculate_metrics_for_scope(db, target_date=target_date, employee_id=target_emp)


@router.get("/management/metrics", response_model=ManagerMetricsResponse, summary="Get Manager Dashboard Metrics")
async def get_manager_metrics(
    work_date: Optional[date] = Query(None),
    team_id: Optional[uuid.UUID] = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("production:read:team")),
):
    target_date = work_date or get_current_work_date()
    summary = await _calculate_metrics_for_scope(db, target_date=target_date, team_id=team_id)

    # Calculate employee breakdown
    emp_stmt = select(User).where(User.is_active.is_(True))
    if team_id:
        emp_stmt = emp_stmt.where(User.team_id == team_id)

    employees = (await db.execute(emp_stmt)).scalars().all()
    breakdown = []

    for emp in employees:
        emp_summary = await _calculate_metrics_for_scope(db, target_date=target_date, employee_id=emp.id)
        breakdown.append(
            EmployeeProductionItem(
                employee_id=emp.id,
                employee_name=emp.full_name,
                employee_code=emp.employee_code,
                total_interactions=emp_summary.total_interactions,
                unique_patients_worked=emp_summary.unique_patients_worked,
                production_credits=emp_summary.patient_level_production_credits,
                non_creditable_interactions=emp_summary.non_creditable_additional_interactions,
                target_value=emp_summary.target_value,
                target_percentage=emp_summary.target_percentage,
            )
        )

    return ManagerMetricsResponse(
        work_date=target_date,
        summary=summary,
        employee_breakdown=breakdown,
    )


@router.post("/targets", response_model=ProductionTargetRead, status_code=status.HTTP_201_CREATED, summary="Set Target")
async def create_production_target(
    target_in: ProductionTargetCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("production:targets:manage")),
):
    target = ProductionTarget(
        target_type=target_in.target_type,
        user_id=target_in.user_id,
        team_id=target_in.team_id,
        target_metric=target_in.target_metric,
        target_period=target_in.target_period,
        target_value=target_in.target_value,
        effective_from=target_in.effective_from,
        effective_to=target_in.effective_to,
        created_by_id=current_user.id,
    )
    db.add(target)
    await db.commit()
    return target


@router.post("/correct", summary="Supervisor Attribution Correction")
async def correct_production_attribution(
    corr_in: ProductionCorrectionCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("production:correct")),
):
    ledger = (await db.execute(select(ProductionLedger).where(ProductionLedger.id == corr_in.ledger_id))).scalar_one_or_none()
    if not ledger:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ledger record not found.")

    new_emp = (await db.execute(select(User).where(User.id == corr_in.new_employee_id))).scalar_one_or_none()
    if not new_emp:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target employee not found.")

    prev_emp_id = ledger.credited_employee_id
    ledger.credited_employee_id = new_emp.id

    correction_log = ProductionCorrectionLog(
        ledger_id=ledger.id,
        previous_employee_id=prev_emp_id,
        new_employee_id=new_emp.id,
        corrected_by_id=current_user.id,
        reason=corr_in.reason.strip(),
        corrected_at=datetime.now(timezone.utc),
    )
    db.add(correction_log)

    ip = get_client_ip(request)
    req_id = getattr(request.state, "request_id", None)
    await record_audit_event(
        db=db,
        action="PRODUCTION_CREDIT_REATTRIBUTED",
        entity_type="ProductionLedger",
        entity_id=str(ledger.id),
        user_id=current_user.id,
        ip_address=ip,
        request_id=req_id,
        new_values={"previous_employee_id": str(prev_emp_id), "new_employee_id": str(new_emp.id), "reason": corr_in.reason},
    )
    await db.commit()
    return {"status": "success", "message": "Production credit reattributed successfully."}
