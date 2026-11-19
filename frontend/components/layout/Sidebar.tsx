"use client";

import React from "react";
import Link from "next/navigation";
import { usePathname } from "next/navigation";
import { useAuth } from "@/features/auth/AuthContext";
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
  const isManagerOrAdmin = hasRole("admin") || hasRole("manager") || hasRole("supervisor");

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
      <div className="h-16 px-6 flex items-center gap-3 border-b border-slate-800/80 bg-slate-950/40">
        <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-brand-surgical-600 to-brand-accent-500 flex items-center justify-center text-white font-bold shadow-lg shadow-brand-surgical-900/30">
          <Building2 className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <h1 className="text-sm font-bold tracking-tight text-white leading-tight truncate">
            The Billing Tree
          </h1>
          <p className="text-[11px] font-medium text-slate-400 truncate">
            Patient Services Hub
          </p>
        </div>
      </div>

      {/* Quick Action Button */}
      <div className="p-4">
        <button
          onClick={onOpenInteractionModal}
          className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-semibold text-xs tracking-wide uppercase rounded-xl shadow-md shadow-emerald-950/40 hover:shadow-emerald-900/60 active:scale-[0.99] transition"
        >
          <PhoneCall className="w-4 h-4" />
          <span>New Interaction</span>
        </button>
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 px-3 space-y-1 overflow-y-auto">
        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-3 py-2">
          Operations
        </div>
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <a
              key={item.href}
              href={item.href}
              className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-medium transition ${
                item.active
                  ? "bg-brand-navy-500 text-white shadow-sm shadow-brand-navy-900"
                  : "text-slate-300 hover:bg-slate-800/60 hover:text-white"
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${item.active ? "text-white" : "text-slate-400"}`} />
              <span className="truncate">{item.label}</span>
            </a>
          );
        })}
      </nav>

      {/* User Status Footer */}
      <div className="p-4 border-t border-slate-800 bg-slate-950/40">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-full bg-slate-700 flex items-center justify-center text-xs font-bold text-slate-200">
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
