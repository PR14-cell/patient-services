"use client";

import React, { useState, useEffect } from "react";
import { apiClient } from "@/lib/api";
import { useAuth } from "@/features/auth/AuthContext";
import {
  Search,
  UserPlus,
  PhoneCall,
  ArrowRight,
  Clock,
  Calendar,
  AlertCircle,
  CheckCircle2,
  X,
  FileText,
  UserCheck,
} from "lucide-react";

interface OpenFollowUp {
  id: string;
  follow_up_type: string;
  priority: string;
  due_date: string;
  due_time?: string;
  notes?: string;
}

interface LastInteraction {
  id: string;
  work_date: string;
  call_direction: string;
  attempt_number: number;
  call_outcome: string;
  notes: string;
  employee_name: string;
  interaction_timestamp: string;
}

interface PatientLookupResult {
  id: string;
  practice_id: string;
  practice_name?: string;
  full_name: string;
  phone_number: string;
  email?: string;
  address?: string;
  account_number_masked?: string;
  open_follow_ups: OpenFollowUp[];
  last_interaction?: LastInteraction;
}

interface Practice {
  id: string;
  name: string;
  practice_code: string;
}

interface InteractionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  preselectedPatientId?: string;
  preselectedFollowUpId?: string;
}

export function InteractionModal({
  isOpen,
  onClose,
  onSuccess,
  preselectedPatientId,
  preselectedFollowUpId,
}: InteractionModalProps) {
  const { user } = useAuth();

  // Wizard state: "lookup" | "create_patient" | "interaction" | "result"
  const [step, setStep] = useState<"lookup" | "create_patient" | "interaction" | "result">("lookup");

  // Search states
  const [searchAccount, setSearchAccount] = useState("");
  const [searchPhone, setSearchPhone] = useState("");
  const [searchResults, setSearchResults] = useState<PatientLookupResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  // Selected patient
  const [selectedPatient, setSelectedPatient] = useState<PatientLookupResult | null>(null);

  // Practices list for creating patient
  const [practices, setPractices] = useState<Practice[]>([]);

  // New Patient Form
  const [newPatient, setNewPatient] = useState({
    practice_id: "",
    full_name: "",
    phone_number: "",
    account_number: "",
    email: "",
    address: "",
  });
  const [patientCreateError, setPatientCreateError] = useState<string | null>(null);

  // Interaction Form
  const [callDirection, setCallDirection] = useState<"Incoming" | "Outgoing">("Outgoing");
  const [callSource, setCallSource] = useState("");
  const [callOutcome, setCallOutcome] = useState("Voicemail");
  const [notes, setNotes] = useState("");
  const [appointmentDate, setAppointmentDate] = useState("");
  const [appointmentTime, setAppointmentTime] = useState("");
  const [callbackDate, setCallbackDate] = useState("");
  const [callbackTime, setCallbackTime] = useState("");
  const [followUpDate, setFollowUpDate] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [interactionError, setInteractionError] = useState<string | null>(null);

  // Result state
  const [submissionResult, setSubmissionResult] = useState<any>(null);

  // Load practices on open
  useEffect(() => {
    if (isOpen) {
      apiClient.get<Practice[]>("/practices").then((data) => {
        setPractices(data);
        if (data.length > 0 && !newPatient.practice_id) {
          setNewPatient((p) => ({ ...p, practice_id: data[0].id }));
        }
      }).catch(() => {});
    }
  }, [isOpen]);

  // Handle preselected patient
  useEffect(() => {
    if (isOpen && preselectedPatientId) {
      apiClient.get<PatientLookupResult>(`/patients/${preselectedPatientId}`).then((pat) => {
        setSelectedPatient(pat);
        setStep("interaction");
      }).catch(() => {});
    } else if (isOpen) {
      setStep("lookup");
      setSearchResults([]);
      setHasSearched(false);
      setSearchAccount("");
      setSearchPhone("");
      setSelectedPatient(null);
      setSubmissionResult(null);
      setNotes("");
      setCallSource("");
    }
  }, [isOpen, preselectedPatientId]);

  if (!isOpen) return null;

  // Search handler
  const handleSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!searchAccount.trim() && !searchPhone.trim()) return;

    setIsSearching(true);
    setHasSearched(true);
    try {
      const params = new URLSearchParams();
      if (searchAccount.trim()) params.append("account_number", searchAccount.trim());
      if (searchPhone.trim()) params.append("phone_number", searchPhone.trim());

      const results = await apiClient.get<PatientLookupResult[]>(`/patients/lookup?${params.toString()}`);
      setSearchResults(results);
    } catch {
      setSearchResults([]);
    } finally {
      setIsSearching(false);
    }
  };

  // Create Patient Handler
  const handleCreatePatient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPatient.full_name || !newPatient.phone_number) {
      setPatientCreateError("Patient full name and phone number are required.");
      return;
    }

    setPatientCreateError(null);
    setIsSubmitting(true);
    try {
      const created = await apiClient.post<PatientLookupResult>("/patients", {
        practice_id: newPatient.practice_id || (practices[0]?.id ?? undefined),
        full_name: newPatient.full_name,
        phone_number: newPatient.phone_number,
        account_number: newPatient.account_number.trim() || undefined,
        email: newPatient.email.trim() || undefined,
        address: newPatient.address.trim() || undefined,
      });

      setSelectedPatient({
        ...created,
        open_follow_ups: [],
        last_interaction: undefined,
      });
      setStep("interaction");
    } catch (err: any) {
      setPatientCreateError(err?.message || "Failed to create patient record.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Submit Interaction Handler
  const handleSubmitInteraction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatient) return;

    setInteractionError(null);
    setIsSubmitting(true);

    try {
      const payload: any = {
        patient_id: selectedPatient.id,
        practice_id: selectedPatient.practice_id,
        call_direction: callDirection,
        call_outcome: callOutcome,
        notes: notes.trim(),
        originating_follow_up_id: preselectedFollowUpId || undefined,
      };

      if (callDirection === "Outgoing") {
        payload.call_source = callSource.trim() || "Manual Outreach";
      }

      if (callOutcome === "Appointment Booked" || callOutcome === "Rescheduled") {
        if (!appointmentDate) {
          throw new Error("Appointment date is required for Booked/Rescheduled outcomes.");
        }
        payload.appointment_date = appointmentDate;
        if (appointmentTime) payload.appointment_time = appointmentTime;
      }

      if (callOutcome === "Call Back") {
        if (!callbackDate) {
          throw new Error("Callback date is required when outcome is 'Call Back'.");
        }
        payload.callback_date = callbackDate;
        if (callbackTime) payload.callback_time = callbackTime;
      }

      if (followUpDate && (callOutcome === "Voicemail" || callOutcome === "Confirmed" || callOutcome === "Cancellation")) {
        payload.follow_up_date = followUpDate;
      }

      const res = await apiClient.post<any>("/interactions", payload);
      setSubmissionResult(res);
      setStep("result");
      if (onSuccess) onSuccess();
    } catch (err: any) {
      setInteractionError(err?.message || "Failed to record interaction.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-8 animate-in fade-in zoom-in-95 duration-150">
        
        {/* Modal Header */}
        <div className="bg-slate-900 px-6 py-4 flex items-center justify-between text-white border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-600/30 border border-emerald-500/40 flex items-center justify-center text-emerald-400">
              <PhoneCall className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold tracking-tight">
                {step === "lookup" && "Quick Patient Lookup"}
                {step === "create_patient" && "Register New Patient"}
                {step === "interaction" && "Record Patient Interaction"}
                {step === "result" && "Interaction Logged"}
              </h2>
              <p className="text-xs text-slate-400">
                The Billing Tree • Organization Work Date Assigned Automatically
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* STEP 1: QUICK PATIENT LOOKUP */}
        {step === "lookup" && (
          <div className="p-6 space-y-5">
            <div className="bg-blue-50/60 border border-blue-200/80 rounded-xl p-3.5 text-xs text-blue-900 flex items-start gap-2.5">
              <Search className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">Lookup First:</span> Search by Account Number or Phone Number before entering a new interaction to prevent accidental duplicate patient creation.
              </div>
            </div>

            <form onSubmit={handleSearch} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Account Number
                </label>
                <input
                  type="text"
                  placeholder="e.g. ACC-10023"
                  value={searchAccount}
                  onChange={(e) => setSearchAccount(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Phone Number
                </label>
                <input
                  type="text"
                  placeholder="e.g. 555-0199"
                  value={searchPhone}
                  onChange={(e) => setSearchPhone(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="sm:col-span-2 flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setNewPatient({
                      practice_id: practices[0]?.id || "",
                      full_name: "",
                      phone_number: searchPhone.trim(),
                      account_number: searchAccount.trim(),
                      email: "",
                      address: "",
                    });
                    setStep("create_patient");
                  }}
                  className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:underline"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  + Register New Patient Instead
                </button>

                <button
                  type="submit"
                  disabled={isSearching || (!searchAccount.trim() && !searchPhone.trim())}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-lg text-xs font-semibold shadow-sm transition flex items-center gap-1.5"
                >
                  <Search className="w-3.5 h-3.5" />
                  {isSearching ? "Searching..." : "Search Patient"}
                </button>
              </div>
            </form>

            {/* Search Results Display */}
            {hasSearched && (
              <div className="pt-2 border-t border-slate-200">
                <div className="text-xs font-semibold text-slate-500 mb-2">
                  Matching Patients ({searchResults.length})
                </div>

                {searchResults.length === 0 ? (
                  <div className="p-6 text-center bg-slate-50 rounded-xl border border-dashed border-slate-300">
                    <p className="text-sm font-medium text-slate-700 mb-1">No matching patients found</p>
                    <p className="text-xs text-slate-500 mb-4">
                      No existing patient matches account &quot;{searchAccount}&quot; or phone &quot;{searchPhone}&quot;.
                    </p>
                    <button
                      onClick={() => {
                        setNewPatient({
                          practice_id: practices[0]?.id || "",
                          full_name: "",
                          phone_number: searchPhone.trim(),
                          account_number: searchAccount.trim(),
                          email: "",
                          address: "",
                        });
                        setStep("create_patient");
                      }}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg shadow-sm transition inline-flex items-center gap-1.5"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      Create New Patient
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                    {searchResults.map((pat) => (
                      <div
                        key={pat.id}
                        className="p-3.5 rounded-xl border border-slate-200 hover:border-blue-400 bg-white hover:bg-blue-50/30 transition shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-sm text-slate-900">{pat.full_name}</span>
                            {pat.account_number_masked && (
                              <span className="text-[11px] font-mono px-2 py-0.5 bg-slate-100 text-slate-700 rounded-md">
                                {pat.account_number_masked}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            Phone: <span className="font-medium text-slate-800">{pat.phone_number}</span>
                            {pat.practice_name && ` • Practice: ${pat.practice_name}`}
                          </div>

                          {/* Last Interaction Note */}
                          {pat.last_interaction && (
                            <div className="mt-2 text-[11px] bg-slate-100/80 p-2 rounded-lg border border-slate-200 text-slate-700">
                              <span className="font-semibold text-slate-900">Last Touch:</span>{" "}
                              {pat.last_interaction.work_date} • {pat.last_interaction.call_direction} (Attempt #{pat.last_interaction.attempt_number}) •{" "}
                              <span className="font-medium text-blue-700">{pat.last_interaction.call_outcome}</span>
                              <div className="italic text-slate-600 line-clamp-1 mt-0.5">
                                &quot;{pat.last_interaction.notes}&quot;
                              </div>
                            </div>
                          )}

                          {/* Open Follow-up warning */}
                          {pat.open_follow_ups.length > 0 && (
                            <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-amber-700 font-medium">
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                              <span>{pat.open_follow_ups.length} Open Follow-up task(s) active</span>
                            </div>
                          )}
                        </div>

                        <button
                          onClick={() => {
                            setSelectedPatient(pat);
                            setStep("interaction");
                          }}
                          className="shrink-0 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold shadow-sm transition flex items-center justify-center gap-1.5"
                        >
                          <span>Select & Record</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* STEP 2: CREATE PATIENT FORM */}
        {step === "create_patient" && (
          <form onSubmit={handleCreatePatient} className="p-6 space-y-4">
            {patientCreateError && (
              <div className="p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{patientCreateError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Full Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Jane Doe"
                  value={newPatient.full_name}
                  onChange={(e) => setNewPatient({ ...newPatient, full_name: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Phone Number <span className="text-red-500">*</span>
                </label>
                <input
                  type="tel"
                  required
                  placeholder="e.g. (555) 019-2834"
                  value={newPatient.phone_number}
                  onChange={(e) => setNewPatient({ ...newPatient, phone_number: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Account Number (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. ACC-88902"
                  value={newPatient.account_number}
                  onChange={(e) => setNewPatient({ ...newPatient, account_number: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Practice / Facility
                </label>
                <select
                  value={newPatient.practice_id}
                  onChange={(e) => setNewPatient({ ...newPatient, practice_id: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white"
                >
                  {practices.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.practice_code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Email (Optional)
                </label>
                <input
                  type="email"
                  placeholder="jane.doe@example.com"
                  value={newPatient.email}
                  onChange={(e) => setNewPatient({ ...newPatient, email: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Address (Optional)
                </label>
                <input
                  type="text"
                  placeholder="123 Main St, Springfield"
                  value={newPatient.address}
                  onChange={(e) => setNewPatient({ ...newPatient, address: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>

            <div className="pt-3 flex items-center justify-between border-t border-slate-200">
              <button
                type="button"
                onClick={() => setStep("lookup")}
                className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                Back to Lookup
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg text-xs font-semibold shadow-sm transition"
              >
                {isSubmitting ? "Saving..." : "Create Patient & Proceed"}
              </button>
            </div>
          </form>
        )}

        {/* STEP 3: INTERACTION ENTRY FORM */}
        {step === "interaction" && selectedPatient && (
          <form onSubmit={handleSubmitInteraction} className="p-6 space-y-4">
            {/* Selected Patient Banner */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
              <div>
                <span className="font-semibold text-slate-900">{selectedPatient.full_name}</span>
                <span className="text-slate-500 ml-2">Phone: {selectedPatient.phone_number}</span>
                {selectedPatient.account_number_masked && (
                  <span className="text-slate-500 ml-2 font-mono">({selectedPatient.account_number_masked})</span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setStep("lookup")}
                className="text-blue-600 hover:underline font-medium text-[11px]"
              >
                Change Patient
              </button>
            </div>

            {interactionError && (
              <div className="p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{interactionError}</span>
              </div>
            )}

            {/* Read-Only Context Fields */}
            <div className="grid grid-cols-2 gap-3 bg-slate-100/60 p-3 rounded-lg text-xs text-slate-600">
              <div>
                <span className="font-semibold text-slate-700">Recording Employee:</span>
                <div className="text-slate-900 font-medium">{user?.full_name} ({user?.email})</div>
              </div>
              <div>
                <span className="font-semibold text-slate-700">Work Date (Auto):</span>
                <div className="text-slate-900 font-medium">Assigned by Organization (EST)</div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Call Direction */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Call Direction <span className="text-red-500">*</span>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setCallDirection("Outgoing")}
                    className={`py-2 text-xs font-semibold rounded-lg border text-center transition ${
                      callDirection === "Outgoing"
                        ? "bg-blue-600 text-white border-blue-600 shadow-sm"
                        : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                    }`}
                  >
                    Outgoing
                  </button>
                  <button
                    type="button"
                    onClick={() => setCallDirection("Incoming")}
                    className={`py-2 text-xs font-semibold rounded-lg border text-center transition ${
                      callDirection === "Incoming"
                        ? "bg-teal-600 text-white border-teal-600 shadow-sm"
                        : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                    }`}
                  >
                    Incoming
                  </button>
                </div>
              </div>

              {/* Call Source (Required/Visible when Outgoing) */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Call Source {callDirection === "Outgoing" && <span className="text-red-500">*</span>}
                </label>
                <input
                  type="text"
                  placeholder={callDirection === "Outgoing" ? "e.g. Morning Queue, Follow-up" : "Optional for Incoming"}
                  value={callSource}
                  required={callDirection === "Outgoing"}
                  onChange={(e) => setCallSource(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {/* Call Outcome */}
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Call Outcome <span className="text-red-500">*</span>
                </label>
                <select
                  value={callOutcome}
                  onChange={(e) => setCallOutcome(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white font-medium"
                >
                  <option value="Voicemail">Voicemail</option>
                  <option value="Confirmed">Confirmed</option>
                  <option value="Cancellation">Cancellation</option>
                  <option value="Rescheduled">Rescheduled</option>
                  <option value="Appointment Booked">Appointment Booked</option>
                  <option value="Call Back">Call Back</option>
                </select>
              </div>

              {/* CONDITIONAL: Appointment Booked / Rescheduled */}
              {(callOutcome === "Appointment Booked" || callOutcome === "Rescheduled") && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                      {callOutcome === "Rescheduled" ? "New Appointment Date" : "Appointment Date"}{" "}
                      <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="date"
                      required
                      value={appointmentDate}
                      onChange={(e) => setAppointmentDate(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                      Appointment Time (Optional)
                    </label>
                    <input
                      type="time"
                      value={appointmentTime}
                      onChange={(e) => setAppointmentTime(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </>
              )}

              {/* CONDITIONAL: Call Back */}
              {callOutcome === "Call Back" && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                      Callback Date <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="date"
                      required
                      value={callbackDate}
                      onChange={(e) => setCallbackDate(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                      Preferred Time (Optional)
                    </label>
                    <input
                      type="time"
                      value={callbackTime}
                      onChange={(e) => setCallbackTime(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </>
              )}

              {/* CONDITIONAL: Voicemail or optional follow-up */}
              {(callOutcome === "Voicemail" || callOutcome === "Confirmed" || callOutcome === "Cancellation") && (
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                    Schedule Follow-up Date {callOutcome === "Voicemail" ? "(Recommended)" : "(Optional)"}
                  </label>
                  <input
                    type="date"
                    value={followUpDate}
                    onChange={(e) => setFollowUpDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              )}

              {/* Interaction Notes */}
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  Interaction Notes <span className="text-red-500">*</span>
                </label>
                <textarea
                  required
                  rows={3}
                  placeholder="Record interaction summary, patient response, and next steps..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className="pt-3 flex items-center justify-between border-t border-slate-200">
              <button
                type="button"
                onClick={() => setStep("lookup")}
                className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                Back to Patient Search
              </button>
              <button
                type="submit"
                disabled={isSubmitting || !notes.trim()}
                className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg text-xs font-semibold shadow-sm transition flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                {isSubmitting ? "Recording..." : "Save Interaction"}
              </button>
            </div>
          </form>
        )}

        {/* STEP 4: SUBMISSION CONFIRMATION / DEDUPLICATION STATUS */}
        {step === "result" && submissionResult && (
          <div className="p-8 text-center space-y-4">
            <div className="w-16 h-16 rounded-full mx-auto flex items-center justify-center bg-emerald-100 text-emerald-600">
              <CheckCircle2 className="w-8 h-8" />
            </div>

            <div>
              <h3 className="text-lg font-bold text-slate-900">Interaction Successfully Recorded</h3>
              <p className="text-xs text-slate-500 mt-1">
                Touch recorded for {selectedPatient?.full_name} • Work Date: {submissionResult.work_date}
              </p>
            </div>

            {/* Production Deduplication Status Card */}
            <div className={`p-4 rounded-xl border text-left text-xs ${
              submissionResult.is_production_credited
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : "bg-amber-50 border-amber-200 text-amber-900"
            }`}>
              <div className="flex items-center justify-between mb-1">
                <span className="font-bold uppercase tracking-wider text-[11px]">
                  Daily Production Credit Status
                </span>
                <span className={`px-2 py-0.5 rounded-full font-bold text-[11px] ${
                  submissionResult.is_production_credited
                    ? "bg-emerald-600 text-white"
                    : "bg-amber-500 text-white"
                }`}>
                  Credit: {submissionResult.credit_value}
                </span>
              </div>
              <p className="mt-1">
                {submissionResult.is_production_credited
                  ? "Qualifying interaction earned 1.00 daily production credit."
                  : (submissionResult.credit_reason || "Same-day duplicate patient interaction: recorded in history without additional production credit.")}
              </p>
              <div className="mt-2 text-[10px] text-slate-500">
                Attempt Sequence: #{submissionResult.attempt_number}
              </div>
            </div>

            <div className="pt-4 flex items-center justify-center gap-3">
              <button
                onClick={() => {
                  setStep("lookup");
                  setSearchAccount("");
                  setSearchPhone("");
                  setSelectedPatient(null);
                  setSearchResults([]);
                  setHasSearched(false);
                  setNotes("");
                  setSubmissionResult(null);
                }}
                className="px-4 py-2 border border-slate-300 hover:bg-slate-50 rounded-lg text-xs font-semibold text-slate-700"
              >
                Log Another Patient
              </button>
              <button
                onClick={onClose}
                className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold shadow-sm"
              >
                Done
              </button>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
