"use client";

import React, { useState, useEffect, useCallback } from "react";
import { apiClient } from "@/lib/api";
import { formatDisplayDate, formatDisplayDateTime } from "@/lib/date";
import { showToast } from "@/lib/toast";
import { useAuth } from "@/features/auth/AuthContext";
import { useInteractionModal } from "@/components/interactions/InteractionModalContext";
import { InsuranceNameInput } from "@/components/ui/InsuranceNameInput";
import {
  X,
  Pencil,
  PhoneCall,
  Calendar,
  History,
  CheckCircle2,
  UserCheck,
  UserX,
  CalendarClock,
  XCircle,
  StickyNote,
  AlertTriangle,
  MessageSquare,
} from "lucide-react";

export interface ChartPatient {
  id: string;
  record_code?: string | null;
  practice_id: string;
  practice_name?: string | null;
  full_name: string;
  phone_number: string;
  email?: string | null;
  insurance_name?: string | null;
  account_number?: string | null;
  account_number_masked?: string | null;
  is_active?: boolean;
  created_at?: string;
}

interface PracticeOption {
  id: string;
  name: string;
  practice_code: string;
}

interface InteractionHistoryItem {
  id: string;
  work_date: string;
  interaction_timestamp: string;
  call_direction: string;
  call_source?: string;
  attempt_number: number;
  call_outcome: string;
  notes: string;
  employee_name?: string;
  is_production_credited: boolean;
  credit_value: string;
  credit_reason?: string;
}

interface AppointmentItem {
  id: string;
  appointment_date: string;
  appointment_time?: string | null;
  appointment_status: string;
  practice_name?: string | null;
  assigned_user_name?: string | null;
  next_follow_up_date?: string | null;
  rescheduled_from_date?: string | null;
  is_awaiting_outcome?: boolean;
  is_overdue?: boolean;
  notes?: string | null;
}

interface ChartHistoryItem {
  id: string;
  category: "chart" | "appointment" | string;
  event_type: string;
  summary: string;
  details?: string | null;
  changed_by_name?: string | null;
  timestamp: string;
  appointment_id?: string | null;
}

interface PatientChartModalProps {
  patientId: string | null;
  initialPatient?: ChartPatient | null;
  initialTab?: "interactions" | "appointments" | "history";
  openEditInitially?: boolean;
  onClose: () => void;
  onUpdated?: () => void;
}

const ACTIVE_APPT_STATUSES = new Set(["Pending Confirmation", "Confirmed"]);

const STATUS_BADGE_MAP: Record<string, string> = {
  "Pending Confirmation": "bg-amber-50 text-amber-700 border-amber-200",
  Confirmed: "bg-blue-50 text-blue-700 border-blue-200",
  Attended: "bg-emerald-50 text-emerald-700 border-emerald-200",
  "No-Show": "bg-rose-50 text-rose-700 border-rose-200",
  Cancelled: "bg-red-50 text-red-700 border-red-200",
  Rescheduled: "bg-indigo-50 text-indigo-700 border-indigo-200",
};

function statusLabel(status: string): string {
  return status === "Attended" ? "Attended / Showed" : status;
}

