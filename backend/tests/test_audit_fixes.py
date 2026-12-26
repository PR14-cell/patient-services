import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import User


async def _login(client: AsyncClient, email: str, password: str) -> dict:
    res = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert res.status_code == 200, res.text
    csrf = res.cookies.get("csrf_token")
    return {"X-CSRF-Token": csrf} if csrf else {}


@pytest.mark.asyncio
async def test_employee_cannot_read_other_employee_interactions_or_production(
    client: AsyncClient,
    test_employee: User,
    test_employee_two: User,
):
    await _login(client, test_employee.email, "EmpPass12345!")

    # IDOR check on /interactions/today and /interactions/my/today
    r1 = await client.get(f"/api/v1/interactions/today?employee_id={test_employee_two.id}")
    assert r1.status_code == 403
    r2 = await client.get(f"/api/v1/interactions/my/today?employee_id={test_employee_two.id}")
    assert r2.status_code == 403

    # IDOR check on /production/employee/today
    r3 = await client.get(f"/api/v1/production/employee/today?employee_id={test_employee_two.id}")
    assert r3.status_code == 403

    # Reading own metrics works and has target_value=None / target_percentage=None when no target configured
    own = await client.get("/api/v1/production/employee/today")
    assert own.status_code == 200
    body = own.json()
    assert body["target_value"] is None
    assert body["target_percentage"] is None


@pytest.mark.asyncio
async def test_workstation_lock_persists_and_blocks_endpoints(
    client: AsyncClient,
    test_employee: User,
):
    headers = await _login(client, test_employee.email, "EmpPass12345!")

    lock = await client.post("/api/v1/auth/lock", headers=headers)
    assert lock.status_code == 200

    # Refreshing /auth/me while locked must return 423 Locked (not 200)
    me = await client.get("/api/v1/auth/me")
    assert me.status_code == 423

    # Operational endpoints also blocked with 423
    pat = await client.get("/api/v1/patients")
    assert pat.status_code == 423

    # Wrong password rejected
    bad_unlock = await client.post("/api/v1/auth/unlock", headers=headers, json={"password": "WrongPassword!"})
    assert bad_unlock.status_code == 401

    # Valid password unlocks
    ok_unlock = await client.post("/api/v1/auth/unlock", headers=headers, json={"password": "EmpPass12345!"})
    assert ok_unlock.status_code == 200

    me_after = await client.get("/api/v1/auth/me")
    assert me_after.status_code == 200
