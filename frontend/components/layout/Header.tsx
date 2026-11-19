"use client";

import React, { useState, useEffect } from "react";
import { useAuth } from "@/features/auth/AuthContext";
import { Lock, LogOut, Calendar, PlusCircle, Shield, User } from "lucide-react";

interface HeaderProps {
  onOpenInteractionModal: () => void;
}

export function Header({ onOpenInteractionModal }: HeaderProps) {
  const { user, lockWorkstation, logout } = useAuth();
  const [currentWorkDate, setCurrentWorkDate] = useState<string>("");

  useEffect(() => {
    // Format current date in America/New_York
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      weekday: "short",
      year: "numeric",
      month: "short",
      day: "numeric",
    });
    setCurrentWorkDate(formatter.format(new Date()));
  }, []);

  return (
    <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between z-10 shrink-0">
      {/* Left: Organization context & Work Date */}
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-100 rounded-lg text-xs font-medium text-slate-700">
          <Calendar className="w-3.5 h-3.5 text-slate-500" />
          <span>Work Date:</span>
          <span className="font-semibold text-slate-900">{currentWorkDate || "Loading..."}</span>
          <span className="text-[10px] text-slate-400 uppercase font-mono">(EST / NY)</span>
        </div>
      </div>

      {/* Right: Actions and User */}
      <div className="flex items-center gap-3">
        <button
          onClick={onOpenInteractionModal}
          className="flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold shadow-sm transition"
        >
          <PlusCircle className="w-3.5 h-3.5" />
          <span>Record Interaction</span>
        </button>

        <div className="h-5 w-px bg-slate-200 mx-1" />

        <button
          onClick={lockWorkstation}
          title="Lock Workstation (HIPAA 60m Inactivity Protection)"
          className="flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 hover:bg-slate-50 text-slate-600 hover:text-slate-900 rounded-lg text-xs font-medium transition"
        >
          <Lock className="w-3.5 h-3.5 text-amber-500" />
          <span>Lock</span>
        </button>

        <button
          onClick={logout}
          title="Log out from session"
          className="flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 hover:bg-red-50 text-slate-600 hover:text-red-600 rounded-lg text-xs font-medium transition"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </div>
    </header>
  );
}
