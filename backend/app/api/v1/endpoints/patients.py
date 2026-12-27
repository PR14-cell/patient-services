from datetime import datetime, timezone
import re
import uuid
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_client_ip, get_current_active_user
from app.core.security import (
    compute_blind_index,
    decrypt_field_versioned,
    encrypt_field_versioned,
    normalize_phone_number,
)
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
from app.services.patient_code_service import (
    RECORD_CODE_PREFIX,
    allocate_next_record_code_number,
    generate_next_patient_code,
)

router = APIRouter(prefix="/patients", tags=["Patient Directory & Lookup"])


def _decrypt_account_number(p: Patient) -> Optional[str]:
    if not p.account_number_encrypted:
        return None
    try:
        raw = p.account_number_encrypted
        if not raw.startswith("enc:v1:"):
            from app.core.security import decrypt_field
            return decrypt_field(raw)
        return decrypt_field_versioned(raw)
    except Exception:
        return None


def _to_patient_read(p: Patient) -> PatientRead:
    masked = f"***-**-{p.account_number_last4}" if p.account_number_last4 else None
    practice_name = p.practice.name if getattr(p, "practice", None) else None
    return PatientRead(
        id=p.id,
        record_code=p.record_code,
        practice_id=p.practice_id,
        practice_name=practice_name,
        full_name=p.full_name,
        phone_number=p.phone_number,
        email=p.email,
        address=p.address,
        city=p.city,
        state=p.state,
        zip_code=p.zip_code,
        account_number=_decrypt_account_number(p),
        account_number_masked=masked,
        is_active=p.is_active,
        created_at=p.created_at,
        updated_at=p.updated_at,
    )


def _phone_index_fields(raw_phone: str) -> tuple[str, Optional[str], Optional[str]]:
    norm_phone = normalize_phone_number(raw_phone)
    digits = re.sub(r"\D", "", norm_phone or raw_phone or "")
    phone_bindex = compute_blind_index(norm_phone) if norm_phone else None
    phone_last4 = digits[-4:] if len(digits) >= 4 else (digits or None)
    return norm_phone, phone_bindex, phone_last4


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _build_patient_search_conditions(term: str) -> list:
    """Builds search conditions using escaped name ILIKE and keyed HMAC blind indexes for encrypted phone/account."""
    clean = term.strip()
    escaped = _escape_like(clean)
    digits = re.sub(r"\D", "", clean)
    norm_phone = normalize_phone_number(clean)
    bindex = compute_blind_index(clean)

    conditions = [
        Patient.full_name.ilike(f"%{escaped}%", escape="\\"),
        Patient.record_code.ilike(f"%{escaped}%", escape="\\"),
    ]
    if norm_phone:
        conditions.append(Patient.phone_number_bindex == compute_blind_index(norm_phone))
    if bindex:
        conditions.append(Patient.account_number_bindex == bindex)

    if len(digits) >= 10:
        last10 = digits[-10:]
        # Support both +1-normalized and plain 10-digit blind indexes
        conditions.append(Patient.phone_number_bindex == compute_blind_index(f"+1{last10}"))
        conditions.append(Patient.phone_number_bindex == compute_blind_index(last10))
        conditions.append(Patient.phone_number_last4 == last10[-4:])
    elif len(digits) >= 4:
        conditions.append(Patient.phone_number_last4 == digits[-4:])
        conditions.append(Patient.account_number_last4 == digits[-4:])

    return conditions


@router.get("", response_model=List[PatientRead], summary="List Patients Directory")
async def list_patients(
    q: Optional[str] = Query(None, description="Optional search term"),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("patients:read")),
):
    """Returns the patient directory, optionally filtered by name, phone, or account number."""
    stmt = (
        select(Patient)
        .options(selectinload(Patient.practice))
        .where(Patient.is_active.is_(True))
    )
    if q and q.strip():
        stmt = stmt.where(or_(*_build_patient_search_conditions(q)))

    stmt = stmt.order_by(Patient.created_at.desc()).offset(offset).limit(limit)
    patients = (await db.execute(stmt)).scalars().all()
    return [_to_patient_read(p) for p in patients]


