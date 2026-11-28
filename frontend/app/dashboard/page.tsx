"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/features/auth/AuthContext";
import { Loader2 } from "lucide-react";

export default function DashboardRouterPage() {
  const router = useRouter();
  const { user, isLoading, isAuthenticated, hasRole } = useAuth();

  useEffect(() => {
    if (isLoading) return;
    if (!isAuthenticated) {
      router.replace("/login");
      return;
    }

    if (hasRole("admin") || hasRole("management") || hasRole("manager") || hasRole("supervisor")) {
      router.replace("/management/dashboard");
    } else {
      router.replace("/employee/dashboard");
    }
  }, [isLoading, isAuthenticated, hasRole, router]);

  return (
    <div className="flex h-screen w-screen items-center justify-center bg-slate-50">
      <div className="flex flex-col items-center gap-3">
        <Loader2 className="w-8 h-8 animate-spin text-brand-navy-500" />
        <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
          Routing to operations workspace...
        </span>
      </div>
    </div>
  );
}
