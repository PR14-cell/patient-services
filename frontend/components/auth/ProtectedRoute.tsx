"use client";

import React, { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/features/auth/AuthContext";
import { Loader2 } from "lucide-react";

interface ProtectedRouteProps {
  children: React.ReactNode;
  requiredRole?: string | string[];
}

export function ProtectedRoute({ children, requiredRole }: ProtectedRouteProps) {
  const { user, isAuthenticated, isLoading, isLocked, hasRole } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (isLoading || isLocked) return;
    if (!isAuthenticated) {
      router.replace("/login");
    } else if (user?.must_change_password) {
      router.replace("/change-password");
    }
  }, [isLoading, isLocked, isAuthenticated, user?.must_change_password, router]);

  if (isLoading) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="w-7 h-7 animate-spin text-slate-700" />
          <span className="text-xs font-medium text-slate-500">
            Loading Patient Operations Hub...
          </span>
        </div>
      </div>
    );
  }

  // Keep protected PHI unmounted behind the global WorkstationLockModal when locked
  if (isLocked || !isAuthenticated || user?.must_change_password) {
    return null;
  }

  const checkRoleAllowed = (): boolean => {
    if (!requiredRole) return true;
    if (hasRole("admin")) return true;

    const roles = Array.isArray(requiredRole) ? requiredRole : [requiredRole];
    return roles.some((role) => {
      const r = role.toLowerCase();
      if (r === "manager" || r === "management" || r === "supervisor") {
        return hasRole("management") || hasRole("manager") || hasRole("supervisor");
      }
      return hasRole(r);
    });
  };

  if (!checkRoleAllowed()) {
    return (
      <div className="p-6 text-center bg-white rounded-md border border-slate-200 max-w-md mx-auto my-12 shadow-xs">
        <h2 className="text-sm font-semibold text-slate-900 mb-1.5">Access restricted</h2>
        <p className="text-xs text-slate-600 mb-4">
          You do not have permission to access this workspace.
        </p>
        <button
          onClick={() => router.push("/dashboard")}
          className="px-3.5 py-1.5 bg-slate-900 text-white rounded-md text-xs font-medium shadow-xs hover:bg-slate-800 transition"
        >
          Return to dashboard
        </button>
      </div>
    );
  }

  return <>{children}</>;
}
