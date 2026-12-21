"use client";

import React from "react";

interface DateRangePresetsProps {
  baseDate: string; // YYYY-MM-DD (organization work date)
  startDate: string;
  endDate: string;
  onChange: (start: string, end: string) => void;
}

function parseLocalDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function DateRangePresets({ baseDate, startDate, endDate, onChange }: DateRangePresetsProps) {
  if (!baseDate) return null;

  const presets = React.useMemo(() => {
    const today = parseLocalDate(baseDate);
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);

    const weekStart = new Date(today);
    const dayOfWeek = today.getDay(); // 0=Sun
    const diffToMon = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    weekStart.setDate(today.getDate() - diffToMon);

    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);

    const last30 = new Date(today);
    last30.setDate(today.getDate() - 29);

    return [
      { label: "Today", start: toIsoDate(today), end: toIsoDate(today) },
      { label: "Yesterday", start: toIsoDate(yesterday), end: toIsoDate(yesterday) },
      { label: "This Week", start: toIsoDate(weekStart), end: toIsoDate(today) },
      { label: "This Month", start: toIsoDate(monthStart), end: toIsoDate(today) },
      { label: "30 Days", start: toIsoDate(last30), end: toIsoDate(today) },
    ];
  }, [baseDate]);

  return (
    <div className="flex flex-wrap items-center gap-1">
      {presets.map((p) => {
        const active = startDate === p.start && endDate === p.end;
        return (
          <button
            key={p.label}
            type="button"
            onClick={() => onChange(p.start, p.end)}
            className={`px-2 py-1 rounded text-[11px] font-medium border transition ${
              active
                ? "bg-slate-900 text-white border-slate-900"
                : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900"
            }`}
          >
            {p.label}
          </button>
        );
      })}
    </div>
  );
}
