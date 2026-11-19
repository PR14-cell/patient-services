"use client";

import React, { useState, useEffect, useCallback } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { apiClient } from "@/lib/api";
import { useAuth } from "@/features/auth/AuthContext";
import { InteractionModal } from "@/components/interactions/InteractionModal";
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

export default function EmployeeDashboardPage() {
  const { user } = useAuth();
  const [metrics, setMetrics] = useState<EmployeeMetrics | null>(null);
  const [queue, setQueue] = useState<FollowUpQueue | null>(null);
  const [recentInteractions, setRecentInteractions] = useState<InteractionItem[]>([]);
  const [activeQueueTab, setActiveQueueTab] = useState<"due_today" | "overdue" | "upcoming">("due_today");
  const [isLoading, setIsLoading] = useState(true);

  // Modal orchestration for working queue tasks
  const [workModalOpen, setWorkModalOpen] = useState(false);
  const [selectedTaskPatientId, setSelectedTaskPatientId] = useState<string | undefined>(undefined);
  const [selectedTaskId, setSelectedTaskId] = useState<string | undefined>(undefined);

  const loadDashboardData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [metricsData, queueData, historyData] = await Promise.all([
        apiClient.get<EmployeeMetrics>("/production/employee/today"),
        apiClient.get<FollowUpQueue>("/follow-ups/queue"),
        apiClient.get<InteractionItem[]>("/interactions/my/today"),
      ]);
      setMetrics(metricsData);
      setQueue(queueData);
      setRecentInteractions(historyData);
    } catch {
      // Fallback
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboardData();
  }, [loadDashboardData]);

  const handleWorkTask = (task: FollowUpTask) => {
    setSelectedTaskPatientId(task.patient_id);
    setSelectedTaskId(task.id);
    setWorkModalOpen(true);
  };

  const targetValue = metrics?.target_value || 25;
  const creditsEarned = metrics?.patient_level_production_credits || 0;
  const attainmentPercent = Math.min(Math.round((creditsEarned / targetValue) * 100), 100);

  return (
    <ProtectedRoute>
      <AppShell>
        <div className="space-y-6 max-w-7xl mx-auto">
          {/* Top Banner: Greeting & Quick Refresh */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900">
                Welcome back, {user?.full_name}
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Here is your production pacing and prioritized follow-up queue for today ({metrics?.work_date || "Today"}).
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                onClick={loadDashboardData}
                disabled={isLoading}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg hover:bg-slate-50 transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
                <span>Refresh Feed</span>
              </button>
            </div>
          </div>

          {/* DISAGGREGATED METRICS GRID */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Total Interactions */}
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm hover:border-slate-300 transition">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Total Interactions
                </span>
                <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
                  <PhoneCall className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
                {metrics?.total_interactions ?? 0}
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                All patient calls & touches logged
              </p>
            </div>

            {/* Unique Patients Worked */}
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm hover:border-slate-300 transition">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Unique Patients
                </span>
                <div className="w-8 h-8 rounded-lg bg-teal-50 text-teal-600 flex items-center justify-center">
                  <Users className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
                {metrics?.unique_patients_worked ?? 0}
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Distinct patients serviced today
              </p>
            </div>

            {/* Production Credits Earned */}
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm hover:border-emerald-300 transition ring-1 ring-emerald-500/20 bg-gradient-to-br from-white to-emerald-50/20">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                  Production Credits
                </span>
                <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center">
                  <Award className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-2 text-2xl font-black tracking-tight text-emerald-700">
                {metrics?.patient_level_production_credits ?? 0}
              </div>
              <p className="text-[11px] text-emerald-700/80 mt-1">
                Max 1 credit / patient / work date
              </p>
            </div>

            {/* Non-Creditable Additional Touches */}
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm hover:border-slate-300 transition">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Non-Credited Touches
                </span>
                <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center">
                  <AlertTriangle className="w-4 h-4 text-slate-500" />
                </div>
              </div>
              <div className="mt-2 text-2xl font-bold tracking-tight text-slate-700">
                {metrics?.non_creditable_additional_interactions ?? 0}
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Same-day secondary patient touches
              </p>
            </div>
          </div>

          {/* TARGET ATTAINMENT BAR */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2">
                <Target className="w-4 h-4 text-emerald-600" />
                <span className="text-xs font-bold uppercase tracking-wider text-slate-800">
                  Daily Production Goal
                </span>
              </div>
              <div className="text-xs font-semibold text-slate-700">
                <span className="text-emerald-700 font-bold">{creditsEarned}</span> / {targetValue} credits ({attainmentPercent}%)
              </div>
            </div>
            <div className="w-full bg-slate-100 rounded-full h-3 overflow-hidden p-0.5 border border-slate-200">
              <div
                className="bg-gradient-to-r from-emerald-500 to-teal-500 h-2 rounded-full transition-all duration-500"
                style={{ width: `${attainmentPercent}%` }}
              />
            </div>
          </div>

          {/* TWO COLUMN SECTION: PRIORITIZED FOLLOW-UP QUEUE & TODAY'S ACTIVITY */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            
            {/* LEFT: PRIORITIZED WORK QUEUE */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
              <div className="p-4 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-slate-700" />
                  <h2 className="text-sm font-bold text-slate-900">Prioritized Follow-up Queue</h2>
                </div>
                
                {/* Tabs */}
                <div className="flex items-center gap-1 bg-slate-200/70 p-1 rounded-xl text-xs font-semibold">
                  <button
                    onClick={() => setActiveQueueTab("due_today")}
                    className={`px-3 py-1 rounded-lg transition ${
                      activeQueueTab === "due_today"
                        ? "bg-white text-slate-900 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Due Today ({queue?.due_today?.length ?? 0})
                  </button>
                  <button
                    onClick={() => setActiveQueueTab("overdue")}
                    className={`px-3 py-1 rounded-lg transition ${
                      activeQueueTab === "overdue"
                        ? "bg-red-600 text-white shadow-xs"
                        : "text-red-600 hover:text-red-700"
                    }`}
                  >
                    Overdue ({queue?.overdue?.length ?? 0})
                  </button>
                  <button
                    onClick={() => setActiveQueueTab("upcoming")}
                    className={`px-3 py-1 rounded-lg transition ${
                      activeQueueTab === "upcoming"
                        ? "bg-white text-slate-900 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Upcoming ({queue?.upcoming?.length ?? 0})
                  </button>
                </div>
              </div>

              {/* Queue Items */}
              <div className="p-4 divide-y divide-slate-100 flex-1 max-h-[460px] overflow-y-auto">
                {(() => {
                  const currentItems = queue ? queue[activeQueueTab] : [];
                  if (!currentItems || currentItems.length === 0) {
                    return (
                      <div className="py-12 text-center text-slate-400 text-xs font-medium">
                        No tasks in the {activeQueueTab.replace("_", " ")} queue.
                      </div>
                    );
                  }

                  return currentItems.map((task) => (
                    <div key={task.id} className="py-3 flex items-start justify-between gap-3 group">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-900">{task.patient_name}</span>
                          {task.patient_account_masked && (
                            <span className="text-[10px] font-mono px-1.5 py-0.2 bg-slate-100 text-slate-600 rounded">
                              {task.patient_account_masked}
                            </span>
                          )}
                          <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                            task.priority === "High" ? "bg-red-100 text-red-700" : "bg-blue-100 text-blue-700"
                          }`}>
                            {task.follow_up_type}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Phone: <span className="font-medium text-slate-700">{task.patient_phone}</span>
                          {task.due_time && ` • Time: ${task.due_time}`}
                          {task.last_outcome && ` • Prev: ${task.last_outcome} (Att #${task.current_attempt_number ?? 1})`}
                        </div>
                        {task.notes && (
                          <p className="text-[11px] text-slate-600 italic line-clamp-1 mt-1">
                            &quot;{task.notes}&quot;
                          </p>
                        )}
                      </div>

                      <button
                        onClick={() => handleWorkTask(task)}
                        className="shrink-0 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold shadow-xs flex items-center gap-1 transition"
                      >
                        <span>Touch</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ));
                })()}
              </div>
            </div>

            {/* RIGHT: TODAY'S ACTIVITY FEED */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
              <div className="p-4 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <h2 className="text-sm font-bold text-slate-900">Today&apos;s Recorded Activity</h2>
                </div>
                <span className="text-xs font-semibold text-slate-500">
                  {recentInteractions.length} Total
                </span>
              </div>

              <div className="p-4 divide-y divide-slate-100 flex-1 max-h-[460px] overflow-y-auto">
                {recentInteractions.length === 0 ? (
                  <div className="py-12 text-center text-slate-400 text-xs font-medium">
                    No interactions logged yet today. Click &quot;Record Interaction&quot; above to start.
                  </div>
                ) : (
                  recentInteractions.map((item) => (
                    <div key={item.id} className="py-3 space-y-1">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          {item.call_direction === "Outgoing" ? (
                            <PhoneOutgoing className="w-3.5 h-3.5 text-blue-600" />
                          ) : (
                            <PhoneIncoming className="w-3.5 h-3.5 text-teal-600" />
                          )}
                          <span className="text-xs font-bold text-slate-900">{item.patient_name || "Patient"}</span>
                          <span className="text-[11px] font-medium text-slate-500">
                            (Att #{item.attempt_number})
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            item.is_production_credited
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-slate-100 text-slate-600"
                          }`}>
                            {item.is_production_credited ? "Credited +1.00" : "Non-Credited 0.00"}
                          </span>
                          <span className="text-[10px] font-mono text-slate-400">
                            {new Date(item.interaction_timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                          </span>
                        </div>
                      </div>

                      <div className="text-xs font-medium text-blue-800">
                        Outcome: <span className="font-semibold">{item.call_outcome}</span>
                        {item.call_source && <span className="text-slate-500 font-normal"> • Source: {item.call_source}</span>}
                      </div>

                      <p className="text-xs text-slate-600 italic bg-slate-50 p-2 rounded-lg border border-slate-100">
                        &quot;{item.notes}&quot;
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>

          </div>
        </div>

        {/* Modal for working a specific task */}
        <InteractionModal
          isOpen={workModalOpen}
          onClose={() => {
            setWorkModalOpen(false);
            setSelectedTaskPatientId(undefined);
            setSelectedTaskId(undefined);
          }}
          preselectedPatientId={selectedTaskPatientId}
          preselectedFollowUpId={selectedTaskId}
          onSuccess={loadDashboardData}
        />
      </AppShell>
    </ProtectedRoute>
  );
}
