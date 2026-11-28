"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/features/auth/AuthContext";
import { useOrganization } from "@/features/organization/OrganizationContext";
import {
  LayoutDashboard,
  Clock,
  Users,
  FileSpreadsheet,
  Settings,
  PhoneCall,
  ShieldCheck,
  Building2,
} from "lucide-react";

interface SidebarProps {
  onOpenInteractionModal: () => void;
}

export function Sidebar({ onOpenInteractionModal }: SidebarProps) {
  const pathname = usePathname();
  const { user, hasRole } = useAuth();
  const { organizationName, organizationSubtitle, logoUrl } = useOrganization();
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
      label: "Follow-up Queue",
      href: "/follow-ups",
      icon: Clock,
      active: pathname.startsWith("/follow-ups"),
    },
    {
      label: "Patient Directory",
      href: "/patients",
      icon: Users,
      active: pathname.startsWith("/patients"),
    },
    {
      label: "Reports & Exports",
      href: "/reports",
      icon: FileSpreadsheet,
      active: pathname.startsWith("/reports"),
    },
  ];

  if (isManagerOrAdmin) {
    navItems.push({
      label: "Administration",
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
          <p className="text-[10px] text-slate-400 truncate">
            {organizationSubtitle || "Operations Portal"}
          </p>
        </div>
      </div>

      {/* Quick Action Button */}
      <div className="p-3">
        <button
          onClick={onOpenInteractionModal}
          className="w-full flex items-center justify-center gap-1.5 px-3 py-2 bg-blue-600 hover:bg-blue-500 text-white font-medium text-xs rounded-md shadow-xs transition"
        >
          <PhoneCall className="w-3.5 h-3.5" />
          <span>New Interaction</span>
        </button>
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 px-2.5 space-y-0.5 overflow-y-auto">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-2 py-1.5">
          Operations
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
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* User Status Footer */}
      <div className="p-3 border-t border-slate-800 bg-slate-950">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-md bg-slate-800 border border-slate-700/80 flex items-center justify-center text-xs font-medium text-slate-200">
            {user?.full_name ? user.full_name[0].toUpperCase() : "U"}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-white truncate">{user?.full_name}</div>
            <div className="text-[10px] text-slate-400 capitalize truncate">
              {user?.roles?.map((r) => r.name).join(", ") || "Employee"}
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
}
