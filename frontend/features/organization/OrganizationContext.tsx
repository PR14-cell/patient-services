"use client";

import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import { apiClient } from "@/lib/api";

export interface OrganizationData {
  id?: string;
  organization_name: string;
  organization_subtitle?: string;
  logo_url?: string | null;
  phone?: string | null;
  email?: string | null;
  reporting_timezone: string;
  current_work_date: string;
}

interface OrganizationContextType {
  organizationName: string;
  organizationSubtitle: string;
  logoUrl: string | null;
  reportingTimezone: string;
  currentWorkDate: string;
  isLoading: boolean;
  refreshOrganization: () => Promise<void>;
  updateOrganization: (branding: {
    organization_name?: string;
    organization_subtitle?: string;
    logo_url?: string | null;
  }) => Promise<void>;
}

const defaultOrganization: OrganizationData = {
  organization_name: "Patient Services Hub",
  organization_subtitle: "",
  logo_url: null,
  reporting_timezone: "America/New_York",
  current_work_date: new Date().toISOString().split("T")[0],
};

const OrganizationContext = createContext<OrganizationContextType>({
  organizationName: defaultOrganization.organization_name,
  organizationSubtitle: defaultOrganization.organization_subtitle || "",
  logoUrl: null,
  reportingTimezone: defaultOrganization.reporting_timezone,
  currentWorkDate: defaultOrganization.current_work_date,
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
      setOrg({
        ...data,
        organization_name: data.organization_name || "Patient Services Hub",
        organization_subtitle: data.organization_subtitle || "",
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
      const res = await fetch("/api/admin/organization", {
        method: "PATCH",
        headers: reqHeaders,
        credentials: "include",
        body: JSON.stringify(branding),
      });
      if (!res.ok) {
        // Fall back directly to backend API
        updated = await apiClient.patch<OrganizationData>("/organization", branding);
      } else {
        updated = await res.json();
      }
    } catch {
      // Fall back directly to backend API
      updated = await apiClient.patch<OrganizationData>("/organization", branding);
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
