"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { apiClient } from "@/lib/api";
import { useAuth } from "@/features/auth/AuthContext";
import { useOrganization } from "@/features/organization/OrganizationContext";
import { useInteractionModal } from "@/components/interactions/InteractionModalContext";
import { formatDisplayDate } from "@/lib/date";
import { DateRangePresets, DatePresetKey } from "@/components/ui/DateRangePresets";
import { OutcomeDrilldownModal, OutcomeFilterConfig } from "@/components/dashboard/OutcomeDrilldownModal";
import {
  PhoneCall,
  Users,
  Award,
  AlertTriangle,
  Target,
  Clock,
  CheckCircle2,
  Calendar,
  ArrowRight,
  RefreshCw,
  PhoneIncoming,
  PhoneOutgoing,
} from "lucide-react";

interface EmployeeMetrics {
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
  target_value?: number;
  target_percentage?: number;
}

interface FollowUpTask {
  id: string;
  patient_id: string;
  patient_name?: string;
  patient_phone?: string;
  patient_account_masked?: string;
  follow_up_type: string;
  priority: string;
  due_date: string;
  due_time?: string;
  notes?: string;
  last_outcome?: string;
  current_attempt_number?: number;
}

interface FollowUpQueue {
  overdue: FollowUpTask[];
  due_today: FollowUpTask[];
  upcoming: FollowUpTask[];
  total_count: number;
}

interface InteractionItem {
  id: string;
  patient_id: string;
  patient_record_code?: string | null;
  patient_name?: string;
  work_date: string;
  interaction_timestamp: string;
  call_direction: string;
  call_source?: string;
  attempt_number: number;
  call_outcome: string;
  notes: string;
  is_production_credited: boolean;
  credit_value: string;
  credit_reason?: string;
}

