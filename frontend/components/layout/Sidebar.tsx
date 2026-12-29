"use client";

import React, { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/features/auth/AuthContext";
import { useOrganization } from "@/features/organization/OrganizationContext";
import { apiClient } from "@/lib/api";
import {
  LayoutDashboard,
  Clock,
  Users,
  FileSpreadsheet,
  Settings,
  PhoneCall,
  Building2,
  KeyRound,
  Keyboard,
  SlidersHorizontal,
} from "lucide-react";

interface SidebarProps {
  onOpenInteractionModal: () => void;
  onOpenAccountModal?: () => void;
  onOpenDefaults?: () => void;
  onOpenShortcuts?: () => void;
}

export function Sidebar({
  onOpenInteractionModal,
  onOpenAccountModal,
  onOpenDefaults,
  onOpenShortcuts,
}: SidebarProps) {
  const pathname = usePathname();
  const { user, hasRole } = useAuth();
  const { organizationName, organizationSubtitle, logoUrl } = useOrganization();
  const [overdueCount, setOverdueCount] = useState(0);
  const [dueTodayCount, setDueTodayCount] = useState(0);
  const [awaitingCount, setAwaitingCount] = useState(0);

  const loadFollowUpBadge = useCallback(async () => {
    try {
      const c = await apiClient.get<{
        overdue_count?: number;
        due_today_count?: number;
        awaiting_outcome_count?: number;
      }>("/follow-ups/counts");
      setOverdueCount(c?.overdue_count || 0);
      setDueTodayCount(c?.due_today_count || 0);
      setAwaitingCount(c?.awaiting_outcome_count || 0);
    } catch {
      // Ignore silently in sidebar badge
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    let lastFocusFetch = Date.now();
    loadFollowUpBadge();
    const refresh = () => loadFollowUpBadge();
    const refreshOnFocus = () => {
      const now = Date.now();
      if (now - lastFocusFetch < 15000) return;
      lastFocusFetch = now;
      loadFollowUpBadge();
    };
    window.addEventListener("interaction_logged", refresh);
    window.addEventListener("follow_up_updated", refresh);
    window.addEventListener("appointment_updated", refresh);
    window.addEventListener("focus", refreshOnFocus);
    return () => {
      window.removeEventListener("interaction_logged", refresh);
      window.removeEventListener("follow_up_updated", refresh);
      window.removeEventListener("appointment_updated", refresh);
      window.removeEventListener("focus", refreshOnFocus);
    };
  }, [user, loadFollowUpBadge]);

  const urgentFollowUpCount = overdueCount + dueTodayCount + awaitingCount;

  const isManagerOrAdmin =
    hasRole("admin") || hasRole("management") || hasRole("manager") || hasRole("supervisor");

  const navItems = [
    {
      label: "Dashboard",
      href: "/dashboard",
      icon: LayoutDashboard,
      active: pathname.startsWith("/dashboard") || pathname.startsWith("/employee") || pathname.startsWith("/management"),
    },
    {
      label: "Follow-ups",
      href: "/follow-ups",
      icon: Clock,
      active: pathname.startsWith("/follow-ups"),
    },
    {
      label: "Patients",
      href: "/patients",
      icon: Users,
      active: pathname.startsWith("/patients"),
    },
    {
      label: "Reports",
      href: "/reports",
      icon: FileSpreadsheet,
      active: pathname.startsWith("/reports"),
    },
  ];

  if (isManagerOrAdmin) {
    navItems.push({
      label: "Admin",
      href: "/admin",
      icon: Settings,
      active: pathname.startsWith("/admin"),
    });
  }

  return (
    <aside className="w-64 bg-slate-900 border-r border-slate-800 flex flex-col shrink-0 text-slate-200">
      {/* Brand Header */}
      <div className="h-14 px-4 flex items-center gap-2.5 border-b border-slate-800 bg-slate-950">
        <div className="w-8 h-8 rounded-md bg-slate-800 border border-slate-700/80 flex items-center justify-center shrink-0 overflow-hidden">
          {logoUrl ? (
            <img
              src={logoUrl}
              alt={organizationName}
              className="w-full h-full object-contain p-0.5"
            />
          ) : (
            <Building2 className="w-4 h-4 text-slate-300" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="text-xs font-semibold text-white leading-tight truncate">
            {organizationName || "Patient Services Hub"}
          </h1>
          {organizationSubtitle && (
            <p className="text-[10px] text-slate-400 truncate">
              {organizationSubtitle}
            </p>
          )}
        </div>
      </div>

      {/* Quick Action Button */}
      <div className="p-3">
        <button
          onClick={onOpenInteractionModal}
          className="w-full flex items-center justify-between gap-1.5 px-3 py-2 bg-blue-600 hover:bg-blue-500 text-white font-medium text-xs rounded-md shadow-xs transition"
        >
          <span className="flex items-center gap-1.5">
            <PhoneCall className="w-3.5 h-3.5" />
            <span>Log Interaction</span>
          </span>
          <kbd className="px-1 py-0.2 bg-blue-500/60 border border-blue-400/50 rounded text-[10px] font-mono">
            L
          </kbd>
        </button>
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 px-2.5 space-y-0.5 overflow-y-auto">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-2 py-1.5">
          Menu
        </div>
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition ${
                item.active
                  ? "bg-slate-800 text-white font-semibold"
                  : "text-slate-300 hover:bg-slate-800/60 hover:text-white"
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${item.active ? "text-blue-400" : "text-slate-400"}`} />
              <span className="truncate flex-1">{item.label}</span>
              {item.href === "/follow-ups" && urgentFollowUpCount > 0 && (
                <span
                  title={`${overdueCount} overdue, ${dueTodayCount} due today`}
                  className={`px-1.5 py-0.2 rounded-full text-white text-[10px] font-semibold font-mono tabular-nums ${
                    overdueCount > 0 ? "bg-red-600" : "bg-amber-500"
                  }`}
                >
                  {urgentFollowUpCount}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {/* Saved Defaults & Shortcuts */}
      {(onOpenDefaults || onOpenShortcuts) && (
        <div className="px-3 pb-2 space-y-0.5">
          {onOpenDefaults && (
            <button
              type="button"
              onClick={onOpenDefaults}
              className="w-full flex items-center justify-between px-2 py-1.5 rounded-md text-[11px] text-slate-400 hover:text-white hover:bg-slate-800/60 transition cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>My Defaults</span>
              </span>
            </button>
          )}
          {onOpenShortcuts && (
            <button
              type="button"
              onClick={onOpenShortcuts}
              className="w-full flex items-center justify-between px-2 py-1.5 rounded-md text-[11px] text-slate-400 hover:text-white hover:bg-slate-800/60 transition cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <Keyboard className="w-3.5 h-3.5" />
                <span>Shortcuts</span>
              </span>
              <kbd className="px-1 py-0.2 bg-slate-800 border border-slate-700 rounded text-[10px] font-mono">
                ?
              </kbd>
            </button>
          )}
        </div>
      )}

      {/* User Status Footer */}
      <div className="p-3 border-t border-slate-800 bg-slate-950">
        <button
          type="button"
          onClick={onOpenAccountModal}
          title="Change password"
          className="w-full flex items-center gap-2.5 text-left rounded-md p-1 -m-1 hover:bg-slate-900 transition"
        >
          <div className="w-7 h-7 rounded-md bg-slate-800 border border-slate-700/80 flex items-center justify-center text-xs font-medium text-slate-200 shrink-0">
            {user?.full_name ? user.full_name[0].toUpperCase() : "U"}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-white truncate">{user?.full_name}</div>
            <div className="text-[10px] text-slate-400 capitalize truncate">
              {user?.roles?.map((r) => r.name).join(", ") || "Employee"}
            </div>
          </div>
          <KeyRound className="w-3.5 h-3.5 text-slate-500 shrink-0" />
        </button>
      </div>
    </aside>
  );
}
