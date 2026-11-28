"use client";

import React, { useState, useEffect } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { apiClient, resolveApiUrl } from "@/lib/api";
import { useOrganization } from "@/features/organization/OrganizationContext";
import {
  FileSpreadsheet,
  Download,
  CheckCircle2,
  FileCheck,
  AlertCircle,
} from "lucide-react";

interface Practice {
  id: string;
  name: string;
  practice_code: string;
}

interface Team {
  id: string;
  name: string;
}

export default function ReportsPage() {
  const { currentWorkDate } = useOrganization();
  const [startDate, setStartDate] = useState(currentWorkDate);
  const [endDate, setEndDate] = useState(currentWorkDate);
  const [selectedPracticeId, setSelectedPracticeId] = useState("");
  const [selectedTeamId, setSelectedTeamId] = useState("");
  const [practices, setPractices] = useState<Practice[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [isExportingInteractions, setIsExportingInteractions] = useState(false);
  const [isExportingProduction, setIsExportingProduction] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    if (currentWorkDate) {
      setStartDate(currentWorkDate);
      setEndDate(currentWorkDate);
    }
  }, [currentWorkDate]);

  useEffect(() => {
    apiClient.get<Practice[]>("/practices").then(setPractices).catch(() => {});
    apiClient.get<Team[]>("/teams").then(setTeams).catch(() => {});
  }, []);

  const handleDownload = async (type: "interactions" | "production") => {
    setExportError(null);
    if (type === "interactions") setIsExportingInteractions(true);
    else setIsExportingProduction(true);

    try {
      const params = new URLSearchParams();
      if (startDate) params.append("start_date", startDate);
      if (endDate) params.append("end_date", endDate);
      if (selectedPracticeId) params.append("practice_id", selectedPracticeId);
      if (selectedTeamId) params.append("team_id", selectedTeamId);

      const endpoint = type === "interactions"
        ? `/reports/export/interactions?${params.toString()}`
        : `/reports/export/daily-production?${params.toString()}`;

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
        ? `Patient_Interactions_Audit_${startDate}_to_${endDate}.xlsx`
        : `Daily_Production_Qualifying_${startDate}_to_${endDate}.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(downloadUrl);
    } catch (err: any) {
      setExportError(err?.message || "Failed to download Excel report.");
    } finally {
      if (type === "interactions") setIsExportingInteractions(false);
      else setIsExportingProduction(false);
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
                  Operations reports & Excel exports
                </h1>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Generate formatted server-side openpyxl spreadsheets for interaction audit trail or deduplicated production payroll.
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
            <h2 className="text-xs font-semibold text-slate-900">
              Report parameters & scope
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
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
                      {p.name} ({p.practice_code})
                    </option>
                  ))}
                </select>
              </div>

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
                  Full interaction history export
                </h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Complete operational audit log of every call attempt, voicemail, confirmation, callback, and rescheduled appointment. Contains all patient touches regardless of deduplication status.
                </p>

                <div className="mt-3 space-y-1.5 text-xs text-slate-600">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    <span>Includes outbound attempt sequencing & call sources</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    <span>Includes employee username, timestamps & detailed notes</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    <span>Indicates credit status (1.00 vs 0.00 with explanation)</span>
                  </div>
                </div>
              </div>

              <button
                onClick={() => handleDownload("interactions")}
                disabled={isExportingInteractions}
                className="w-full flex items-center justify-center gap-2 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-md text-xs font-medium shadow-xs transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isExportingInteractions ? "Generating..." : "Download interaction history (.xlsx)"}</span>
              </button>
            </div>

            {/* Card 2: Qualifying Daily Production */}
            <div className="bg-white rounded-md border border-slate-200 shadow-sm p-4 flex flex-col justify-between space-y-4 hover:border-slate-400 transition">
              <div>
                <div className="w-8 h-8 rounded-md bg-slate-100 text-slate-800 flex items-center justify-center mb-2.5 border border-slate-200">
                  <FileCheck className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Qualifying daily production export
                </h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Official deduplicated production ledger. Contains exclusively the qualifying records that earned 1.00 production credit under the business rule (1 credit per patient per work date).
                </p>

                <div className="mt-3 space-y-1.5 text-xs text-slate-600">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    <span>Deduplicated by organization_id + patient_id + work_date</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    <span>Formatted for operations management & incentive calculation</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    <span>Includes originating touch ID and employee code</span>
                  </div>
                </div>
              </div>

              <button
                onClick={() => handleDownload("production")}
                disabled={isExportingProduction}
                className="w-full flex items-center justify-center gap-2 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-md text-xs font-medium shadow-xs transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isExportingProduction ? "Generating..." : "Download qualifying production (.xlsx)"}</span>
              </button>
            </div>

          </div>
        </div>
      </AppShell>
    </ProtectedRoute>
  );
}
