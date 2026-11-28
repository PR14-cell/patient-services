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
  Eye,
  X,
  Plus,
} from "lucide-react";

interface Patient {
  id: string;
  practice_id: string;
  practice_name?: string;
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
  const [modalInitialStep, setModalInitialStep] = useState<"lookup" | "create_patient">("lookup");

  const loadPatients = useCallback(async (query: string = "") => {
    setIsLoading(true);
    try {
      const endpoint = query ? `/patients?q=${encodeURIComponent(query)}` : "/patients";
      const data = await apiClient.get<Patient[]>(endpoint);
      setPatients(data || []);
    } catch {
      setPatients([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const handleOpenPatientHistory = useCallback(async (patient: Patient) => {
    setSelectedPatient(patient);
    setIsHistoryLoading(true);
    try {
      const history = await apiClient.get<InteractionHistoryItem[]>(
        `/interactions/patient/${patient.id}`
      );
      setPatientHistory(history || []);
    } catch {
      setPatientHistory([]);
    } finally {
      setIsHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadPatients(searchTerm);
    }, 250);
    return () => clearTimeout(timer);
  }, [loadPatients, searchTerm]);

  useEffect(() => {
    // Auto-refresh when new patient or interaction is recorded
    const handleRefresh = () => {
      loadPatients(searchTerm);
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
  }, [loadPatients, searchTerm, selectedPatient, handleOpenPatientHistory]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    loadPatients(searchTerm);
  };

  const handleStartInteraction = (patientId: string) => {
    setTargetPatientId(patientId);
    setModalInitialStep("lookup");
    setInteractionModalOpen(true);
  };

  return (
    <ProtectedRoute>
      <AppShell>
        <div className="space-y-5 max-w-7xl mx-auto">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-md border border-slate-200 shadow-xs">
            <div>
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-slate-700" />
                <h1 className="text-base font-semibold tracking-tight text-slate-900">
                  Patients
                </h1>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Search and manage patients.
              </p>
            </div>

            <button
              onClick={() => {
                setTargetPatientId(undefined);
                setModalInitialStep("create_patient");
                setInteractionModalOpen(true);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-xs font-medium shadow-xs transition"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Patient</span>
            </button>
          </div>

          {/* Search bar */}
          <div className="bg-white p-3 rounded-md border border-slate-200 shadow-xs">
            <form onSubmit={handleSearchSubmit} className="flex items-center gap-2.5">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search by name, phone, or account #..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-md text-xs font-normal text-slate-900 focus:bg-white focus:outline-none focus:ring-1 focus:ring-blue-600 transition"
                />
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
                    <th className="py-2.5 px-3">Name</th>
                    <th className="py-2.5 px-3">Account #</th>
                    <th className="py-2.5 px-3">Phone</th>
                    <th className="py-2.5 px-3">Facility</th>
                    <th className="py-2.5 px-3">Email</th>
                    <th className="py-2.5 px-3">Added</th>
                    <th className="py-2.5 px-3 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-800">
                  {isLoading ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        Loading patients...
                      </td>
                    </tr>
                  ) : patients.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        No patients found.
                      </td>
                    </tr>
                  ) : (
                    patients.map((pat) => (
                      <tr key={pat.id} className="hover:bg-slate-50 transition">
                        <td className="py-2.5 px-3 font-semibold text-slate-900">
                          {pat.full_name}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-600">
                          {pat.account_number_masked || "—"}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums">{pat.phone_number}</td>
                        <td className="py-2.5 px-3 text-slate-600">{pat.practice_name || "—"}</td>
                        <td className="py-2.5 px-3 text-slate-500">{pat.email || "—"}</td>
                        <td className="py-2.5 px-3 text-slate-500 font-mono tabular-nums">
                          {pat.created_at ? pat.created_at.split("T")[0] : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              onClick={() => handleOpenPatientHistory(pat)}
                              className="px-2 py-1 border border-slate-200 hover:bg-slate-100 rounded text-[11px] font-medium text-slate-700 inline-flex items-center gap-1 transition"
                            >
                              <Eye className="w-3 h-3 text-slate-500" />
                              <span>History</span>
                            </button>
                            <button
                              onClick={() => handleStartInteraction(pat.id)}
                              className="px-2 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-[11px] font-medium inline-flex items-center gap-1 transition shadow-xs"
                            >
                              <PhoneCall className="w-3 h-3" />
                              <span>Log Interaction</span>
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

        {/* PATIENT INTERACTION HISTORY MODAL */}
        {selectedPatient && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
            <div className="w-full max-w-2xl bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden my-6">
              <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white border-b border-slate-800">
                <div>
                  <h3 className="text-xs font-semibold">
                    Interaction History: {selectedPatient.full_name}
                  </h3>
                  <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                    Phone: {selectedPatient.phone_number} {selectedPatient.account_number_masked && `• Account: ${selectedPatient.account_number_masked}`}
                  </p>
                </div>
                <button
                  onClick={() => setSelectedPatient(null)}
                  className="w-7 h-7 rounded-md hover:bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 max-h-[460px] overflow-y-auto divide-y divide-slate-100">
                {isHistoryLoading ? (
                  <div className="py-10 text-center text-slate-500 text-xs">
                    Loading interaction history...
                  </div>
                ) : patientHistory.length === 0 ? (
                  <div className="py-10 text-center text-slate-400 text-xs">
                    No recorded interactions for this patient.
                  </div>
                ) : (
                  patientHistory.map((item) => (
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
                            Attempt #{item.attempt_number} • {item.call_direction}
                          </span>
                          <span className="text-xs text-slate-500 font-mono tabular-nums">
                            ({item.work_date})
                          </span>
                        </div>
                        <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                          {new Date(item.interaction_timestamp).toLocaleTimeString()}
                        </span>
                      </div>

                      <div className="text-xs font-medium text-blue-700">
                        Outcome: {item.call_outcome} {item.employee_name && `• Recorded by: ${item.employee_name}`}
                      </div>

                      <p className="text-xs text-slate-600 italic bg-slate-50 p-2 rounded border border-slate-200">
                        &quot;{item.notes}&quot;
                      </p>

                      {!item.is_production_credited && item.credit_reason && (
                        <div className="text-[11px] text-amber-800 bg-amber-50 p-1.5 rounded border border-amber-200">
                          Non-Credit Reason: {item.credit_reason}
                        </div>
                      )}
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

        <InteractionModal
          isOpen={interactionModalOpen}
          onClose={() => {
            setInteractionModalOpen(false);
            setTargetPatientId(undefined);
            setModalInitialStep("lookup");
          }}
          preselectedPatientId={targetPatientId}
          initialStep={modalInitialStep}
          onSuccess={loadPatients}
        />
      </AppShell>
    </ProtectedRoute>
  );
}
