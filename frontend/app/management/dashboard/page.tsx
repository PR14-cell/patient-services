"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { apiClient } from "@/lib/api";
import { useOrganization } from "@/features/organization/OrganizationContext";
import { useInteractionModal } from "@/components/interactions/InteractionModalContext";
import { DateRangePresets, DatePresetKey } from "@/components/ui/DateRangePresets";
import { OutcomeDrilldownModal, OutcomeFilterConfig } from "@/components/dashboard/OutcomeDrilldownModal";
import { formatDisplayDate, formatDisplayTime, formatCreditReason } from "@/lib/date";
import { showToast } from "@/lib/toast";
import {
  Users,
  Building2,
  Calendar,
  Search,
  Eye,
  X,
  RefreshCw,
  BarChart3,
  PhoneCall,
  UserCheck,
  CheckCircle2,
} from "lucide-react";

interface DailySummary {
  work_date: string;
  total_interactions: number;
  unique_patients_worked: number;
  patient_level_production_credits: number;
  non_creditable_additional_interactions: number;
  incoming_calls?: number;
  outgoing_calls?: number;
  appointments_booked?: number;
  appointments_confirmed?: number;
  cancellations?: number;
  rescheduled?: number;
  voicemails?: number;
  callbacks_logged?: number;
  others?: number;
  period_days?: number;
  target_value?: number;
  target_percentage?: number;
}

interface EmployeeItem {
  employee_id: string;
  employee_name: string;
  employee_code?: string;
  team_id?: string;
  team_name?: string;
  total_interactions: number;
  unique_patients_worked: number;
  production_credits: number;
  non_creditable_interactions: number;
  target_value?: number;
  target_percentage?: number;
}

interface ManagerData {
  work_date: string;
  summary: DailySummary;
  employee_breakdown: EmployeeItem[];
}

interface InteractionDetail {
  id: string;
  patient_id: string;
  patient_name?: string;
  work_date: string;
  interaction_timestamp: string;
  call_direction: string;
  call_source?: string | null;
  attempt_number: number;
  call_outcome: string;
  notes: string;
  is_production_credited: boolean;
  credit_value: string;
  credit_reason?: string;
}

