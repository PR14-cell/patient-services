/**
 * Standardized date/time formatting helpers for consistent display across the app.
 * Uses MM/DD/YYYY for dates and MM/DD/YYYY HH:mm for timestamps, converted to the
 * clinic/organization reporting timezone (never raw UTC ahead of Work Date).
 * API query parameters and HTML5 <input type="date"> values remain ISO YYYY-MM-DD.
 */

let _clinicTimezone = "America/New_York";

export function setClinicTimezone(tz?: string | null): void {
  if (!tz || !tz.trim()) return;
  try {
    // Validate timezone identifier
    Intl.DateTimeFormat("en-US", { timeZone: tz.trim() }).format(new Date());
    _clinicTimezone = tz.trim();
  } catch {
    // Keep existing valid timezone
  }
}

export function getClinicTimezone(): string {
  return _clinicTimezone;
}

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

function _formatPartsInClinicTz(d: Date, tz?: string): { y: string; m: string; day: string; hh: string; mm: string } {
  const zone = tz || _clinicTimezone;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(d);
    const map: Record<string, string> = {};
    for (const p of parts) {
      map[p.type] = p.value;
    }
    const hh = map.hour === "24" ? "00" : map.hour || "00";
    return {
      y: map.year || String(d.getFullYear()),
      m: map.month || String(d.getMonth() + 1).padStart(2, "0"),
      day: map.day || String(d.getDate()).padStart(2, "0"),
      hh,
      mm: map.minute || String(d.getMinutes()).padStart(2, "0"),
    };
  } catch {
    return {
      y: String(d.getFullYear()),
      m: String(d.getMonth() + 1).padStart(2, "0"),
      day: String(d.getDate()).padStart(2, "0"),
      hh: String(d.getHours()).padStart(2, "0"),
      mm: String(d.getMinutes()).padStart(2, "0"),
    };
  }
}

export function formatDisplayDate(input?: string | Date | null, tz?: string): string {
  if (!input) return "—";
  if (typeof input === "string") {
    const trimmed = input.trim();
    const isoDateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (isoDateMatch) {
      return `${isoDateMatch[2]}/${isoDateMatch[3]}/${isoDateMatch[1]}`;
    }
    const d = _parseDate(trimmed);
    if (Number.isNaN(d.getTime())) return trimmed;
    const p = _formatPartsInClinicTz(d, tz);
    return `${p.m}/${p.day}/${p.y}`;
  }
  if (Number.isNaN(input.getTime())) return "—";
  const p = _formatPartsInClinicTz(input, tz);
  return `${p.m}/${p.day}/${p.y}`;
}

export function formatDisplayDateTime(input?: string | Date | null, tz?: string): string {
  if (!input) return "—";
  const d = _parseDate(input);
  if (Number.isNaN(d.getTime())) return typeof input === "string" ? input : "—";
  const p = _formatPartsInClinicTz(d, tz);
  return `${p.m}/${p.day}/${p.y} ${p.hh}:${p.mm}`;
}

export function formatDisplayTime(input?: string | Date | null, tz?: string): string {
  if (!input) return "—";
  const d = _parseDate(input);
  if (Number.isNaN(d.getTime())) return "—";
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: tz || _clinicTimezone,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(d);
  } catch {
    const p = _formatPartsInClinicTz(d, tz);
    return `${p.hh}:${p.mm}`;
  }
}

/** Formats a YYYY-MM-DD calendar date relative to baseWorkDate (e.g. "Today", "2d overdue", "Tomorrow", "3d ago"). */
export function formatRelativeDueLabel(isoDate?: string | null, baseWorkDate?: string | null): { text: string; tone: "overdue" | "today" | "soon" | "neutral" } {
  if (!isoDate) return { text: "—", tone: "neutral" };
  const m1 = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!m1) return { text: formatDisplayDate(isoDate), tone: "neutral" };
  const refIso = baseWorkDate && /^\d{4}-\d{2}-\d{2}/.test(baseWorkDate) ? baseWorkDate : null;
  if (!refIso) return { text: formatDisplayDate(isoDate), tone: "neutral" };
  const m2 = /^(\d{4})-(\d{2})-(\d{2})/.exec(refIso);
  if (!m2) return { text: formatDisplayDate(isoDate), tone: "neutral" };
  const d1 = Date.UTC(Number(m1[1]), Number(m1[2]) - 1, Number(m1[3]));
  const d2 = Date.UTC(Number(m2[1]), Number(m2[2]) - 1, Number(m2[3]));
  const diffDays = Math.round((d1 - d2) / 86400000);
  if (diffDays === 0) return { text: "Today", tone: "today" };
  if (diffDays === 1) return { text: "Tomorrow", tone: "soon" };
  if (diffDays < 0) return { text: `${Math.abs(diffDays)}d overdue`, tone: "overdue" };
  if (diffDays <= 7) return { text: `In ${diffDays}d`, tone: "neutral" };
  return { text: `${m1[2]}/${m1[3]}/${m1[1]}`, tone: "neutral" };
}

export function formatRelativePastLabel(isoDate?: string | null, baseWorkDate?: string | null): string {
  if (!isoDate) return "Never";
  const m1 = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!m1) return formatDisplayDate(isoDate);
  const refIso = baseWorkDate && /^\d{4}-\d{2}-\d{2}/.test(baseWorkDate) ? baseWorkDate : null;
  if (!refIso) return formatDisplayDate(isoDate);
  const m2 = /^(\d{4})-(\d{2})-(\d{2})/.exec(refIso);
  if (!m2) return formatDisplayDate(isoDate);
  const d1 = Date.UTC(Number(m1[1]), Number(m1[2]) - 1, Number(m1[3]));
  const d2 = Date.UTC(Number(m2[1]), Number(m2[2]) - 1, Number(m2[3]));
  const diffDays = Math.round((d2 - d1) / 86400000);
  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 30) return `${diffDays}d ago`;
  return `${m1[2]}/${m1[3]}/${m1[1]}`;
}

/** Formats legacy raw-UUID credit reasons cleanly for UI display. */
export function formatCreditReason(reason?: string | null): string {
  if (!reason) return "";
  return reason.replace(
    /\(already credited on interaction [0-9a-f-]{8,}\)/i,
    "(credited earlier today)"
  );
}
