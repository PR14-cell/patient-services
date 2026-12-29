from datetime import date, datetime, time, timezone
from typing import List, Optional
import uuid
from zoneinfo import ZoneInfo
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import and_, case, distinct, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_client_ip
from app.core.config import settings
from app.db.session import get_db
from app.models.follow_up import FollowUpTask
from app.models.interaction import PatientInteraction
from app.models.production import ProductionCorrectionLog, ProductionLedger, ProductionTarget
from app.models.team import Team
from app.models.user import User
from app.permissions.rbac import get_user_permissions, require_permission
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
    end_date: Optional[date] = None,
) -> DailyProductionSummary:
    """Calculates server-aggregated metrics: total interactions, unique patients, and production credits."""
    range_start = target_date
    range_end = end_date or target_date
    if range_start > range_end:
        range_start, range_end = range_end, range_start
    period_days = max((range_end - range_start).days + 1, 1)

    # 1. Server-side single aggregation query for interactions and outcomes
    int_agg = select(
        func.count(PatientInteraction.id).label("total"),
        func.count(distinct(PatientInteraction.patient_id)).label("unique_patients"),
        func.sum(case((PatientInteraction.call_direction == "Incoming", 1), else_=0)).label("incoming"),
        func.sum(case((PatientInteraction.call_direction == "Outgoing", 1), else_=0)).label("outgoing"),
        func.sum(case((func.lower(PatientInteraction.call_outcome) == "appointment booked", 1), else_=0)).label("appt_booked"),
        func.sum(case((func.lower(PatientInteraction.call_outcome) == "confirmed", 1), else_=0)).label("appt_confirmed"),
        func.sum(case((func.lower(PatientInteraction.call_outcome) == "cancellation", 1), else_=0)).label("cancellations"),
        func.sum(case((func.lower(PatientInteraction.call_outcome) == "rescheduled", 1), else_=0)).label("rescheduled"),
        func.sum(case((func.lower(PatientInteraction.call_outcome) == "voicemail", 1), else_=0)).label("voicemails"),
        func.sum(case((func.lower(PatientInteraction.call_outcome) == "call back", 1), else_=0)).label("callbacks_logged"),
        func.sum(case((func.lower(PatientInteraction.call_outcome) == "others", 1), else_=0)).label("others"),
    ).where(PatientInteraction.work_date.between(range_start, range_end))

    if employee_id:
        int_agg = int_agg.where(PatientInteraction.employee_id == employee_id)
    if team_id:
        int_agg = int_agg.join(User, PatientInteraction.employee_id == User.id).where(User.team_id == team_id)

    agg_res = (await db.execute(int_agg)).one()
    total_interactions = agg_res.total or 0
    unique_patients = agg_res.unique_patients or 0
    incoming = agg_res.incoming or 0
    outgoing = agg_res.outgoing or 0
    appt_booked = agg_res.appt_booked or 0
    appt_confirmed = agg_res.appt_confirmed or 0
    cancellations = agg_res.cancellations or 0
    rescheduled = agg_res.rescheduled or 0
    voicemails = agg_res.voicemails or 0
    callbacks_logged = agg_res.callbacks_logged or 0
    others = agg_res.others or 0

    # 2. Production credits from production_ledger
    ledger_stmt = select(func.count(ProductionLedger.id)).where(
        ProductionLedger.work_date.between(range_start, range_end)
    )
    if employee_id:
        ledger_stmt = ledger_stmt.where(ProductionLedger.credited_employee_id == employee_id)
    if team_id:
        ledger_stmt = ledger_stmt.join(User, ProductionLedger.credited_employee_id == User.id).where(User.team_id == team_id)

    production_credits = (await db.execute(ledger_stmt)).scalar() or 0
    non_creditable = max(total_interactions - production_credits, 0)

    # 3. Server-side single aggregation query for follow-up queues
    # Use authoritative organization work date for live due/overdue counts,
    # and reporting-timezone UTC bounds for completed_at in [range_start, range_end].
    today = get_current_work_date()
    try:
        tz = ZoneInfo(settings.REPORTING_TIMEZONE)
    except Exception:
        tz = timezone.utc
    start_utc = datetime.combine(range_start, time.min, tzinfo=tz).astimezone(timezone.utc)
    end_utc = datetime.combine(range_end, time.max, tzinfo=tz).astimezone(timezone.utc)

    task_agg = select(
        func.sum(case((and_(FollowUpTask.status == "Pending", FollowUpTask.due_date == today, FollowUpTask.follow_up_type == "Callback"), 1), else_=0)).label("callbacks_due"),
        func.sum(case((and_(FollowUpTask.status == "Pending", FollowUpTask.due_date == today), 1), else_=0)).label("followups_due"),
        func.sum(case((and_(FollowUpTask.status == "Pending", FollowUpTask.due_date < today), 1), else_=0)).label("overdue"),
        func.sum(
            case(
                (
                    and_(
                        FollowUpTask.status == "Completed",
                        FollowUpTask.completed_at >= start_utc,
                        FollowUpTask.completed_at <= end_utc,
                    ),
                    1,
                ),
                else_=0,
            )
        ).label("completed_today"),
    )
    if employee_id:
        task_agg = task_agg.where(FollowUpTask.assigned_user_id == employee_id)
    if team_id:
        task_agg = task_agg.join(User, FollowUpTask.assigned_user_id == User.id).where(User.team_id == team_id)

    task_res = (await db.execute(task_agg)).one()
    callbacks_due = task_res.callbacks_due or 0
    followups_due = task_res.followups_due or 0
    overdue = task_res.overdue or 0
    completed_today = task_res.completed_today or 0

    # 4. Target lookup (scaled by number of days in selected range; no implicit fallback)
    target_val = None
    target_pct = None
    if employee_id:
        target_stmt = (
            select(ProductionTarget)
            .where(
                ProductionTarget.target_type == "User",
                ProductionTarget.user_id == employee_id,
                ProductionTarget.effective_from <= range_end,
                or_(ProductionTarget.effective_to.is_(None), ProductionTarget.effective_to >= range_end),
            )
            .order_by(ProductionTarget.effective_from.desc(), ProductionTarget.created_at.desc())
            .limit(1)
        )
        target_obj = (await db.execute(target_stmt)).scalar_one_or_none()
        if target_obj and target_obj.target_value > 0:
            target_val = target_obj.target_value * period_days
            target_pct = round((production_credits / target_val) * 100, 1)

    return DailyProductionSummary(
        work_date=range_end,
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
        voicemails=voicemails,
        callbacks_logged=callbacks_logged,
        others=others,
        period_days=period_days,
        callbacks_due_today=callbacks_due,
        follow_ups_due_today=followups_due,
        overdue_follow_ups=overdue,
        completed_follow_ups_today=completed_today,
        target_value=target_val,
        target_percentage=target_pct,
    )


