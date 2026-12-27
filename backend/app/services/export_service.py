import io
import logging
from datetime import date, timezone
from typing import Any, List, Optional
from zoneinfo import ZoneInfo
import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from app.core.config import settings
from app.core.security import decrypt_field, sanitize_for_spreadsheet
from app.models.interaction import PatientInteraction
from app.models.production import ProductionLedger

logger = logging.getLogger(__name__)


def format_export_account_number(patient: Any, include_full: bool = True) -> str:
    """Returns decrypted account number for authorized exports, masked last-4 otherwise."""
    if not patient:
        return "N/A"
    if include_full and getattr(patient, "account_number_encrypted", None):
        try:
            decrypted = decrypt_field(patient.account_number_encrypted)
            if decrypted:
                return decrypted
        except Exception as exc:
            logger.warning("Failed to decrypt account number for export: %s", exc.__class__.__name__)
    last4 = getattr(patient, "account_number_last4", None)
    return f"***-**-{last4}" if last4 else "N/A"


def format_local_datetime(dt, fmt: str = "%m/%d/%Y %H:%M") -> str:
    """Formats a datetime in REPORTING_TIMEZONE, treating naive values as UTC."""
    if not dt:
        return ""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    try:
        tz = ZoneInfo(settings.REPORTING_TIMEZONE)
        return dt.astimezone(tz).strftime(fmt)
    except Exception:
        return dt.strftime(fmt)


def _format_local_time(dt) -> str:
    return format_local_datetime(dt, "%H:%M:%S")


def create_styled_workbook(title: str) -> openpyxl.Workbook:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = title
    ws.views.sheetView[0].showGridLines = True
    return wb


def apply_header_styling(ws, headers: List[str]):
    header_fill = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")  # Slate-800
    header_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
    header_alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

    ws.append(headers)
    ws.row_dimensions[1].height = 28

    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = header_alignment


def auto_fit_columns(ws, min_width=12, max_width=50):
    thin_border = Border(
        left=Side(style="thin", color="E2E8F0"),
        right=Side(style="thin", color="E2E8F0"),
        top=Side(style="thin", color="E2E8F0"),
        bottom=Side(style="thin", color="E2E8F0"),
    )
    data_font = Font(name="Calibri", size=10)
    for col in ws.columns:
        col_letter = get_column_letter(col[0].column)
        max_len = 0
        for cell in col:
            cell.border = thin_border
            if cell.row != 1:
                cell.font = data_font
            if cell.value:
                max_len = max(max_len, len(str(cell.value)))
        ws.column_dimensions[col_letter].width = min(max(max_len + 3, min_width), max_width)


def generate_interaction_history_excel(
    interactions: List[PatientInteraction],
    include_contact_pii: bool = True,
) -> io.BytesIO:
    """Exports every interaction record (non-deduplicated)."""
    wb = create_styled_workbook("Interaction History")
    ws = wb.active

    headers = [
        "Record ID",
        "Patient Name",
        "Account Number",
        "Phone Number",
        "Email",
        "Address",
        "Work Date",
        "Work Time",
        "Employee Username",
        "Call Direction",
        "Call Attempt",
        "Call Source",
        "Call Outcome",
        "Interaction Notes",
        "Follow-up Date",
        "Appointment Date",
        "Production Credit",
        "Production Credit Reason",
    ]
    apply_header_styling(ws, headers)

    for item in interactions:
        patient = item.patient
        emp = item.employee
        work_time_str = _format_local_time(item.interaction_timestamp)
        account_out = format_export_account_number(patient, include_full=include_contact_pii)
        credit_str = "Yes" if item.is_production_credited else "No"
        raw_phone = patient.phone_number if patient else ""
        phone_out = raw_phone if include_contact_pii else (f"***-{raw_phone[-4:]}" if len(raw_phone) >= 4 else "")
        email_out = (patient.email or "") if (include_contact_pii and patient) else ""
        address_out = (
            f"{patient.address or ''}, {patient.city or ''} {patient.state or ''}".strip(", ")
            if (include_contact_pii and patient)
            else ""
        )

        row = [
            sanitize_for_spreadsheet(patient.record_code if patient and patient.record_code else ""),
            sanitize_for_spreadsheet(patient.full_name if patient else "Unknown"),
            sanitize_for_spreadsheet(account_out),
            sanitize_for_spreadsheet(phone_out),
            sanitize_for_spreadsheet(email_out),
            sanitize_for_spreadsheet(address_out),
            item.work_date.strftime("%m/%d/%Y") if item.work_date else "",
            work_time_str,
            sanitize_for_spreadsheet(emp.email if emp else "Unknown"),
            item.call_direction,
            item.attempt_number,
            sanitize_for_spreadsheet(item.call_source or ""),
            item.call_outcome,
            sanitize_for_spreadsheet(item.notes),
            item.follow_up_date.strftime("%m/%d/%Y") if item.follow_up_date else "",
            item.appointment_date.strftime("%m/%d/%Y") if item.appointment_date else "",
            credit_str,
            sanitize_for_spreadsheet(item.credit_reason or ""),
        ]
        ws.append(row)

    auto_fit_columns(ws)
    output = io.BytesIO()
    wb.save(output)
    output.seek(0)
    return output


def generate_daily_production_excel(
    ledgers: List[ProductionLedger],
    include_full_account: bool = True,
) -> io.BytesIO:
    """Exports strictly qualifying patient-level production credit records."""
    wb = create_styled_workbook("Daily Production")
    ws = wb.active

    headers = [
        "Work Date",
        "Credited Employee Username",
        "Record ID",
        "Patient Name",
        "Account Number",
        "Credited Interaction ID",
        "Call Outcome",
        "Call Attempt",
        "Production Credit",
        "Notes",
    ]
    apply_header_styling(ws, headers)

    for item in ledgers:
        patient = item.patient
        emp = item.credited_employee
        interaction = item.interaction
        account_out = format_export_account_number(patient, include_full=include_full_account)

        row = [
            item.work_date.strftime("%m/%d/%Y") if item.work_date else "",
            sanitize_for_spreadsheet(emp.email if emp else "Unknown"),
            sanitize_for_spreadsheet(patient.record_code if patient and patient.record_code else ""),
            sanitize_for_spreadsheet(patient.full_name if patient else "Unknown"),
            sanitize_for_spreadsheet(account_out),
            str(item.interaction_id),
            interaction.call_outcome if interaction else "",
            interaction.attempt_number if interaction else "",
            float(item.credit_value),
            sanitize_for_spreadsheet(interaction.notes if interaction else ""),
        ]
        ws.append(row)

    auto_fit_columns(ws)
    output = io.BytesIO()
    wb.save(output)
    output.seek(0)
    return output