@router.get("/lookup", response_model=List[PatientLookupResult], summary="Step 1 Quick Patient Lookup")
async def quick_patient_lookup(
    q: Optional[str] = Query(None, description="General search (account number or phone)"),
    phone_number: Optional[str] = Query(None, description="Direct phone search"),
    account_number: Optional[str] = Query(None, description="Direct account search"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("patients:read")),
):
    """
    Dedicated quick patient lookup before displaying the interaction entry form.
    Searches by normalized phone number or account number blind index.
    Returns matched patients with open follow-ups, callbacks, and latest interaction summary.
    """
    search_terms = []
    if q and q.strip():
        search_terms.append(q.strip())
    if phone_number and phone_number.strip():
        search_terms.append(phone_number.strip())
    if account_number and account_number.strip():
        search_terms.append(account_number.strip())

    if not search_terms:
        return []

    conditions = []
    for term in search_terms:
        conditions.extend(_build_patient_search_conditions(term))

    stmt = (
        select(Patient)
        .options(
            selectinload(Patient.practice),
            selectinload(Patient.follow_up_tasks),
        )
        .where(Patient.is_active.is_(True), or_(*conditions))
        .limit(10)
    )
    patients = (await db.execute(stmt)).scalars().all()

    # Fetch only the latest 1 interaction per matched patient (avoids loading full histories)
    latest_by_patient: dict[uuid.UUID, LastInteractionSummary] = {}
    patient_ids = [p.id for p in patients]
    if patient_ids:
        rn_subq = (
            select(
                PatientInteraction.id.label("int_id"),
                PatientInteraction.patient_id.label("patient_id"),
                func.row_number()
                .over(
                    partition_by=PatientInteraction.patient_id,
                    order_by=(PatientInteraction.interaction_timestamp.desc(), PatientInteraction.id.desc()),
                )
                .label("rn"),
            )
            .where(PatientInteraction.patient_id.in_(patient_ids))
            .subquery()
        )
        latest_rows = (
            await db.execute(
                select(PatientInteraction, User.full_name)
                .join(rn_subq, PatientInteraction.id == rn_subq.c.int_id)
                .outerjoin(User, PatientInteraction.employee_id == User.id)
                .where(rn_subq.c.rn == 1)
            )
        ).all()
        for inter, emp_name in latest_rows:
            latest_by_patient[inter.patient_id] = LastInteractionSummary(
                id=inter.id,
                work_date=inter.work_date,
                call_direction=inter.call_direction,
                attempt_number=inter.attempt_number,
                call_outcome=inter.call_outcome,
                notes=inter.notes,
                employee_name=emp_name or "Unknown",
                interaction_timestamp=inter.interaction_timestamp,
            )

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

        results.append(
            PatientLookupResult(
                id=p.id,
                record_code=p.record_code,
                practice_id=p.practice_id,
                practice_name=p.practice.name if p.practice else None,
                full_name=p.full_name,
                phone_number=p.phone_number,
                email=p.email,
                address=p.address,
                account_number=_decrypt_account_number(p),
                account_number_masked=masked,
                open_follow_ups=open_tasks,
                last_interaction=latest_by_patient.get(p.id),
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
        digits = re.sub(r"\D", "", phone)
        phone_conds = []
        if norm_phone:
            phone_conds.append(Patient.phone_number_bindex == compute_blind_index(norm_phone))
        if len(digits) >= 10:
            last10 = digits[-10:]
            phone_conds.append(Patient.phone_number_bindex == compute_blind_index(f"+1{last10}"))
            phone_conds.append(Patient.phone_number_bindex == compute_blind_index(last10))
        if phone_conds:
            stmt = select(Patient).where(Patient.is_active.is_(True), or_(*phone_conds))
            phone_matches = (await db.execute(stmt)).scalars().all()
            for p in phone_matches:
                matches.append({"patient_id": str(p.id), "name": p.full_name, "matched_field": "phone_number"})

    if account_number:
        bindex = compute_blind_index(account_number)
        stmt = select(Patient).where(Patient.is_active.is_(True), Patient.account_number_bindex == bindex)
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
    stmt = (
        select(Patient)
        .options(selectinload(Patient.practice))
        .where(Patient.is_active.is_(True), or_(*_build_patient_search_conditions(q)))
        .limit(25)
    )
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

    # Resolve and validate practice
    practice_id = patient_in.practice_id
    if not practice_id:
        practice_stmt = select(Practice.id).where(Practice.is_active.is_(True)).limit(1)
        practice_id = (await db.execute(practice_stmt)).scalar_one_or_none()
        if not practice_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No active practice configured.")
    else:
        valid_prac = (
            await db.execute(select(Practice.id).where(Practice.id == practice_id, Practice.is_active.is_(True)))
        ).scalar_one_or_none()
        if not valid_prac:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Selected practice not found or inactive.")

    norm_phone, phone_bindex, phone_last4 = _phone_index_fields(patient_in.phone_number)

    # Process optional account number
    enc_acc = None
    bindex_acc = None
    last4_acc = None
    if patient_in.account_number and patient_in.account_number.strip():
        raw_acc = patient_in.account_number.strip()
        enc_acc = encrypt_field_versioned(raw_acc)
        bindex_acc = compute_blind_index(raw_acc)
        last4_acc = raw_acc[-4:] if len(raw_acc) >= 4 else raw_acc

    record_code = await generate_next_patient_code(db)
    new_patient = Patient(
        record_code=record_code,
        practice_id=practice_id,
        full_name=patient_in.full_name.strip(),
        phone_number=norm_phone,
        phone_number_bindex=phone_bindex,
        phone_number_last4=phone_last4,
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
        new_values={"patient_code": new_patient.record_code, "practice_id": str(practice_id), "has_account_number": bool(bindex_acc)},
    )
    await db.commit()

    reloaded_stmt = select(Patient).options(selectinload(Patient.practice)).where(Patient.id == new_patient.id)
    reloaded_patient = (await db.execute(reloaded_stmt)).scalar_one()
    return _to_patient_read(reloaded_patient)


@router.get("/{id}", response_model=PatientRead, summary="Get Patient by ID")
async def get_patient(
    id: uuid.UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("patients:read")),
):
    stmt = select(Patient).options(selectinload(Patient.practice)).where(Patient.id == id)
    patient = (await db.execute(stmt)).scalar_one_or_none()
    if not patient:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Patient not found.")
    await record_audit_event(
        db=db,
        action="PATIENT_VIEWED",
        entity_type="Patient",
        entity_id=str(patient.id),
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"patient_code": patient.record_code},
    )
    await db.commit()
    return _to_patient_read(patient)


