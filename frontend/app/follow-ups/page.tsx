"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { apiClient } from "@/lib/api";
import { formatDisplayDate } from "@/lib/date";
import { showToast } from "@/lib/toast";
import { useAuth } from "@/features/auth/AuthContext";
import { useInteractionModal } from "@/components/interactions/InteractionModalContext";
import { Clock, Search, PhoneCall, RefreshCw, XCircle } from "lucide-react";

interface FollowUpTask {
  id: string;
  patient_id: string;
  patient_record_code?: string | null;
  patient_name?: string;
  patient_phone?: string;
  patient_account_number?: string | null;
  patient_account_masked?: string;
  practice_id: string;
  assigned_user_id?: string;
  assigned_user_name?: string;
  follow_up_type: string;
  priority: string;
  due_date: string;
  due_time?: string;
  notes?: string;
  last_interaction_date?: string;
  last_outcome?: string;
  current_attempt_number?: number;
}

interface FollowUpQueue {
  overdue: FollowUpTask[];
  due_today: FollowUpTask[];
  upcoming: FollowUpTask[];
  total_count: number;
}

interface UserOption {
  id: string;
  full_name: string;
}

function FollowUpsContent() {
  const { hasRole, hasPermission } = useAuth();
  const { openInteractionModal } = useInteractionModal();
  const canManageTeamQueue =
    hasRole("admin") || hasRole("management") || hasRole("manager") || hasRole("supervisor") || hasPermission("followups:manage");

  const [queue, setQueue] = useState<FollowUpQueue | null>(null);
  const [scope, setScope] = useState<"mine" | "team">("mine");
  const [activeTab, setActiveTab] = useState<"all" | "overdue" | "due_today" | "upcoming">("all");
  const [searchTerm, setSearchTerm] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [isLoading, setIsLoading] = useState(true);
  const [users, setUsers] = useState<UserOption[]>([]);

  const loadQueue = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await apiClient.get<FollowUpQueue>(`/follow-ups/queue?scope=${scope}`);
      setQueue(data);
    } catch (err: any) {
      showToast(err?.message || "Failed to load follow-ups", "error");
    } finally {
      setIsLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    loadQueue();
    const handleRefresh = () => loadQueue();
    window.addEventListener("interaction_logged", handleRefresh);
    window.addEventListener("follow_up_updated", handleRefresh);
    return () => {
      window.removeEventListener("interaction_logged", handleRefresh);
      window.removeEventListener("follow_up_updated", handleRefresh);
    };
  }, [loadQueue]);

  useEffect(() => {
    if (canManageTeamQueue && scope === "team" && users.length === 0) {
      apiClient.get<UserOption[]>("/users").then((u) => setUsers(u || [])).catch((err: any) => {
        showToast(err?.message || "Failed to load team users", "error");
      });
    }
  }, [canManageTeamQueue, scope, users.length]);

  const handleCancel = async (task: FollowUpTask) => {
    const reason = window.prompt(`Reason for cancelling follow-up for ${task.patient_name}?`);
    if (!reason || reason.trim().length < 3) return;
    try {
      await apiClient.patch(`/follow-ups/${task.id}/cancel?reason=${encodeURIComponent(reason.trim())}`);
      showToast("Follow-up cancelled", "success");
      window.dispatchEvent(new CustomEvent("follow_up_updated"));
      loadQueue();
    } catch (err: any) {
      showToast(err?.message || "Failed to cancel follow-up", "error");
    }
  };

  const handleReassign = async (taskId: string, newUserId: string) => {
    if (!newUserId) return;
    try {
      await apiClient.patch(`/follow-ups/${taskId}/reassign?assigned_user_id=${encodeURIComponent(newUserId)}`);
      showToast("Follow-up reassigned", "success");
      window.dispatchEvent(new CustomEvent("follow_up_updated"));
      loadQueue();
    } catch (err: any) {
      showToast(err?.message || "Failed to reassign follow-up", "error");
    }
  };

  const overdueIds = new Set((queue?.overdue || []).map((t) => t.id));
  const currentList = !queue
    ? []
    : activeTab === "all"
    ? [...(queue.overdue || []), ...(queue.due_today || []), ...(queue.upcoming || [])]
    : queue[activeTab] || [];
  const totalCombinedCount =
    (queue?.overdue?.length ?? 0) +
    (queue?.due_today?.length ?? 0) +
    (queue?.upcoming?.length ?? 0);
  const filteredList = currentList.filter((item) => {
    const q = searchTerm.toLowerCase();
    const matchesSearch =
      !q ||
      (item.patient_name && item.patient_name.toLowerCase().includes(q)) ||
      (item.patient_record_code && item.patient_record_code.toLowerCase().includes(q)) ||
      (item.patient_phone && item.patient_phone.includes(searchTerm)) ||
      (item.patient_account_number && item.patient_account_number.toLowerCase().includes(q)) ||
      (item.patient_account_masked && item.patient_account_masked.toLowerCase().includes(q)) ||
      (item.notes && item.notes.toLowerCase().includes(q));
    const matchesPriority = priorityFilter === "all" || item.priority === priorityFilter;
    return matchesSearch && matchesPriority;
  });

  return (
    <div className="space-y-4 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-4 rounded-md border border-slate-200 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-700" />
            <h1 className="text-base font-semibold tracking-tight text-slate-900">Follow-ups</h1>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">Scheduled callbacks and reminders.</p>
        </div>

        <div className="flex items-center gap-2">
          {canManageTeamQueue && (
            <div className="flex items-center bg-slate-100 p-0.5 rounded-md text-xs font-medium">
              <button
                onClick={() => setScope("mine")}
                className={`px-2.5 py-1 rounded-sm transition ${
                  scope === "mine" ? "bg-white text-slate-900 shadow-xs font-semibold" : "text-slate-600"
                }`}
              >
                My Queue
              </button>
              <button
                onClick={() => setScope("team")}
                className={`px-2.5 py-1 rounded-sm transition ${
                  scope === "team" ? "bg-white text-slate-900 shadow-xs font-semibold" : "text-slate-600"
                }`}
              >
                Team Queue
              </button>
            </div>
          )}

          <button
            onClick={loadQueue}
            disabled={isLoading}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 border border-slate-200 rounded-md hover:bg-slate-50 transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* TAB BAR & FILTERS */}
      <div className="bg-white p-3 rounded-md border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-md text-xs font-medium shrink-0 overflow-x-auto">
          <button
            onClick={() => setActiveTab("all")}
            className={`px-2.5 py-1.5 rounded-sm transition cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === "all" ? "bg-white text-slate-900 shadow-xs font-semibold" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            All ({totalCombinedCount})
          </button>
          <button
            onClick={() => setActiveTab("overdue")}
            className={`px-2.5 py-1.5 rounded-sm transition cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === "overdue" ? "bg-red-600 text-white shadow-xs font-semibold" : "text-red-600 hover:text-red-700 font-medium"
            }`}
          >
            Overdue ({queue?.overdue?.length ?? 0})
          </button>
          <button
            onClick={() => setActiveTab("due_today")}
            className={`px-2.5 py-1.5 rounded-sm transition cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === "due_today" ? "bg-white text-slate-900 shadow-xs font-semibold" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Due Today ({queue?.due_today?.length ?? 0})
          </button>
          <button
            onClick={() => setActiveTab("upcoming")}
            className={`px-2.5 py-1.5 rounded-sm transition cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === "upcoming" ? "bg-white text-slate-900 shadow-xs font-semibold" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Upcoming ({queue?.upcoming?.length ?? 0})
          </button>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:flex-initial">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-slate-400" />
            <input
              type="text"
              data-global-search="true"
              placeholder="Search name, phone, account..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full sm:w-52 pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900 transition"
            />
          </div>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-md text-xs font-medium text-slate-700 focus:outline-none focus:ring-1 focus:ring-slate-900 whitespace-nowrap shrink-0"
          >
            <option value="all">All priorities</option>
            <option value="High">High priority</option>
            <option value="Medium">Medium priority</option>
            <option value="Low">Low priority</option>
          </select>
        </div>
      </div>

      {/* QUEUE LIST */}
      <div className="bg-white rounded-md border border-slate-200 shadow-sm overflow-hidden">
        <div className="divide-y divide-slate-100">
          {filteredList.length === 0 ? (
            <div className="py-12 text-center text-slate-400 text-xs font-medium">
              No follow-ups in this list.
            </div>
          ) : (
            filteredList.map((task) => {
              const isOverdue = overdueIds.has(task.id);
              return (
              <div
                key={task.id}
                className={`p-3.5 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  isOverdue
                    ? "bg-red-50/40 border-l-4 border-l-red-500 hover:bg-red-50/70"
                    : "hover:bg-slate-50/70"
                }`}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-semibold text-slate-900">{task.patient_name}</span>
                    {task.patient_record_code && (
                      <Link
                        href={`/patients?open=${encodeURIComponent(task.patient_record_code)}`}
                        title="Open patient chart"
                        className="text-[10px] font-mono font-semibold px-1.5 py-0.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded border border-blue-200 hover:underline transition"
                      >
                        {task.patient_record_code}
                      </Link>
                    )}
                    {isOverdue && (
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 bg-red-600 text-white rounded-sm">
                        Overdue
                      </span>
                    )}
                    {(task.patient_account_number || task.patient_account_masked) && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded border border-slate-200">
                        {task.patient_account_number || task.patient_account_masked}
                      </span>
                    )}
                    <span
                      className={`text-[10px] font-medium px-2 py-0.5 rounded-sm border ${
                        task.priority === "High"
                          ? "bg-red-50 text-red-700 border-red-200"
                          : "bg-blue-50 text-blue-700 border-blue-200"
                      }`}
                    >
                      {task.follow_up_type} ({task.priority})
                    </span>
                    <span className="text-xs text-slate-500 tabular-nums">
                      Due: <span className="font-medium text-slate-800">{formatDisplayDate(task.due_date)}</span>
                      {task.due_time && ` at ${task.due_time}`}
                    </span>
                  </div>

                  <div className="text-xs text-slate-500">
                    Phone: <span className="font-medium text-slate-800 font-mono tabular-nums">{task.patient_phone}</span>
                    {task.assigned_user_name && ` • Owner: ${task.assigned_user_name}`}
                    {task.last_outcome && ` • Previous: ${task.last_outcome} (Attempt #${task.current_attempt_number ?? 1})`}
                  </div>

                  {task.notes && (
                    <p className="text-xs text-slate-600 bg-slate-50 p-2 rounded border border-slate-200">
                      {task.notes}
                    </p>
                  )}
                </div>

                <div className="shrink-0 flex items-center gap-2">
                  {canManageTeamQueue && scope === "team" && users.length > 0 && (
                    <select
                      value={task.assigned_user_id || ""}
                      onChange={(e) => handleReassign(task.id, e.target.value)}
                      className="px-2 py-1.5 border border-slate-200 rounded-md text-[11px] bg-white text-slate-700"
                      title="Reassign owner"
                    >
                      <option value="">Reassign...</option>
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.full_name}
                        </option>
                      ))}
                    </select>
                  )}
                  {canManageTeamQueue && (
                    <button
                      onClick={() => handleCancel(task)}
                      title="Cancel follow-up"
                      className="p-1.5 border border-slate-200 hover:bg-red-50 hover:text-red-600 text-slate-500 rounded-md transition"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    onClick={() =>
                      openInteractionModal({
                        patientId: task.patient_id,
                        followUpId: task.id,
                        onSuccess: loadQueue,
                      })
                    }
                    className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md text-xs font-medium shadow-xs flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <PhoneCall className="w-3.5 h-3.5" />
                    <span>Log Interaction</span>
                  </button>
                </div>
              </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

export default function FollowUpsPage() {
  return (
    <ProtectedRoute>
      <AppShell>
        <FollowUpsContent />
      </AppShell>
    </ProtectedRoute>
  );
}
