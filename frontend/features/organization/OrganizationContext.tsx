"use client";

import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import { apiClient } from "@/lib/api";
import { setClinicTimezone } from "@/lib/date";

export interface OrganizationData {
  id?: string;
  organization_name: string;
  organization_subtitle?: string;
  logo_url?: string | null;
  phone?: string | null;
  email?: string | null;
  reporting_timezone: string;
  current_work_date: string;
  inactivity_timeout_minutes?: number;
}

interface OrganizationContextType {
  organizationName: string;
  organizationSubtitle: string;
  logoUrl: string | null;
  reportingTimezone: string;
  currentWorkDate: string;
  inactivityTimeoutMinutes: number;
  isLoading: boolean;
  refreshOrganization: () => Promise<void>;
  updateOrganization: (branding: {
    organization_name?: string;
    organization_subtitle?: string;
    logo_url?: string | null;
    inactivity_timeout_minutes?: number;
  }) => Promise<void>;
}

const defaultOrganization: OrganizationData = {
  organization_name: "Patient Services Hub",
  organization_subtitle: "",
  logo_url: null,
  reporting_timezone: "America/New_York",
  current_work_date: new Date().toISOString().split("T")[0],
  inactivity_timeout_minutes: 15,
};

const OrganizationContext = createContext<OrganizationContextType>({
  organizationName: defaultOrganization.organization_name,
  organizationSubtitle: defaultOrganization.organization_subtitle || "",
  logoUrl: null,
  reportingTimezone: defaultOrganization.reporting_timezone,
  currentWorkDate: defaultOrganization.current_work_date,
  inactivityTimeoutMinutes: 15,
  isLoading: true,
  refreshOrganization: async () => {},
  updateOrganization: async () => {},
});

export function OrganizationProvider({ children }: { children: React.ReactNode }) {
  const [org, setOrg] = useState<OrganizationData>(defaultOrganization);
  const [isLoading, setIsLoading] = useState(true);

  const fetchOrganization = useCallback(async () => {
    try {
      const data = await apiClient.get<OrganizationData>("/organization");
      if (data.reporting_timezone) {
        setClinicTimezone(data.reporting_timezone);
      }
      setOrg({
        ...data,
        organization_name: data.organization_name || "Patient Services Hub",
        organization_subtitle: data.organization_subtitle || "",
        inactivity_timeout_minutes: data.inactivity_timeout_minutes || 15,
      });
      if (typeof document !== "undefined") {
        document.title = data.organization_name || "Patient Services Hub";
      }
    } catch {
      // Fallback
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOrganization();

    const handleOrgUpdate = () => {
      fetchOrganization();
    };

    window.addEventListener("organization_updated", handleOrgUpdate);
    return () => {
      window.removeEventListener("organization_updated", handleOrgUpdate);
    };
  }, [fetchOrganization]);

  const updateOrganization = async (branding: {
    organization_name?: string;
    organization_subtitle?: string;
    logo_url?: string | null;
    inactivity_timeout_minutes?: number;
  }) => {
    let updated: OrganizationData;
    try {
      // Read CSRF cookie so Next.js route handler can forward it properly
      const csrfMatch =
        typeof document !== "undefined"
          ? document.cookie.match(/(^|;\s*)csrf_token=([^;]*)/)
          : null;
      const csrfToken = csrfMatch ? decodeURIComponent(csrfMatch[2]) : "";
      const reqHeaders: Record<string, string> = {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
      };
      if (csrfToken) reqHeaders["X-CSRF-Token"] = csrfToken;

      // Call Next.js route handler to trigger server revalidatePath
      let shouldFallback = false;
      try {
        const res = await fetch("/api/admin/organization", {
          method: "PATCH",
          headers: reqHeaders,
          credentials: "include",
          body: JSON.stringify(branding),
        });
        if (res.ok) {
          updated = await res.json();
        } else if ([404, 502, 503, 504].includes(res.status)) {
          shouldFallback = true;
        } else {
          if (res.status === 423 && typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("workstation_locked"));
          } else if (res.status === 401 && typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("auth_session_expired"));
          }
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData?.detail || errData?.error || res.statusText || "Failed to update organization branding");
        }
      } catch (err) {
        if (err instanceof TypeError) {
          // Network-level failure reaching Next.js route handler -> fallback to direct API
          shouldFallback = true;
        } else {
          throw err;
        }
      }
      if (shouldFallback) {
        updated = await apiClient.patch<OrganizationData>("/organization", branding);
      } else {
        updated = updated!;
      }
    } catch (err) {
      throw err;
    }

    setOrg((prev) => ({
      ...prev,
      ...updated,
    }));
    if (typeof document !== "undefined") {
      document.title = updated.organization_name || "Patient Services Hub";
    }
    // Broadcast for immediate cross-component sync
    window.dispatchEvent(new CustomEvent("organization_updated"));
  };

  return (
    <OrganizationContext.Provider
      value={{
        organizationName: org.organization_name,
        organizationSubtitle: org.organization_subtitle || "",
        logoUrl: org.logo_url || null,
        reportingTimezone: org.reporting_timezone || "America/New_York",
        currentWorkDate: org.current_work_date || new Date().toISOString().split("T")[0],
        inactivityTimeoutMinutes: org.inactivity_timeout_minutes || 15,
        isLoading,
        refreshOrganization: fetchOrganization,
        updateOrganization,
      }}
    >
      {children}
    </OrganizationContext.Provider>
  );
}

export function useOrganization() {
  return useContext(OrganizationContext);
}