function EmployeeDashboardContent() {
  const { user } = useAuth();
  const { organizationName, currentWorkDate, isLoading: isOrgLoading } = useOrganization();
  const { openInteractionModal } = useInteractionModal();

  const [metrics, setMetrics] = useState<EmployeeMetrics | null>(null);
  const [queue, setQueue] = useState<FollowUpQueue | null>(null);
  const [recentInteractions, setRecentInteractions] = useState<InteractionItem[]>([]);
  const [startDate, setStartDate] = useState<string>(currentWorkDate || "");
  const [endDate, setEndDate] = useState<string>(currentWorkDate || "");
  const [activePreset, setActivePreset] = useState<DatePresetKey>("today");
  const [activeQueueTab, setActiveQueueTab] = useState<"due_today" | "overdue" | "upcoming">("due_today");
  const [outcomeFilter, setOutcomeFilter] = useState<OutcomeFilterConfig | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);
  const appliedOrgDateRef = useRef(false);

  useEffect(() => {
    if (!isOrgLoading && currentWorkDate && !appliedOrgDateRef.current) {
      appliedOrgDateRef.current = true;
      setStartDate(currentWorkDate);
      setEndDate(currentWorkDate);
    }
  }, [isOrgLoading, currentWorkDate]);

  const loadDashboardData = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setIsLoading(true);
    setLoadError(null);
    try {
      const dateParams = new URLSearchParams();
      if (startDate) dateParams.append("start_date", startDate);
      if (endDate) dateParams.append("end_date", endDate);
      const queryStr = dateParams.toString() ? `?${dateParams.toString()}` : "";

      const [metricsData, queueData, historyData] = await Promise.all([
        apiClient.get<EmployeeMetrics>(`/production/employee/today${queryStr}`),
        apiClient.get<FollowUpQueue>("/follow-ups/queue"),
        apiClient.get<InteractionItem[]>(`/interactions/today${queryStr}`),
      ]);
      if (seq !== requestSeqRef.current) return;
      setMetrics(metricsData);
      setQueue(queueData);
      setRecentInteractions(historyData || []);
    } catch (err: any) {
      if (seq !== requestSeqRef.current) return;
      setLoadError(err?.message || "Failed to load workspace metrics.");
    } finally {
      if (seq === requestSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, [startDate, endDate]);

  useEffect(() => {
    loadDashboardData();

    // Auto-refresh when operations events trigger
    const handleRefresh = () => {
      loadDashboardData();
    };

    window.addEventListener("interaction_logged", handleRefresh);
    window.addEventListener("patient_created", handleRefresh);
    return () => {
      window.removeEventListener("interaction_logged", handleRefresh);
      window.removeEventListener("patient_created", handleRefresh);
    };
  }, [loadDashboardData]);

  const handleWorkTask = (task: FollowUpTask) => {
    openInteractionModal({
      patientId: task.patient_id,
      followUpId: task.id,
      onSuccess: loadDashboardData,
    });
  };

  const rawTarget = metrics?.target_value ?? null;
  const hasTarget = rawTarget !== null && rawTarget > 0;
  const creditsEarned = metrics?.patient_level_production_credits || 0;
  const attainmentPercent = hasTarget
    ? Math.min(Math.round((creditsEarned / rawTarget) * 100), 100)
    : 0;

  return (
        <div className="space-y-5 max-w-7xl mx-auto">
          {/* Top Banner: Greeting & Date Range */}
          <div className="flex flex-col gap-3 bg-white p-4 rounded-md border border-slate-200 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h1 className="text-base font-semibold tracking-tight text-slate-900">
                  Welcome, {user?.full_name}
                </h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  {organizationName || "Patient Services Hub"} • <span className="font-mono tabular-nums">{formatDisplayDate(currentWorkDate)}</span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-50 rounded-md border border-slate-200 text-xs text-slate-700">
                  <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span className="text-slate-500">From:</span>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => {
                      setStartDate(e.target.value);
                      setActivePreset("custom");
                    }}
                    className="bg-transparent text-xs font-medium text-slate-900 focus:outline-none font-mono tabular-nums cursor-pointer"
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
                    className="bg-transparent text-xs font-medium text-slate-900 focus:outline-none font-mono tabular-nums cursor-pointer"
                  />
                </div>

                <button
                  onClick={loadDashboardData}
                  disabled={isLoading}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md hover:bg-slate-50 transition"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
                  <span>Refresh</span>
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

          {/* DISAGGREGATED METRICS GRID */}
          {loadError && (
            <div className="p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md flex items-center justify-between">
              <span>{loadError}</span>
              <button onClick={loadDashboardData} className="font-semibold underline ml-3">
                Retry
              </button>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {/* Total Interactions */}
            <button
              type="button"
              onClick={() =>
                setOutcomeFilter({
                  label: "Total Interactions",
                  expectedCount: metrics?.total_interactions ?? 0,
                })
              }
              className="text-left bg-white p-4 rounded-md border border-slate-200 shadow-xs hover:border-blue-300 hover:bg-blue-50/20 transition cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-600">
                  Total Interactions
                </span>
                <div className="w-7 h-7 rounded-md bg-blue-50 text-blue-600 flex items-center justify-center">
                  <PhoneCall className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="mt-1 text-2xl font-bold tracking-tight text-slate-900 font-mono tabular-nums">
                {metrics?.total_interactions ?? 0}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Calls logged in period
              </p>
            </button>

            {/* Unique Patients Worked */}
            <button
              type="button"
              onClick={() =>
                setOutcomeFilter({
                  label: "Unique Patients",
                  uniquePatients: true,
                  expectedCount: metrics?.unique_patients_worked ?? 0,
                })
              }
              className="text-left bg-white p-4 rounded-md border border-slate-200 shadow-xs hover:border-blue-300 hover:bg-blue-50/20 transition cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-600">
                  Unique Patients
                </span>
                <div className="w-7 h-7 rounded-md bg-slate-100 text-slate-600 flex items-center justify-center">
                  <Users className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="mt-1 text-2xl font-bold tracking-tight text-slate-900 font-mono tabular-nums">
                {metrics?.unique_patients_worked ?? 0}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Patients reached
              </p>
            </button>

            {/* Total Production */}
            <button
              type="button"
              onClick={() =>
                setOutcomeFilter({
                  label: "Total Production (Credited)",
                  credited: true,
                  expectedCount: metrics?.patient_level_production_credits ?? 0,
                })
              }
              className="text-left bg-white p-4 rounded-md border border-slate-200 shadow-xs hover:border-blue-300 hover:bg-blue-50/20 transition cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-600">
                  Total Production
                </span>
                <div className="w-7 h-7 rounded-md bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <Award className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="mt-1 text-2xl font-bold tracking-tight text-blue-600 font-mono tabular-nums">
                {metrics?.patient_level_production_credits ?? 0}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Credited interactions
              </p>
            </button>

            {/* Non-Creditable Additional Touches */}
            <button
              type="button"
              onClick={() =>
                setOutcomeFilter({
                  label: "Additional Touches",
                  credited: false,
                  expectedCount: metrics?.non_creditable_additional_interactions ?? 0,
                })
              }
              className="text-left bg-white p-4 rounded-md border border-slate-200 shadow-xs hover:border-blue-300 hover:bg-blue-50/20 transition cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-600">
                  Additional Touches
                </span>
                <div className="w-7 h-7 rounded-md bg-slate-100 text-slate-600 flex items-center justify-center">
                  <AlertTriangle className="w-3.5 h-3.5 text-slate-500" />
                </div>
              </div>
              <div className="mt-1 text-2xl font-bold tracking-tight text-slate-600 font-mono tabular-nums">
                {metrics?.non_creditable_additional_interactions ?? 0}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Same-day repeat touches
              </p>
            </button>
          </div>

          {/* TARGET ATTAINMENT BAR */}
          <div className="bg-white p-4 rounded-md border border-slate-200 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-2">
              <div className="flex items-center gap-2">
                <Target className="w-3.5 h-3.5 text-blue-600" />
                <span className="text-xs font-semibold text-slate-800">
                  Daily Goal
                </span>
              </div>
              <div className="text-xs font-medium text-slate-700 font-mono tabular-nums">
                {hasTarget ? (
                  <>
                    <span className="text-blue-600 font-bold">{creditsEarned}</span> / {rawTarget} credits ({attainmentPercent}%)
                  </>
                ) : (
                  <span className="text-slate-500">
                    <span className="text-blue-600 font-bold">{creditsEarned}</span> credits • No target set
                  </span>
                )}
              </div>
            </div>
            <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden border border-slate-200">
              <div
                className="bg-blue-600 h-full rounded-full transition-all duration-500"
                style={{ width: `${attainmentPercent}%` }}
              />
            </div>
          </div>

          {/* OUTCOME BREAKDOWN STRIP (CLICKABLE) */}
          {metrics && (
            <div className="bg-white px-4 py-3 rounded-md border border-slate-200 shadow-xs flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-slate-700 mr-1">Outcomes:</span>
              <button
                type="button"
                onClick={() => setOutcomeFilter({ label: "Incoming Calls", callDirection: "Incoming", expectedCount: metrics.incoming_calls ?? 0 })}
                className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-slate-700 transition cursor-pointer"
              >
                In <strong className="font-mono tabular-nums text-slate-900">{metrics.incoming_calls ?? 0}</strong>
              </button>
              <button
                type="button"
                onClick={() => setOutcomeFilter({ label: "Outgoing Calls", callDirection: "Outgoing", expectedCount: metrics.outgoing_calls ?? 0 })}
                className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-slate-700 transition cursor-pointer"
              >
                Out <strong className="font-mono tabular-nums text-slate-900">{metrics.outgoing_calls ?? 0}</strong>
              </button>
              <button
                type="button"
                onClick={() => setOutcomeFilter({ label: "Voicemail", outcome: "Voicemail", expectedCount: metrics.voicemails ?? 0 })}
                className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-slate-700 transition cursor-pointer"
              >
                Voicemail <strong className="font-mono tabular-nums text-slate-900">{metrics.voicemails ?? 0}</strong>
              </button>
              <button
                type="button"
                onClick={() => setOutcomeFilter({ label: "Confirmed", outcome: "Confirmed", expectedCount: metrics.appointments_confirmed ?? 0 })}
                className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-slate-700 transition cursor-pointer"
              >
                Confirmed <strong className="font-mono tabular-nums text-slate-900">{metrics.appointments_confirmed ?? 0}</strong>
              </button>
              <button
                type="button"
                onClick={() => setOutcomeFilter({ label: "Booked", outcome: "Appointment Booked", expectedCount: metrics.appointments_booked ?? 0 })}
                className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-emerald-50 hover:border-emerald-300 text-slate-700 transition cursor-pointer"
              >
                Booked <strong className="font-mono tabular-nums text-emerald-700">{metrics.appointments_booked ?? 0}</strong>
              </button>
              <button
                type="button"
                onClick={() => setOutcomeFilter({ label: "Rescheduled", outcome: "Rescheduled", expectedCount: metrics.rescheduled ?? 0 })}
                className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-slate-700 transition cursor-pointer"
              >
                Rescheduled <strong className="font-mono tabular-nums text-blue-700">{metrics.rescheduled ?? 0}</strong>
              </button>
              <button
                type="button"
                onClick={() => setOutcomeFilter({ label: "Cancelled", outcome: "Cancellation", expectedCount: metrics.cancellations ?? 0 })}
                className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-red-50 hover:border-red-300 text-slate-700 transition cursor-pointer"
              >
                Cancelled <strong className="font-mono tabular-nums text-red-600">{metrics.cancellations ?? 0}</strong>
              </button>
              <button
                type="button"
                onClick={() => setOutcomeFilter({ label: "Callback", outcome: "Call Back", expectedCount: metrics.callbacks_logged ?? 0 })}
                className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-amber-50 hover:border-amber-300 text-slate-700 transition cursor-pointer"
              >
                Callback <strong className="font-mono tabular-nums text-amber-700">{metrics.callbacks_logged ?? 0}</strong>
              </button>
              <button
                type="button"
                onClick={() => setOutcomeFilter({ label: "Others", outcome: "Others", expectedCount: metrics.others ?? 0 })}
                className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-slate-700 transition cursor-pointer"
              >
                Others <strong className="font-mono tabular-nums text-slate-900">{metrics.others ?? 0}</strong>
              </button>
            </div>
          )}

          {/* TWO COLUMN SECTION: PRIORITIZED FOLLOW-UP QUEUE & TODAY'S ACTIVITY */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            
            {/* LEFT: PRIORITIZED WORK QUEUE */}
            <div className="bg-white rounded-md border border-slate-200 shadow-xs overflow-hidden flex flex-col">
              <div className="p-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Clock className="w-3.5 h-3.5 text-slate-700" />
                  <h2 className="text-xs font-semibold text-slate-900">Follow-ups</h2>
                </div>
                
                {/* Tabs */}
                <div className="flex items-center gap-1 bg-slate-200/60 p-0.5 rounded-md text-[11px] font-medium">
                  <button
                    onClick={() => setActiveQueueTab("due_today")}
                    className={`px-2.5 py-1 rounded transition ${
                      activeQueueTab === "due_today"
                        ? "bg-white text-slate-900 shadow-xs font-semibold"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Due Today ({queue?.due_today?.length ?? 0})
                  </button>
                  <button
                    onClick={() => setActiveQueueTab("overdue")}
                    className={`px-2.5 py-1 rounded transition ${
                      activeQueueTab === "overdue"
                        ? "bg-red-600 text-white shadow-xs font-semibold"
                        : "text-red-600 hover:text-red-700"
                    }`}
                  >
                    Overdue ({queue?.overdue?.length ?? 0})
                  </button>
                  <button
                    onClick={() => setActiveQueueTab("upcoming")}
                    className={`px-2.5 py-1 rounded transition ${
                      activeQueueTab === "upcoming"
                        ? "bg-white text-slate-900 shadow-xs font-semibold"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Upcoming ({queue?.upcoming?.length ?? 0})
                  </button>
                </div>
              </div>

              {/* Queue Items */}
              <div className="p-3 divide-y divide-slate-100 flex-1 max-h-[440px] overflow-y-auto">
                {(() => {
                  const currentItems = queue ? queue[activeQueueTab] : [];
                  if (!currentItems || currentItems.length === 0) {
                    return (
                      <div className="py-10 text-center text-slate-400 text-xs">
                        No tasks in the {activeQueueTab.replace("_", " ")} queue.
                      </div>
                    );
                  }

                  return currentItems.map((task) => (
                    <div key={task.id} className="py-2.5 flex items-start justify-between gap-2.5">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-900">{task.patient_name}</span>
                          {task.patient_account_masked && (
                            <span className="text-[10px] font-mono px-1 py-0.2 bg-slate-100 text-slate-600 rounded">
                              {task.patient_account_masked}
                            </span>
                          )}
                          <span className={`text-[10px] font-medium px-1.5 py-0.2 rounded border ${
                            task.priority === "High" ? "bg-red-50 text-red-700 border-red-200" : "bg-blue-50 text-blue-700 border-blue-200"
                          }`}>
                            {task.follow_up_type}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Phone: <span className="font-medium text-slate-700 font-mono tabular-nums">{task.patient_phone}</span>
                          {task.due_time && ` • Time: ${task.due_time}`}
                          {task.last_outcome && ` • Prev: ${task.last_outcome} (Att #${task.current_attempt_number ?? 1})`}
                        </div>
                        {task.notes && (
                          <p className="text-[11px] text-slate-600 italic truncate mt-0.5">
                            &quot;{task.notes}&quot;
                          </p>
                        )}
                      </div>

                      <button
                        onClick={() => handleWorkTask(task)}
                        className="shrink-0 px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-xs font-medium shadow-xs flex items-center gap-1 transition"
                      >
                        <span>Log Interaction</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  ));
                })()}
              </div>
            </div>

            {/* RIGHT: TODAY'S ACTIVITY FEED */}
            <div className="bg-white rounded-md border border-slate-200 shadow-xs overflow-hidden flex flex-col">
              <div className="p-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" />
                  <h2 className="text-xs font-semibold text-slate-900">Activity</h2>
                </div>
                <span className="text-xs font-medium text-slate-500 font-mono tabular-nums">
                  {recentInteractions.length} Total
                </span>
              </div>

              <div className="p-3 divide-y divide-slate-100 flex-1 max-h-[440px] overflow-y-auto">
                {recentInteractions.length === 0 ? (
                  <div className="py-10 text-center text-slate-400 text-xs">
                    No interactions logged today. Click &quot;Log Interaction&quot; to start.
                  </div>
                ) : (
                  recentInteractions.map((item) => (
                    <div key={item.id} className="py-2.5 space-y-1">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          {item.call_direction === "Outgoing" ? (
                            <PhoneOutgoing className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          ) : (
                            <PhoneIncoming className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              openInteractionModal({
                                patientId: item.patient_id,
                                onSuccess: loadDashboardData,
                              })
                            }
                            title="Open patient"
                            className="text-xs font-semibold text-slate-900 hover:text-blue-600 hover:underline cursor-pointer text-left inline-flex items-center gap-1.5"
                          >
                            <span>{item.patient_name || "Patient Record"}</span>
                            {item.patient_record_code && (
                              <span className="font-mono text-[10px] font-medium px-1 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                                {item.patient_record_code}
                              </span>
                            )}
                          </button>
                          <span className="text-[10px] text-slate-400 font-mono">
                            Attempt #{item.attempt_number}
                          </span>
                        </div>
                        <span className={`text-[10px] font-mono px-1.5 py-0.2 rounded border tabular-nums ${
                          item.is_production_credited
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : "bg-slate-100 text-slate-600 border-slate-200"
                        }`}>
                          Credit: {item.credit_value}
                        </span>
                      </div>

                      <div className="text-xs text-blue-700 font-medium pl-5">
                        Outcome: {item.call_outcome}
                      </div>

                      {item.notes && (
                        <p className="text-xs text-slate-600 italic bg-slate-50 p-1.5 rounded border border-slate-200 pl-2">
                          &quot;{item.notes}&quot;
                        </p>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

          </div>
          <OutcomeDrilldownModal
            filter={outcomeFilter}
            initialStartDate={startDate}
            initialEndDate={endDate}
            employeeId={user?.id}
            onClose={() => setOutcomeFilter(null)}
            onUpdated={loadDashboardData}
          />
        </div>
  );
}

export default function EmployeeDashboardPage() {
  return (
    <ProtectedRoute>
      <AppShell>
        <EmployeeDashboardContent />
      </AppShell>
    </ProtectedRoute>
  );
}
