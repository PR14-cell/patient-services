"use client";

import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from "react";
import { useRouter, usePathname } from "next/navigation";
import { apiClient, ApiException, resolveApiUrl } from "@/lib/api";
import { showToast } from "@/lib/toast";
import { WorkstationLockModal } from "@/components/auth/WorkstationLockModal";

export interface Role {
  id: string;
  name: string;
  description?: string;
}

export interface User {
  id: string;
  email: string;
  full_name: string;
  employee_code?: string;
  team_id?: string;
  team_name?: string;
  is_active: boolean;
  is_verified: boolean;
  must_change_password: boolean;
  mfa_enabled: boolean;
  roles: Role[];
  permissions: string[];
}

export interface LoginResult {
  requiresOtp?: boolean;
  mustChangePassword?: boolean;
  message?: string;
  user?: User;
}

export interface LockedUserHint {
  full_name?: string;
  email?: string;
}

interface AuthContextType {
  user: User | null;
  lockedUserHint: LockedUserHint | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isLocked: boolean;
  isInstalled: boolean | null;
  checkInstallation: () => Promise<boolean>;
  login: (email: string, password: string) => Promise<LoginResult>;
  verifyLoginOtp: (email: string, otpCode: string) => Promise<LoginResult>;
  unlockWorkstation: (password: string) => Promise<void>;
  lockWorkstation: () => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  hasPermission: (permission: string) => boolean;
  hasRole: (roleName: string) => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const INACTIVITY_TIMEOUT_MS = 60 * 60 * 1000; // 60 minutes inactivity lock
const LOCKED_USER_HINT_KEY = "hub_locked_user_hint";
const PUBLIC_PATHS = new Set(["/login", "/setup", "/reset-password", "/verify-email"]);

function readLockedHint(): LockedUserHint | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(LOCKED_USER_HINT_KEY);
    return raw ? (JSON.parse(raw) as LockedUserHint) : null;
  } catch {
    return null;
  }
}

