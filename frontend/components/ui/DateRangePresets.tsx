"use client";

import React from "react";

export type DatePresetKey =
  | "today"
  | "yesterday"
  | "this_week"
  | "this_month"
  | "last_month"
  | "custom";

interface DateRangePresetsProps {
  baseDate: string; // YYYY-MM-DD (organization work date)
  startDate: string;
  endDate: string;
  activePreset?: DatePresetKey;
  onChange: (start: string, end: string, presetKey: DatePresetKey) => void;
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

export function DateRangePresets({
  baseDate,
  startDate,
  endDate,
  activePreset,
  onChange,
}: DateRangePresetsProps) {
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

    const lastMonthStart = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const lastMonthEnd = new Date(today.getFullYear(), today.getMonth(), 0);

    return [
      { key: "today" as DatePresetKey, label: "Today", start: toIsoDate(today), end: toIsoDate(today) },
      { key: "yesterday" as DatePresetKey, label: "Yesterday", start: toIsoDate(yesterday), end: toIsoDate(yesterday) },
      { key: "this_week" as DatePresetKey, label: "This Week", start: toIsoDate(weekStart), end: toIsoDate(today) },
      { key: "this_month" as DatePresetKey, label: "This Month", start: toIsoDate(monthStart), end: toIsoDate(today) },
      { key: "last_month" as DatePresetKey, label: "Last Month", start: toIsoDate(lastMonthStart), end: toIsoDate(lastMonthEnd) },
    ];
  }, [baseDate]);

  // Fallback when activePreset isn't passed: pick only the FIRST matching preset (never double-highlight)
  const resolvedActiveKey =
    activePreset !== undefined
      ? activePreset
      : presets.find((p) => startDate === p.start && endDate === p.end)?.key ?? "custom";

  return (
    <div className="flex flex-wrap items-center gap-1">
      {presets.map((p) => {
        const active = resolvedActiveKey === p.key;
        return (
          <button
            key={p.key}
            type="button"
            onClick={() => onChange(p.start, p.end, p.key)}
            className={`px-2 py-1 rounded text-[11px] font-medium border transition cursor-pointer ${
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
