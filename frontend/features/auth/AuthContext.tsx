"use client";

import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from "react";
import { useRouter, usePathname } from "next/navigation";
import { apiClient, ApiException } from "@/lib/api";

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
  mustChangePassword?: boolean;
  user?: User;
}

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isLocked: boolean;
  isInstalled: boolean | null;
  checkInstallation: () => Promise<boolean>;
  login: (email: string, password: string) => Promise<LoginResult>;
  unlockWorkstation: (password: string) => Promise<void>;
  lockWorkstation: () => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  hasPermission: (permission: string) => boolean;
  hasRole: (roleName: string) => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const INACTIVITY_TIMEOUT_MS = 60 * 60 * 1000; // 60 minutes inactivity lock
const PUBLIC_PATHS = new Set(["/login", "/setup", "/reset-password"]);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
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
    } catch (err: any) {
      if (err?.status === 423) {
        setIsLocked(true);
      } else {
        setUser(null);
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

  // Redirect to /login whenever auth check finishes and no active user/lock is detected
  useEffect(() => {
    if (isLoading || isLocked) return;
    if (isInstalled === false) return;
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
    const handleLocked = () => setIsLocked(true);
    const handleExpired = () => {
      setUser(null);
      setIsLocked(false);
      const currentPath = pathnameRef.current;
      if (currentPath !== "/login" && currentPath !== "/setup" && currentPath !== "/reset-password") {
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

  const login = async (email: string, password: string): Promise<LoginResult> => {
    const res = await apiClient<{
      status: string;
      must_change_password: boolean;
      user: User;
    }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });

    setUser(res.user);
    setIsLocked(false);
    lastActivityRef.current = Date.now();

    return {
      mustChangePassword: res.must_change_password,
      user: res.user,
    };
  };

  const unlockWorkstation = async (password: string) => {
    await apiClient.post("/auth/unlock", { password });
    setIsLocked(false);
    lastActivityRef.current = Date.now();
    await refreshUser();
  };

  const lockWorkstation = async () => {
    try {
      await apiClient.post("/auth/lock");
    } catch {
      // ignore
    }
    setIsLocked(true);
  };

  const logout = async () => {
    try {
      await apiClient.post("/auth/logout");
    } catch {
      // ignore
    }
    setUser(null);
    setIsLocked(false);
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
        isLoading,
        isAuthenticated: !!user,
        isLocked,
        isInstalled,
        checkInstallation,
        login,
        unlockWorkstation,
        lockWorkstation,
        logout,
        refreshUser,
        hasPermission,
        hasRole,
      }}
    >
      {children}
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