@router.patch("/{id}", response_model=PatientRead, summary="Update Patient")
async def update_patient(
    id: uuid.UUID,
    patient_in: PatientUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("patients:update")),
):
    stmt = select(Patient).options(selectinload(Patient.practice)).where(Patient.id == id)
    patient = (await db.execute(stmt)).scalar_one_or_none()
    if not patient:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Patient not found.")

    updated_fields = []
    if patient_in.practice_id is not None and patient_in.practice_id != patient.practice_id:
        prac = (
            await db.execute(select(Practice).where(Practice.id == patient_in.practice_id, Practice.is_active.is_(True)))
        ).scalar_one_or_none()
        if not prac:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Selected practice not found or inactive.")
        patient.practice_id = prac.id
        updated_fields.append("practice_id")
    if patient_in.full_name is not None and patient_in.full_name.strip():
        patient.full_name = patient_in.full_name.strip()
        updated_fields.append("full_name")
    if patient_in.phone_number is not None and patient_in.phone_number.strip():
        digits = re.sub(r"\D", "", patient_in.phone_number)
        if len(digits) < 10:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Phone number must contain at least 10 digits.")
        norm_phone, phone_bindex, phone_last4 = _phone_index_fields(patient_in.phone_number)
        patient.phone_number = norm_phone
        patient.phone_number_bindex = phone_bindex
        patient.phone_number_last4 = phone_last4
        updated_fields.append("phone_number")
    if "email" in patient_in.model_fields_set:
        patient.email = patient_in.email
        updated_fields.append("email")
    if "address" in patient_in.model_fields_set:
        patient.address = patient_in.address.strip() if patient_in.address and patient_in.address.strip() else None
        updated_fields.append("address")
    if "city" in patient_in.model_fields_set:
        patient.city = patient_in.city.strip() if patient_in.city and patient_in.city.strip() else None
        updated_fields.append("city")
    if "state" in patient_in.model_fields_set:
        patient.state = patient_in.state.strip() if patient_in.state and patient_in.state.strip() else None
        updated_fields.append("state")
    if "zip_code" in patient_in.model_fields_set:
        patient.zip_code = patient_in.zip_code.strip() if patient_in.zip_code and patient_in.zip_code.strip() else None
        updated_fields.append("zip_code")
    if patient_in.account_number is not None:
        raw_acc = patient_in.account_number.strip()
        if raw_acc:
            patient.account_number_encrypted = encrypt_field_versioned(raw_acc)
            patient.account_number_bindex = compute_blind_index(raw_acc)
            patient.account_number_last4 = raw_acc[-4:] if len(raw_acc) >= 4 else raw_acc
        else:
            patient.account_number_encrypted = None
            patient.account_number_bindex = None
            patient.account_number_last4 = None
        updated_fields.append("account_number")
    if patient_in.is_active is not None:
        patient.is_active = patient_in.is_active
        updated_fields.append("is_active")

    await record_audit_event(
        db=db,
        action="PATIENT_UPDATED",
        entity_type="Patient",
        entity_id=str(patient.id),
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"patient_code": patient.record_code, "updated_fields": updated_fields},
    )
    await db.commit()
    reloaded = (await db.execute(select(Patient).options(selectinload(Patient.practice)).where(Patient.id == id))).scalar_one()
    return _to_patient_read(reloaded)


