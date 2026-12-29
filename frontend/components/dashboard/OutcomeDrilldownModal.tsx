"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { apiClient } from "@/lib/api";
import { formatDisplayDate, formatDisplayDateTime } from "@/lib/date";
import { showToast } from "@/lib/toast";
import { useAuth } from "@/features/auth/AuthContext";
import { useInteractionModal } from "@/components/interactions/InteractionModalContext";
import {
  X,
  Search,
  Calendar,
  ChevronLeft,
  ChevronRight,
  ArrowUpDown,
  PhoneIncoming,
  PhoneOutgoing,
} from "lucide-react";

export interface OutcomeFilterConfig {
  label: string;
  outcome?: string;
  callDirection?: "Incoming" | "Outgoing";
  credited?: boolean;
  uniquePatients?: boolean;
  expectedCount?: number;
}

interface OutcomeRow {
  interaction_id: string;
  patient_id: string;
  patient_record_code?: string | null;
  patient_name: string;
  phone_number: string;
  account_number?: string | null;
  account_number_masked?: string | null;
  practice_id: string;
  practice_name?: string | null;
  insurance_name?: string | null;
  work_date: string;
  interaction_timestamp: string;
  call_direction: string;
  call_source?: string | null;
  attempt_number: number;
  call_outcome: string;
  employee_id: string;
  employee_name?: string | null;
  notes: string;
  current_status: string;
  appointment_id?: string | null;
  appointment_date?: string | null;
  appointment_time?: string | null;
  is_production_credited: boolean;
  credit_value: string;
}

