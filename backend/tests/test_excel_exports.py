import io
import openpyxl
import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.user import User


@pytest.mark.asyncio
async def test_excel_exports(client: AsyncClient, test_admin: User, test_employee: User, db_session: AsyncSession):
    # Log in as Admin (has reports:export permission)
    login_res = await client.post("/api/v1/auth/login", json={"email": "admin@test.example", "password": "AdminPass123!"})
    csrf_token = login_res.cookies.get("csrf_token")
    headers = {"X-CSRF-Token": csrf_token}

    # Create patient
    p = (
        await client.post(
            "/api/v1/patients",
            headers=headers,
            json={"full_name": "Export Test Patient", "phone_number": "555-000-1122", "account_number": "ACC-EXP-01"},
        )
    ).json()

    # Record 2 interactions today for this patient (1 credited, 1 non-credited)
    await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={
            "patient_id": p["id"],
            "call_direction": "Outgoing",
            "call_source": "Export Test",
            "call_outcome": "Voicemail",
            "notes": "First touchpoint",
        },
    )
    await client.post(
        "/api/v1/interactions",
        headers=headers,
        json={
            "patient_id": p["id"],
            "call_direction": "Incoming",
            "call_outcome": "Confirmed",
            "notes": "Second same-day touchpoint",
        },
    )

    # Test 21: Interaction History Export contains BOTH interactions
    res_history = await client.get("/api/v1/reports/export/interactions")
    assert res_history.status_code == 200
    assert "spreadsheetml.sheet" in res_history.headers["content-type"]

    wb_hist = openpyxl.load_workbook(io.BytesIO(res_history.content))
    ws_hist = wb_hist.active
    # Header row is row 1, data rows follow
    data_rows_hist = [row for row in ws_hist.iter_rows(min_row=2, values_only=True)]
    assert len(data_rows_hist) >= 2
    # Verify columns include Production Credit and Production Credit Reason, and decrypted Account Number for admin
    headers_hist = [cell for cell in ws_hist.iter_rows(min_row=1, max_row=1, values_only=True)][0]
    assert "Production Credit" in headers_hist
    assert "Production Credit Reason" in headers_hist
    exp_hist_rows = [r for r in data_rows_hist if r[0] == "Export Test Patient"]
    assert all(r[1] == "ACC-EXP-01" for r in exp_hist_rows)

    # Test 22: Daily Production Export contains ONLY the 1 qualifying credit record with full Account Number and Notes
    res_prod = await client.get("/api/v1/reports/export/daily-production")
    assert res_prod.status_code == 200
    assert "spreadsheetml.sheet" in res_prod.headers["content-type"]

    wb_prod = openpyxl.load_workbook(io.BytesIO(res_prod.content))
    ws_prod = wb_prod.active
    headers_prod = [cell for cell in ws_prod.iter_rows(min_row=1, max_row=1, values_only=True)][0]
    assert "Notes" in headers_prod
    assert "Call Attempt" in headers_prod
    data_rows_prod = [row for row in ws_prod.iter_rows(min_row=2, values_only=True)]
    # Exactly 1 qualifying patient-day credit for this patient
    matching_prod = [r for r in data_rows_prod if r[2] == "Export Test Patient"]
    assert len(matching_prod) == 1
    assert matching_prod[0][3] == "ACC-EXP-01"
    assert matching_prod[0][6] == 1  # Attempt #1
    assert matching_prod[0][7] == 1.0  # Credit value = 1.00
    assert matching_prod[0][8] == "First touchpoint"

    # Attempt filter works on interactions export (attempt #2 excludes attempt #1)
    res_att2 = await client.get("/api/v1/reports/export/interactions/csv?attempt_number=2")
    assert res_att2.status_code == 200
    assert "Second same-day touchpoint" not in res_att2.text  # incoming is always attempt #1

    # CSV exports also include decrypted account number (for authorized exporter) and Notes
    res_hist_csv = await client.get("/api/v1/reports/export/interactions/csv")
    assert res_hist_csv.status_code == 200
    assert "ACC-EXP-01" in res_hist_csv.text
    assert "***-**-P-01" not in res_hist_csv.text

    res_prod_csv = await client.get("/api/v1/reports/export/daily-production/csv")
    assert res_prod_csv.status_code == 200
    assert "ACC-EXP-01" in res_prod_csv.text
    assert "First touchpoint" in res_prod_csv.text
