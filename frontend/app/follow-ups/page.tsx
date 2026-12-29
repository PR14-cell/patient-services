"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import { PatientChartModal } from "@/components/patients/PatientChartModal";
import { AppShell } from "@/components/layout/AppShell";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { apiClient } from "@/lib/api";
import { fetchUserPreferences, saveUserPreferences, UserPreferences } from "@/lib/preferences";
import { formatDisplayDate, formatDisplayDateTime, formatRelativeDueLabel, formatRelativePastLabel } from "@/lib/date";
import { showToast } from "@/lib/toast";
import { useAuth } from "@/features/auth/AuthContext";
import { useOrganization } from "@/features/organization/OrganizationContext";
import { useInteractionModal, OpenInteractionModalOptions } from "@/components/interactions/InteractionModalContext";
import {
  Clock,
  Search,
  PhoneCall,
  RefreshCw,
  XCircle,
  CheckCircle2,
  UserCheck,
  UserX,
  CalendarClock,
  StickyNote,
  History,
  Eye,
  X,
  AlertTriangle,
  MoreHorizontal,
  Copy,
  Check,
} from "lucide-react";

interface FollowUpTask {
  id: string;
  patient_id: string;
  patient_record_code?: string | null;
  patient_name?: string;
  patient_phone?: string;
  patient_account_number?: string | null;
  patient_account_masked?: string;
  practice_id: string;
  practice_name?: string | null;
  insurance_name?: string | null;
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

interface AppointmentItem {
  id: string;
  patient_id: string;
  patient_record_code?: string | null;
  patient_name?: string | null;
  patient_phone?: string | null;
  patient_account_number?: string | null;
  patient_account_masked?: string | null;
  insurance_name?: string | null;
  practice_id: string;
  practice_name?: string | null;
  assigned_user_id?: string | null;
  assigned_user_name?: string | null;
  booking_date?: string | null;
  appointment_date: string;
  appointment_time?: string | null;
  appointment_status: string;
  next_follow_up_date?: string | null;
  rescheduled_from_id?: string | null;
  rescheduled_from_date?: string | null;
  rescheduled_from_time?: string | null;
  notes?: string | null;
  last_contact_date?: string | null;
  last_outcome?: string | null;
  is_awaiting_outcome: boolean;
  is_overdue: boolean;
  history_count: number;
  outcome_recorded_at?: string | null;
  outcome_recorded_by_name?: string | null;
  created_at: string;
}

interface AppointmentHistoryItem {
  id: string;
  appointment_id: string;
  event_type: string;
  previous_status?: string | null;
  new_status: string;
  old_appointment_date?: string | null;
  old_appointment_time?: string | null;
  new_appointment_date?: string | null;
  new_appointment_time?: string | null;
  reason?: string | null;
  changed_by_name?: string | null;
  changed_at: string;
}

interface AppointmentQueueCounts {
  all: number;
  pending_confirmation: number;
  confirmed: number;
  due_today: number;
  upcoming: number;
  awaiting_outcome: number;
  completed: number;
  overdue: number;
}

interface AppointmentQueueResponse {
  pending_confirmation: AppointmentItem[];
  confirmed: AppointmentItem[];
  due_today: AppointmentItem[];
  upcoming: AppointmentItem[];
  awaiting_outcome: AppointmentItem[];
  completed: AppointmentItem[];
  overdue: AppointmentItem[];
  all_items: AppointmentItem[];
  counts: AppointmentQueueCounts;
}

interface UserOption {
  id: string;
  full_name: string;
}

interface PracticeOption {
  id: string;
  name: string;
}

type FollowUpTabKey =
  | "all"
  | "pending_confirmation"
  | "confirmed"
  | "due_today"
  | "upcoming"
  | "awaiting_outcome"
  | "completed"
  | "overdue";

const STATUS_BADGE_MAP: Record<string, string> = {
  "Pending Confirmation": "bg-amber-50 text-amber-700 border-amber-200",
  Confirmed: "bg-blue-50 text-blue-700 border-blue-200",
  Attended: "bg-emerald-50 text-emerald-700 border-emerald-200",
  "No-Show": "bg-rose-50 text-rose-700 border-rose-200",
  Cancelled: "bg-red-50 text-red-700 border-red-200",
  Rescheduled: "bg-indigo-50 text-indigo-700 border-indigo-200",
};

const ACTIVE_STATUSES = new Set(["Pending Confirmation", "Confirmed"]);

function statusDisplayLabel(status: string): string {
  return status === "Attended" ? "Attended / Showed" : status;
}

function CopyablePhone({ phone }: { phone?: string | null }) {
  const [copied, setCopied] = useState(false);
  if (!phone) return <span>—</span>;
  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard?.writeText(phone).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <button
      type="button"
      onClick={handleCopy}
      title={copied ? "Copied!" : "Click to copy phone number"}
      className="inline-flex items-center gap-1 text-slate-900 hover:text-blue-700 font-mono tabular-nums cursor-pointer group"
    >
      <span>{phone}</span>
      {copied ? (
        <span className="inline-flex items-center gap-0.5 text-[9px] font-sans font-semibold text-emerald-700">
          <Check className="w-2.5 h-2.5" />
          Copied
        </span>
      ) : (
        <Copy className="w-2.5 h-2.5 text-slate-300 group-hover:text-blue-600 transition shrink-0" />
      )}
    </button>
  );
}