interface OutcomeResponse {
  items: OutcomeRow[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

interface PracticeOption {
  id: string;
  name: string;
  practice_code: string;
}

interface OutcomeDrilldownModalProps {
  filter: OutcomeFilterConfig | null;
  initialStartDate: string;
  initialEndDate: string;
  employeeId?: string;
  onClose: () => void;
  onUpdated?: () => void;
}

const STATUS_BADGE_CLASSES: Record<string, string> = {
  "Pending Confirmation": "bg-amber-50 text-amber-700 border-amber-200",
  Confirmed: "bg-blue-50 text-blue-700 border-blue-200",
  Attended: "bg-emerald-50 text-emerald-700 border-emerald-200",
  "No-Show": "bg-rose-50 text-rose-700 border-rose-200",
  Cancelled: "bg-red-50 text-red-700 border-red-200",
  Cancellation: "bg-red-50 text-red-700 border-red-200",
  Rescheduled: "bg-indigo-50 text-indigo-700 border-indigo-200",
  "Appointment Booked": "bg-emerald-50 text-emerald-700 border-emerald-200",
  Voicemail: "bg-slate-100 text-slate-700 border-slate-200",
  "Call Back": "bg-amber-50 text-amber-700 border-amber-200",
};

const APPOINTMENT_STATUS_OPTIONS = [
  { value: "Pending Confirmation", label: "Pending Confirmation" },
  { value: "Confirmed", label: "Confirmed" },
  { value: "Attended", label: "Attended / Showed" },
  { value: "No-Show", label: "No-Show" },
  { value: "Cancelled", label: "Cancelled" },
];

export function OutcomeDrilldownModal({
  filter,
  initialStartDate,
  initialEndDate,
  employeeId,
  onClose,
  onUpdated,
}: OutcomeDrilldownModalProps) {
  const { hasRole, hasPermission } = useAuth();
  const { openInteractionModal } = useInteractionModal();
  const canManageAppointments =
    hasRole("admin") ||
    hasRole("management") ||
    hasRole("manager") ||
    hasRole("supervisor") ||
    hasPermission("appointments:manage");

  const [rows, setRows] = useState<OutcomeRow[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [startDate, setStartDate] = useState(initialStartDate);
  const [endDate, setEndDate] = useState(initialEndDate);
  const [practiceId, setPracticeId] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [sort, setSort] = useState<"desc" | "asc">("desc");
  const [practices, setPractices] = useState<PracticeOption[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [busyApptId, setBusyApptId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seqRef = useRef(0);

  const handleStatusChange = async (row: OutcomeRow, newStatus: string) => {
    if (!row.appointment_id || newStatus === row.current_status) return;
    const apptId = row.appointment_id;
    const prevStatus = row.current_status;
    setBusyApptId(apptId);
    try {
      await apiClient.patch(`/appointments/${apptId}/status`, { status: newStatus });
      setRows((prev) =>
        prev.map((r) => (r.appointment_id === apptId ? { ...r, current_status: newStatus } : r))
      );
      window.dispatchEvent(new CustomEvent("appointment_updated"));
      window.dispatchEvent(new CustomEvent("follow_up_updated"));
      if (onUpdated) onUpdated();

      const label = newStatus === "Attended" ? "Attended / Showed" : newStatus;
      const canRevert = APPOINTMENT_STATUS_OPTIONS.some((o) => o.value === prevStatus);
      showToast(
        `Updated ${row.patient_name} to ${label}`,
        "success",
        canRevert
          ? {
              actionLabel: "Undo",
              durationMs: 5000,
              onAction: async () => {
                try {
                  await apiClient.patch(`/appointments/${apptId}/status`, {
                    status: prevStatus,
                    notes: `Reverted from ${label}`,
                  });
                  setRows((prev) =>
                    prev.map((r) =>
                      r.appointment_id === apptId ? { ...r, current_status: prevStatus } : r
                    )
                  );
                  window.dispatchEvent(new CustomEvent("appointment_updated"));
                  window.dispatchEvent(new CustomEvent("follow_up_updated"));
                  if (onUpdated) onUpdated();
                  showToast(
                    `Reverted ${row.patient_name} to ${prevStatus === "Attended" ? "Attended / Showed" : prevStatus}`,
                    "info"
                  );
                } catch (err: any) {
                  showToast(err?.message || "Failed to undo status change", "error");
                }
              },
            }
          : undefined
      );
    } catch (err: any) {
      showToast(err?.message || "Failed to update status", "error");
    } finally {
      setBusyApptId(null);
    }
  };

  // Sync local filters whenever modal opens for a new outcome counter
  useEffect(() => {
    if (!filter) return;
    setStartDate(initialStartDate);
    setEndDate(initialEndDate);
    setPracticeId("");
    setSearchInput("");
    setDebouncedQuery("");
    setSort("desc");
    setPage(1);
  }, [filter, initialStartDate, initialEndDate]);

  useEffect(() => {
    if (!filter) return;
    const trimmed = searchInput.trim();
    if (trimmed === debouncedQuery) return;
    const t = setTimeout(() => {
      setDebouncedQuery(trimmed);
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [filter, searchInput, debouncedQuery]);

  useEffect(() => {
    if (!filter || practices.length > 0) return;
    apiClient
      .get<PracticeOption[]>("/practices?include_inactive=true")
      .then((list) => setPractices(list || []))
      .catch(() => {});
  }, [filter, practices.length]);

  const loadRows = useCallback(async () => {
    if (!filter) return;
    const seq = ++seqRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (filter.outcome) params.append("outcome", filter.outcome);
      if (filter.callDirection) params.append("call_direction", filter.callDirection);
      if (filter.credited !== undefined) params.append("credited", String(filter.credited));
      if (filter.uniquePatients) params.append("unique_patients", "true");
      if (startDate) params.append("start_date", startDate);
      if (endDate) params.append("end_date", endDate);
      if (practiceId) params.append("practice_id", practiceId);
      if (employeeId) params.append("employee_id", employeeId);
      if (debouncedQuery) params.append("q", debouncedQuery);
      params.append("sort", sort);
      params.append("page", String(page));
      params.append("page_size", "20");

      const res = await apiClient.get<OutcomeResponse>(
        `/interactions/by-outcome?${params.toString()}`
      );
      if (seq !== seqRef.current) return;
      setRows(res.items || []);
      setTotal(res.total || 0);
      setTotalPages(res.total_pages || 1);
    } catch (err: any) {
      if (seq !== seqRef.current) return;
      const msg = err?.message || "Failed to load outcome interactions.";
      setError(msg);
      showToast(msg, "error");
      setRows([]);
      setTotal(0);
    } finally {
      if (seq === seqRef.current) {
        setIsLoading(false);
      }
    }
  }, [filter, startDate, endDate, practiceId, employeeId, debouncedQuery, sort, page]);

  useEffect(() => {
    loadRows();
  }, [loadRows]);

  useEffect(() => {
    if (!filter) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [filter, onClose]);

  if (!filter) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Outcome details: ${filter.label}`}
      className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-6xl max-h-[90vh] flex flex-col bg-white rounded-lg shadow-xl border border-slate-200 overflow-hidden">
        {/* Header */}
        <div className="shrink-0 bg-slate-900 px-5 py-3.5 flex items-center justify-between text-white border-b border-slate-800">
          <div>
            <h2 className="text-sm font-semibold tracking-tight flex items-center gap-2">
              <span>{filter.label}</span>
              <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-blue-300 tabular-nums">
                {isLoading ? "..." : total}
              </span>
            </h2>
            <p className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
              {formatDisplayDate(startDate)}
              {endDate && endDate !== startDate ? ` – ${formatDisplayDate(endDate)}` : ""} • Click a patient name to view interaction history
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-md hover:bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Filter Bar */}
        <div className="shrink-0 p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2 text-xs">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-slate-400" />
            <input
              type="text"
              placeholder="Search name, phone, or account #..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
          </div>

          <div className="flex items-center gap-1.5 px-2 py-1 bg-white border border-slate-300 rounded-md">
            <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                setPage(1);
              }}
              className="text-xs font-mono text-slate-900 focus:outline-none cursor-pointer"
            />
            <span className="text-slate-400">–</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setPage(1);
              }}
              className="text-xs font-mono text-slate-900 focus:outline-none cursor-pointer"
            />
          </div>

          <select
            value={practiceId}
            onChange={(e) => {
              setPracticeId(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-md text-xs text-slate-700 focus:outline-none focus:ring-1 focus:ring-blue-600"
          >
            <option value="">All Practices / Facilities</option>
            {practices.map((pr) => (
              <option key={pr.id} value={pr.id}>
                {pr.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => {
              setSort((prev) => (prev === "desc" ? "asc" : "desc"));
              setPage(1);
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 rounded-md text-xs font-medium text-slate-700 cursor-pointer"
          >
            <ArrowUpDown className="w-3.5 h-3.5 text-slate-500" />
            <span>{sort === "desc" ? "Newest first" : "Oldest first"}</span>
          </button>
        </div>

        {/* Table Body */}
        <div className="flex-1 min-h-0 overflow-auto">
          {error ? (
            <div className="py-12 px-4 text-center text-xs text-red-600 space-y-2">
              <div className="font-medium">{error}</div>
              <button
                type="button"
                onClick={loadRows}
                className="px-3 py-1 bg-white border border-red-200 rounded-md text-red-700 hover:bg-red-50 cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : isLoading ? (
            <div className="py-12 text-center text-xs text-slate-400">
              Loading matching interactions...
            </div>
          ) : rows.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              No interactions found for {filter.label} with the selected filters.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-600 font-medium text-[11px]">
                <tr>
                  <th className="py-2.5 px-3 whitespace-nowrap">Patient Name</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Phone Number</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Account #</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Practice / Facility</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Interaction Date</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Type</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Assigned Employee</th>
                  <th className="py-2.5 px-3 min-w-[180px]">Notes</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Current Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-800">
                {rows.map((row) => {
                  const statusClass =
                    STATUS_BADGE_CLASSES[row.current_status] ||
                    "bg-slate-100 text-slate-700 border-slate-200";
                  return (
                    <tr key={row.interaction_id} className="hover:bg-slate-50/80 transition align-top">
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              openInteractionModal({
                                patientId: row.patient_id,
                                onSuccess: onUpdated,
                              });
                            }}
                            className="font-semibold text-blue-700 hover:underline cursor-pointer text-left"
                            title="Open patient interaction history"
                          >
                            {row.patient_name}
                          </button>
                          {row.patient_record_code && (
                            <Link
                              href={`/patients?open=${encodeURIComponent(row.patient_record_code)}`}
                              onClick={onClose}
                              className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100"
                              title="Open patient chart"
                            >
                              {row.patient_record_code}
                            </Link>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] tabular-nums whitespace-nowrap">
                        {row.phone_number || "—"}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                        {row.account_number || row.account_number_masked || "—"}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 max-w-[160px] truncate" title={row.practice_name || undefined}>
                        {row.practice_name || "—"}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] tabular-nums whitespace-nowrap text-slate-700">
                        {formatDisplayDateTime(row.interaction_timestamp)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 text-[11px] text-slate-700">
                          {row.call_direction === "Incoming" ? (
                            <PhoneIncoming className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <PhoneOutgoing className="w-3 h-3 text-blue-600" />
                          )}
                          <span>{row.call_direction}</span>
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                        {row.employee_name || "—"}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 max-w-[260px]">
                        <p className="line-clamp-2 text-[11px] leading-snug" title={row.notes}>
                          {row.notes}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {canManageAppointments &&
                        row.appointment_id &&
                        APPOINTMENT_STATUS_OPTIONS.some((o) => o.value === row.current_status) ? (
                          <select
                            aria-label={`Change status for ${row.patient_name}`}
                            disabled={busyApptId === row.appointment_id}
                            value={row.current_status}
                            onChange={(e) => handleStatusChange(row, e.target.value)}
                            className={`px-2 py-0.5 rounded-sm text-[10px] font-semibold border cursor-pointer focus:outline-none focus:ring-1 focus:ring-blue-600 disabled:opacity-50 ${statusClass}`}
                          >
                            {APPOINTMENT_STATUS_OPTIONS.map((opt) => (
                              <option
                                key={opt.value}
                                value={opt.value}
                                className="bg-white text-slate-900 font-medium"
                              >
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className={`inline-flex px-2 py-0.5 rounded-sm text-[10px] font-semibold border ${statusClass}`}>
                            {row.current_status === "Attended" ? "Attended / Showed" : row.current_status}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer / Pagination */}
        <div className="shrink-0 px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
          <span className="font-mono tabular-nums">
            {total === 0
              ? "0 records"
              : `Page ${page} of ${totalPages} • ${total} record${total === 1 ? "" : "s"}`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1 || isLoading}
              onClick={() => setPage((p) => Math.max(p - 1, 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Prev</span>
            </button>
            <button
              type="button"
              disabled={page >= totalPages || isLoading}
              onClick={() => setPage((p) => Math.min(p + 1, totalPages))}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="ml-2 px-3 py-1 bg-slate-900 hover:bg-slate-800 text-white rounded-md font-medium cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