@router.get("/employee/today", response_model=DailyProductionSummary, summary="Get Employee Production Metrics")
async def get_employee_today(
    employee_id: Optional[uuid.UUID] = Query(None),
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("production:read:own")),
):
    if employee_id and employee_id != current_user.id:
        perms = get_user_permissions(current_user)
        if "production:read:team" not in perms and "production:read:all" not in perms:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Insufficient permissions to view another employee's production metrics.",
            )
    target_emp = employee_id or current_user.id
    range_start = start_date or get_current_work_date()
    range_end = end_date or range_start
    return await _calculate_metrics_for_scope(
        db, target_date=range_start, employee_id=target_emp, end_date=range_end
    )


@router.get("/management/metrics", response_model=ManagerMetricsResponse, summary="Get Manager Dashboard Metrics")
async def get_manager_metrics(
    work_date: Optional[date] = Query(None),
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    team_id: Optional[uuid.UUID] = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("production:read:team")),
):
    """
    High-performance database-aggregated metrics for manager operational dashboard.
    Computes overall summary and individual employee performance breakdown via SQL GROUP BY.
    """
    range_start = start_date or work_date or get_current_work_date()
    range_end = end_date or work_date or range_start
    if range_start > range_end:
        range_start, range_end = range_end, range_start
    target_date = range_end
    summary = await _calculate_metrics_for_scope(
        db, target_date=range_start, team_id=team_id, end_date=range_end
    )

    # 1. Aggregated interactions per employee in a single SQL query
    emp_agg = (
        select(
            User.id.label("employee_id"),
            User.full_name.label("employee_name"),
            User.employee_code.label("employee_code"),
            User.team_id.label("team_id"),
            Team.name.label("team_name"),
            func.coalesce(func.count(PatientInteraction.id), 0).label("total_interactions"),
            func.coalesce(func.count(distinct(PatientInteraction.patient_id)), 0).label("unique_patients"),
        )
        .select_from(User)
        .outerjoin(Team, User.team_id == Team.id)
        .outerjoin(
            PatientInteraction,
            and_(
                PatientInteraction.employee_id == User.id,
                PatientInteraction.work_date.between(range_start, range_end),
            ),
        )
        .where(User.is_active.is_(True))
    )
    if team_id:
        emp_agg = emp_agg.where(User.team_id == team_id)
    emp_agg = emp_agg.group_by(User.id, User.full_name, User.employee_code, User.team_id, Team.name).order_by(User.full_name.asc())
    emp_rows = (await db.execute(emp_agg)).all()

    # 2. Credits per employee in 1 query
    ledger_emp = (
        select(
            ProductionLedger.credited_employee_id,
            func.count(ProductionLedger.id).label("credits"),
        )
        .where(ProductionLedger.work_date.between(range_start, range_end))
    )
    if team_id:
        ledger_emp = ledger_emp.join(User, ProductionLedger.credited_employee_id == User.id).where(User.team_id == team_id)
    ledger_emp = ledger_emp.group_by(ProductionLedger.credited_employee_id)
    ledger_rows = dict((await db.execute(ledger_emp)).all())

    # 3. Targets lookup in 1 batch query (effective_from desc, respecting effective_to)
    targets_stmt = (
        select(ProductionTarget)
        .where(
            ProductionTarget.target_type == "User",
            ProductionTarget.effective_from <= target_date,
            or_(ProductionTarget.effective_to.is_(None), ProductionTarget.effective_to >= target_date),
        )
        .order_by(ProductionTarget.effective_from.desc(), ProductionTarget.created_at.desc())
    )
    all_targets = (await db.execute(targets_stmt)).scalars().all()
    user_targets = {}
    for t in all_targets:
        if t.user_id and t.user_id not in user_targets and t.target_value > 0:
            user_targets[t.user_id] = t.target_value

    period_days = max((range_end - range_start).days + 1, 1)
    breakdown = []
    for r in emp_rows:
        total = r.total_interactions or 0
        credits = ledger_rows.get(r.employee_id, 0)
        base_target = user_targets.get(r.employee_id)
        target_v = (base_target * period_days) if base_target else None
        target_p = round((credits / target_v) * 100, 1) if target_v and target_v > 0 else None
        breakdown.append(
            EmployeeProductionItem(
                employee_id=r.employee_id,
                employee_name=r.employee_name,
                employee_code=r.employee_code,
                team_id=r.team_id,
                team_name=r.team_name,
                total_interactions=total,
                unique_patients_worked=r.unique_patients or 0,
                production_credits=credits,
                non_creditable_interactions=max(total - credits, 0),
                target_value=target_v,
                target_percentage=target_p,
            )
        )

    return ManagerMetricsResponse(
        work_date=target_date,
        summary=summary,
        employee_breakdown=breakdown,
    )