@router.post("/import/csv", summary="Bulk Import Patients from Parsed CSV Rows")
async def import_patients_csv(
    payload: dict,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("patients:create")),
):
    rows = payload.get("rows")
    if not isinstance(rows, list) or not rows:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No rows provided for import.")
    if len(rows) > 500:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Maximum 500 rows per import.")

    practices = (await db.execute(select(Practice).where(Practice.is_active.is_(True)))).scalars().all()
    if not practices:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No active practice configured.")
    practice_by_code = {p.practice_code.upper(): p.id for p in practices}
    default_practice_id = practices[0].id

    # Prefetch all existing account_number_bindex matches in one query (avoids per-row N+1 SELECTs)
    candidate_bindexes = {
        compute_blind_index(str(r.get("account_number") or "").strip())
        for r in rows
        if isinstance(r, dict) and str(r.get("account_number") or "").strip()
    }
    existing_bindexes: set[str] = set()
    if candidate_bindexes:
        existing_rows = (
            await db.execute(
                select(Patient.account_number_bindex).where(
                    Patient.account_number_bindex.in_(list(candidate_bindexes))
                )
            )
        ).scalars().all()
        existing_bindexes = {b for b in existing_rows if b}

    created_count = 0
    errors = []
    seen_bindexes = set()
    next_code_num = await allocate_next_record_code_number(db)

    for idx, row in enumerate(rows, start=1):
        full_name = str(row.get("full_name") or "").strip()
        phone_raw = str(row.get("phone_number") or "").strip()
        digits = re.sub(r"\D", "", phone_raw)
        if not full_name:
            errors.append({"row": idx, "error": "Missing full_name"})
            continue
        if len(digits) < 10:
            errors.append({"row": idx, "error": "phone_number must have at least 10 digits"})
            continue

        norm_phone, phone_bindex, phone_last4 = _phone_index_fields(phone_raw)
        acc_raw = str(row.get("account_number") or "").strip()
        bindex = compute_blind_index(acc_raw) if acc_raw else None

        if bindex:
            if bindex in seen_bindexes:
                errors.append({"row": idx, "error": f"Duplicate account_number in CSV ({acc_raw})"})
                continue
            if bindex in existing_bindexes:
                errors.append({"row": idx, "error": f"Duplicate account_number ({acc_raw})"})
                continue
            seen_bindexes.add(bindex)

        pcode = str(row.get("practice_code") or "").strip().upper()
        pid = practice_by_code.get(pcode, default_practice_id) if pcode else default_practice_id

        db.add(
            Patient(
                record_code=f"{RECORD_CODE_PREFIX}{next_code_num}",
                practice_id=pid,
                full_name=full_name,
                phone_number=norm_phone,
                phone_number_bindex=phone_bindex,
                phone_number_last4=phone_last4,
                email=(str(row.get("email") or "").strip() or None),
                address=(str(row.get("address") or "").strip() or None),
                account_number_encrypted=encrypt_field_versioned(acc_raw) if acc_raw else None,
                account_number_bindex=bindex,
                account_number_last4=(acc_raw[-4:] if len(acc_raw) >= 4 else acc_raw) if acc_raw else None,
                is_active=True,
            )
        )
        next_code_num += 1
        created_count += 1

    await record_audit_event(
        db=db,
        action="PATIENTS_CSV_IMPORTED",
        entity_type="Patient",
        entity_id="bulk_import",
        user_id=current_user.id,
        ip_address=get_client_ip(request),
        request_id=getattr(request.state, "request_id", None),
        new_values={"created_count": created_count, "error_count": len(errors)},
    )
    await db.commit()
    return {"created_count": created_count, "error_count": len(errors), "errors": errors}