export function PatientChartModal({
  patientId,
  initialPatient = null,
  initialTab = "interactions",
  openEditInitially = false,
  onClose,
  onUpdated,
}: PatientChartModalProps) {
  const { hasRole, hasPermission } = useAuth();
  const { openInteractionModal } = useInteractionModal();
  const canEditPatient =
    hasRole("admin") ||
    hasRole("management") ||
    hasPermission("patients:update");
  const canManageAppointments =
    hasRole("admin") ||
    hasRole("management") ||
    hasRole("manager") ||
    hasRole("supervisor") ||
    hasPermission("appointments:manage");

  const [patient, setPatient] = useState<ChartPatient | null>(initialPatient);
  const [activeTab, setActiveTab] = useState<"interactions" | "appointments" | "history">(initialTab);
  const [interactions, setInteractions] = useState<InteractionHistoryItem[]>([]);
  const [appointments, setAppointments] = useState<AppointmentItem[]>([]);
  const [history, setHistory] = useState<ChartHistoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  // Edit Patient inline form state
  const [isEditing, setIsEditing] = useState(openEditInitially);
  const [practices, setPractices] = useState<PracticeOption[]>([]);
  const [editForm, setEditForm] = useState({
    full_name: "",
    phone_number: "",
    account_number: "",
    practice_id: "",
    email: "",
    insurance_name: "",
  });
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Inline appointment action panels inside the chart
  const [busyApptId, setBusyApptId] = useState<string | null>(null);
  const [inlineAction, setInlineAction] = useState<
    | { type: "reschedule"; appt: AppointmentItem; newDate: string; newTime: string; reason: string }
    | { type: "status"; appt: AppointmentItem; status: "No-Show" | "Cancelled"; notes: string }
    | { type: "note"; appt: AppointmentItem; note: string; nextFollowUpDate: string }
    | null
  >(null);

  const populateEditForm = useCallback((p: ChartPatient) => {
    setEditForm({
      full_name: p.full_name || "",
      phone_number: p.phone_number || "",
      account_number: p.account_number || "",
      practice_id: p.practice_id || "",
      email: p.email || "",
      insurance_name: p.insurance_name || "",
    });
  }, []);

  const loadChart = useCallback(
    async (targetId: string) => {
      setIsLoading(true);
      try {
        const [patData, intData, apptData, histData] = await Promise.all([
          apiClient.get<ChartPatient>(`/patients/${targetId}`),
          apiClient.get<InteractionHistoryItem[]>(`/interactions/patient/${targetId}`).catch(() => []),
          apiClient.get<AppointmentItem[]>(`/appointments/patient/${targetId}`).catch(() => []),
          apiClient.get<ChartHistoryItem[]>(`/patients/${targetId}/history`).catch(() => []),
        ]);
        setPatient(patData);
        populateEditForm(patData);
        setInteractions(intData || []);
        setAppointments(apptData || []);
        setHistory(histData || []);
      } catch (err: any) {
        showToast(err?.message || "Failed to load patient chart", "error");
      } finally {
        setIsLoading(false);
      }
    },
    [populateEditForm]
  );

  useEffect(() => {
    if (!patientId) return;
    setActiveTab(initialTab);
    setIsEditing(openEditInitially);
    setInlineAction(null);
    if (initialPatient && initialPatient.id === patientId) {
      setPatient(initialPatient);
      populateEditForm(initialPatient);
    }
    loadChart(patientId);
  }, [patientId, initialPatient, initialTab, openEditInitially, loadChart, populateEditForm]);

  useEffect(() => {
    if (!patientId || !isEditing || practices.length > 0) return;
    apiClient
      .get<PracticeOption[]>("/practices")
      .then((list) => setPractices(list || []))
      .catch((err: any) => showToast(err?.message || "Failed to load facilities", "error"));
  }, [patientId, isEditing, practices.length]);

  useEffect(() => {
    if (!patientId) return;
    const refresh = () => loadChart(patientId);
    window.addEventListener("interaction_logged", refresh);
    window.addEventListener("appointment_updated", refresh);
    window.addEventListener("patient_updated", refresh);
    return () => {
      window.removeEventListener("interaction_logged", refresh);
      window.removeEventListener("appointment_updated", refresh);
      window.removeEventListener("patient_updated", refresh);
    };
  }, [patientId, loadChart]);

  useEffect(() => {
    if (!patientId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [patientId, onClose]);

  if (!patientId) return null;

  const notifyAll = () => {
    window.dispatchEvent(new CustomEvent("patient_updated"));
    window.dispatchEvent(new CustomEvent("appointment_updated"));
    window.dispatchEvent(new CustomEvent("follow_up_updated"));
    if (onUpdated) onUpdated();
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!patient) return;
    setIsSavingEdit(true);
    try {
      const updated = await apiClient.patch<ChartPatient>(`/patients/${patient.id}`, {
        full_name: editForm.full_name.trim(),
        phone_number: editForm.phone_number.trim(),
        account_number: editForm.account_number.trim(),
        practice_id: editForm.practice_id || undefined,
        email: editForm.email.trim() || null,
        insurance_name: editForm.insurance_name.trim() || null,
      });
      setPatient(updated);
      populateEditForm(updated);
      setIsEditing(false);
      showToast("Patient chart updated & logged in history", "success");
      await loadChart(patient.id);
      notifyAll();
    } catch (err: any) {
      showToast(err?.message || "Failed to update patient", "error");
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleStatusUpdate = async (
    appt: AppointmentItem,
    newStatus: "Confirmed" | "Attended" | "No-Show" | "Cancelled",
    notes?: string
  ) => {
    setBusyApptId(appt.id);
    try {
      await apiClient.patch(`/appointments/${appt.id}/status`, {
        status: newStatus,
        notes: notes?.trim() || undefined,
      });
      showToast(`Appointment marked as ${statusLabel(newStatus)}`, "success");
      setInlineAction(null);
      await loadChart(patientId);
      notifyAll();
    } catch (err: any) {
      showToast(err?.message || "Failed to update appointment", "error");
    } finally {
      setBusyApptId(null);
    }
  };

  const handleReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inlineAction || inlineAction.type !== "reschedule" || !inlineAction.newDate) return;
    setBusyApptId(inlineAction.appt.id);
    try {
      await apiClient.post(`/appointments/${inlineAction.appt.id}/reschedule`, {
        new_appointment_date: inlineAction.newDate,
        new_appointment_time: inlineAction.newTime || undefined,
        reason: inlineAction.reason.trim() || undefined,
      });
      showToast("Appointment rescheduled (history preserved)", "success");
      setInlineAction(null);
      await loadChart(patientId);
      notifyAll();
    } catch (err: any) {
      showToast(err?.message || "Failed to reschedule appointment", "error");
    } finally {
      setBusyApptId(null);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inlineAction || inlineAction.type !== "note" || !inlineAction.note.trim()) return;
    setBusyApptId(inlineAction.appt.id);
    try {
      await apiClient.post(`/appointments/${inlineAction.appt.id}/notes`, {
        note: inlineAction.note.trim(),
        next_follow_up_date: inlineAction.nextFollowUpDate || undefined,
      });
      showToast("Note added to appointment", "success");
      setInlineAction(null);
      await loadChart(patientId);
      notifyAll();
    } catch (err: any) {
      showToast(err?.message || "Failed to add note", "error");
    } finally {
      setBusyApptId(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={patient?.full_name ? `Patient Chart: ${patient.full_name}` : "Patient Chart"}
      className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-3xl max-h-[90vh] flex flex-col bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden">
        {/* Header */}
        <div className="shrink-0 bg-slate-900 px-4 py-3 flex flex-wrap items-start justify-between gap-2 text-white border-b border-slate-800">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold flex items-center gap-2 flex-wrap">
              <span>{patient?.full_name || "Patient Chart"}</span>
              {patient?.record_code && (
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-blue-300 border border-slate-700">
                  {patient.record_code}
                </span>
              )}
            </h3>
            {patient && (
              <p className="text-[11px] text-slate-300 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-mono tabular-nums">{patient.phone_number}</span>
                {(patient.account_number || patient.account_number_masked) && (
                  <span className="font-mono">
                    • {patient.account_number || patient.account_number_masked}
                  </span>
                )}
                {patient.practice_name && <span>• {patient.practice_name}</span>}
                {patient.insurance_name && <span>• {patient.insurance_name}</span>}
                {patient.email && <span className="text-slate-400">• {patient.email}</span>}
              </p>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {canEditPatient && patient && (
              <button
                type="button"
                onClick={() => {
                  populateEditForm(patient);
                  setIsEditing((prev) => !prev);
                }}
                className={`px-2.5 py-1 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 transition cursor-pointer ${
                  isEditing
                    ? "bg-blue-600 border-blue-500 text-white"
                    : "bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200"
                }`}
              >
                <Pencil className="w-3 h-3" />
                <span>{isEditing ? "Editing..." : "Edit Patient"}</span>
              </button>
            )}
            {patient && (
              <button
                type="button"
                onClick={() =>
                  openInteractionModal({
                    patientId: patient.id,
                    onSuccess: () => {
                      loadChart(patient.id);
                      notifyAll();
                    },
                  })
                }
                className="px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-medium inline-flex items-center gap-1 transition cursor-pointer"
              >
                <PhoneCall className="w-3 h-3" />
                <span>Log Interaction</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded-md hover:bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Inline Edit Patient Section */}
        {isEditing && patient && (
          <form
            onSubmit={handleSaveEdit}
            className="shrink-0 max-h-[45vh] overflow-y-auto p-4 bg-blue-50/40 border-b border-blue-200 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900">Edit Patient Information</span>
              <span className="text-[11px] text-slate-500">All updates are recorded in History</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="font-medium block mb-1 text-slate-700">Full Name *</label>
                <input
                  required
                  type="text"
                  value={editForm.full_name}
                  onChange={(e) => setEditForm({ ...editForm, full_name: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="font-medium block mb-1 text-slate-700">Phone Number *</label>
                <input
                  required
                  type="text"
                  value={editForm.phone_number}
                  onChange={(e) => setEditForm({ ...editForm, phone_number: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="font-medium block mb-1 text-slate-700">Account #</label>
                <input
                  type="text"
                  value={editForm.account_number}
                  onChange={(e) => setEditForm({ ...editForm, account_number: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="font-medium block mb-1 text-slate-700">Practice / Facility *</label>
                <select
                  required
                  value={editForm.practice_id}
                  onChange={(e) => setEditForm({ ...editForm, practice_id: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md"
                >
                  {practices.length === 0 && patient.practice_id && (
                    <option value={patient.practice_id}>{patient.practice_name || "Current facility"}</option>
                  )}
                  {practices.map((pr) => (
                    <option key={pr.id} value={pr.id}>
                      {pr.name} ({pr.practice_code})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-medium block mb-1 text-slate-700">Email</label>
                <input
                  type="email"
                  value={editForm.email}
                  onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="font-medium block mb-1 text-slate-700">Insurance Name</label>
                <InsuranceNameInput
                  value={editForm.insurance_name}
                  onChange={(val) => setEditForm({ ...editForm, insurance_name: val })}
                  placeholder="e.g. Aetna, Medicare..."
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  populateEditForm(patient);
                  setIsEditing(false);
                }}
                className="px-3 py-1 bg-white border border-slate-300 rounded-md text-slate-600 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSavingEdit}
                className="px-3.5 py-1 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-md font-medium cursor-pointer"
              >
                {isSavingEdit ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </form>
        )}

        {/* Tabs */}
        <div className="shrink-0 flex border-b border-slate-200 bg-slate-50 px-4 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab("interactions")}
            className={`px-3 py-2 font-medium border-b-2 transition inline-flex items-center gap-1.5 cursor-pointer ${
              activeTab === "interactions"
                ? "border-blue-600 text-blue-600"
                : "border-transparent text-slate-500 hover:text-slate-900"
            }`}
          >
            <MessageSquare className="w-3 h-3" />
            <span>Interactions ({interactions.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("appointments")}
            className={`px-3 py-2 font-medium border-b-2 transition inline-flex items-center gap-1.5 cursor-pointer ${
              activeTab === "appointments"
                ? "border-blue-600 text-blue-600"
                : "border-transparent text-slate-500 hover:text-slate-900"
            }`}
          >
            <Calendar className="w-3 h-3" />
            <span>Appointments ({appointments.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("history")}
            className={`px-3 py-2 font-medium border-b-2 transition inline-flex items-center gap-1.5 cursor-pointer ${
              activeTab === "history"
                ? "border-blue-600 text-blue-600"
                : "border-transparent text-slate-500 hover:text-slate-900"
            }`}
          >
            <History className="w-3 h-3" />
            <span>History ({history.length})</span>
          </button>
          {interactions.some((i) => i.call_direction === "Outgoing") && (
            <span className="ml-auto self-center text-[10px] font-mono font-semibold px-2 py-0.5 rounded bg-slate-200/70 text-slate-700">
              {interactions.filter((i) => i.call_direction === "Outgoing").length} outgoing{" "}
              {interactions.filter((i) => i.call_direction === "Outgoing").length === 1 ? "attempt" : "attempts"}
            </span>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 divide-y divide-slate-100">
          {isLoading && !patient ? (
            <div className="py-10 text-center text-slate-500 text-xs">Loading patient chart...</div>
          ) : activeTab === "interactions" ? (
            interactions.length === 0 ? (
              <div className="py-10 text-center text-slate-400 text-xs">No interactions logged yet.</div>
            ) : (
              interactions.map((item) => (
                <div key={item.id} className="py-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${
                          item.is_production_credited
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : "bg-slate-100 text-slate-600 border-slate-200"
                        }`}
                      >
                        Credit: {item.credit_value}
                      </span>
                      <span className="text-xs font-semibold text-slate-900">
                        {item.call_direction === "Outgoing"
                          ? `Attempt #${item.attempt_number} • Outgoing`
                          : "Incoming"}
                        {item.call_source ? ` • ${item.call_source}` : ""}
                      </span>
                      <span className="text-xs text-slate-500 font-mono tabular-nums">
                        ({formatDisplayDate(item.work_date)})
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                      {formatDisplayDateTime(item.interaction_timestamp)}
                    </span>
                  </div>
                  <div className="text-xs font-medium text-blue-700">
                    {item.call_outcome} {item.employee_name && `• ${item.employee_name}`}
                  </div>
                  <p className="text-xs text-slate-600 bg-slate-50 p-2 rounded border border-slate-200">
                    {item.notes}
                  </p>
                </div>
              ))
            )
          ) : activeTab === "appointments" ? (
            appointments.length === 0 ? (
              <div className="py-10 text-center text-slate-400 text-xs">No appointments recorded yet.</div>
            ) : (
              appointments.map((appt) => {
                const isActive = ACTIVE_APPT_STATUSES.has(appt.appointment_status);
                const busy = busyApptId === appt.id;
                const badgeCls =
                  STATUS_BADGE_MAP[appt.appointment_status] ||
                  "bg-slate-100 text-slate-700 border-slate-200";
                const activeInline = inlineAction?.appt.id === appt.id ? inlineAction : null;
                return (
                  <div key={appt.id} className="py-3 space-y-2 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-slate-900 font-mono tabular-nums">
                            {formatDisplayDate(appt.appointment_date)}{" "}
                            {appt.appointment_time && `at ${appt.appointment_time}`}
                          </span>
                          <span className={`px-1.5 py-0.5 rounded-sm text-[10px] font-semibold border ${badgeCls}`}>
                            {statusLabel(appt.appointment_status)}
                          </span>
                          {appt.is_awaiting_outcome && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm text-[10px] font-semibold bg-amber-600 text-white">
                              <AlertTriangle className="w-2.5 h-2.5" />
                              Awaiting Outcome
                            </span>
                          )}
                          {appt.is_overdue && (
                            <span className="px-1.5 py-0.5 rounded-sm text-[10px] font-semibold bg-red-600 text-white">
                              Overdue
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {appt.practice_name || "—"}
                          {appt.assigned_user_name && ` • Owner: ${appt.assigned_user_name}`}
                          {appt.next_follow_up_date &&
                            ` • Next F/U: ${formatDisplayDate(appt.next_follow_up_date)}`}
                          {appt.rescheduled_from_date &&
                            ` • Rescheduled from ${formatDisplayDate(appt.rescheduled_from_date)}`}
                        </div>
                        {appt.notes && (
                          <p className="text-[11px] text-slate-600 bg-slate-50 p-2 rounded border border-slate-200 mt-1 whitespace-pre-line">
                            {appt.notes}
                          </p>
                        )}
                      </div>

                      {/* Inline Action Controls */}
                      <div className="flex flex-wrap items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            openInteractionModal({
                              patientId: patientId,
                              appointmentId: appt.id,
                              onSuccess: () => {
                                loadChart(patientId);
                                notifyAll();
                              },
                            })
                          }
                          title="Log Interaction for this appointment"
                          className="p-1 bg-slate-900 hover:bg-slate-800 text-white rounded cursor-pointer"
                        >
                          <PhoneCall className="w-3.5 h-3.5" />
                        </button>
                        {canManageAppointments && isActive && appt.appointment_status === "Pending Confirmation" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleStatusUpdate(appt, "Confirmed")}
                            className="px-1.5 py-1 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded text-[10px] font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Confirm</span>
                          </button>
                        )}
                        {canManageAppointments && isActive && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleStatusUpdate(appt, "Attended")}
                              title="Mark as Attended / Showed"
                              className="p-1 border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded cursor-pointer"
                            >
                              <UserCheck className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                setInlineAction({ type: "status", appt, status: "No-Show", notes: "" })
                              }
                              title="Mark as No-Show"
                              className="p-1 border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded cursor-pointer"
                            >
                              <UserX className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                setInlineAction({
                                  type: "reschedule",
                                  appt,
                                  newDate: "",
                                  newTime: appt.appointment_time || "",
                                  reason: "",
                                })
                              }
                              title="Reschedule Appointment"
                              className="p-1 border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded cursor-pointer"
                            >
                              <CalendarClock className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                setInlineAction({ type: "status", appt, status: "Cancelled", notes: "" })
                              }
                              title="Cancel Appointment"
                              className="p-1 border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 rounded cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        {canManageAppointments && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              setInlineAction({
                                type: "note",
                                appt,
                                note: "",
                                nextFollowUpDate: appt.next_follow_up_date || "",
                              })
                            }
                            title="Add Note"
                            className="p-1 border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 rounded cursor-pointer"
                          >
                            <StickyNote className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Inline Action Form */}
                    {activeInline?.type === "status" && (
                      <div className="p-2.5 bg-red-50/60 border border-red-200 rounded-md space-y-2 text-[11px]">
                        <div className="font-semibold text-red-800">
                          Confirm marking as {activeInline.status}
                        </div>
                        <textarea
                          rows={2}
                          value={activeInline.notes}
                          onChange={(e) =>
                            setInlineAction({ ...activeInline, notes: e.target.value })
                          }
                          placeholder="Optional reason or note..."
                          className="w-full px-2.5 py-1.5 bg-white border border-red-200 rounded"
                        />
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setInlineAction(null)}
                            className="px-2.5 py-1 bg-white border border-slate-300 rounded text-slate-600 cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              handleStatusUpdate(appt, activeInline.status, activeInline.notes)
                            }
                            className="px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white rounded font-medium cursor-pointer"
                          >
                            Confirm {activeInline.status}
                          </button>
                        </div>
                      </div>
                    )}

                    {activeInline?.type === "reschedule" && (
                      <form
                        onSubmit={handleReschedule}
                        className="p-2.5 bg-indigo-50/60 border border-indigo-200 rounded-md space-y-2 text-[11px]"
                      >
                        <div className="font-semibold text-indigo-900">
                          Reschedule (retains original record in history)
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="date"
                            required
                            value={activeInline.newDate}
                            onChange={(e) =>
                              setInlineAction({ ...activeInline, newDate: e.target.value })
                            }
                            className="px-2 py-1 bg-white border border-indigo-200 rounded font-mono"
                          />
                          <input
                            type="time"
                            value={activeInline.newTime}
                            onChange={(e) =>
                              setInlineAction({ ...activeInline, newTime: e.target.value })
                            }
                            className="px-2 py-1 bg-white border border-indigo-200 rounded font-mono"
                          />
                        </div>
                        <input
                          type="text"
                          value={activeInline.reason}
                          onChange={(e) =>
                            setInlineAction({ ...activeInline, reason: e.target.value })
                          }
                          placeholder="Reason for rescheduling (optional)"
                          className="w-full px-2 py-1 bg-white border border-indigo-200 rounded"
                        />
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setInlineAction(null)}
                            className="px-2.5 py-1 bg-white border border-slate-300 rounded text-slate-600 cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={busy || !activeInline.newDate}
                            className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded font-medium cursor-pointer"
                          >
                            Save New Date
                          </button>
                        </div>
                      </form>
                    )}

                    {activeInline?.type === "note" && (
                      <form
                        onSubmit={handleAddNote}
                        className="p-2.5 bg-slate-50 border border-slate-200 rounded-md space-y-2 text-[11px]"
                      >
                        <textarea
                          required
                          rows={2}
                          value={activeInline.note}
                          onChange={(e) =>
                            setInlineAction({ ...activeInline, note: e.target.value })
                          }
                          placeholder="Add follow-up note..."
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          {ACTIVE_APPT_STATUSES.has(appt.appointment_status) ? (
                            <label className="inline-flex items-center gap-1.5 text-slate-600">
                              <span>Next F/U:</span>
                              <input
                                type="date"
                                value={activeInline.nextFollowUpDate}
                                onChange={(e) =>
                                  setInlineAction({
                                    ...activeInline,
                                    nextFollowUpDate: e.target.value,
                                  })
                                }
                                className="px-2 py-1 bg-white border border-slate-300 rounded font-mono"
                              />
                            </label>
                          ) : (
                            <span />
                          )}
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => setInlineAction(null)}
                              className="px-2.5 py-1 bg-white border border-slate-300 rounded text-slate-600 cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={busy || !activeInline.note.trim()}
                              className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded font-medium cursor-pointer"
                            >
                              Save Note
                            </button>
                          </div>
                        </div>
                      </form>
                    )}
                  </div>
                );
              })
            )
          ) : history.length === 0 ? (
            <div className="py-10 text-center text-slate-400 text-xs">
              No chart or appointment changes logged yet.
            </div>
          ) : (
            history.map((entry) => (
              <div key={entry.id} className="py-2.5 space-y-1 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                        entry.category === "chart"
                          ? "bg-blue-50 text-blue-700 border-blue-200"
                          : "bg-indigo-50 text-indigo-700 border-indigo-200"
                      }`}
                    >
                      {entry.category === "chart" ? "Chart" : "Appointment"}
                    </span>
                    <span className="font-semibold text-slate-900">{entry.summary}</span>
                  </div>
                  <span className="text-[10px] font-mono text-slate-400 tabular-nums shrink-0">
                    {formatDisplayDateTime(entry.timestamp)}
                  </span>
                </div>
                {entry.changed_by_name && (
                  <div className="text-[11px] text-slate-500">by {entry.changed_by_name}</div>
                )}
                {entry.details && (
                  <p className="text-[11px] text-slate-600 bg-slate-50 p-2 rounded border border-slate-200">
                    {entry.details}
                  </p>
                )}
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
          <span className="text-[11px] text-slate-500">
            All patient info edits and appointment updates are tracked in History.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-md shadow-xs cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
