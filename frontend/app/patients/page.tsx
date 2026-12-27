"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { apiClient } from "@/lib/api";
import { formatDisplayDate } from "@/lib/date";
import { showToast } from "@/lib/toast";
import { useInteractionModal } from "@/components/interactions/InteractionModalContext";
import { ImportCsvModal } from "@/components/patients/ImportCsvModal";
import {
  Users,
  Search,
  PhoneCall,
  Eye,
  X,
  Plus,
  Pencil,
  Calendar,
  Upload,
} from "lucide-react";

interface Patient {
  id: string;
  record_code?: string | null;
  practice_id: string;
  practice_name?: string;
  full_name: string;
  phone_number: string;
  email?: string;
  address?: string;
  city?: string;
  state?: string;
  zip_code?: string;
  account_number?: string | null;
  account_number_masked?: string;
  is_active: boolean;
  created_at: string;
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
  appointment_time?: string;
  appointment_status: string;
  practice_name?: string;
  notes?: string;
}

const PAGE_SIZE = 50;

function PatientsContent() {
  const { openInteractionModal } = useInteractionModal();
  const [patients, setPatients] = useState<Patient[]>([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);
  const pendingOpenCodeRef = useRef<string | null>(null);
  const urlCheckedRef = useRef(false);

  // Selected patient for detail drawer
  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);
  const [historyTab, setHistoryTab] = useState<"interactions" | "appointments">("interactions");
  const [patientHistory, setPatientHistory] = useState<InteractionHistoryItem[]>([]);
  const [patientAppointments, setPatientAppointments] = useState<AppointmentItem[]>([]);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);

  // Edit patient modal
  const [editingPatient, setEditingPatient] = useState<Patient | null>(null);
  const [practices, setPractices] = useState<PracticeOption[]>([]);
  const [editForm, setEditForm] = useState({
    full_name: "",
    phone_number: "",
    account_number: "",
    practice_id: "",
    email: "",
    address: "",
  });
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // CSV Import modal
  const [importModalOpen, setImportModalOpen] = useState(false);

  const handleOpenPatientHistory = useCallback(async (patient: Patient) => {
    setSelectedPatient(patient);
    setHistoryTab("interactions");
    setIsHistoryLoading(true);
    try {
      const [history, appts] = await Promise.all([
        apiClient.get<InteractionHistoryItem[]>(`/interactions/patient/${patient.id}`),
        apiClient.get<AppointmentItem[]>(`/appointments/patient/${patient.id}`).catch((err: any) => {
          showToast(err?.message || "Failed to load appointments", "error");
          return [];
        }),
      ]);
      setPatientHistory(history || []);
      setPatientAppointments(appts || []);
    } catch (err: any) {
      showToast(err?.message || "Failed to load patient history", "error");
      setPatientHistory([]);
      setPatientAppointments([]);
    } finally {
      setIsHistoryLoading(false);
    }
  }, []);

  const loadPatients = useCallback(async (query: string = "", pageOffset: number = 0) => {
    const seq = ++requestSeqRef.current;
    setIsLoading(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams();
      if (query) params.append("q", query);
      params.append("limit", String(PAGE_SIZE));
      params.append("offset", String(pageOffset));
      const data = await apiClient.get<Patient[]>(`/patients?${params.toString()}`);
      if (seq !== requestSeqRef.current) return;
      const list = Array.isArray(data) ? data : [];
      setPatients(list);
      setHasMore(list.length === PAGE_SIZE);
      if (pendingOpenCodeRef.current) {
        const target = pendingOpenCodeRef.current.toLowerCase();
        const match = list.find((p) => p.record_code?.toLowerCase() === target);
        if (match) {
          pendingOpenCodeRef.current = null;
          handleOpenPatientHistory(match);
        } else if (query.toLowerCase() === target) {
          pendingOpenCodeRef.current = null;
        }
      }
    } catch (err: any) {
      if (seq !== requestSeqRef.current) return;
      const msg = err?.message || "Failed to load patients";
      setLoadError(msg);
      showToast(msg, "error");
      setPatients([]);
      setHasMore(false);
    } finally {
      if (seq === requestSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, [handleOpenPatientHistory]);

  useEffect(() => {
    if (!urlCheckedRef.current) {
      urlCheckedRef.current = true;
      const params = new URLSearchParams(window.location.search);
      const openCode = params.get("open")?.trim();
      const queryParam = params.get("q")?.trim();
      if (openCode) {
        pendingOpenCodeRef.current = openCode;
        if (searchTerm !== openCode) {
          setSearchTerm(openCode);
          return;
        }
      } else if (queryParam && searchTerm !== queryParam) {
        setSearchTerm(queryParam);
        return;
      }
    }
    const timer = setTimeout(() => {
      loadPatients(searchTerm, offset);
    }, 250);
    return () => clearTimeout(timer);
  }, [loadPatients, searchTerm, offset]);

  useEffect(() => {
    const handleRefresh = () => {
      loadPatients(searchTerm, offset);
      if (selectedPatient) {
        handleOpenPatientHistory(selectedPatient);
      }
    };
    window.addEventListener("patient_created", handleRefresh);
    window.addEventListener("interaction_logged", handleRefresh);
    return () => {
      window.removeEventListener("patient_created", handleRefresh);
      window.removeEventListener("interaction_logged", handleRefresh);
    };
  }, [loadPatients, searchTerm, offset, selectedPatient, handleOpenPatientHistory]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setOffset(0);
    loadPatients(searchTerm, 0);
  };

  const openEdit = (pat: Patient) => {
    setEditingPatient(pat);
    setEditForm({
      full_name: pat.full_name,
      phone_number: pat.phone_number,
      account_number: pat.account_number || "",
      practice_id: pat.practice_id || "",
      email: pat.email || "",
      address: pat.address || "",
    });
    if (practices.length === 0) {
      apiClient
        .get<PracticeOption[]>("/practices")
        .then((list) => setPractices(list || []))
        .catch((err: any) => showToast(err?.message || "Failed to load facilities", "error"));
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPatient) return;
    setIsSavingEdit(true);
    try {
      const updated = await apiClient.patch<Patient>(`/patients/${editingPatient.id}`, {
        full_name: editForm.full_name.trim(),
        phone_number: editForm.phone_number.trim(),
        account_number: editForm.account_number.trim(),
        practice_id: editForm.practice_id || undefined,
        email: editForm.email.trim(),
        address: editForm.address.trim(),
      });
      showToast("Patient updated", "success");
      setEditingPatient(null);
      if (selectedPatient && selectedPatient.id === updated.id) {
        setSelectedPatient(updated);
      }
      loadPatients(searchTerm, offset);
    } catch (err: any) {
      showToast(err?.message || "Failed to update patient", "error");
    } finally {
      setIsSavingEdit(false);
    }
  };

  return (
    <div className="space-y-5 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-md border border-slate-200 shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-slate-700" />
            <h1 className="text-base font-semibold tracking-tight text-slate-900">Patients</h1>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">Search and manage patients.</p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setImportModalOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 rounded-md text-xs font-medium shadow-xs transition cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import CSV</span>
          </button>
          <button
            onClick={() => openInteractionModal({ initialStep: "create_patient" })}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-xs font-medium shadow-xs transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Patient</span>
          </button>
        </div>
      </div>

      {/* Search bar */}
      <div className="bg-white p-3 rounded-md border border-slate-200 shadow-xs">
        <form onSubmit={handleSearchSubmit} className="flex items-center gap-2.5">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              data-global-search="true"
              placeholder="Search by record ID (PT-1001), name, phone, or account #..."
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setOffset(0);
              }}
              className="w-full pl-8 pr-8 py-1.5 bg-slate-50 border border-slate-200 rounded-md text-xs font-normal text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-blue-600 transition"
            />
            <kbd className="hidden sm:inline-flex items-center justify-center absolute right-2 top-1.5 px-1.5 py-0.5 text-[10px] font-mono text-slate-400 bg-white border border-slate-200 rounded">
              /
            </kbd>
          </div>
          <button
            type="submit"
            className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md text-xs font-medium shadow-xs transition"
          >
            Search
          </button>
        </form>
      </div>

      {/* Patients Table */}
      <div className="bg-white rounded-md border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-600 font-medium text-[11px] border-b border-slate-200">
                <th className="py-2 px-2.5 whitespace-nowrap">Record ID</th>
                <th className="py-2 px-2.5">Name</th>
                <th className="py-2 px-2.5 whitespace-nowrap">Account #</th>
                <th className="py-2 px-2.5 whitespace-nowrap">Phone</th>
                <th className="py-2 px-2.5">Facility</th>
                <th className="py-2 px-2.5">Email</th>
                <th className="py-2 px-2.5 whitespace-nowrap">Added</th>
                <th className="py-2 px-2.5 text-center whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-800">
              {isLoading ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-400">
                    Loading patients...
                  </td>
                </tr>
              ) : loadError ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-red-600 space-y-2">
                    <div className="font-medium">{loadError}</div>
                    <button
                      type="button"
                      onClick={() => loadPatients(searchTerm, offset)}
                      className="px-3 py-1 bg-white border border-red-200 hover:bg-red-50 text-red-700 rounded-md text-xs font-medium cursor-pointer"
                    >
                      Retry
                    </button>
                  </td>
                </tr>
              ) : patients.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-400">
                    No patients found.
                  </td>
                </tr>
              ) : (
                patients.map((pat) => (
                  <tr key={pat.id} className="hover:bg-slate-50 transition">
                    <td className="py-2 px-2.5 font-mono text-[11px] font-semibold text-blue-700 whitespace-nowrap">
                      {pat.record_code ? (
                        <button
                          type="button"
                          onClick={() => handleOpenPatientHistory(pat)}
                          title="Open patient chart"
                          className="hover:underline cursor-pointer"
                        >
                          {pat.record_code}
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="py-2 px-2.5 font-semibold text-slate-900">{pat.full_name}</td>
                    <td className="py-2 px-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">{pat.account_number || pat.account_number_masked || "—"}</td>
                    <td className="py-2 px-2.5 font-mono text-[11px] tabular-nums whitespace-nowrap">{pat.phone_number}</td>
                    <td className="py-2 px-2.5 text-slate-600 max-w-[140px] truncate" title={pat.practice_name || undefined}>{pat.practice_name || "—"}</td>
                    <td className="py-2 px-2.5 text-slate-500 max-w-[150px] truncate" title={pat.email || undefined}>{pat.email || "—"}</td>
                    <td className="py-2 px-2.5 text-slate-500 font-mono text-[11px] tabular-nums whitespace-nowrap">
                      {formatDisplayDate(pat.created_at)}
                    </td>
                    <td className="py-2 px-2.5 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          onClick={() => openEdit(pat)}
                          title="Edit patient"
                          className="p-1 border border-slate-200 hover:bg-slate-100 rounded text-slate-600 transition"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          onClick={() => handleOpenPatientHistory(pat)}
                          className="px-2 py-1 border border-slate-200 hover:bg-slate-100 rounded text-[11px] font-medium text-slate-700 inline-flex items-center gap-1 transition"
                        >
                          <Eye className="w-3 h-3 text-slate-500" />
                          <span>Chart</span>
                        </button>
                        <button
                          onClick={() => openInteractionModal({ patientId: pat.id })}
                          className="px-2 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-[11px] font-medium inline-flex items-center gap-1 transition shadow-xs"
                        >
                          <PhoneCall className="w-3 h-3" />
                          <span>Log</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {(offset > 0 || hasMore) && (
          <div className="px-3 py-2 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
            <span className="font-mono tabular-nums">
              Showing {offset + 1}–{offset + patients.length}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(offset - PAGE_SIZE, 0))}
                className="px-2.5 py-1 border border-slate-200 rounded bg-white hover:bg-slate-100 disabled:opacity-40"
              >
                Previous
              </button>
              <button
                disabled={!hasMore}
                onClick={() => setOffset(offset + PAGE_SIZE)}
                className="px-2.5 py-1 border border-slate-200 rounded bg-white hover:bg-slate-100 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* PATIENT HISTORY & APPOINTMENTS MODAL */}
      {selectedPatient && (
        <div className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden my-6">
            <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white border-b border-slate-800">
              <div>
                <h3 className="text-xs font-semibold flex items-center gap-2">
                  <span>{selectedPatient.full_name}</span>
                  {selectedPatient.record_code && (
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-blue-300 border border-slate-700">
                      {selectedPatient.record_code}
                    </span>
                  )}
                </h3>
                <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                  {selectedPatient.phone_number}{" "}
                  {(selectedPatient.account_number || selectedPatient.account_number_masked) &&
                    `• ${selectedPatient.account_number || selectedPatient.account_number_masked}`}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openEdit(selectedPatient)}
                  className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-medium inline-flex items-center gap-1 transition cursor-pointer"
                >
                  <Pencil className="w-3 h-3" />
                  <span>Edit Patient</span>
                </button>
                <button
                  onClick={() => setSelectedPatient(null)}
                  className="w-7 h-7 rounded-md hover:bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex border-b border-slate-200 bg-slate-50 px-4 text-xs">
              <button
                onClick={() => setHistoryTab("interactions")}
                className={`px-3 py-2 font-medium border-b-2 transition ${
                  historyTab === "interactions"
                    ? "border-blue-600 text-blue-600"
                    : "border-transparent text-slate-500 hover:text-slate-900"
                }`}
              >
                Interactions ({patientHistory.length})
              </button>
              <button
                onClick={() => setHistoryTab("appointments")}
                className={`px-3 py-2 font-medium border-b-2 transition flex items-center gap-1.5 ${
                  historyTab === "appointments"
                    ? "border-blue-600 text-blue-600"
                    : "border-transparent text-slate-500 hover:text-slate-900"
                }`}
              >
                <Calendar className="w-3 h-3" />
                <span>Appointments ({patientAppointments.length})</span>
              </button>
            </div>

            <div className="p-4 max-h-[440px] overflow-y-auto divide-y divide-slate-100">
              {isHistoryLoading ? (
                <div className="py-10 text-center text-slate-500 text-xs">Loading...</div>
              ) : historyTab === "interactions" ? (
                patientHistory.length === 0 ? (
                  <div className="py-10 text-center text-slate-400 text-xs">No interactions logged.</div>
                ) : (
                  patientHistory.map((item) => (
                    <div key={item.id} className="py-2.5 space-y-1">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-[10px] font-medium px-1.5 py-0.2 rounded border ${
                              item.is_production_credited
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : "bg-slate-100 text-slate-600 border-slate-200"
                            }`}
                          >
                            Credit: {item.credit_value}
                          </span>
                          <span className="text-xs font-semibold text-slate-900">
                            Attempt #{item.attempt_number} • {item.call_direction}
                          </span>
                          <span className="text-xs text-slate-500 font-mono tabular-nums">({formatDisplayDate(item.work_date)})</span>
                        </div>
                        <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                          {new Date(item.interaction_timestamp).toLocaleTimeString()}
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
              ) : patientAppointments.length === 0 ? (
                <div className="py-10 text-center text-slate-400 text-xs">No appointments recorded.</div>
              ) : (
                patientAppointments.map((appt) => (
                  <div key={appt.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900 font-mono tabular-nums">
                        {formatDisplayDate(appt.appointment_date)} {appt.appointment_time && `at ${appt.appointment_time}`}
                      </div>
                      {appt.practice_name && <div className="text-slate-500 text-[11px]">{appt.practice_name}</div>}
                      {appt.notes && <p className="text-slate-600 text-[11px] mt-1">{appt.notes}</p>}
                    </div>
                    <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-blue-50 text-blue-700 border border-blue-200">
                      {appt.appointment_status}
                    </span>
                  </div>
                ))
              )}
            </div>

            <div className="p-3 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                onClick={() => setSelectedPatient(null)}
                className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-md shadow-xs"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EDIT PATIENT MODAL */}
      {editingPatient && (
        <div className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-lg bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden"
          >
            <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white">
              <h3 className="font-semibold text-xs flex items-center gap-2">
                <span>Edit Patient</span>
                {editingPatient.record_code && (
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-blue-300 border border-slate-700">
                    {editingPatient.record_code}
                  </span>
                )}
              </h3>
              <button type="button" onClick={() => setEditingPatient(null)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="font-medium block mb-1">Full Name *</label>
                <input
                  required
                  type="text"
                  value={editForm.full_name}
                  onChange={(e) => setEditForm({ ...editForm, full_name: e.target.value })}
                  className="w-full p-1.5 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="font-medium block mb-1">Phone Number *</label>
                <input
                  required
                  type="text"
                  value={editForm.phone_number}
                  onChange={(e) => setEditForm({ ...editForm, phone_number: e.target.value })}
                  className="w-full p-1.5 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="font-medium block mb-1">Account Number (Optional)</label>
                <input
                  type="text"
                  value={editForm.account_number}
                  onChange={(e) => setEditForm({ ...editForm, account_number: e.target.value })}
                  placeholder="e.g. ACC-88902"
                  className="w-full p-1.5 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="font-medium block mb-1">Practice / Facility *</label>
                <select
                  required
                  value={editForm.practice_id}
                  onChange={(e) => setEditForm({ ...editForm, practice_id: e.target.value })}
                  className="w-full p-1.5 border border-slate-300 rounded-md bg-white"
                >
                  {practices.length === 0 && editingPatient.practice_id && (
                    <option value={editingPatient.practice_id}>
                      {editingPatient.practice_name || "Current facility"}
                    </option>
                  )}
                  {practices.map((pr) => (
                    <option key={pr.id} value={pr.id}>
                      {pr.name} ({pr.practice_code})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-medium block mb-1">Email (Optional)</label>
                <input
                  type="email"
                  value={editForm.email}
                  onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                  className="w-full p-1.5 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="font-medium block mb-1">Address (Optional)</label>
                <input
                  type="text"
                  value={editForm.address}
                  onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
                  className="w-full p-1.5 border border-slate-300 rounded-md"
                />
              </div>
            </div>
            <div className="p-3 bg-slate-50 border-t flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingPatient(null)}
                className="px-3 py-1.5 border border-slate-300 rounded-md text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSavingEdit}
                className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-md text-xs font-medium"
              >
                {isSavingEdit ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </form>
        </div>
      )}

      <ImportCsvModal
        isOpen={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        onSuccess={() => {
          setOffset(0);
          loadPatients(searchTerm, 0);
        }}
      />
    </div>
  );
}

export default function PatientsPage() {
  return (
    <ProtectedRoute>
      <AppShell>
        <PatientsContent />
      </AppShell>
    </ProtectedRoute>
  );
}
