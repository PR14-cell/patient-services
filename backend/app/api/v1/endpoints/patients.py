from datetime import datetime, timezone
import uuid
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_client_ip, get_current_active_user
from app.core.security import compute_blind_index, encrypt_field, normalize_phone_number
from app.db.session import get_db
from app.models.follow_up import FollowUpTask
from app.models.interaction import PatientInteraction
from app.models.patient import Patient
from app.models.practice import Practice
from app.models.user import User
from app.permissions.rbac import require_permission
from app.schemas.patient import (
    LastInteractionSummary,
    OpenFollowUpSummary,
    PatientCreate,
    PatientLookupResult,
    PatientRead,
    PatientUpdate,
)
from app.services.audit_service import record_audit_event

router = APIRouter(prefix="/patients", tags=["Patient Directory & Lookup"])


def _to_patient_read(p: Patient) -> PatientRead:
    masked = f"***-**-{p.account_number_last4}" if p.account_number_last4 else None
    return PatientRead(
        id=p.id,
        practice_id=p.practice_id,
        full_name=p.full_name,
        phone_number=p.phone_number,
        email=p.email,
        address=p.address,
        city=p.city,
        state=p.state,
        zip_code=p.zip_code,
        account_number_masked=masked,
        is_active=p.is_active,
        created_at=p.created_at,
        updated_at=p.updated_at,
    )


@router.get("/lookup", response_model=List[PatientLookupResult], summary="Step 1 Quick Patient Lookup")
async def quick_patient_lookup(
    q: str = Query(..., min_length=2, description="Account number or phone number"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("patients:read")),
):
    """
    Dedicated quick patient lookup before displaying the interaction entry form.
    Searches by normalized phone number or account number blind index.
    Returns matched patients with open follow-ups, callbacks, and latest interaction summary.
    """
    clean_q = q.strip()
    norm_phone = normalize_phone_number(clean_q)
    bindex = compute_blind_index(clean_q)

    conditions = []
    if norm_phone:
        conditions.append(Patient.phone_number.like(f"%{clean_q}%"))
        conditions.append(Patient.phone_number == norm_phone)
    if bindex:
        conditions.append(Patient.account_number_bindex == bindex)

    stmt = (
        select(Patient)
        .options(
            selectinload(Patient.practice),
            selectinload(Patient.follow_up_tasks),
            selectinload(Patient.interactions).selectinload(PatientInteraction.employee),
        )
        .where(or_(*conditions))
        .limit(10)
    )
    patients = (await db.execute(stmt)).scalars().all()

    results = []
    for p in patients:
        masked = f"***-**-{p.account_number_last4}" if p.account_number_last4 else None

        # Open follow-ups & callbacks
        open_tasks = [
            OpenFollowUpSummary(
                id=t.id,
                follow_up_type=t.follow_up_type,
                priority=t.priority,
                due_date=t.due_date,
                due_time=t.due_time,
                notes=t.notes,
            )
            for t in p.follow_up_tasks
            if t.status == "Pending"
        ]

        # Latest interaction
        last_int = None
        if p.interactions:
            latest = p.interactions[0]
            last_int = LastInteractionSummary(
                id=latest.id,
                work_date=latest.work_date,
                call_direction=latest.call_direction,
                attempt_number=latest.attempt_number,
                call_outcome=latest.call_outcome,
                notes=latest.notes,
                employee_name=latest.employee.full_name if latest.employee else "Unknown",
                interaction_timestamp=latest.interaction_timestamp,
            )

        results.append(
            PatientLookupResult(
                id=p.id,
                practice_id=p.practice_id,
                practice_name=p.practice.name if p.practice else None,
                full_name=p.full_name,
                phone_number=p.phone_number,
                email=p.email,
                address=p.address,
                account_number_masked=masked,
                open_follow_ups=open_tasks,
                last_interaction=last_int,
            )
        )

    return results


