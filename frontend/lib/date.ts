/**
 * Standardized date/time formatting helpers for consistent display across the app.
 * Uses ISO YYYY-MM-DD for dates and YYYY-MM-DD HH:mm for timestamps.
 */

export function formatDisplayDate(input?: string | Date | null): string {
  if (!input) return "—";
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const d = new Date(trimmed);
    if (Number.isNaN(d.getTime())) return trimmed;
    return _toIsoDate(d);
  }
  if (Number.isNaN(input.getTime())) return "—";
  return _toIsoDate(input);
}

export function formatDisplayDateTime(input?: string | Date | null): string {
  if (!input) return "—";
  const d = typeof input === "string" ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return typeof input === "string" ? input : "—";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${_toIsoDate(d)} ${hh}:${mm}`;
}

function _toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
