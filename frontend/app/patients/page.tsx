"use client";

import React, { useState, useEffect, useCallback } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { apiClient } from "@/lib/api";
import { InteractionModal } from "@/components/interactions/InteractionModal";
import {
  Users,
  Search,
  PhoneCall,
  Calendar,
  Clock,
  Eye,
  X,
  Plus,
  RefreshCw,
  FileText,
} from "lucide-react";

interface Patient {
  id: string;
  practice_id: string;
  full_name: string;
  phone_number: string;
  email?: string;
  address?: string;
  city?: string;
  state?: string;
  zip_code?: string;
  account_number_masked?: string;
  is_active: boolean;
  created_at: string;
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

export default function PatientsPage() {
  const [patients, setPatients] = useState<Patient[]>([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [isLoading, setIsLoading] = useState(true);

  // Selected patient for detail drawer
  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);
  const [patientHistory, setPatientHistory] = useState<InteractionHistoryItem[]>([]);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);

  // Modal interaction trigger
  const [interactionModalOpen, setInteractionModalOpen] = useState(false);
  const [targetPatientId, setTargetPatientId] = useState<string | undefined>(undefined);

  const loadPatients = useCallback(async (query: string = "") => {
    setIsLoading(true);
    try {
      const endpoint = query ? `/patients?q=${encodeURIComponent(query)}` : "/patients";
      const data = await apiClient.get<Patient[]>(endpoint);
      setPatients(data);
    } catch {
      setPatients([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPatients();
  }, [loadPatients]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    loadPatients(searchTerm);
  };

  const handleOpenPatientHistory = async (patient: Patient) => {
    setSelectedPatient(patient);
    setIsHistoryLoading(true);
    try {
      const history = await apiClient.get<InteractionHistoryItem[]>(
        `/interactions/patient/${patient.id}`
      );
      setPatientHistory(history);
    } catch {
      setPatientHistory([]);
    } finally {
      setIsHistoryLoading(false);
    }
  };

  const handleStartInteraction = (patientId: string) => {
    setTargetPatientId(patientId);
    setInteractionModalOpen(true);
  };

  return (
    <ProtectedRoute>
      <AppShell>
        <div className="space-y-6 max-w-7xl mx-auto">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
            <div>
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-teal-600" />
                <h1 className="text-xl font-bold tracking-tight text-slate-900">
                  Patient Directory & Interaction History
                </h1>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Centralized patient index across all client practices and clinical facilities.
              </p>
            </div>

            <button
              onClick={() => {
                setTargetPatientId(undefined);
                setInteractionModalOpen(true);
              }}
              className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold shadow-xs transition"
            >
              <Plus className="w-4 h-4" />
              <span>New Patient / Call</span>
            </button>
          </div>

          {/* Search bar */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
            <form onSubmit={handleSearchSubmit} className="flex items-center gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search by patient name, phone number, or account number..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 transition"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-semibold shadow-xs transition"
              >
                Search
              </button>
            </form>
          </div>

          {/* Patients Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100/60 text-slate-600 font-semibold uppercase tracking-wider text-[10px] border-b border-slate-200">
                    <th className="py-3 px-4">Patient Name</th>
                    <th className="py-3 px-4">Account Number</th>
                    <th className="py-3 px-4">Phone Number</th>
                    <th className="py-3 px-4">Email</th>
                    <th className="py-3 px-4">Created Date</th>
                    <th className="py-3 px-4 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
                  {isLoading ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400">
                        Loading patients...
                      </td>
                    </tr>
                  ) : patients.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400">
                        No patient records found. Use the search or click &quot;New Patient / Call&quot; above.
                      </td>
                    </tr>
                  ) : (
                    patients.map((pat) => (
                      <tr key={pat.id} className="hover:bg-slate-50/80 transition">
                        <td className="py-3 px-4 font-semibold text-slate-900">
                          {pat.full_name}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-600">
                          {pat.account_number_masked || "—"}
                        </td>
                        <td className="py-3 px-4 font-mono">{pat.phone_number}</td>
                        <td className="py-3 px-4 text-slate-500">{pat.email || "—"}</td>
                        <td className="py-3 px-4 text-slate-500">
                          {new Date(pat.created_at).toLocaleDateString()}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <div className="inline-flex items-center gap-2">
                            <button
                              onClick={() => handleOpenPatientHistory(pat)}
                              className="px-2.5 py-1 border border-slate-200 hover:bg-slate-100 rounded text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1 transition"
                            >
                              <Eye className="w-3.5 h-3.5 text-slate-500" />
                              <span>History</span>
                            </button>
                            <button
                              onClick={() => handleStartInteraction(pat.id)}
                              className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[11px] font-semibold inline-flex items-center gap-1 transition shadow-xs"
                            >
                              <PhoneCall className="w-3 h-3" />
                              <span>Touch</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* PATIENT INTERACTION HISTORY MODAL / DRAWER */}
        {selectedPatient && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4 overflow-y-auto">
            <div className="w-full max-w-3xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-8 animate-in fade-in zoom-in-95 duration-150">
              <div className="bg-slate-900 px-6 py-4 flex items-center justify-between text-white border-b border-slate-800">
                <div>
                  <h3 className="text-base font-bold">
                    Patient History: {selectedPatient.full_name}
                  </h3>
                  <p className="text-xs text-slate-400">
                    Phone: {selectedPatient.phone_number} • Account: {selectedPatient.account_number_masked || "None"}
                  </p>
                </div>
                <button
                  onClick={() => setSelectedPatient(null)}
                  className="w-8 h-8 rounded-lg hover:bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 max-h-[500px] overflow-y-auto divide-y divide-slate-100">
                {isHistoryLoading ? (
                  <div className="py-12 text-center text-slate-500 text-xs">
                    Loading interaction timeline...
                  </div>
                ) : patientHistory.length === 0 ? (
                  <div className="py-12 text-center text-slate-400 text-xs">
                    No recorded interactions yet for this patient.
                  </div>
                ) : (
                  patientHistory.map((item) => (
                    <div key={item.id} className="py-3.5 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-900">
                            {item.work_date} • {item.call_direction} (Attempt #{item.attempt_number})
                          </span>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            item.is_production_credited
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-slate-100 text-slate-600"
                          }`}>
                            Credit: {item.credit_value}
                          </span>
                        </div>
                        <span className="text-[10px] text-slate-500">
                          By: {item.employee_name || "Employee"} • {new Date(item.interaction_timestamp).toLocaleTimeString()}
                        </span>
                      </div>

                      <div className="text-xs font-semibold text-blue-800">
                        Outcome: {item.call_outcome}
                        {item.call_source && (
                          <span className="text-slate-500 font-normal"> • Source: {item.call_source}</span>
                        )}
                      </div>

                      <p className="text-xs text-slate-700 italic bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                        &quot;{item.notes}&quot;
                      </p>

                      {!item.is_production_credited && item.credit_reason && (
                        <div className="text-[11px] text-amber-700 bg-amber-50 p-1.5 rounded border border-amber-200">
                          Non-Credit Reason: {item.credit_reason}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
                <button
                  onClick={() => {
                    const patId = selectedPatient.id;
                    setSelectedPatient(null);
                    handleStartInteraction(patId);
                  }}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg shadow-xs flex items-center gap-1.5"
                >
                  <PhoneCall className="w-3.5 h-3.5" />
                  <span>Log New Touch on this Patient</span>
                </button>
                <button
                  onClick={() => setSelectedPatient(null)}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}

        <InteractionModal
          isOpen={interactionModalOpen}
          onClose={() => {
            setInteractionModalOpen(false);
            setTargetPatientId(undefined);
          }}
          preselectedPatientId={targetPatientId}
          onSuccess={loadPatients}
        />
      </AppShell>
    </ProtectedRoute>
  );
}
