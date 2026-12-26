import pytest
from httpx import AsyncClient

from app.models.user import User


async def _login(client: AsyncClient, email: str, password: str) -> dict:
    res = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert res.status_code == 200, res.text
    csrf = res.cookies.get("csrf_token")
    return {"X-CSRF-Token": csrf} if csrf else {}


@pytest.mark.asyncio
async def test_per_user_call_sources_isolation(
    client: AsyncClient,
    test_employee: User,
    test_employee_two: User,
):
    # Employee 1 starts with default list
    emp1_headers = await _login(client, test_employee.email, "EmpPass12345!")
    initial = await client.get("/api/v1/call-sources")
    assert initial.status_code == 200
    assert "Queue" in initial.json()["sources"]
    assert initial.json()["is_customized"] is False

    # Employee 1 adds a custom source and removes "Queue"
    added = await client.post(
        "/api/v1/call-sources",
        headers=emp1_headers,
        json={"label": "Billing Appeal"},
    )
    assert added.status_code == 201
    assert "Billing Appeal" in added.json()["sources"]

    # Duplicate check (case-insensitive)
    dup = await client.post(
        "/api/v1/call-sources",
        headers=emp1_headers,
        json={"label": "billing appeal"},
    )
    assert dup.status_code == 409

    removed = await client.delete("/api/v1/call-sources?label=Queue", headers=emp1_headers)
    assert removed.status_code == 200
    assert "Queue" not in removed.json()["sources"]
    assert "Billing Appeal" in removed.json()["sources"]

    # Employee 2's list is completely unaffected
    emp2_headers = await _login(client, test_employee_two.email, "EmpPass12345!")
    emp2_list = await client.get("/api/v1/call-sources")
    assert emp2_list.status_code == 200
    assert "Queue" in emp2_list.json()["sources"]
    assert "Billing Appeal" not in emp2_list.json()["sources"]
    assert emp2_list.json()["is_customized"] is False

    # Reset restores defaults for Employee 1 only
    emp1_headers = await _login(client, test_employee.email, "EmpPass12345!")
    reset = await client.post("/api/v1/call-sources/reset", headers=emp1_headers)
    assert reset.status_code == 200
    assert "Queue" in reset.json()["sources"]
    assert "Billing Appeal" not in reset.json()["sources"]
    assert reset.json()["is_customized"] is False