function FollowUpsContent() {
  const { user, hasRole, hasPermission } = useAuth();
  const { currentWorkDate } = useOrganization();
  const { openInteractionModal } = useInteractionModal();
  const canManageTeamQueue =
    hasRole("admin") ||
    hasRole("management") ||
    hasRole("manager") ||
    hasRole("supervisor") ||
    hasPermission("followups:manage");
  const canManageAppointments =
    hasPermission("appointments:manage") || canManageTeamQueue;

  const [apptQueue, setApptQueue] = useState<AppointmentQueueResponse | null>(null);
  const [taskQueue, setTaskQueue] = useState<FollowUpQueue | null>(null);
  const [scope, setScope] = useState<"mine" | "team">("mine");
  const [activeTab, setActiveTab] = useState<FollowUpTabKey>("all");
  const [searchTerm, setSearchTerm] = useState("");
  const [practiceFilter, setPracticeFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [practices, setPractices] = useState<PracticeOption[]>([]);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [chartPatientId, setChartPatientId] = useState<string | null>(null);
  const [overflowMenu, setOverflowMenu] = useState<{ appt: AppointmentItem; top: number; left: number } | null>(null);

  useEffect(() => {
    if (!overflowMenu) return;
    const close = () => setOverflowMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [overflowMenu]);

  // Modals
  const [confirmModal, setConfirmModal] = useState<{
    appt: AppointmentItem;
    status: "No-Show" | "Cancelled";
    notes: string;
  } | null>(null);
  const [rescheduleModal, setRescheduleModal] = useState<{
    appt: AppointmentItem;
    newDate: string;
    newTime: string;
    reason: string;
  } | null>(null);
  const [noteModal, setNoteModal] = useState<{
    appt: AppointmentItem;
    note: string;
    nextFollowUpDate: string;
  } | null>(null);
  const [cancelTaskModal, setCancelTaskModal] = useState<{
    task: FollowUpTask;
    reason: string;
  } | null>(null);
  const [historyModal, setHistoryModal] = useState<{
    appt: AppointmentItem;
    items: AppointmentHistoryItem[];
    loading: boolean;
  } | null>(null);

  const loadQueues = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams({ scope });
      if (practiceFilter) params.append("practice_id", practiceFilter);
      const [appts, tasks] = await Promise.all([
        apiClient.get<AppointmentQueueResponse>(`/appointments/queue?${params.toString()}`),
        apiClient.get<FollowUpQueue>(`/follow-ups/queue?${params.toString()}`),
      ]);
      setApptQueue(appts);
      setTaskQueue(tasks);
    } catch (err: any) {
      const msg = err?.message || "Failed to load follow-up queues";
      setLoadError(msg);
      showToast(msg, "error");
    } finally {
      setIsLoading(false);
    }
  }, [scope, practiceFilter]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    fetchUserPreferences(user.id)
      .then((prefs) => {
        if (cancelled) return;
        setScope(canManageTeamQueue ? prefs.default_queue_scope : "mine");
        setPracticeFilter(prefs.default_practice_id || "");
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setPrefsLoaded(true);
      });

    const onPrefsUpdated = (e: Event) => {
      const next = (e as CustomEvent<UserPreferences>)?.detail;
      if (!next) return;
      setScope(canManageTeamQueue ? next.default_queue_scope : "mine");
      setPracticeFilter(next.default_practice_id || "");
    };
    window.addEventListener("user_preferences_updated", onPrefsUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener("user_preferences_updated", onPrefsUpdated);
    };
  }, [user?.id, canManageTeamQueue]);

  useEffect(() => {
    if (!prefsLoaded) return;
    loadQueues();
    const handleRefresh = () => loadQueues();
    window.addEventListener("interaction_logged", handleRefresh);
    window.addEventListener("follow_up_updated", handleRefresh);
    window.addEventListener("appointment_updated", handleRefresh);
    window.addEventListener("patient_updated", handleRefresh);
    return () => {
      window.removeEventListener("interaction_logged", handleRefresh);
      window.removeEventListener("follow_up_updated", handleRefresh);
      window.removeEventListener("appointment_updated", handleRefresh);
      window.removeEventListener("patient_updated", handleRefresh);
    };
  }, [prefsLoaded, loadQueues]);

  useEffect(() => {
    apiClient
      .get<PracticeOption[]>("/practices?include_inactive=true")
      .then((list) => setPractices(list || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (canManageTeamQueue && scope === "team" && users.length === 0) {
      apiClient
        .get<UserOption[]>("/users")
        .then((u) => setUsers(u || []))
        .catch((err: any) => showToast(err?.message || "Failed to load team users", "error"));
    }
  }, [canManageTeamQueue, scope, users.length]);

  const notifyUpdated = () => {
    window.dispatchEvent(new CustomEvent("appointment_updated"));
    window.dispatchEvent(new CustomEvent("follow_up_updated"));
  };

  const handleQuickStatusUpdate = async (
    appt: AppointmentItem,
    newStatus: "Confirmed" | "Attended" | "No-Show" | "Cancelled",
    notes?: string
  ) => {
    const previousStatus = appt.appointment_status;
    setActionBusyId(appt.id);
    try {
      await apiClient.patch(`/appointments/${appt.id}/status`, {
        status: newStatus,
        notes: notes?.trim() || undefined,
      });
      setConfirmModal(null);
      notifyUpdated();
      loadQueues();

      const shortLabel =
        newStatus === "Attended"
          ? "Showed"
          : newStatus === "Confirmed"
          ? "Confirmed"
          : newStatus;
      const canUndo =
        (newStatus === "Confirmed" || newStatus === "Attended" || newStatus === "No-Show") &&
        previousStatus !== newStatus;
      showToast(
        `Marked ${appt.patient_name || "patient"} as ${shortLabel}`,
        "success",
        canUndo
          ? {
              actionLabel: "Undo",
              durationMs: 5000,
              onAction: async () => {
                try {
                  await apiClient.patch(`/appointments/${appt.id}/status`, {
                    status: previousStatus,
                    notes: `Reverted from ${shortLabel}`,
                  });
                  showToast(`Reverted ${appt.patient_name || "patient"} to ${previousStatus}`, "info");
                  notifyUpdated();
                  loadQueues();
                } catch (err: any) {
                  showToast(err?.message || "Failed to undo status change", "error");
                }
              },
            }
          : undefined
      );
    } catch (err: any) {
      showToast(err?.message || "Failed to update appointment status", "error");
    } finally {
      setActionBusyId(null);
    }
  };

  const handleRescheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rescheduleModal || !rescheduleModal.newDate) return;
    setActionBusyId(rescheduleModal.appt.id);
    try {
      await apiClient.post(`/appointments/${rescheduleModal.appt.id}/reschedule`, {
        new_appointment_date: rescheduleModal.newDate,
        new_appointment_time: rescheduleModal.newTime || undefined,
        reason: rescheduleModal.reason.trim() || undefined,
      });
      showToast("Appointment rescheduled (history preserved)", "success");
      setRescheduleModal(null);
      notifyUpdated();
      loadQueues();
    } catch (err: any) {
      showToast(err?.message || "Failed to reschedule appointment", "error");
    } finally {
      setActionBusyId(null);
    }
  };

  const handleNoteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteModal || !noteModal.note.trim()) return;
    setActionBusyId(noteModal.appt.id);
    try {
      await apiClient.post(`/appointments/${noteModal.appt.id}/notes`, {
        note: noteModal.note.trim(),
        next_follow_up_date: noteModal.nextFollowUpDate || undefined,
      });
      showToast("Note added to appointment", "success");
      setNoteModal(null);
      notifyUpdated();
      loadQueues();
    } catch (err: any) {
      showToast(err?.message || "Failed to add note", "error");
    } finally {
      setActionBusyId(null);
    }
  };

  const handleOpenHistory = async (appt: AppointmentItem) => {
    setHistoryModal({ appt, items: [], loading: true });
    try {
      const items = await apiClient.get<AppointmentHistoryItem[]>(`/appointments/${appt.id}/history`);
      setHistoryModal({ appt, items: items || [], loading: false });
    } catch (err: any) {
      showToast(err?.message || "Failed to load appointment history", "error");
      setHistoryModal({ appt, items: [], loading: false });
    }
  };

  const handleConfirmCancelTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTaskModal || cancelTaskModal.reason.trim().length < 3) return;
    try {
      await apiClient.patch(
        `/follow-ups/${cancelTaskModal.task.id}/cancel?reason=${encodeURIComponent(cancelTaskModal.reason.trim())}`
      );
      showToast("Follow-up cancelled", "success");
      setCancelTaskModal(null);
      notifyUpdated();
      loadQueues();
    } catch (err: any) {
      showToast(err?.message || "Failed to cancel follow-up", "error");
    }
  };

  const handleReassign = async (taskId: string, newUserId: string) => {
    if (!newUserId) return;
    try {
      await apiClient.patch(
        `/follow-ups/${taskId}/reassign?assigned_user_id=${encodeURIComponent(newUserId)}`
      );
      showToast("Follow-up reassigned", "success");
      notifyUpdated();
      loadQueues();
    } catch (err: any) {
      showToast(err?.message || "Failed to reassign follow-up", "error");
    }
  };

  const tabCounts = useMemo(() => {
    const a = apptQueue?.counts;
    const tOverdue = taskQueue?.overdue?.length ?? 0;
    const tDueToday = taskQueue?.due_today?.length ?? 0;
    const tUpcoming = taskQueue?.upcoming?.length ?? 0;
    const tAll = tOverdue + tDueToday + tUpcoming;
    return {
      all: (a?.all ?? 0) + tAll,
      pending_confirmation: a?.pending_confirmation ?? 0,
      confirmed: a?.confirmed ?? 0,
      due_today: (a?.due_today ?? 0) + tDueToday,
      upcoming: (a?.upcoming ?? 0) + tUpcoming,
      awaiting_outcome: a?.awaiting_outcome ?? 0,
      completed: a?.completed ?? 0,
      overdue: (a?.overdue ?? 0) + tOverdue,
    };
  }, [apptQueue, taskQueue]);

  const rawAppointments = useMemo(() => {
    if (!apptQueue) return [];
    if (activeTab === "all") {
      return (apptQueue.all_items || []).filter((a) => ACTIVE_STATUSES.has(a.appointment_status));
    }
    return apptQueue[activeTab] || [];
  }, [apptQueue, activeTab]);

  const rawTasks = useMemo(() => {
    if (!taskQueue) return [];
    if (activeTab === "all") {
      return [...(taskQueue.overdue || []), ...(taskQueue.due_today || []), ...(taskQueue.upcoming || [])];
    }
    if (activeTab === "overdue") return taskQueue.overdue || [];
    if (activeTab === "due_today") return taskQueue.due_today || [];
    if (activeTab === "upcoming") return taskQueue.upcoming || [];
    return [];
  }, [taskQueue, activeTab]);

  const overdueTaskIds = useMemo(
    () => new Set((taskQueue?.overdue || []).map((t) => t.id)),
    [taskQueue]
  );

  const qLower = searchTerm.trim().toLowerCase();
  const filteredAppointments = rawAppointments.filter((a) => {
    if (!qLower) return true;
    return (
      (a.patient_name && a.patient_name.toLowerCase().includes(qLower)) ||
      (a.patient_record_code && a.patient_record_code.toLowerCase().includes(qLower)) ||
      (a.patient_phone && a.patient_phone.toLowerCase().includes(qLower)) ||
      (a.patient_account_number && a.patient_account_number.toLowerCase().includes(qLower)) ||
      (a.patient_account_masked && a.patient_account_masked.toLowerCase().includes(qLower)) ||
      (a.insurance_name && a.insurance_name.toLowerCase().includes(qLower)) ||
      (a.practice_name && a.practice_name.toLowerCase().includes(qLower)) ||
      (a.notes && a.notes.toLowerCase().includes(qLower))
    );
  });

  const filteredTasks = rawTasks.filter((item) => {
    const matchesSearch =
      !qLower ||
      (item.patient_name && item.patient_name.toLowerCase().includes(qLower)) ||
      (item.patient_record_code && item.patient_record_code.toLowerCase().includes(qLower)) ||
      (item.patient_phone && item.patient_phone.toLowerCase().includes(qLower)) ||
      (item.patient_account_number && item.patient_account_number.toLowerCase().includes(qLower)) ||
      (item.patient_account_masked && item.patient_account_masked.toLowerCase().includes(qLower)) ||
      (item.insurance_name && item.insurance_name.toLowerCase().includes(qLower)) ||
      (item.notes && item.notes.toLowerCase().includes(qLower));
    const matchesPriority = priorityFilter === "all" || item.priority === priorityFilter;
    return matchesSearch && matchesPriority;
  });

  const openCount = useMemo(() => {
    const aOpen = (apptQueue?.all_items || []).filter((a) => ACTIVE_STATUSES.has(a.appointment_status)).length;
    const tAll = (taskQueue?.overdue?.length ?? 0) + (taskQueue?.due_today?.length ?? 0) + (taskQueue?.upcoming?.length ?? 0);
    return aOpen + tAll;
  }, [apptQueue, taskQueue]);

  const primaryTabs: { key: FollowUpTabKey; label: string; count: number; accent?: "red" | "amber" }[] = [
    { key: "all", label: "All Open", count: openCount },
    { key: "overdue", label: "Overdue", count: tabCounts.overdue, accent: "red" },
    { key: "due_today", label: "Due Today", count: tabCounts.due_today },
    { key: "pending_confirmation", label: "Pending Confirmation", count: tabCounts.pending_confirmation, accent: "amber" },
    { key: "awaiting_outcome", label: "Awaiting Outcome", count: tabCounts.awaiting_outcome, accent: "amber" },
  ];

  const isSecondaryStatusActive =
    activeTab === "confirmed" || activeTab === "upcoming" || activeTab === "completed";

  const urgentTasks = useMemo(
    () =>
      filteredTasks.filter(
        (t) =>
          overdueTaskIds.has(t.id) ||
          (currentWorkDate && t.due_date <= currentWorkDate)
      ),
    [filteredTasks, overdueTaskIds, currentWorkDate]
  );
  const laterTasks = useMemo(
    () =>
      filteredTasks.filter(
        (t) =>
          !overdueTaskIds.has(t.id) &&
          (!currentWorkDate || t.due_date > currentWorkDate)
      ),
    [filteredTasks, overdueTaskIds, currentWorkDate]
  );

  const buildApptModalOpts = (idx: number): OpenInteractionModalOptions => {
    const appt = filteredAppointments[idx];
    const nextIdx = idx + 1;
    const bannerParts = [
      `Appt: ${formatDisplayDate(appt.appointment_date)}${appt.appointment_time ? ` ${appt.appointment_time}` : ""}`,
      appt.practice_name || null,
      statusDisplayLabel(appt.appointment_status),
    ].filter(Boolean);
    return {
      patientId: appt.patient_id,
      appointmentId: appt.id,
      defaultCallSource: "Phone",
      contextBanner: bannerParts.join(" • "),
      onSuccess: loadQueues,
      hasNext: nextIdx < filteredAppointments.length,
      onSaveAndNext:
        nextIdx < filteredAppointments.length ? () => buildApptModalOpts(nextIdx) : undefined,
    };
  };

  const buildTaskModalOpts = (list: FollowUpTask[], idx: number): OpenInteractionModalOptions => {
    const task = list[idx];
    const nextIdx = idx + 1;
    const dueLabel = formatRelativeDueLabel(task.due_date, currentWorkDate);
    const bannerParts = [
      `${task.follow_up_type} (${task.priority})`,
      `Due: ${dueLabel.text}${task.due_time ? ` ${task.due_time}` : ""}`,
      task.practice_name || null,
    ].filter(Boolean);
    return {
      patientId: task.patient_id,
      followUpId: task.id,
      defaultCallSource: "Phone",
      isCallback: true,
      contextBanner: bannerParts.join(" • "),
      onSuccess: loadQueues,
      hasNext: nextIdx < list.length,
      onSaveAndNext: nextIdx < list.length ? () => buildTaskModalOpts(list, nextIdx) : undefined,
    };
  };

  const isEmpty = !isLoading && !loadError && filteredAppointments.length === 0 && filteredTasks.length === 0;

  return (
    <div className="space-y-4 max-w-[1440px] mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-4 rounded-md border border-slate-200 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-700" />
            <h1 className="text-base font-semibold tracking-tight text-slate-900">Follow-ups</h1>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Track appointment confirmations, outcomes, callbacks, and reminders.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {canManageTeamQueue && (
            <div className="flex items-center bg-slate-100 p-0.5 rounded-md text-xs font-medium shrink-0">
              <button
                type="button"
                onClick={() => {
                  setScope("mine");
                  saveUserPreferences({ default_queue_scope: "mine" }, user?.id, false).catch(() => {});
                }}
                className={`px-2.5 py-1 rounded-sm transition cursor-pointer whitespace-nowrap shrink-0 ${
                  scope === "mine" ? "bg-white text-slate-900 shadow-xs font-semibold" : "text-slate-600"
                }`}
              >
                My Queue
              </button>
              <button
                type="button"
                onClick={() => {
                  setScope("team");
                  saveUserPreferences({ default_queue_scope: "team" }, user?.id, false).catch(() => {});
                }}
                className={`px-2.5 py-1 rounded-sm transition cursor-pointer whitespace-nowrap shrink-0 ${
                  scope === "team" ? "bg-white text-slate-900 shadow-xs font-semibold" : "text-slate-600"
                }`}
              >
                Team Queue
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={loadQueues}
            disabled={isLoading}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 border border-slate-200 rounded-md hover:bg-slate-50 transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Category Tabs */}
      <div className="bg-white p-3 rounded-md border border-slate-200 shadow-sm space-y-2.5">
        <div className="flex flex-wrap lg:flex-nowrap items-center justify-between gap-2">
          <div className="flex flex-wrap lg:flex-nowrap items-center gap-0.5 bg-slate-100 p-0.5 rounded-md text-[11px] font-medium">
            {primaryTabs.map((t) => {
              const isActive = activeTab === t.key;
              let activeCls = "bg-white text-slate-900 shadow-xs font-semibold";
              let idleCls = "text-slate-600 hover:text-slate-900 hover:bg-white/60";
              if (t.accent === "red") {
                activeCls = "bg-red-600 text-white shadow-xs font-semibold";
                idleCls = "text-red-600 hover:bg-red-50";
              } else if (t.accent === "amber") {
                activeCls = "bg-amber-600 text-white shadow-xs font-semibold";
                idleCls = "text-amber-700 hover:bg-amber-50";
              }
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setActiveTab(t.key)}
                  className={`px-2 py-1 rounded-sm transition cursor-pointer whitespace-nowrap shrink-0 ${
                    isActive ? activeCls : idleCls
                  }`}
                >
                  {t.label} <span className="font-mono tabular-nums">({t.count})</span>
                </button>
              );
            })}
          </div>

          <select
            value={isSecondaryStatusActive ? activeTab : ""}
            onChange={(e) => {
              const v = e.target.value as FollowUpTabKey | "";
              setActiveTab(v || "all");
            }}
            className={`px-2.5 py-1.5 rounded-md text-xs font-medium border focus:outline-none focus:ring-1 focus:ring-blue-600 shrink-0 ${
              isSecondaryStatusActive
                ? "bg-blue-50 border-blue-300 text-blue-800"
                : "bg-white border-slate-300 text-slate-700"
            }`}
          >
            <option value="">More statuses...</option>
            <option value="confirmed">Confirmed ({tabCounts.confirmed})</option>
            <option value="upcoming">Upcoming ({tabCounts.upcoming})</option>
            <option value="completed">Completed ({tabCounts.completed})</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-slate-400" />
            <input
              type="text"
              data-global-search="true"
              placeholder="Search name, phone, account #, insurance, or notes..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600 transition"
            />
          </div>

          <select
            value={practiceFilter}
            onChange={(e) => {
              const nextPid = e.target.value;
              setPracticeFilter(nextPid);
              saveUserPreferences({ default_practice_id: nextPid || null }, user?.id, false).catch(() => {});
            }}
            className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-md text-xs font-medium text-slate-700 focus:outline-none focus:ring-1 focus:ring-blue-600 shrink-0"
          >
            <option value="">All Practices / Facilities</option>
            {practices.map((pr) => (
              <option key={pr.id} value={pr.id}>
                {pr.name}
              </option>
            ))}
          </select>

          <select
            value={priorityFilter}
            disabled={rawTasks.length === 0}
            onChange={(e) => setPriorityFilter(e.target.value)}
            title={rawTasks.length === 0 ? "Priority filter applies to callbacks & reminders" : "Filter callback priority"}
            className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-md text-xs font-medium text-slate-700 focus:outline-none focus:ring-1 focus:ring-blue-600 disabled:bg-slate-50 disabled:text-slate-400 disabled:cursor-not-allowed shrink-0"
          >
            <option value="all">All priorities</option>
            <option value="High">High priority</option>
            <option value="Medium">Medium priority</option>
            <option value="Low">Low priority</option>
          </select>
        </div>
      </div>

      {/* Loading / Error / Empty */}
      {loadError && (
        <div className="bg-red-50 border border-red-200 rounded-md p-4 text-xs text-red-700 flex items-center justify-between">
          <span>{loadError}</span>
          <button type="button" onClick={loadQueues} className="font-semibold underline cursor-pointer">
            Retry
          </button>
        </div>
      )}

      {isLoading && (
        <div className="bg-white border border-slate-200 rounded-md py-12 text-center text-xs text-slate-400">
          Loading follow-ups and appointments...
        </div>
      )}

      {isEmpty && (
        <div className="bg-white border border-slate-200 rounded-md py-14 px-4 text-center text-xs text-slate-400 font-medium">
          No appointments or follow-up tasks in this category.
        </div>
      )}

      {/* URGENT CALLBACKS & REMINDERS (OVERDUE & DUE TODAY SURFACED AT TOP) */}
      {!isLoading && urgentTasks.length > 0 && (
        <div className="bg-white rounded-md border border-red-200 shadow-sm overflow-hidden">
          <div className="px-3.5 py-2 bg-red-50/70 border-b border-red-200 flex items-center justify-between">
            <h2 className="text-xs font-semibold text-red-900 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-red-600" />
              <span>Urgent Callbacks & Reminders ({urgentTasks.length})</span>
            </h2>
            <span className="text-[10px] font-medium text-red-700">Overdue & due today</span>
          </div>
          <div className="divide-y divide-slate-100">
            {urgentTasks.map((task, idx) => {
              const isOverdue = overdueTaskIds.has(task.id);
              const dueRel = formatRelativeDueLabel(task.due_date, currentWorkDate);
              return (
                <div
                  key={task.id}
                  className={`p-3 transition flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                    isOverdue
                      ? "bg-red-50/35 border-l-4 border-l-red-500 hover:bg-red-50/60"
                      : "bg-amber-50/25 border-l-4 border-l-amber-400 hover:bg-amber-50/50"
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setChartPatientId(task.patient_id)}
                        className="text-xs font-semibold text-slate-900 hover:text-blue-700 hover:underline text-left cursor-pointer"
                        title="Open patient chart"
                      >
                        {task.patient_name}
                      </button>
                      {task.patient_record_code && (
                        <button
                          type="button"
                          onClick={() => setChartPatientId(task.patient_id)}
                          className="text-[10px] font-mono font-semibold px-1 py-0.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded border border-blue-200 cursor-pointer"
                        >
                          {task.patient_record_code}
                        </button>
                      )}
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-sm ${
                          dueRel.tone === "overdue"
                            ? "bg-red-600 text-white"
                            : "bg-amber-500 text-white"
                        }`}
                      >
                        Due: {dueRel.text}
                        {task.due_time ? ` ${task.due_time}` : ""}
                      </span>
                      <span
                        className={`text-[10px] font-medium px-1.5 py-0.5 rounded-sm border ${
                          task.priority === "High"
                            ? "bg-red-50 text-red-700 border-red-200"
                            : "bg-blue-50 text-blue-700 border-blue-200"
                        }`}
                      >
                        {task.follow_up_type} ({task.priority})
                      </span>
                      {task.insurance_name && (
                        <span className="text-[10px] px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded border border-slate-200">
                          {task.insurance_name}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-600 flex items-center gap-1.5 flex-wrap">
                      <CopyablePhone phone={task.patient_phone} />
                      {task.practice_name && <span>• {task.practice_name}</span>}
                      {task.assigned_user_name && <span>• {task.assigned_user_name}</span>}
                      {task.last_outcome && (
                        <span>
                          • Last: {task.last_outcome} (Attempt #{task.current_attempt_number ?? 1})
                        </span>
                      )}
                    </div>
                    {task.notes && (
                      <p className="text-[11px] text-slate-600 truncate max-w-2xl" title={task.notes}>
                        {task.notes}
                      </p>
                    )}
                  </div>
                  <div className="shrink-0 flex items-center gap-1.5">
                    {canManageTeamQueue && scope === "team" && users.length > 0 && (
                      <select
                        value={task.assigned_user_id || ""}
                        onChange={(e) => handleReassign(task.id, e.target.value)}
                        className="px-2 py-1 border border-slate-200 rounded-md text-[11px] bg-white text-slate-700"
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
                    <button
                      type="button"
                      onClick={() => setChartPatientId(task.patient_id)}
                      title="Open Patient Chart"
                      className="p-1.5 border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 rounded-md cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </button>
                    {canManageTeamQueue && (
                      <button
                        type="button"
                        onClick={() => setCancelTaskModal({ task, reason: "" })}
                        title="Cancel follow-up"
                        className="p-1.5 border border-slate-200 hover:bg-red-50 hover:text-red-600 text-slate-500 rounded-md transition cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openInteractionModal(buildTaskModalOpts(urgentTasks, idx))}
                      className="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md text-[11px] font-medium shadow-xs flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
                    >
                      <PhoneCall className="w-3 h-3" />
                      <span>Log Call</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* APPOINTMENTS TABLE */}
      {!isLoading && filteredAppointments.length > 0 && (
        <div className="bg-white rounded-md border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-800">
              Appointment Follow-ups ({filteredAppointments.length})
            </h2>
            <span className="text-[11px] text-slate-500">
              Past appointments remain in Awaiting Outcome until updated
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[10.5px]">
              <thead>
                <tr className="bg-slate-50 text-slate-600 font-medium text-[10px] uppercase tracking-wide border-b border-slate-200">
                  <th className="py-2 px-1.5">Patient</th>
                  <th className="py-2 px-1 whitespace-nowrap">Phone / Acct</th>
                  <th className="py-2 px-1">Facility / Ins.</th>
                  <th className="py-2 px-1 whitespace-nowrap">Appt</th>
                  <th className="py-2 px-1">Status</th>
                  <th className="py-2 px-1 whitespace-nowrap">Owner / F/U</th>
                  <th className="py-2 px-1.5 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-800">
                {filteredAppointments.map((appt, idx) => {
                  const isActive = ACTIVE_STATUSES.has(appt.appointment_status);
                  const badgeCls =
                    STATUS_BADGE_MAP[appt.appointment_status] ||
                    "bg-slate-100 text-slate-700 border-slate-200";
                  const busy = actionBusyId === appt.id;
                  const lastRel = formatRelativePastLabel(appt.last_contact_date, currentWorkDate);
                  const dueRel = formatRelativeDueLabel(appt.next_follow_up_date, currentWorkDate);
                  return (
                    <tr
                      key={appt.id}
                      className={`transition align-middle ${
                        appt.is_awaiting_outcome
                          ? "bg-amber-50/40 hover:bg-amber-50/70"
                          : appt.is_overdue
                          ? "bg-red-50/40 hover:bg-red-50/70"
                          : "hover:bg-slate-50/80"
                      }`}
                    >
                      <td className="py-1.5 px-1.5 max-w-[125px]">
                        <div className="flex flex-col gap-0.5">
                          <div className="flex items-center gap-1 flex-wrap">
                            <button
                              type="button"
                              onClick={() => setChartPatientId(appt.patient_id)}
                              className="font-semibold text-slate-900 hover:text-blue-700 hover:underline text-left cursor-pointer"
                              title="Open patient chart"
                            >
                              {appt.patient_name}
                            </button>
                            {appt.patient_record_code && (
                              <button
                                type="button"
                                onClick={() => setChartPatientId(appt.patient_id)}
                                className="text-[9.5px] font-mono font-semibold px-1 py-0.2 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded border border-blue-200 cursor-pointer"
                                title="Open patient chart"
                              >
                                {appt.patient_record_code}
                              </button>
                            )}
                          </div>
                          {appt.rescheduled_from_date && (
                            <span className="text-[9.5px] text-indigo-600">
                              From {formatDisplayDate(appt.rescheduled_from_date)}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-1.5 px-1 text-[10px] whitespace-nowrap">
                        <div>
                          <CopyablePhone phone={appt.patient_phone} />
                        </div>
                        <div className="font-mono text-slate-500">
                          {appt.patient_account_number || appt.patient_account_masked || "—"}
                        </div>
                      </td>
                      <td className="py-1.5 px-1 max-w-[105px]">
                        <div className="text-slate-700 truncate" title={appt.practice_name || undefined}>
                          {appt.practice_name || "—"}
                        </div>
                        <div className="text-slate-500 text-[9.5px] truncate" title={appt.insurance_name || undefined}>
                          {appt.insurance_name || "—"}
                        </div>
                      </td>
                      <td className="py-1.5 px-1 font-mono text-[10px] tabular-nums whitespace-nowrap">
                        <div className="font-semibold text-slate-900">{formatDisplayDate(appt.appointment_date)}</div>
                        <div className="text-slate-500">{appt.appointment_time || "—"}</div>
                      </td>
                      <td className="py-1.5 px-1">
                        <div className="flex flex-col gap-0.5 items-start">
                          <span className={`inline-flex px-1 py-0.5 rounded-sm text-[9.5px] font-semibold border whitespace-nowrap ${badgeCls}`}>
                            {appt.appointment_status === "Pending Confirmation"
                              ? "Pending"
                              : appt.appointment_status === "Attended"
                              ? "Showed"
                              : statusDisplayLabel(appt.appointment_status)}
                          </span>
                          {appt.is_awaiting_outcome && (
                            <span className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded-sm text-[9.5px] font-semibold bg-amber-600 text-white whitespace-nowrap">
                              <AlertTriangle className="w-2.5 h-2.5" />
                              Awaiting
                            </span>
                          )}
                          {appt.is_overdue && (
                            <span className="inline-flex items-center px-1 py-0.5 rounded-sm text-[9.5px] font-semibold bg-red-600 text-white whitespace-nowrap">
                              Overdue
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-1.5 px-1 whitespace-nowrap">
                        <div className="text-slate-700 font-medium truncate max-w-[85px]" title={appt.assigned_user_name || undefined}>
                          {appt.assigned_user_name || "Unassigned"}
                        </div>
                        <div className="text-[9.5px] text-slate-500">
                          Last: <span className="font-medium text-slate-700">{lastRel}</span>
                        </div>
                        <div
                          className={`text-[9.5px] font-medium ${
                            dueRel.tone === "overdue"
                              ? "text-red-600 font-semibold"
                              : dueRel.tone === "today"
                              ? "text-amber-700 font-semibold"
                              : dueRel.tone === "soon"
                              ? "text-blue-700"
                              : "text-slate-600"
                          }`}
                        >
                          Due: {dueRel.text}
                        </div>
                      </td>
                      <td className="py-1.5 px-1.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1 flex-nowrap">
                          <button
                            type="button"
                            onClick={() => openInteractionModal(buildApptModalOpts(idx))}
                            title="Log Call"
                            className="p-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded cursor-pointer"
                          >
                            <PhoneCall className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setChartPatientId(appt.patient_id)}
                            title="View Patient Chart"
                            className="p-1.5 border border-slate-200 bg-white hover:bg-slate-100 rounded text-slate-600 cursor-pointer"
                          >
                            <Eye className="w-3 h-3" />
                          </button>

                          {canManageAppointments && isActive && appt.is_awaiting_outcome ? (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleQuickStatusUpdate(appt, "Attended")}
                                title="Mark as Attended / Showed (5s Undo)"
                                className="px-2 py-1 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <UserCheck className="w-3 h-3" />
                                <span>Showed</span>
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleQuickStatusUpdate(appt, "No-Show")}
                                title="Mark as No-Show (5s Undo)"
                                className="px-2 py-1 border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 rounded text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <UserX className="w-3 h-3" />
                                <span>No-Show</span>
                              </button>
                            </>
                          ) : canManageAppointments && isActive && appt.appointment_status === "Pending Confirmation" ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleQuickStatusUpdate(appt, "Confirmed")}
                              title="Confirm Appointment (5s Undo)"
                              className="px-2 py-1 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Confirm</span>
                            </button>
                          ) : null}

                          <button
                            type="button"
                            disabled={busy}
                            onClick={(e) => {
                              e.stopPropagation();
                              const rect = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
                              setOverflowMenu((prev) =>
                                prev?.appt.id === appt.id
                                  ? null
                                  : {
                                      appt,
                                      top: Math.min(rect.bottom + 4, window.innerHeight - 240),
                                      left: Math.max(8, Math.min(rect.right - 176, window.innerWidth - 184)),
                                    }
                              );
                            }}
                            title="More actions"
                            className="p-1.5 border border-slate-200 bg-white hover:bg-slate-100 rounded text-slate-600 cursor-pointer"
                          >
                            <MoreHorizontal className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* UPCOMING SCHEDULED CALLBACKS & REMINDERS */}
      {!isLoading && laterTasks.length > 0 && (
        <div className="bg-white rounded-md border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-800">
              Upcoming Callbacks & Reminders ({laterTasks.length})
            </h2>
          </div>
          <div className="divide-y divide-slate-100">
            {laterTasks.map((task, idx) => {
              const dueRel = formatRelativeDueLabel(task.due_date, currentWorkDate);
              return (
                <div
                  key={task.id}
                  className="p-3.5 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setChartPatientId(task.patient_id)}
                        className="text-xs font-semibold text-slate-900 hover:text-blue-700 hover:underline text-left cursor-pointer"
                        title="Open patient chart"
                      >
                        {task.patient_name}
                      </button>
                      {task.patient_record_code && (
                        <button
                          type="button"
                          onClick={() => setChartPatientId(task.patient_id)}
                          className="text-[10px] font-mono font-semibold px-1.5 py-0.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded border border-blue-200 cursor-pointer"
                          title="Open patient chart"
                        >
                          {task.patient_record_code}
                        </button>
                      )}
                      {task.insurance_name && (
                        <span className="text-[10px] px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded border border-slate-200">
                          {task.insurance_name}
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
                      <span className="text-xs text-slate-500">
                        Due: <span className="font-medium text-slate-800">{dueRel.text}</span>
                        {task.due_time && ` at ${task.due_time}`}
                      </span>
                    </div>

                    <div className="text-xs text-slate-500 flex items-center gap-1.5 flex-wrap">
                      <CopyablePhone phone={task.patient_phone} />
                      {task.practice_name && <span>• {task.practice_name}</span>}
                      {task.assigned_user_name && <span>• Owner: {task.assigned_user_name}</span>}
                      {task.last_outcome && (
                        <span>
                          • Previous: {task.last_outcome} (Attempt #{task.current_attempt_number ?? 1})
                        </span>
                      )}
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
                        type="button"
                        onClick={() => setCancelTaskModal({ task, reason: "" })}
                        title="Cancel follow-up"
                        className="p-1.5 border border-slate-200 hover:bg-red-50 hover:text-red-600 text-slate-500 rounded-md transition cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openInteractionModal(buildTaskModalOpts(laterTasks, idx))}
                      className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md text-xs font-medium shadow-xs flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <PhoneCall className="w-3.5 h-3.5" />
                      <span>Log Call</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Fixed-position ••• Overflow Menu (never clipped inside overflow-x-auto) */}
      {overflowMenu && (
        <div
          style={{ top: overflowMenu.top, left: overflowMenu.left }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-44 bg-white rounded-md shadow-lg border border-slate-200 py-1 text-xs"
        >
          {canManageAppointments && ACTIVE_STATUSES.has(overflowMenu.appt.appointment_status) && (
            <>
              {!overflowMenu.appt.is_awaiting_outcome && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const a = overflowMenu.appt;
                      setOverflowMenu(null);
                      handleQuickStatusUpdate(a, "Attended");
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-emerald-50 text-emerald-700 flex items-center gap-2 cursor-pointer"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>Mark Showed</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const a = overflowMenu.appt;
                      setOverflowMenu(null);
                      handleQuickStatusUpdate(a, "No-Show");
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-rose-50 text-rose-700 flex items-center gap-2 cursor-pointer"
                  >
                    <UserX className="w-3.5 h-3.5" />
                    <span>Mark No-Show</span>
                  </button>
                </>
              )}
              {overflowMenu.appt.is_awaiting_outcome && overflowMenu.appt.appointment_status === "Pending Confirmation" && (
                <button
                  type="button"
                  onClick={() => {
                    const a = overflowMenu.appt;
                    setOverflowMenu(null);
                    handleQuickStatusUpdate(a, "Confirmed");
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-blue-50 text-blue-700 flex items-center gap-2 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Confirm Appointment</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const a = overflowMenu.appt;
                  setOverflowMenu(null);
                  setRescheduleModal({
                    appt: a,
                    newDate: "",
                    newTime: a.appointment_time || "",
                    reason: "",
                  });
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-indigo-50 text-indigo-700 flex items-center gap-2 cursor-pointer"
              >
                <CalendarClock className="w-3.5 h-3.5" />
                <span>Reschedule</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const a = overflowMenu.appt;
                  setOverflowMenu(null);
                  setConfirmModal({ appt: a, status: "Cancelled", notes: "" });
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-red-50 text-red-700 flex items-center gap-2 cursor-pointer"
              >
                <XCircle className="w-3.5 h-3.5" />
                <span>Cancel Appointment</span>
              </button>
              <div className="my-1 border-t border-slate-100" />
            </>
          )}
          {canManageAppointments && (
            <button
              type="button"
              onClick={() => {
                const a = overflowMenu.appt;
                setOverflowMenu(null);
                setNoteModal({
                  appt: a,
                  note: "",
                  nextFollowUpDate: a.next_follow_up_date || "",
                });
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-slate-50 text-slate-700 flex items-center gap-2 cursor-pointer"
            >
              <StickyNote className="w-3.5 h-3.5" />
              <span>Add Note</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const a = overflowMenu.appt;
              setOverflowMenu(null);
              handleOpenHistory(a);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-slate-50 text-slate-700 flex items-center gap-2 cursor-pointer"
          >
            <History className="w-3.5 h-3.5" />
            <span>View History</span>
          </button>
        </div>
      )}

      {/* Confirm No-Show / Cancel Modal */}
      {confirmModal && (
        <div className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden">
            <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white">
              <h3 className="text-xs font-semibold">
                Mark Appointment as {confirmModal.status}
              </h3>
              <button type="button" onClick={() => setConfirmModal(null)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <p className="text-slate-700">
                Confirm marking <strong>{confirmModal.appt.patient_name}</strong>&apos;s appointment on{" "}
                <strong className="font-mono">{formatDisplayDate(confirmModal.appt.appointment_date)}</strong> as{" "}
                <strong className="text-red-700">{confirmModal.status}</strong>?
              </p>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Reason / Notes (Optional)
                </label>
                <textarea
                  rows={3}
                  value={confirmModal.notes}
                  onChange={(e) => setConfirmModal({ ...confirmModal, notes: e.target.value })}
                  placeholder="Enter reason or outcome note..."
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setConfirmModal(null)}
                  className="px-3 py-1.5 border border-slate-300 rounded-md text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={actionBusyId === confirmModal.appt.id}
                  onClick={() =>
                    handleQuickStatusUpdate(confirmModal.appt, confirmModal.status, confirmModal.notes)
                  }
                  className="px-3.5 py-1.5 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-md font-medium"
                >
                  Confirm {confirmModal.status}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Reschedule Appointment Modal */}
      {rescheduleModal && (
        <div className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleRescheduleSubmit}
            className="w-full max-w-md bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden"
          >
            <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white">
              <h3 className="text-xs font-semibold">Reschedule Appointment</h3>
              <button type="button" onClick={() => setRescheduleModal(null)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <p className="text-slate-600">
                Original booking for <strong>{rescheduleModal.appt.patient_name}</strong> on{" "}
                <strong className="font-mono">{formatDisplayDate(rescheduleModal.appt.appointment_date)}</strong>{" "}
                will be retained in appointment history.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    New Date <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={rescheduleModal.newDate}
                    onChange={(e) => setRescheduleModal({ ...rescheduleModal, newDate: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">New Time (Optional)</label>
                  <input
                    type="time"
                    value={rescheduleModal.newTime}
                    onChange={(e) => setRescheduleModal({ ...rescheduleModal, newTime: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Reason for Rescheduling (Optional)</label>
                <textarea
                  rows={2}
                  value={rescheduleModal.reason}
                  onChange={(e) => setRescheduleModal({ ...rescheduleModal, reason: e.target.value })}
                  placeholder="Patient requested a later slot..."
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setRescheduleModal(null)}
                  className="px-3 py-1.5 border border-slate-300 rounded-md text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionBusyId === rescheduleModal.appt.id || !rescheduleModal.newDate}
                  className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-md font-medium"
                >
                  Save New Appointment
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Add Notes Modal */}
      {noteModal && (
        <div className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleNoteSubmit}
            className="w-full max-w-md bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden"
          >
            <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white">
              <h3 className="text-xs font-semibold">Add Note — {noteModal.appt.patient_name}</h3>
              <button type="button" onClick={() => setNoteModal(null)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Note <span className="text-red-500">*</span>
                </label>
                <textarea
                  required
                  rows={3}
                  value={noteModal.note}
                  onChange={(e) => setNoteModal({ ...noteModal, note: e.target.value })}
                  placeholder="Enter follow-up note..."
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
              {ACTIVE_STATUSES.has(noteModal.appt.appointment_status) && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Next Follow-up Date (Optional)
                  </label>
                  <input
                    type="date"
                    value={noteModal.nextFollowUpDate}
                    onChange={(e) => setNoteModal({ ...noteModal, nextFollowUpDate: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                  />
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setNoteModal(null)}
                  className="px-3 py-1.5 border border-slate-300 rounded-md text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionBusyId === noteModal.appt.id || !noteModal.note.trim()}
                  className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-md font-medium"
                >
                  Save Note
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Cancel Follow-up Task Modal */}
      {cancelTaskModal && (
        <div className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleConfirmCancelTask}
            className="w-full max-w-md bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden"
          >
            <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white">
              <h3 className="text-xs font-semibold">Cancel Follow-up Task</h3>
              <button type="button" onClick={() => setCancelTaskModal(null)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <p className="text-slate-700">
                Reason for cancelling follow-up for <strong>{cancelTaskModal.task.patient_name}</strong>?
              </p>
              <textarea
                required
                minLength={3}
                rows={3}
                value={cancelTaskModal.reason}
                onChange={(e) => setCancelTaskModal({ ...cancelTaskModal, reason: e.target.value })}
                placeholder="Enter cancellation reason (min 3 characters)..."
                className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
              />
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setCancelTaskModal(null)}
                  className="px-3 py-1.5 border border-slate-300 rounded-md text-slate-600"
                >
                  Keep Task
                </button>
                <button
                  type="submit"
                  disabled={cancelTaskModal.reason.trim().length < 3}
                  className="px-3.5 py-1.5 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-md font-medium"
                >
                  Cancel Follow-up
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Appointment History Timeline Modal */}
      {historyModal && (
        <div className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-lg max-h-[85vh] flex flex-col bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden">
            <div className="shrink-0 bg-slate-900 px-4 py-3 flex items-center justify-between text-white">
              <div>
                <h3 className="text-xs font-semibold">
                  Appointment History — {historyModal.appt.patient_name}
                </h3>
                <p className="text-[11px] text-slate-400 font-mono">
                  Current: {formatDisplayDate(historyModal.appt.appointment_date)}{" "}
                  {historyModal.appt.appointment_time || ""} • {statusDisplayLabel(historyModal.appt.appointment_status)}
                </p>
              </div>
              <button type="button" onClick={() => setHistoryModal(null)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto p-4 divide-y divide-slate-100 text-xs">
              {historyModal.loading ? (
                <div className="py-8 text-center text-slate-400">Loading history...</div>
              ) : historyModal.items.length === 0 ? (
                <div className="py-8 text-center text-slate-400">No history entries recorded yet.</div>
              ) : (
                historyModal.items.map((h) => (
                  <div key={h.id} className="py-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {h.event_type.replace(/_/g, " ")}
                      </span>
                      <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                        {formatDisplayDateTime(h.changed_at)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600">
                      {h.previous_status ? `${h.previous_status} → ` : ""}
                      <span className="font-medium text-blue-700">{h.new_status}</span>
                      {h.changed_by_name && ` • by ${h.changed_by_name}`}
                    </div>
                    {(h.old_appointment_date || h.new_appointment_date) &&
                      h.old_appointment_date !== h.new_appointment_date && (
                        <div className="text-[11px] font-mono text-indigo-700">
                          {h.old_appointment_date ? formatDisplayDate(h.old_appointment_date) : "—"}
                          {h.old_appointment_time ? ` ${h.old_appointment_time}` : ""} →{" "}
                          {h.new_appointment_date ? formatDisplayDate(h.new_appointment_date) : "—"}
                          {h.new_appointment_time ? ` ${h.new_appointment_time}` : ""}
                        </div>
                      )}
                    {h.reason && (
                      <p className="text-[11px] text-slate-600 bg-slate-50 p-2 rounded border border-slate-200">
                        {h.reason}
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>
            <div className="shrink-0 p-3 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setHistoryModal(null)}
                className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md text-xs font-medium"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <PatientChartModal
        patientId={chartPatientId}
        onClose={() => setChartPatientId(null)}
        onUpdated={loadQueues}
      />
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