@router.get("/targets", response_model=List[ProductionTargetRead], summary="List Targets")
async def list_production_targets(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("production:read:team")),
):
    stmt = select(ProductionTarget).order_by(ProductionTarget.created_at.desc())
    targets = (await db.execute(stmt)).scalars().all()
    return targets


@router.post("/targets", response_model=ProductionTargetRead, status_code=status.HTTP_201_CREATED, summary="Set Target")
async def create_production_target(
    target_in: ProductionTargetCreate,
    request: Request,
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
    await db.flush()
    await record_audit_event(
        db=db,
        action="PRODUCTION_TARGET_SET",
        entity_type="ProductionTarget",
        entity_id=str(target.id),
        user_id=current_user.id,
        target_user_id=target.user_id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={
            "target_type": target.target_type,
            "target_value": target.target_value,
            "effective_from": str(target.effective_from),
        },
    )
    await db.commit()
    await db.refresh(target)
    return target


@router.post("/correct", summary="Supervisor Attribution Correction")
async def correct_production_attribution(
    corr_in: ProductionCorrectionCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("production:correct")),
):
    ledger = None
    if corr_in.ledger_id:
        ledger = (await db.execute(select(ProductionLedger).where(ProductionLedger.id == corr_in.ledger_id))).scalar_one_or_none()
    elif corr_in.interaction_id:
        ledger = (await db.execute(select(ProductionLedger).where(ProductionLedger.interaction_id == corr_in.interaction_id))).scalar_one_or_none()
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Either ledger_id or interaction_id is required.",
        )
    if not ledger:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Credited ledger record not found.")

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
