"use client";

import React, { useState, useEffect, useCallback } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { apiClient, apiFetchBlob } from "@/lib/api";
import { formatDisplayDate } from "@/lib/date";
import { showToast } from "@/lib/toast";
import { useAuth } from "@/features/auth/AuthContext";
import { useOrganization } from "@/features/organization/OrganizationContext";
import { DateRangePresets, DatePresetKey } from "@/components/ui/DateRangePresets";
import {
  FileSpreadsheet,
  Download,
  FileCheck,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Table2,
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

interface PreviewRow {
  work_date: string;
  time: string;
  record_code?: string | null;
  patient_name: string;
  account_number?: string | null;
  insurance_name?: string | null;
  employee_name: string;
  direction: string;
  attempt_number?: number | null;
  outcome: string;
  credit: string;
}

interface ReportPreview {
  report_type: "interactions" | "production";
  total_rows: number;
  unique_patients: number;
  credited_rows: number;
  preview_rows: PreviewRow[];
}

export default function ReportsPage() {
  const { user, hasPermission } = useAuth();
  const canExportAll = hasPermission("reports:export");
  const { currentWorkDate } = useOrganization();
  const [startDate, setStartDate] = useState(currentWorkDate);
  const [endDate, setEndDate] = useState(currentWorkDate);
  const [activePreset, setActivePreset] = useState<DatePresetKey>("today");
  const [selectedPracticeId, setSelectedPracticeId] = useState("");
  const [selectedTeamId, setSelectedTeamId] = useState("");
  const [selectedAttempt, setSelectedAttempt] = useState("");
  const [practices, setPractices] = useState<Practice[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [exportingKey, setExportingKey] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  // Pre-export live match summary & collapsible first-10-rows preview
  const [previewType, setPreviewType] = useState<"interactions" | "production">("interactions");
  const [previewData, setPreviewData] = useState<ReportPreview | null>(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [showPreviewTable, setShowPreviewTable] = useState(false);

  useEffect(() => {
    if (currentWorkDate) {
      setStartDate(currentWorkDate);
      setEndDate(currentWorkDate);
    }
  }, [currentWorkDate]);

  useEffect(() => {
    if (!user) return;
    apiClient.get<Practice[]>("/practices?include_inactive=true").then(setPractices).catch((err: any) => {
      showToast(err?.message || "Failed to load practices", "error");
    });
    if (canExportAll) {
      apiClient.get<Team[]>("/teams?include_inactive=true").then(setTeams).catch((err: any) => {
        showToast(err?.message || "Failed to load teams", "error");
      });
    }
  }, [user, canExportAll]);

  const loadPreview = useCallback(async () => {
    if (!user || !startDate) return;
    setIsLoadingPreview(true);
    try {
      const params = new URLSearchParams({ report_type: previewType });
      if (startDate) params.append("start_date", startDate);
      if (endDate) params.append("end_date", endDate);
      if (selectedPracticeId) params.append("practice_id", selectedPracticeId);
      if (selectedTeamId) params.append("team_id", selectedTeamId);
      if (selectedAttempt) params.append("attempt_number", selectedAttempt);
      const data = await apiClient.get<ReportPreview>(`/reports/preview?${params.toString()}`);
      setPreviewData(data);
    } catch {
      setPreviewData(null);
    } finally {
      setIsLoadingPreview(false);
    }
  }, [user, previewType, startDate, endDate, selectedPracticeId, selectedTeamId, selectedAttempt]);

  useEffect(() => {
    const t = setTimeout(loadPreview, 200);
    return () => clearTimeout(t);
  }, [loadPreview]);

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
      const { blob } = await apiFetchBlob(endpoint);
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
                Preview and export interaction history and production summaries.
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
                activePreset={activePreset}
                onChange={(s, e, key) => {
                  setStartDate(s);
                  setEndDate(e);
                  setActivePreset(key);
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
                  onChange={(e) => {
                    setStartDate(e.target.value);
                    setActivePreset("custom");
                  }}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs font-medium text-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900 font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  End work date
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => {
                    setEndDate(e.target.value);
                    setActivePreset("custom");
                  }}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs font-medium text-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900 font-mono"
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

          {/* LIVE PRE-EXPORT MATCH SUMMARY & COLLAPSIBLE PREVIEW */}
          <div className="bg-white rounded-md border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <div className="inline-flex items-center bg-white border border-slate-200 rounded-md p-0.5 text-[11px] font-medium">
                  <button
                    type="button"
                    onClick={() => setPreviewType("interactions")}
                    className={`px-2 py-0.5 rounded-sm cursor-pointer ${
                      previewType === "interactions"
                        ? "bg-slate-900 text-white"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Interaction History
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewType("production")}
                    className={`px-2 py-0.5 rounded-sm cursor-pointer ${
                      previewType === "production"
                        ? "bg-slate-900 text-white"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Daily Production
                  </button>
                </div>
                <div className="text-slate-600 font-mono tabular-nums text-[11px]">
                  {isLoadingPreview ? (
                    "Calculating matches..."
                  ) : previewData ? (
                    <>
                      Matching rows: <strong className="text-slate-900">{previewData.total_rows}</strong>
                      {" • "}Unique patients: <strong className="text-slate-900">{previewData.unique_patients}</strong>
                      {" • "}Credited: <strong className="text-blue-700">{previewData.credited_rows}</strong>
                    </>
                  ) : (
                    "Preview unavailable"
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPreviewTable((prev) => !prev)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700 cursor-pointer"
              >
                <Table2 className="w-3.5 h-3.5" />
                <span>{showPreviewTable ? "Hide preview" : "Preview first 10 rows"}</span>
                {showPreviewTable ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            </div>

            {showPreviewTable && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px] border-collapse">
                  <thead>
                    <tr className="bg-slate-50/70 text-slate-500 border-b border-slate-200 font-medium">
                      <th className="py-1.5 px-2.5 whitespace-nowrap">Date / Time</th>
                      <th className="py-1.5 px-2.5 whitespace-nowrap">Record ID</th>
                      <th className="py-1.5 px-2.5">Patient</th>
                      <th className="py-1.5 px-2.5 whitespace-nowrap">Account #</th>
                      <th className="py-1.5 px-2.5">Insurance</th>
                      <th className="py-1.5 px-2.5">Employee</th>
                      <th className="py-1.5 px-2.5 whitespace-nowrap">Dir / Att</th>
                      <th className="py-1.5 px-2.5">Outcome</th>
                      <th className="py-1.5 px-2.5 text-right whitespace-nowrap">Credit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {!previewData || previewData.preview_rows.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-6 text-center text-slate-400">
                          No matching rows for the selected filters.
                        </td>
                      </tr>
                    ) : (
                      previewData.preview_rows.map((r, i) => (
                        <tr key={i} className="hover:bg-slate-50/70">
                          <td className="py-1.5 px-2.5 font-mono tabular-nums whitespace-nowrap">
                            {formatDisplayDate(r.work_date)} <span className="text-slate-400">{r.time}</span>
                          </td>
                          <td className="py-1.5 px-2.5 font-mono text-blue-700 whitespace-nowrap">
                            {r.record_code || "—"}
                          </td>
                          <td className="py-1.5 px-2.5 font-medium text-slate-900">{r.patient_name}</td>
                          <td className="py-1.5 px-2.5 font-mono whitespace-nowrap">{r.account_number || "—"}</td>
                          <td className="py-1.5 px-2.5 truncate max-w-[120px]">{r.insurance_name || "—"}</td>
                          <td className="py-1.5 px-2.5 whitespace-nowrap">{r.employee_name}</td>
                          <td className="py-1.5 px-2.5 whitespace-nowrap">
                            {r.direction}{r.attempt_number ? ` #${r.attempt_number}` : ""}
                          </td>
                          <td className="py-1.5 px-2.5">{r.outcome}</td>
                          <td className="py-1.5 px-2.5 text-right font-mono tabular-nums font-semibold">
                            {r.credit}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* DUAL EXCEL EXPORT CARDS */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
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
