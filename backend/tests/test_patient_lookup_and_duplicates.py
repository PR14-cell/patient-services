import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.patient import Patient
from app.models.practice import Practice
from app.models.user import User


@pytest.mark.asyncio
async def test_create_patient_with_account_number(client: AsyncClient, test_employee: User, db_session: AsyncSession):
    # Log in employee
    login_res = await client.post("/api/v1/auth/login", json={"email": "emp@test.example", "password": "EmpPass12345!"})
    assert login_res.status_code == 200

    csrf_token = login_res.cookies.get("csrf_token")
    headers = {"X-CSRF-Token": csrf_token}

    # Test 1: Create patient with account number
    res = await client.post(
        "/api/v1/patients",
        headers=headers,
        json={
            "full_name": "Alice Walker",
            "phone_number": "555-234-5678",
            "email": "alice@example.com",
            "account_number": "ACC-998811",
            "address": "123 Maple St",
            "city": "Phoenix",
            "state": "AZ",
        },
    )
    assert res.status_code == 201
    data = res.json()
    assert data["full_name"] == "Alice Walker"
    assert data["account_number_masked"] == "***-**-8811"


@pytest.mark.asyncio
async def test_create_patient_without_account_number(client: AsyncClient, test_employee: User, db_session: AsyncSession):
    login_res = await client.post("/api/v1/auth/login", json={"email": "emp@test.example", "password": "EmpPass12345!"})
    csrf_token = login_res.cookies.get("csrf_token")
    headers = {"X-CSRF-Token": csrf_token}

    # Test 2: Create patient without account number
    res = await client.post(
        "/api/v1/patients",
        headers=headers,
        json={
            "full_name": "Bob Vance",
            "phone_number": "555-987-6543",
            "email": "bob@example.com",
            "account_number": None,
        },
    )
    assert res.status_code == 201
    data = res.json()
    assert data["full_name"] == "Bob Vance"
    assert data["account_number_masked"] is None


@pytest.mark.asyncio
async def test_lookup_and_shared_phone_disambiguation(client: AsyncClient, test_employee: User, db_session: AsyncSession):
    login_res = await client.post("/api/v1/auth/login", json={"email": "emp@test.example", "password": "EmpPass12345!"})
    csrf_token = login_res.cookies.get("csrf_token")
    headers = {"X-CSRF-Token": csrf_token}

    # Create two patients with the same household phone number
    shared_phone = "555-333-4444"
    await client.post(
        "/api/v1/patients",
        headers=headers,
        json={"full_name": "Parent Miller", "phone_number": shared_phone, "account_number": "ACC-1001"},
    )
    await client.post(
        "/api/v1/patients",
        headers=headers,
        json={"full_name": "Child Miller", "phone_number": shared_phone, "account_number": "ACC-1002"},
    )

    # Test 3: Lookup by phone number returns both matches for disambiguation
    lookup_res = await client.get(f"/api/v1/patients/lookup?q={shared_phone}")
    assert lookup_res.status_code == 200
    matches = lookup_res.json()
    assert len(matches) == 2
    names = {m["full_name"] for m in matches}
    assert "Parent Miller" in names
    assert "Child Miller" in names

    # Test 4: Lookup by account number returns exact match
    acc_lookup = await client.get("/api/v1/patients/lookup?q=ACC-1001")
    assert acc_lookup.status_code == 200
    acc_matches = acc_lookup.json()
    assert len(acc_matches) == 1
    assert acc_matches[0]["full_name"] == "Parent Miller"
