import io
import openpyxl
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_password
from app.models.audit import AuditLog
from app.models.organization import Organization
from app.models.practice import Practice
from app.models.rbac import Role
from app.models.team import Team
from app.models.user import User, UserSession
from app.services.interaction_service import get_current_work_date


@pytest.mark.asyncio
async def test_session_lock_unlock_and_logout_revocation(client: AsyncClient, db_session: AsyncSession, test_employee: User):
    login_res = await client.post(
        "/api/v1/auth/login",
        json={"email": test_employee.email, "password": "EmpPass12345!"},
    )
    assert login_res.status_code == 200
    session_cookie = login_res.cookies.get("hub_session")
    headers = {"X-CSRF-Token": login_res.cookies.get("csrf_token")}

    # Lock workstation
    lock_res = await client.post("/api/v1/auth/lock", headers=headers)
    assert lock_res.status_code == 200

    # Protected endpoint must return 423 Locked
    me_locked = await client.get("/api/v1/auth/me")
    assert me_locked.status_code == 423

    # Unlock with valid password
    unlock_res = await client.post(
        "/api/v1/auth/unlock",
        headers=headers,
        json={"password": "EmpPass12345!"},
    )
    assert unlock_res.status_code == 200
    assert (await client.get("/api/v1/auth/me")).status_code == 200

    # Logout must revoke session in DB so token cannot be reused
    logout_res = await client.post("/api/v1/auth/logout", headers=headers)
    assert logout_res.status_code == 200

    # Re-presenting the old bearer/cookie token must fail with 401
    reused = await client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {session_cookie}"},
    )
    assert reused.status_code == 401

    sess_row = (await db_session.execute(select(UserSession).where(UserSession.user_id == test_employee.id))).scalar_one()
    assert sess_row.revoked_at is not None