function saveLockedHint(hint: LockedUserHint | null) {
  if (typeof window === "undefined") return;
  try {
    if (hint) sessionStorage.setItem(LOCKED_USER_HINT_KEY, JSON.stringify(hint));
    else sessionStorage.removeItem(LOCKED_USER_HINT_KEY);
  } catch {
    // ignore storage errors
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [lockedUserHint, setLockedUserHint] = useState<LockedUserHint | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLocked, setIsLocked] = useState(false);
  const [isInstalled, setIsInstalled] = useState<boolean | null>(null);
  const router = useRouter();
  const pathname = usePathname();
  const pathnameRef = useRef<string>(pathname);
  pathnameRef.current = pathname;
  const lastActivityRef = useRef<number>(Date.now());

  const checkInstallation = useCallback(async (): Promise<boolean> => {
    try {
      const res = await apiClient<{ is_installed?: boolean; installed?: boolean; needs_setup?: boolean }>(
        "/installation/status"
      );
      const installed = res.is_installed ?? res.installed ?? (res.needs_setup === false);
      setIsInstalled(installed);
      return installed;
    } catch {
      // Default to installed if check fails
      setIsInstalled(true);
      return true;
    }
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const userData = await apiClient<User>("/auth/me");
      setUser(userData);
      setIsLocked(false);
      const hint = { full_name: userData.full_name, email: userData.email };
      setLockedUserHint(hint);
      saveLockedHint(hint);
    } catch (err: any) {
      if (err?.status === 423) {
        setIsLocked(true);
        setLockedUserHint((prev) => prev || readLockedHint());
      } else {
        setUser(null);
        setIsLocked(false);
        setLockedUserHint(null);
        saveLockedHint(null);
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Run initial installation & session check once on mount (not on every route change)
  const hasInitializedRef = useRef(false);
  useEffect(() => {
    if (hasInitializedRef.current) return;
    hasInitializedRef.current = true;
    const initAuth = async () => {
      const installed = await checkInstallation();
      if (!installed && pathnameRef.current !== "/setup") {
        router.replace("/setup");
        setIsLoading(false);
        return;
      }
      await refreshUser();
    };
    initAuth();
  }, [checkInstallation, refreshUser, router]);

  // Redirect to /setup when not installed, or to /login whenever no active user/lock is detected
  useEffect(() => {
    if (isLoading || isLocked) return;
    if (isInstalled === false) {
      if (pathname !== "/setup") {
        router.replace("/setup");
      }
      return;
    }
    if (!user) {
      if (!PUBLIC_PATHS.has(pathname)) {
        router.replace("/login");
      }
      return;
    }
    if (user.must_change_password && pathname !== "/change-password" && !PUBLIC_PATHS.has(pathname)) {
      router.replace("/change-password");
    }
  }, [isLoading, user, isLocked, isInstalled, pathname, router]);

  // Handle global workstation lock and session expiry events
  useEffect(() => {
    const handleLocked = () => {
      setIsLocked(true);
      setLockedUserHint((prev) => prev || readLockedHint());
    };
    const handleExpired = () => {
      setUser(null);
      setIsLocked(false);
      setLockedUserHint(null);
      saveLockedHint(null);
      window.dispatchEvent(new CustomEvent("auth_caches_clear"));
      const currentPath = pathnameRef.current;
      if (currentPath !== "/login" && currentPath !== "/setup" && currentPath !== "/reset-password" && currentPath !== "/verify-email") {
        router.push("/login");
      }
    };

    window.addEventListener("workstation_locked", handleLocked);
    window.addEventListener("auth_session_expired", handleExpired);

    return () => {
      window.removeEventListener("workstation_locked", handleLocked);
      window.removeEventListener("auth_session_expired", handleExpired);
    };
  }, [router]);

  // Inactivity tracking
  useEffect(() => {
    if (!user || isLocked) return;

    const recordActivity = () => {
      lastActivityRef.current = Date.now();
    };

    const events = ["mousedown", "keydown", "scroll", "touchstart"];
    events.forEach((ev) => window.addEventListener(ev, recordActivity));

    const interval = setInterval(async () => {
      if (Date.now() - lastActivityRef.current > INACTIVITY_TIMEOUT_MS) {
        setIsLocked(true);
        try {
          await apiClient.post("/auth/lock");
        } catch {
          // ignore
        }
      }
    }, 30000); // Check every 30s

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, recordActivity));
      clearInterval(interval);
    };
  }, [user, isLocked]);

  const _verifySessionCookie = async () => {
    try {
      const probe = await fetch(resolveApiUrl("/auth/me"), {
        method: "GET",
        credentials: "include",
        headers: { "X-Requested-With": "XMLHttpRequest" },
      });
      if (probe.status === 401) {
        throw new Error(
          "Sign-in succeeded, but your browser did not keep the session cookie. " +
            "If you are accessing over HTTP (not HTTPS), set COOKIE_SECURE=false in your .env file and restart the backend."
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes("session cookie")) {
        throw err;
      }
      // Network error handled by subsequent requests
    }
  };

  const login = async (email: string, password: string): Promise<LoginResult> => {
    const res = await apiClient<{
      status: string;
      requires_otp?: boolean;
      must_change_password: boolean;
      message?: string;
      user?: User;
    }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });

    if (res.requires_otp) {
      return { requiresOtp: true, message: res.message };
    }

    await _verifySessionCookie();

    if (res.user) {
      setUser(res.user);
      setIsLocked(false);
      const hint = { full_name: res.user.full_name, email: res.user.email };
      setLockedUserHint(hint);
      saveLockedHint(hint);
      lastActivityRef.current = Date.now();
    }

    return {
      mustChangePassword: res.must_change_password,
      user: res.user,
    };
  };

  const verifyLoginOtp = async (email: string, otpCode: string): Promise<LoginResult> => {
    const res = await apiClient<{
      status: string;
      must_change_password: boolean;
      user: User;
    }>("/auth/otp/verify", {
      method: "POST",
      body: JSON.stringify({ email, otp_code: otpCode }),
    });

    await _verifySessionCookie();

    setUser(res.user);
    setIsLocked(false);
    const hint = { full_name: res.user.full_name, email: res.user.email };
    setLockedUserHint(hint);
    saveLockedHint(hint);
    lastActivityRef.current = Date.now();

    return {
      mustChangePassword: res.must_change_password,
      user: res.user,
    };
  };

  const unlockWorkstation = async (password: string) => {
    await apiClient.post("/auth/unlock", { password });
    lastActivityRef.current = Date.now();
    // Refresh user BEFORE clearing isLocked so redirect guards never see user=null & isLocked=false
    await refreshUser();
  };

  const lockWorkstation = async () => {
    if (user) {
      const hint = { full_name: user.full_name, email: user.email };
      setLockedUserHint(hint);
      saveLockedHint(hint);
    }
    try {
      await apiClient.post("/auth/lock");
    } catch {
      showToast("Screen locked locally (could not reach server)", "error");
    }
    setIsLocked(true);
  };

  const logout = async () => {
    try {
      await apiClient.post("/auth/logout");
    } catch {
      // Proceed with local sign-out even if server session is already gone
    }
    setUser(null);
    setIsLocked(false);
    setLockedUserHint(null);
    saveLockedHint(null);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("auth_caches_clear"));
    }
    router.push("/login");
  };

  const hasPermission = (permission: string): boolean => {
    if (!user) return false;
    if (user.roles?.some((r) => r.name.toLowerCase() === "admin")) return true;
    return user.permissions?.includes(permission) ?? false;
  };

  const hasRole = (roleName: string): boolean => {
    if (!user) return false;
    return user.roles?.some((r) => r.name.toLowerCase() === roleName.toLowerCase()) ?? false;
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        lockedUserHint,
        isLoading,
        isAuthenticated: !!user,
        isLocked,
        isInstalled,
        checkInstallation,
        login,
        verifyLoginOtp,
        unlockWorkstation,
        lockWorkstation,
        logout,
        refreshUser,
        hasPermission,
        hasRole,
      }}
    >
      {children}
      <WorkstationLockModal />
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