@router.get("/detect-duplicate", summary="Detect Potential Duplicate Patients")
async def detect_duplicate_patient(
    phone: Optional[str] = Query(None),
    account_number: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("patients:read")),
):
    matches = []
    if phone:
        norm_phone = normalize_phone_number(phone)
        stmt = select(Patient).where(Patient.phone_number == norm_phone)
        phone_matches = (await db.execute(stmt)).scalars().all()
        for p in phone_matches:
            matches.append({"patient_id": str(p.id), "name": p.full_name, "matched_field": "phone_number"})

    if account_number:
        bindex = compute_blind_index(account_number)
        stmt = select(Patient).where(Patient.account_number_bindex == bindex)
        acc_matches = (await db.execute(stmt)).scalars().all()
        for p in acc_matches:
            matches.append({"patient_id": str(p.id), "name": p.full_name, "matched_field": "account_number"})

    return {"has_duplicates": len(matches) > 0, "matches": matches}


@router.get("/search", response_model=List[PatientRead], summary="Global Patient Search")
async def search_patients(
    q: str = Query(..., min_length=1),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("patients:read")),
):
    clean_q = q.strip()
    norm_phone = normalize_phone_number(clean_q)
    bindex = compute_blind_index(clean_q)

    conditions = [
        Patient.full_name.ilike(f"%{clean_q}%"),
        Patient.phone_number.like(f"%{clean_q}%"),
    ]
    if norm_phone:
        conditions.append(Patient.phone_number == norm_phone)
    if bindex:
        conditions.append(Patient.account_number_bindex == bindex)

    stmt = select(Patient).where(or_(*conditions)).limit(25)
    patients = (await db.execute(stmt)).scalars().all()
    return [_to_patient_read(p) for p in patients]


@router.post("", response_model=PatientRead, status_code=status.HTTP_201_CREATED, summary="Create Patient")
async def create_patient(
    patient_in: PatientCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("patients:create")),
):
    req_id = getattr(request.state, "request_id", None)
    ip = get_client_ip(request)

    # Resolve practice
    practice_id = patient_in.practice_id
    if not practice_id:
        practice_stmt = select(Practice.id).where(Practice.is_active.is_(True)).limit(1)
        practice_id = (await db.execute(practice_stmt)).scalar_one_or_none()
        if not practice_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No active practice configured.")

    norm_phone = normalize_phone_number(patient_in.phone_number)

    # Process optional account number
    enc_acc = None
    bindex_acc = None
    last4_acc = None
    if patient_in.account_number and patient_in.account_number.strip():
        raw_acc = patient_in.account_number.strip()
        enc_acc = encrypt_field(raw_acc)
        bindex_acc = compute_blind_index(raw_acc)
        last4_acc = raw_acc[-4:] if len(raw_acc) >= 4 else raw_acc

    new_patient = Patient(
        practice_id=practice_id,
        full_name=patient_in.full_name.strip(),
        phone_number=norm_phone,
        email=patient_in.email,
        address=patient_in.address,
        city=patient_in.city,
        state=patient_in.state,
        zip_code=patient_in.zip_code,
        account_number_encrypted=enc_acc,
        account_number_bindex=bindex_acc,
        account_number_last4=last4_acc,
        is_active=True,
    )
    db.add(new_patient)
    await db.flush()

    await record_audit_event(
        db=db,
        action="PATIENT_CREATED",
        entity_type="Patient",
        entity_id=str(new_patient.id),
        user_id=current_user.id,
        ip_address=ip,
        request_id=req_id,
        new_values={"full_name": new_patient.full_name, "phone": norm_phone},
    )
    await db.commit()

    return _to_patient_read(new_patient)


@router.get("/{id}", response_model=PatientRead, summary="Get Patient by ID")
async def get_patient(
    id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("patients:read")),
):
    stmt = select(Patient).where(Patient.id == id)
    patient = (await db.execute(stmt)).scalar_one_or_none()
    if not patient:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Patient not found.")
    return _to_patient_read(patient)