function ManagementDashboardContent() {
  const { organizationName, currentWorkDate, isLoading: isOrgLoading } = useOrganization();
  const { openInteractionModal } = useInteractionModal();

  const [data, setData] = useState<ManagerData | null>(null);
  const [startDate, setStartDate] = useState<string>(currentWorkDate);
  const [endDate, setEndDate] = useState<string>(currentWorkDate);
  const [activePreset, setActivePreset] = useState<DatePresetKey>("today");
  const [searchTerm, setSearchTerm] = useState("");
  const [isLoading, setIsLoading] = useState(true);

  // Drilldown modal for employee activity & clickable outcome counters
  const [drilldownEmployee, setDrilldownEmployee] = useState<EmployeeItem | null>(null);
  const [drilldownInteractions, setDrilldownInteractions] = useState<InteractionDetail[]>([]);
  const [isDrilldownLoading, setIsDrilldownLoading] = useState(false);
  const [outcomeFilter, setOutcomeFilter] = useState<OutcomeFilterConfig | null>(null);

  // Inline production credit reassignment
  const [reassigningId, setReassigningId] = useState<string | null>(null);
  const [reassignTargetEmp, setReassignTargetEmp] = useState("");
  const [reassignReason, setReassignReason] = useState("");
  const metricsSeqRef = useRef(0);
  const appliedOrgDateRef = useRef(false);

  // Sync dates once the authoritative organization work date finishes loading (avoids UTC fallback mismatch)
  useEffect(() => {
    if (!isOrgLoading && currentWorkDate && !appliedOrgDateRef.current) {
      appliedOrgDateRef.current = true;
      setStartDate(currentWorkDate);
      setEndDate(currentWorkDate);
    }
  }, [isOrgLoading, currentWorkDate]);

  const loadManagementData = useCallback(async () => {
    if (!startDate) return;
    const seq = ++metricsSeqRef.current;
    setIsLoading(true);
    try {
      const params = new URLSearchParams();
      params.append("start_date", startDate);
      if (endDate) params.append("end_date", endDate);
      const res = await apiClient.get<ManagerData>(
        `/production/management/metrics?${params.toString()}`
      );
      if (seq !== metricsSeqRef.current) return;
      setData(res);
    } catch (err: any) {
      if (seq !== metricsSeqRef.current) return;
      showToast(err?.message || "Failed to load production metrics", "error");
    } finally {
      if (seq === metricsSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, [startDate, endDate]);

  const handleReassignCredit = async (interactionId: string) => {
    if (!reassignTargetEmp || reassignReason.trim().length < 5) {
      showToast("Select an employee and enter a reason (min 5 chars)", "error");
      return;
    }
    try {
      await apiClient.post("/production/correct", {
        interaction_id: interactionId,
        new_employee_id: reassignTargetEmp,
        reason: reassignReason.trim(),
      });
      showToast("Production credit reassigned", "success");
      setReassigningId(null);
      setReassignTargetEmp("");
      setReassignReason("");
      loadManagementData();
      if (drilldownEmployee) handleOpenDrilldown(drilldownEmployee);
    } catch (err: any) {
      showToast(err?.message || "Failed to reassign credit", "error");
    }
  };

  useEffect(() => {
    loadManagementData();

    // Auto-refresh on real-time operational events
    const handleRefresh = () => {
      loadManagementData();
    };

    window.addEventListener("interaction_logged", handleRefresh);
    window.addEventListener("patient_created", handleRefresh);
    return () => {
      window.removeEventListener("interaction_logged", handleRefresh);
      window.removeEventListener("patient_created", handleRefresh);
    };
  }, [loadManagementData]);

  const handleOpenDrilldown = async (emp: EmployeeItem) => {
    setDrilldownEmployee(emp);
    setIsDrilldownLoading(true);
    try {
      const params = new URLSearchParams();
      if (startDate) params.append("start_date", startDate);
      if (endDate) params.append("end_date", endDate);
      const res = await apiClient.get<InteractionDetail[]>(
        `/interactions/employee/${emp.employee_id}?${params.toString()}`
      );
      setDrilldownInteractions(res || []);
    } catch (err: any) {
      setDrilldownInteractions([]);
      showToast(err?.message || "Failed to load employee activity", "error");
    } finally {
      setIsDrilldownLoading(false);
    }
  };

  const summary = data?.summary;
  const employees = data?.employee_breakdown || [];

  const filteredEmployees = employees.filter((emp) => {
    const q = searchTerm.toLowerCase().trim();
    if (!q) return true;
    return (
      emp.employee_name.toLowerCase().includes(q) ||
      (emp.employee_code && emp.employee_code.toLowerCase().includes(q)) ||
      (emp.team_name && emp.team_name.toLowerCase().includes(q))
    );
  });

  return (
    <>
        <div className="space-y-5 max-w-7xl mx-auto">
          {/* Header Controls */}
          <div className="flex flex-col gap-3 bg-white p-4 rounded-md border border-slate-200 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-slate-700" />
                  <h1 className="text-base font-semibold tracking-tight text-slate-900">
                    Dashboard
                  </h1>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  {organizationName || "Patient Services Hub"} • Team activity and daily production
                </p>
              </div>

              {/* Date Range Picker & Refresh */}
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-50 rounded-md border border-slate-200 text-xs font-medium text-slate-700">
                  <Calendar className="w-3.5 h-3.5 text-slate-500" />
                  <span className="text-slate-500">From:</span>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => {
                      setStartDate(e.target.value);
                      setActivePreset("custom");
                    }}
                    className="bg-transparent border-none text-xs font-semibold text-slate-900 focus:outline-none cursor-pointer font-mono tabular-nums"
                  />
                  <span className="text-slate-400">–</span>
                  <span className="text-slate-500">To:</span>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => {
                      setEndDate(e.target.value);
                      setActivePreset("custom");
                    }}
                    className="bg-transparent border-none text-xs font-semibold text-slate-900 focus:outline-none cursor-pointer font-mono tabular-nums"
                  />
                </div>

                <button
                  onClick={loadManagementData}
                  disabled={isLoading}
                  className="p-1.5 border border-slate-200 hover:bg-slate-50 rounded-md text-slate-600 transition"
                  title="Refresh"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
                </button>
              </div>
            </div>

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

          {/* TEAM SUMMARY TILES (CLICKABLE) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <button
              type="button"
              onClick={() =>
                setOutcomeFilter({
                  label: "Total Interactions",
                  expectedCount: summary?.total_interactions ?? 0,
                })
              }
              className="text-left bg-white p-4 rounded-md border border-slate-200 shadow-xs hover:border-blue-300 hover:bg-blue-50/20 transition cursor-pointer"
            >
              <span className="text-xs font-medium text-slate-600">
                Total Interactions
              </span>
              <div className="mt-1 text-2xl font-bold tracking-tight text-slate-900 font-mono tabular-nums">
                {summary?.total_interactions ?? 0}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">All calls logged</p>
            </button>

            <button
              type="button"
              onClick={() =>
                setOutcomeFilter({
                  label: "Unique Patients",
                  uniquePatients: true,
                  expectedCount: summary?.unique_patients_worked ?? 0,
                })
              }
              className="text-left bg-white p-4 rounded-md border border-slate-200 shadow-xs hover:border-blue-300 hover:bg-blue-50/20 transition cursor-pointer"
            >
              <span className="text-xs font-medium text-slate-600">
                Unique Patients
              </span>
              <div className="mt-1 text-2xl font-bold tracking-tight text-slate-900 font-mono tabular-nums">
                {summary?.unique_patients_worked ?? 0}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">Patients reached</p>
            </button>

            <button
              type="button"
              onClick={() =>
                setOutcomeFilter({
                  label: "Total Production (Credited)",
                  credited: true,
                  expectedCount: summary?.patient_level_production_credits ?? 0,
                })
              }
              className="text-left bg-white p-4 rounded-md border border-slate-200 shadow-xs hover:border-blue-300 hover:bg-blue-50/20 transition cursor-pointer"
            >
              <span className="text-xs font-medium text-slate-600">
                Total Production
              </span>
              <div className="mt-1 text-2xl font-bold tracking-tight text-blue-600 font-mono tabular-nums">
                {summary?.patient_level_production_credits ?? 0}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">Credited interactions</p>
            </button>

            <button
              type="button"
              onClick={() =>
                setOutcomeFilter({
                  label: "Additional Touches",
                  credited: false,
                  expectedCount: summary?.non_creditable_additional_interactions ?? 0,
                })
              }
              className="text-left bg-white p-4 rounded-md border border-slate-200 shadow-xs hover:border-blue-300 hover:bg-blue-50/20 transition cursor-pointer"
            >
              <span className="text-xs font-medium text-slate-600">
                Additional Touches
              </span>
              <div className="mt-1 text-2xl font-bold tracking-tight text-slate-600 font-mono tabular-nums">
                {summary?.non_creditable_additional_interactions ?? 0}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">Same-day repeats (0.00 credit)</p>
            </button>
          </div>

          {/* OUTCOME BREAKDOWN STRIP (CLICKABLE) */}
          {summary && (
            <div className="bg-white px-4 py-3 rounded-md border border-slate-200 shadow-xs flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-slate-700 mr-1">Outcomes:</span>
              <button
                type="button"
                onClick={() => setOutcomeFilter({ label: "Incoming Calls", callDirection: "Incoming", expectedCount: summary.incoming_calls ?? 0 })}
                className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-slate-700 transition cursor-pointer"
              >
                In <strong className="font-mono tabular-nums text-slate-900">{summary.incoming_calls ?? 0}</strong>
              </button>
              <button
                type="button"
                onClick={() => setOutcomeFilter({ label: "Outgoing Calls", callDirection: "Outgoing", expectedCount: summary.outgoing_calls ?? 0 })}
                className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-slate-700 transition cursor-pointer"
              >
                Out <strong className="font-mono tabular-nums text-slate-900">{summary.outgoing_calls ?? 0}</strong>
              </button>
              <button
                type="button"
                onClick={() => setOutcomeFilter({ label: "Voicemail", outcome: "Voicemail", expectedCount: summary.voicemails ?? 0 })}
                className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-slate-700 transition cursor-pointer"
              >
                Voicemail <strong className="font-mono tabular-nums text-slate-900">{summary.voicemails ?? 0}</strong>
              </button>
              <button
                type="button"
                onClick={() => setOutcomeFilter({ label: "Confirmed", outcome: "Confirmed", expectedCount: summary.appointments_confirmed ?? 0 })}
                className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-slate-700 transition cursor-pointer"
              >
                Confirmed <strong className="font-mono tabular-nums text-slate-900">{summary.appointments_confirmed ?? 0}</strong>
              </button>
              <button
                type="button"
                onClick={() => setOutcomeFilter({ label: "Booked", outcome: "Appointment Booked", expectedCount: summary.appointments_booked ?? 0 })}
                className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-emerald-50 hover:border-emerald-300 text-slate-700 transition cursor-pointer"
              >
                Booked <strong className="font-mono tabular-nums text-emerald-700">{summary.appointments_booked ?? 0}</strong>
              </button>
              <button
                type="button"
                onClick={() => setOutcomeFilter({ label: "Rescheduled", outcome: "Rescheduled", expectedCount: summary.rescheduled ?? 0 })}
                className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-slate-700 transition cursor-pointer"
              >
                Rescheduled <strong className="font-mono tabular-nums text-blue-700">{summary.rescheduled ?? 0}</strong>
              </button>
              <button
                type="button"
                onClick={() => setOutcomeFilter({ label: "Cancelled", outcome: "Cancellation", expectedCount: summary.cancellations ?? 0 })}
                className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-red-50 hover:border-red-300 text-slate-700 transition cursor-pointer"
              >
                Cancelled <strong className="font-mono tabular-nums text-red-600">{summary.cancellations ?? 0}</strong>
              </button>
              <button
                type="button"
                onClick={() => setOutcomeFilter({ label: "Callback", outcome: "Call Back", expectedCount: summary.callbacks_logged ?? 0 })}
                className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-amber-50 hover:border-amber-300 text-slate-700 transition cursor-pointer"
              >
                Callback <strong className="font-mono tabular-nums text-amber-700">{summary.callbacks_logged ?? 0}</strong>
              </button>
              <button
                type="button"
                onClick={() => setOutcomeFilter({ label: "Others", outcome: "Others", expectedCount: summary.others ?? 0 })}
                className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-slate-700 transition cursor-pointer"
              >
                Others <strong className="font-mono tabular-nums text-slate-900">{summary.others ?? 0}</strong>
              </button>
            </div>
          )}

          {/* EMPLOYEE PRODUCTION TABLE */}
          <div className="bg-white rounded-md border border-slate-200 shadow-xs overflow-hidden">
            <div className="p-3.5 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-slate-700" />
                <h2 className="text-xs font-semibold text-slate-900">
                  Team Production
                </h2>
              </div>

              {/* Search Bar */}
              <div className="relative w-full sm:w-60">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Filter by employee or team..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-8 pr-3 py-1 bg-white border border-slate-300 rounded-md text-xs focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 font-medium text-[11px] border-b border-slate-200">
                    <th className="py-2.5 px-3">Employee</th>
                    <th className="py-2.5 px-3">Team</th>
                    <th className="py-2.5 px-3 text-right">Interactions</th>
                    <th className="py-2.5 px-3 text-right">Unique Patients</th>
                    <th className="py-2.5 px-3 text-right font-semibold text-slate-900">Credits Earned</th>
                    <th className="py-2.5 px-3 min-w-[160px]">Target Progress</th>
                    <th className="py-2.5 px-3 text-center">Activity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-800">
                  {filteredEmployees.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        No employee production records found for this period.
                      </td>
                    </tr>
                  ) : (
                    filteredEmployees.map((emp) => {
                      const rawTarget = emp.target_value ?? null;
                      const hasTarget = rawTarget !== null && rawTarget > 0;
                      const credits = emp.production_credits ?? 0;
                      const attainment = hasTarget ? Math.round((credits / rawTarget) * 100) : null;
                      const barWidth = attainment !== null ? Math.min(attainment, 100) : 0;
                      const barColor =
                        attainment !== null && attainment >= 100
                          ? "bg-emerald-500"
                          : attainment !== null && attainment >= 70
                          ? "bg-blue-600"
                          : "bg-amber-500";
                      const badgeColor =
                        attainment !== null && attainment >= 100
                          ? "text-emerald-700"
                          : attainment !== null && attainment >= 70
                          ? "text-blue-700"
                          : "text-amber-700";

                      return (
                        <tr key={emp.employee_id} className="hover:bg-slate-50 transition">
                          <td className="py-2.5 px-3 font-semibold text-slate-900">
                            {emp.employee_name}
                            {emp.employee_code && (
                              <span className="text-[10px] text-slate-400 font-mono ml-1.5">
                                ({emp.employee_code})
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-slate-500">{emp.team_name || "General"}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">{emp.total_interactions}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">{emp.unique_patients_worked}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-blue-600">
                            {credits}
                          </td>
                          <td className="py-2.5 px-3">
                            {hasTarget && attainment !== null ? (
                              <div className="space-y-1">
                                <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
                                  <span className="text-slate-600">
                                    {credits} / {rawTarget}
                                  </span>
                                  <span className={`font-semibold ${badgeColor}`}>{attainment}%</span>
                                </div>
                                <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                  <div
                                    className={`h-full rounded-full transition-all ${barColor}`}
                                    style={{ width: `${barWidth}%` }}
                                  />
                                </div>
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400">No target</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <button
                              onClick={() => handleOpenDrilldown(emp)}
                              className="px-2 py-1 border border-slate-200 hover:bg-slate-100 rounded text-[11px] font-medium text-slate-700 inline-flex items-center gap-1 transition"
                            >
                              <Eye className="w-3 h-3 text-slate-500" />
                              <span>View</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* DRILLDOWN ACTIVITY MODAL */}
        {drilldownEmployee && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
            <div className="w-full max-w-2xl bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden my-6">
              <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white border-b border-slate-800">
                <div>
                  <h3 className="text-xs font-semibold">
                    Employee Activity: {drilldownEmployee.employee_name}
                  </h3>
                  <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                    {formatDisplayDate(startDate)}{endDate && endDate !== startDate ? ` – ${formatDisplayDate(endDate)}` : ""} • {drilldownInteractions.length} interactions
                  </p>
                </div>
                <button
                  onClick={() => setDrilldownEmployee(null)}
                  className="w-7 h-7 rounded-md hover:bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 max-h-[460px] overflow-y-auto divide-y divide-slate-100">
                {isDrilldownLoading ? (
                  <div className="py-10 text-center text-slate-500 text-xs">
                    Loading interaction audit...
                  </div>
                ) : drilldownInteractions.length === 0 ? (
                  <div className="py-10 text-center text-slate-400 text-xs">
                    No recorded interactions for this employee in this period.
                  </div>
                ) : (
                  drilldownInteractions.map((item) => (
                    <div key={item.id} className="py-2.5 space-y-1">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className={`text-[10px] font-medium px-1.5 py-0.2 rounded border ${
                            item.is_production_credited
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-slate-100 text-slate-600 border-slate-200"
                          }`}>
                            Credit: {item.credit_value}
                          </span>
                          <span className="text-xs font-semibold text-slate-900">
                            {item.patient_name ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setDrilldownEmployee(null);
                                  openInteractionModal({
                                    patientId: item.patient_id,
                                    onSuccess: loadManagementData,
                                  });
                                }}
                                title="Open patient"
                                className="hover:text-blue-600 hover:underline cursor-pointer"
                              >
                                {item.patient_name}
                              </button>
                            ) : null}
                            {item.patient_name ? " • " : ""}
                            {item.call_direction === "Outgoing"
                              ? `Attempt #${item.attempt_number} • Outgoing`
                              : "Incoming"}
                            {item.call_source ? ` • ${item.call_source}` : ""}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                          {formatDisplayDate(item.work_date)} {formatDisplayTime(item.interaction_timestamp)}
                        </span>
                      </div>

                      <div className="text-xs font-medium text-blue-700">
                        Outcome: {item.call_outcome}
                      </div>

                      <p className="text-xs text-slate-600 italic bg-slate-50 p-2 rounded border border-slate-200">
                        &quot;{item.notes}&quot;
                      </p>

                      {!item.is_production_credited && item.credit_reason && (
                        <div className="text-[11px] text-amber-800 bg-amber-50 p-1.5 rounded border border-amber-200">
                          Non-Credit Reason: {formatCreditReason(item.credit_reason)}
                        </div>
                      )}

                      {item.is_production_credited && (
                        <div className="pt-1">
                          {reassigningId === item.id ? (
                            <div className="p-2 bg-slate-50 border border-slate-200 rounded space-y-1.5 text-[11px]">
                              <div className="flex flex-wrap gap-1.5">
                                <select
                                  value={reassignTargetEmp}
                                  onChange={(e) => setReassignTargetEmp(e.target.value)}
                                  className="px-2 py-1 border border-slate-300 rounded bg-white"
                                >
                                  <option value="">Select employee...</option>
                                  {employees
                                    .filter((e) => e.employee_id !== drilldownEmployee.employee_id)
                                    .map((e) => (
                                      <option key={e.employee_id} value={e.employee_id}>
                                        {e.employee_name}
                                      </option>
                                    ))}
                                </select>
                                <input
                                  type="text"
                                  placeholder="Reason (min 5 chars)"
                                  value={reassignReason}
                                  onChange={(e) => setReassignReason(e.target.value)}
                                  className="flex-1 min-w-[140px] px-2 py-1 border border-slate-300 rounded bg-white"
                                />
                              </div>
                              <div className="flex justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReassigningId(null);
                                    setReassignTargetEmp("");
                                    setReassignReason("");
                                  }}
                                  className="px-2 py-0.5 border border-slate-200 rounded text-slate-600 bg-white"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleReassignCredit(item.id)}
                                  className="px-2 py-0.5 rounded bg-blue-600 text-white font-medium"
                                >
                                  Confirm
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setReassigningId(item.id)}
                              className="text-[11px] font-medium text-blue-600 hover:underline"
                            >
                              Reassign credit
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              <div className="p-3 bg-slate-50 border-t border-slate-200 flex justify-end">
                <button
                  onClick={() => setDrilldownEmployee(null)}
                  className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-md shadow-xs"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}
        <OutcomeDrilldownModal
          filter={outcomeFilter}
          initialStartDate={startDate}
          initialEndDate={endDate}
          onClose={() => setOutcomeFilter(null)}
          onUpdated={loadManagementData}
        />
    </>
  );
}

export default function ManagementDashboardPage() {
  return (
    <ProtectedRoute requiredRole="manager">
      <AppShell>
        <ManagementDashboardContent />
      </AppShell>
    </ProtectedRoute>
  );
}
