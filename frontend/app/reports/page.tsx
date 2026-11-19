"use client";

import React, { useState, useEffect } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { apiClient, resolveApiUrl } from "@/lib/api";
import {
  FileSpreadsheet,
  Download,
  Calendar,
  Filter,
  CheckCircle2,
  FileCheck,
  Building2,
  Users,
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
  const today = new Date().toISOString().split("T")[0];
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [selectedPracticeId, setSelectedPracticeId] = useState("");
  const [selectedTeamId, setSelectedTeamId] = useState("");
  const [practices, setPractices] = useState<Practice[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [isExportingInteractions, setIsExportingInteractions] = useState(false);
  const [isExportingProduction, setIsExportingProduction] = useState(false);

  useEffect(() => {
    apiClient.get<Practice[]>("/practices").then(setPractices).catch(() => {});
    apiClient.get<Team[]>("/teams").then(setTeams).catch(() => {});
  }, []);

  const handleDownload = async (type: "interactions" | "production") => {
    if (type === "interactions") setIsExportingInteractions(true);
    else setIsExportingProduction(true);

    try {
      const params = new URLSearchParams();
      if (startDate) params.append("start_date", startDate);
      if (endDate) params.append("end_date", endDate);
      if (selectedPracticeId && type === "interactions") params.append("practice_id", selectedPracticeId);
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
      alert(err?.message || "Failed to download Excel report.");
    } finally {
      if (type === "interactions") setIsExportingInteractions(false);
      else setIsExportingProduction(false);
    }
  };

  return (
    <ProtectedRoute>
      <AppShell>
        <div className="space-y-6 max-w-7xl mx-auto">
          {/* Header */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
                <h1 className="text-xl font-bold tracking-tight text-slate-900">
                  Operations Reports & Excel Exports
                </h1>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Generate formatted server-side openpyxl spreadsheets for interaction audit trail or deduplicated production payroll.
              </p>
            </div>
          </div>

          {/* Export Filter Controls */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700">
              Report Parameters & Scope
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Start Work Date
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  End Work Date
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Practice / Facility
                </label>
                <select
                  value={selectedPracticeId}
                  onChange={(e) => setSelectedPracticeId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                >
                  <option value="">All Practices</option>
                  {practices.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.practice_code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Team
                </label>
                <select
                  value={selectedTeamId}
                  onChange={(e) => setSelectedTeamId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                >
                  <option value="">All Teams</option>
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
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            
            {/* Card 1: Full Interaction History */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 flex flex-col justify-between space-y-4 hover:border-blue-400 transition">
              <div>
                <div className="w-10 h-10 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center mb-3">
                  <FileSpreadsheet className="w-5 h-5" />
                </div>
                <h3 className="text-base font-bold text-slate-900">
                  Full Interaction History Export
                </h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Complete operational audit log of every call attempt, voicemail, confirmation, callback, and rescheduled appointment. Contains all patient touches regardless of deduplication status.
                </p>

                <div className="mt-4 space-y-1.5 text-[11px] text-slate-600">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" />
                    <span>Includes outbound attempt sequencing & call sources</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" />
                    <span>Includes employee username, timestamps & detailed notes</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" />
                    <span>Indicates credit status (1.00 vs 0.00 with explanation)</span>
                  </div>
                </div>
              </div>

              <button
                onClick={() => handleDownload("interactions")}
                disabled={isExportingInteractions}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-semibold shadow-xs transition"
              >
                <Download className="w-4 h-4" />
                <span>{isExportingInteractions ? "Generating..." : "Download Interaction History (.xlsx)"}</span>
              </button>
            </div>

            {/* Card 2: Qualifying Daily Production */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 flex flex-col justify-between space-y-4 hover:border-emerald-400 transition ring-1 ring-emerald-500/20 bg-gradient-to-br from-white to-emerald-50/20">
              <div>
                <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center mb-3">
                  <FileCheck className="w-5 h-5" />
                </div>
                <h3 className="text-base font-bold text-emerald-950">
                  Qualifying Daily Production Export
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Official deduplicated production ledger. Contains exclusively the qualifying records that earned 1.00 production credit under the business rule (1 credit per patient per work date).
                </p>

                <div className="mt-4 space-y-1.5 text-[11px] text-emerald-800">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Deduplicated by organization_id + patient_id + work_date</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Formatted for operations management & incentive calculation</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Includes originating touch ID and employee code</span>
                  </div>
                </div>
              </div>

              <button
                onClick={() => handleDownload("production")}
                disabled={isExportingProduction}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-semibold shadow-xs transition"
              >
                <Download className="w-4 h-4" />
                <span>{isExportingProduction ? "Generating..." : "Download Qualifying Production (.xlsx)"}</span>
              </button>
            </div>

          </div>
        </div>
      </AppShell>
    </ProtectedRoute>
  );
}