@pytest.mark.asyncio
async def test_management_metrics_drilldown_reports_and_org_branding(client: AsyncClient, db_session: AsyncSession):
    org = Organization(name="Patient Services Hub", is_active=True)
    db_session.add(org)
    await db_session.flush()

    p1 = Practice(organization_id=org.id, name="Clinic North", practice_code="CLN-N", is_active=True)
    p2 = Practice(organization_id=org.id, name="Clinic South", practice_code="CLN-S", is_active=True)
    team1 = Team(organization_id=org.id, name="Alpha Team", is_active=True)
    team2 = Team(organization_id=org.id, name="Beta Team", is_active=True)
    db_session.add_all([p1, p2, team1, team2])
    await db_session.flush()

    admin_role = (await db_session.execute(select(Role).where(Role.name == "admin"))).scalar_one()
    mgr_role = (await db_session.execute(select(Role).where(Role.name == "management"))).scalar_one()
    emp_role = (await db_session.execute(select(Role).where(Role.name == "employee"))).scalar_one()

    admin_user = User(
        email="admin-reg@example.com",
        full_name="Reg Admin",
        password_hash=hash_password("AdminPass123!"),
        team_id=team1.id,
        is_active=True,
        is_verified=True,
        roles=[admin_role],
    )
    mgr_user = User(
        email="mgr-reg@example.com",
        full_name="Reg Manager",
        password_hash=hash_password("MgrPass12345!"),
        team_id=team1.id,
        is_active=True,
        is_verified=True,
        roles=[mgr_role],
    )
    emp2 = User(
        email="emp2-reg@example.com",
        full_name="Beta Agent",
        password_hash=hash_password("EmpPass12345!"),
        team_id=team2.id,
        is_active=True,
        is_verified=True,
        roles=[emp_role],
    )
    db_session.add_all([admin_user, mgr_user, emp2])
    await db_session.commit()

    # Login as Admin & update branding
    admin_login = await client.post(
        "/api/v1/auth/login",
        json={"email": "admin-reg@example.com", "password": "AdminPass123!"},
    )
    assert admin_login.status_code == 200
    admin_headers = {"X-CSRF-Token": admin_login.cookies.get("csrf_token")}

    org_patch = await client.patch(
        "/api/v1/organization",
        headers=admin_headers,
        json={"organization_name": "Sunrise Care Network", "organization_subtitle": "Intake Portal"},
    )
    assert org_patch.status_code == 200
    assert org_patch.json()["organization_name"] == "Sunrise Care Network"

    audit_row = (
        await db_session.execute(select(AuditLog).where(AuditLog.action == "ORGANIZATION_BRANDING_UPDATED"))
    ).scalar_one()
    assert audit_row.new_values["new_name"] == "Sunrise Care Network"

    # Create patients in Clinic North and Clinic South
    pat_n = (
        await client.post(
            "/api/v1/patients",
            headers=admin_headers,
            json={"practice_id": str(p1.id), "full_name": "North Patient", "phone_number": "555-201-0001"},
        )
    ).json()
    pat_s = (
        await client.post(
            "/api/v1/patients",
            headers=admin_headers,
            json={"practice_id": str(p2.id), "full_name": "South Patient", "phone_number": "(555) 201-0002"},
        )
    ).json()

    # Verify list_patients & phone lookup with unformatted 10-digit string
    dir_res = await client.get("/api/v1/patients?q=5552010002")
    assert dir_res.status_code == 200
    assert len(dir_res.json()) == 1
    assert dir_res.json()[0]["full_name"] == "South Patient"

    # Admin records interaction on North Patient; Beta Agent records on South Patient
    i_n = await client.post(
        "/api/v1/interactions",
        headers=admin_headers,
        json={
            "patient_id": pat_n["id"],
            "practice_id": str(p1.id),
            "call_direction": "Outgoing",
            "call_source": "Queue",
            "call_outcome": "Confirmed",
            "notes": "Confirmed North visit",
        },
    )
    assert i_n.status_code == 201
    assert i_n.json()["patient_name"] == "North Patient"

    # Switch login to Beta Agent
    emp2_login = await client.post(
        "/api/v1/auth/login",
        json={"email": "emp2-reg@example.com", "password": "EmpPass12345!"},
    )
    emp2_headers = {"X-CSRF-Token": emp2_login.cookies.get("csrf_token")}
    i_s = await client.post(
        "/api/v1/interactions",
        headers=emp2_headers,
        json={
            "patient_id": pat_s["id"],
            "practice_id": str(p2.id),
            "call_direction": "Incoming",
            "call_outcome": "Confirmed",
            "notes": "Confirmed South visit",
        },
    )
    assert i_s.status_code == 201

    # Verify /interactions/today and /interactions/my/today both work
    assert len((await client.get("/api/v1/interactions/today")).json()) == 1
    assert len((await client.get("/api/v1/interactions/my/today")).json()) == 1

    # Login as Management user and inspect metrics + drilldown + filtered Excel exports
    mgr_login = await client.post(
        "/api/v1/auth/login",
        json={"email": "mgr-reg@example.com", "password": "MgrPass12345!"},
    )
    assert mgr_login.status_code == 200

    today_str = str(get_current_work_date())
    metrics_res = await client.get(f"/api/v1/production/management/metrics?work_date={today_str}")
    assert metrics_res.status_code == 200
    breakdown = {item["employee_name"]: item for item in metrics_res.json()["employee_breakdown"]}
    assert breakdown["Reg Admin"]["team_name"] == "Alpha Team"
    assert breakdown["Reg Admin"]["production_credits"] == 1
    assert breakdown["Beta Agent"]["team_name"] == "Beta Team"
    assert breakdown["Beta Agent"]["production_credits"] == 1

    # Drilldown endpoint for Beta Agent
    drill_res = await client.get(f"/api/v1/interactions/employee/{emp2.id}?work_date={today_str}")
    assert drill_res.status_code == 200
    assert len(drill_res.json()) == 1
    assert drill_res.json()[0]["patient_name"] == "South Patient"

    # Filtered Excel export by practice_id (Clinic North only -> 1 data row + 1 header row)
    exp_res = await client.get(f"/api/v1/reports/export/interactions?practice_id={p1.id}")
    assert exp_res.status_code == 200
    wb = openpyxl.load_workbook(io.BytesIO(exp_res.content))
    ws = wb.active
    assert ws.max_row == 2
    assert ws.cell(row=2, column=1).value.startswith("PT-")
    assert ws.cell(row=2, column=2).value == "North Patient"

    # Filtered Production Excel export by team_id (Beta Team only -> 1 data row)
    prod_exp = await client.get(f"/api/v1/reports/export/daily-production?team_id={team2.id}")
    assert prod_exp.status_code == 200
    wb_prod = openpyxl.load_workbook(io.BytesIO(prod_exp.content))
    ws_prod = wb_prod.active
    assert ws_prod.max_row == 2
    assert ws_prod.cell(row=2, column=3).value.startswith("PT-")
    assert ws_prod.cell(row=2, column=4).value == "South Patient"


@pytest.mark.asyncio
async def test_admin_practices_and_targets_endpoints(client: AsyncClient, test_admin: User, db_session: AsyncSession):
    # Log in as Admin
    login_res = await client.post(
        "/api/v1/auth/login",
        json={"email": test_admin.email, "password": "AdminPass123!"},
    )
    assert login_res.status_code == 200
    csrf_token = client.cookies.get("csrf_token")
    headers = {"X-CSRF-Token": csrf_token} if csrf_token else {}

    # GET /production/targets must return 200 (previously returned 405 Method Not Allowed)
    targets_res = await client.get("/api/v1/production/targets")
    assert targets_res.status_code == 200
    assert isinstance(targets_res.json(), list)

    # POST /practices -> PATCH /practices/{id} -> GET /practices?include_inactive=true
    create_res = await client.post(
        "/api/v1/practices",
        json={"name": "Regression Clinic", "practice_code": "REG01", "time_zone": "America/New_York"},
        headers=headers,
    )
    assert create_res.status_code == 201
    practice_id = create_res.json()["id"]

    patch_res = await client.patch(
        f"/api/v1/practices/{practice_id}",
        json={"name": "Regression Clinic Updated", "is_active": False},
        headers=headers,
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["is_active"] is False

    list_res = await client.get("/api/v1/practices?include_inactive=true")
    assert list_res.status_code == 200
    assert any(p["id"] == practice_id for p in list_res.json())
