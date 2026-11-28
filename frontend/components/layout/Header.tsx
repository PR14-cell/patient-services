"use client";

import React from "react";
import { useAuth } from "@/features/auth/AuthContext";
import { useOrganization } from "@/features/organization/OrganizationContext";
import { Lock, LogOut, Calendar, PlusCircle, Building2 } from "lucide-react";

interface HeaderProps {
  onOpenInteractionModal: () => void;
}

export function Header({ onOpenInteractionModal }: HeaderProps) {
  const { user, lockWorkstation, logout } = useAuth();
  const { organizationName, currentWorkDate, reportingTimezone } = useOrganization();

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
      {/* Left: Organization context & Work Date */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2 px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700">
          <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span className="text-slate-500 font-normal">Org Work Date:</span>
          <span className="font-semibold text-slate-900 font-mono tabular-nums">{formattedDate}</span>
          <span className="text-[10px] text-slate-400 font-mono uppercase">({reportingTimezone})</span>
        </div>
      </div>

      {/* Right: Actions and User */}
      <div className="flex items-center gap-2">
        <button
          onClick={onOpenInteractionModal}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-xs font-medium shadow-xs transition"
        >
          <PlusCircle className="w-3.5 h-3.5" />
          <span>Record Interaction</span>
        </button>

        <div className="h-4 w-px bg-slate-200 mx-1" />

        <button
          onClick={lockWorkstation}
          title="Lock Workstation (HIPAA 60m Inactivity Protection)"
          className="flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-200 hover:bg-slate-50 text-slate-600 hover:text-slate-900 rounded-md text-xs font-medium transition"
        >
          <Lock className="w-3.5 h-3.5 text-amber-500" />
          <span>Lock</span>
        </button>

        <button
          onClick={logout}
          title="Log out from session"
          className="flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-200 hover:bg-red-50 text-slate-600 hover:text-red-600 rounded-md text-xs font-medium transition"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </div>
    </header>
  );
}
