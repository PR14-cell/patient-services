"use client";

import React from "react";
import { useAuth } from "@/features/auth/AuthContext";
import { useOrganization } from "@/features/organization/OrganizationContext";
import { Lock, LogOut, Calendar } from "lucide-react";

interface HeaderProps {
  onOpenInteractionModal: () => void;
}

export function Header({ onOpenInteractionModal: _onOpenInteractionModal }: HeaderProps) {
  const { lockWorkstation, logout } = useAuth();
  const { currentWorkDate, reportingTimezone } = useOrganization();

  // Format the authoritative work date
  const formattedDate = React.useMemo(() => {
    if (!currentWorkDate) return "Loading...";
    try {
      const [year, month, day] = currentWorkDate.split("-").map(Number);
      const d = new Date(year, month - 1, day);
      return new Intl.DateTimeFormat("en-US", {
        weekday: "short",
        year: "numeric",
        month: "short",
        day: "numeric",
      }).format(d);
    } catch {
      return currentWorkDate;
    }
  }, [currentWorkDate]);

  return (
    <header className="h-14 bg-white border-b border-slate-200 px-5 flex items-center justify-between z-10 shrink-0">
      {/* Left: Work Date */}
      <div className="flex items-center gap-3">
        <div
          title={reportingTimezone}
          className="flex items-center gap-2 px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700"
        >
          <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span className="text-slate-500 font-normal">Work Date:</span>
          <span className="font-semibold text-slate-900 font-mono tabular-nums">{formattedDate}</span>
        </div>
      </div>

      {/* Right: Actions */}
      <div className="flex items-center gap-2">
        <button
          onClick={lockWorkstation}
          title="Lock screen"
          className="flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-200 hover:bg-slate-50 text-slate-600 hover:text-slate-900 rounded-md text-xs font-medium transition"
        >
          <Lock className="w-3.5 h-3.5 text-amber-500" />
          <span>Lock</span>
        </button>

        <button
          onClick={logout}
          title="Sign out"
          className="flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-200 hover:bg-red-50 text-slate-600 hover:text-red-600 rounded-md text-xs font-medium transition"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </div>
    </header>
  );
}
