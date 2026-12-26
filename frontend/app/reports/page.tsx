"use client";

import React, { useState, useEffect } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { apiClient, resolveApiUrl } from "@/lib/api";
import { useAuth } from "@/features/auth/AuthContext";
import { useOrganization } from "@/features/organization/OrganizationContext";
import { DateRangePresets } from "@/components/ui/DateRangePresets";
import {
  FileSpreadsheet,
  Download,
  FileCheck,
  AlertCircle,
} from "lucide-react";

interface Practice {
  id: string;
  name: string;
  practice_code: string;
  is_active?: boolean;
}

interface Team {
  id: string;
  name: string;
}

export default function ReportsPage() {
  const { hasPermission } = useAuth();
  const canExportAll = hasPermission("reports:export");
  const { currentWorkDate } = useOrganization();
  const [startDate, setStartDate] = useState(currentWorkDate);
  const [endDate, setEndDate] = useState(currentWorkDate);
  const [selectedPracticeId, setSelectedPracticeId] = useState("");
  const [selectedTeamId, setSelectedTeamId] = useState("");
  const [selectedAttempt, setSelectedAttempt] = useState("");
  const [practices, setPractices] = useState<Practice[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [exportingKey, setExportingKey] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    if (currentWorkDate) {
      setStartDate(currentWorkDate);
      setEndDate(currentWorkDate);
    }
  }, [currentWorkDate]);

  useEffect(() => {
    // Include inactive practices so historical records remain filterable
    apiClient.get<Practice[]>("/practices?include_inactive=true").then(setPractices).catch(() => {});
    if (canExportAll) {
      apiClient.get<Team[]>("/teams?include_inactive=true").then(setTeams).catch(() => {});
    }
  }, [canExportAll]);

  const handleDownload = async (type: "interactions" | "production", format: "xlsx" | "csv" = "xlsx") => {
    const key = `${type}_${format}`;
    setExportError(null);
    setExportingKey(key);

    try {
      const params = new URLSearchParams();
      if (startDate) params.append("start_date", startDate);
      if (endDate) params.append("end_date", endDate);
      if (selectedPracticeId) params.append("practice_id", selectedPracticeId);
      if (selectedTeamId) params.append("team_id", selectedTeamId);
      if (selectedAttempt) params.append("attempt_number", selectedAttempt);

      const base = type === "interactions"
        ? "/reports/export/interactions"
        : "/reports/export/daily-production";
      const endpoint = `${base}${format === "csv" ? "/csv" : ""}?${params.toString()}`;

      const fullUrl = resolveApiUrl(endpoint);

      // Trigger browser download via authenticated fetch to preserve cookies
      const res = await fetch(fullUrl, {
        method: "GET",
        credentials: "include",
      });

      if (!res.ok) {
        throw new Error(`Export failed with HTTP ${res.status}`);
      }

      const blob = await res.blob();
      const downloadUrl = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = downloadUrl;
      link.download = type === "interactions"
        ? `Patient_Interactions_Audit_${startDate}_to_${endDate}.${format}`
        : `Daily_Production_Qualifying_${startDate}_to_${endDate}.${format}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(downloadUrl);
    } catch (err: any) {
      setExportError(err?.message || `Failed to download ${format.toUpperCase()} report.`);
    } finally {
      setExportingKey(null);
    }
  };

  return (
    <ProtectedRoute>
      <AppShell>
        <div className="space-y-4 max-w-7xl mx-auto">
          {/* Header */}
          <div className="bg-white p-4 rounded-md border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-slate-700" />
                <h1 className="text-base font-semibold tracking-tight text-slate-900">
                  Reports
                </h1>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Export interaction history and production summaries.
              </p>
            </div>
          </div>

          {/* Export Filter Controls */}
          {exportError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{exportError}</span>
            </div>
          )}
          <div className="bg-white p-4 rounded-md border border-slate-200 shadow-sm space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-slate-900">
                Export Filters
              </h2>
              <DateRangePresets
                baseDate={currentWorkDate}
                startDate={startDate}
                endDate={endDate}
                onChange={(s, e) => {
                  setStartDate(s);
                  setEndDate(e);
                }}
              />
            </div>

            <div className={`grid grid-cols-1 sm:grid-cols-2 ${canExportAll ? "lg:grid-cols-5" : "lg:grid-cols-4"} gap-3`}>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Start work date
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs font-medium text-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  End work date
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs font-medium text-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Practice / facility
                </label>
                <select
                  value={selectedPracticeId}
                  onChange={(e) => setSelectedPracticeId(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs font-medium text-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900 bg-white"
                >
                  <option value="">All practices</option>
                  {practices.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.practice_code}){p.is_active === false ? " [Inactive]" : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Call attempt
                </label>
                <select
                  value={selectedAttempt}
                  onChange={(e) => setSelectedAttempt(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs font-medium text-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900 bg-white"
                >
                  <option value="">All attempts</option>
                  <option value="1">Attempt #1</option>
                  <option value="2">Attempt #2</option>
                  <option value="3">Attempt #3</option>
                  <option value="4">Attempt #4</option>
                  <option value="5">Attempt #5</option>
                </select>
              </div>

              {canExportAll && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Team
                  </label>
                  <select
                    value={selectedTeamId}
                    onChange={(e) => setSelectedTeamId(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs font-medium text-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900 bg-white"
                  >
                    <option value="">All teams</option>
                    {teams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>

          {/* DUAL EXCEL EXPORT CARDS */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            
            {/* Card 1: Full Interaction History */}
            <div className="bg-white rounded-md border border-slate-200 shadow-sm p-4 flex flex-col justify-between space-y-4 hover:border-slate-400 transition">
              <div>
                <div className="w-8 h-8 rounded-md bg-slate-100 text-slate-800 flex items-center justify-center mb-2.5 border border-slate-200">
                  <FileSpreadsheet className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Interaction History
                </h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  All calls, voicemails, confirmations, and callbacks logged in the selected date range.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  onClick={() => handleDownload("interactions", "xlsx")}
                  disabled={exportingKey !== null}
                  className="flex-1 flex items-center justify-center gap-2 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-md text-xs font-medium shadow-xs transition cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{exportingKey === "interactions_xlsx" ? "Generating..." : "Download (.xlsx)"}</span>
                </button>
                <button
                  onClick={() => handleDownload("interactions", "csv")}
                  disabled={exportingKey !== null}
                  className="sm:w-32 flex items-center justify-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-50 border border-slate-300 disabled:opacity-50 text-slate-800 rounded-md text-xs font-medium shadow-xs transition cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{exportingKey === "interactions_csv" ? "Exporting..." : "Export CSV"}</span>
                </button>
              </div>
            </div>

            {/* Card 2: Qualifying Daily Production */}
            <div className="bg-white rounded-md border border-slate-200 shadow-sm p-4 flex flex-col justify-between space-y-4 hover:border-slate-400 transition">
              <div>
                <div className="w-8 h-8 rounded-md bg-slate-100 text-slate-800 flex items-center justify-center mb-2.5 border border-slate-200">
                  <FileCheck className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Daily Production
                </h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Qualifying interactions that earned 1.00 daily credit (one per patient per day).
                </p>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  onClick={() => handleDownload("production", "xlsx")}
                  disabled={exportingKey !== null}
                  className="flex-1 flex items-center justify-center gap-2 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-md text-xs font-medium shadow-xs transition cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{exportingKey === "production_xlsx" ? "Generating..." : "Download (.xlsx)"}</span>
                </button>
                <button
                  onClick={() => handleDownload("production", "csv")}
                  disabled={exportingKey !== null}
                  className="sm:w-32 flex items-center justify-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-50 border border-slate-300 disabled:opacity-50 text-slate-800 rounded-md text-xs font-medium shadow-xs transition cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{exportingKey === "production_csv" ? "Exporting..." : "Export CSV"}</span>
                </button>
              </div>
            </div>

          </div>
        </div>
      </AppShell>
    </ProtectedRoute>
  );
}
