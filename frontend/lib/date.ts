/**
 * Standardized date/time formatting helpers for consistent display across the app.
 * Uses MM/DD/YYYY for dates and MM/DD/YYYY HH:mm for timestamps.
 * API query parameters and HTML5 <input type="date"> values remain ISO YYYY-MM-DD.
 */

function _parseDate(input: string | Date): Date {
  if (input instanceof Date) return input;
  const trimmed = input.trim();
  // Parse YYYY-MM-DD as a calendar date without timezone shifting
  const isoDateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoDateMatch) {
    return new Date(Number(isoDateMatch[1]), Number(isoDateMatch[2]) - 1, Number(isoDateMatch[3]));
  }
  // Treat timezone-naive ISO timestamps from the backend as UTC
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(trimmed)) {
    return new Date(`${trimmed.replace(" ", "T")}Z`);
  }
  return new Date(trimmed);
}

export function parseServerDate(input?: string | Date | null): Date | null {
  if (!input) return null;
  const d = _parseDate(input);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatDisplayDate(input?: string | Date | null): string {
  if (!input) return "—";
  if (typeof input === "string") {
    const trimmed = input.trim();
    const isoDateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (isoDateMatch) {
      return `${isoDateMatch[2]}/${isoDateMatch[3]}/${isoDateMatch[1]}`;
    }
    const d = _parseDate(trimmed);
    if (Number.isNaN(d.getTime())) return trimmed;
    return _toUsDate(d);
  }
  if (Number.isNaN(input.getTime())) return "—";
  return _toUsDate(input);
}

export function formatDisplayDateTime(input?: string | Date | null): string {
  if (!input) return "—";
  const d = _parseDate(input);
  if (Number.isNaN(d.getTime())) return typeof input === "string" ? input : "—";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${_toUsDate(d)} ${hh}:${mm}`;
}

function _toUsDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${m}/${day}/${y}`;
}
