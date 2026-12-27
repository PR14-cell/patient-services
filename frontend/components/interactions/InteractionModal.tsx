"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { apiClient } from "@/lib/api";
import { formatDisplayDate } from "@/lib/date";
import { showToast } from "@/lib/toast";
import { useAuth } from "@/features/auth/AuthContext";
import { useOrganization } from "@/features/organization/OrganizationContext";
import { MyNoteTemplatesModal } from "@/components/interactions/MyNoteTemplatesModal";
import { ManageCallSourcesModal } from "@/components/interactions/ManageCallSourcesModal";
import {
  Search,
  UserPlus,
  PhoneCall,
  ArrowRight,
  Clock,
  AlertCircle,
  CheckCircle2,
  X,
  Building2,
  Settings2,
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
  record_code?: string | null;
  practice_id: string;
  practice_name?: string;
  full_name: string;
  phone_number: string;
  email?: string;
  address?: string;
  account_number?: string | null;
  account_number_masked?: string;
  open_follow_ups: OpenFollowUp[];
  last_interaction?: LastInteraction;
}

interface InteractionLogItem {
  id: string;
  work_date: string;
  interaction_timestamp: string;
  call_direction: string;
  attempt_number: number;
  call_outcome: string;
  notes: string;
  employee_name?: string;
}

interface Practice {
  id: string;
  name: string;
  practice_code: string;
}

interface NoteTemplateItem {
  id: string;
  title: string;
  content: string;
  category: string;
  is_active: boolean;
  user_id?: string | null;
  owner_name?: string | null;
  is_global?: boolean;
}

interface InteractionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  preselectedPatientId?: string;
  preselectedFollowUpId?: string;
  initialStep?: "lookup" | "create_patient";
}

const CALL_SOURCE_PRESETS = [
  "Queue",
  "Outreach",
  "Callback List",
  "Voicemail Follow-up",
  "Referral",
  "Portal",
  "Other",
];

let cachedPractices: Practice[] | null = null;
let cachedNoteTemplates: NoteTemplateItem[] | null = null;
let cachedNoteTemplatesUserId: string | null = null;
let cachedCallSources: string[] | null = null;
let cachedCallSourcesUserId: string | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("practices_updated", () => {
    cachedPractices = null;
  });
  window.addEventListener("note_templates_updated", () => {
    cachedNoteTemplates = null;
  });
  window.addEventListener("call_sources_updated", () => {
    cachedCallSources = null;
  });
  window.addEventListener("auth_caches_clear", () => {
    cachedPractices = null;
    cachedNoteTemplates = null;
    cachedNoteTemplatesUserId = null;
    cachedCallSources = null;
    cachedCallSourcesUserId = null;
  });
}

function formatPhoneInput(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6, 10)}`;
}

export function InteractionModal({
  isOpen,
  onClose,
  onSuccess,
  preselectedPatientId,
  preselectedFollowUpId,
  initialStep = "lookup",
}: InteractionModalProps) {
  const { user } = useAuth();
  const { organizationName, currentWorkDate } = useOrganization();

  // Wizard state: "lookup" | "create_patient" | "interaction"
  const [step, setStep] = useState<"lookup" | "create_patient" | "interaction">("lookup");

  // Search states
  const [searchAccount, setSearchAccount] = useState("");
  const [searchPhone, setSearchPhone] = useState("");
  const [searchResults, setSearchResults] = useState<PatientLookupResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  // Selected patient & their previous logs
  const [selectedPatient, setSelectedPatient] = useState<PatientLookupResult | null>(null);
  const [patientLogs, setPatientLogs] = useState<InteractionLogItem[]>([]);
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);
  const searchSeqRef = useRef(0);
  const [showLogs, setShowLogs] = useState(true);

  // Practices list for creating patient
  const [practices, setPractices] = useState<Practice[]>([]);
  const [isLoadingPractices, setIsLoadingPractices] = useState(false);

  // Quick note templates & personal call sources
  const [noteTemplates, setNoteTemplates] = useState<NoteTemplateItem[]>([]);
  const [manageTemplatesOpen, setManageTemplatesOpen] = useState(false);
  const [callSources, setCallSources] = useState<string[]>(CALL_SOURCE_PRESETS);
  const [manageCallSourcesOpen, setManageCallSourcesOpen] = useState(false);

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
  const [duplicateMatches, setDuplicateMatches] = useState<
    { patient_id: string; name: string; matched_field: string }[]
  >([]);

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

  // Load practices once (cached until practices_updated event fires)
  useEffect(() => {
    if (!isOpen) return;
    if (cachedPractices) {
      setPractices(cachedPractices);
      if (cachedPractices.length > 0) {
        setNewPatient((p) => ({
          ...p,
          practice_id: p.practice_id || cachedPractices![0].id,
        }));
      }
      return;
    }
    setIsLoadingPractices(true);
    apiClient
      .get<Practice[]>("/practices")
      .then((data) => {
        const list = data || [];
        cachedPractices = list;
        setPractices(list);
        if (list.length > 0) {
          setNewPatient((p) => ({
            ...p,
            practice_id: p.practice_id || list[0].id,
          }));
        }
      })
      .catch((err: any) => {
        setPractices([]);
        showToast(err?.message || "Failed to load facilities", "error");
      })
      .finally(() => {
        setIsLoadingPractices(false);
      });
  }, [isOpen]);

  // Load quick note templates (cached per user until note_templates_updated event fires)
  useEffect(() => {
    if (!isOpen) return;
    const uid = user?.id || null;
    const fetchTemplates = (force = false) => {
      if (!force && cachedNoteTemplates && cachedNoteTemplatesUserId === uid) {
        setNoteTemplates(cachedNoteTemplates);
        return;
      }
      apiClient
        .get<NoteTemplateItem[]>("/note-templates")
        .then((data) => {
          const list = (data || []).filter((t) => t.is_active);
          cachedNoteTemplates = list;
          cachedNoteTemplatesUserId = uid;
          setNoteTemplates(list);
        })
        .catch((err: any) => {
          setNoteTemplates([]);
          showToast(err?.message || "Failed to load note templates", "error");
        });
    };
    fetchTemplates(false);
    const onTemplatesUpdated = () => fetchTemplates(true);
    window.addEventListener("note_templates_updated", onTemplatesUpdated);
    return () => {
      window.removeEventListener("note_templates_updated", onTemplatesUpdated);
    };
  }, [isOpen, user?.id]);

  // Load current user's personal call source options (cached per user)
  useEffect(() => {
    if (!isOpen) return;
    const uid = user?.id || null;
    const fetchSources = (force = false) => {
      if (!force && cachedCallSources && cachedCallSourcesUserId === uid) {
        setCallSources(cachedCallSources);
        return;
      }
      apiClient
        .get<{ sources: string[] }>("/call-sources")
        .then((data) => {
          const list = data?.sources ?? CALL_SOURCE_PRESETS;
          cachedCallSources = list;
          cachedCallSourcesUserId = uid;
          setCallSources(list);
        })
        .catch((err: any) => {
          setCallSources(CALL_SOURCE_PRESETS);
          showToast(err?.message || "Failed to load call sources", "error");
        });
    };
    fetchSources(false);
    const onSourcesUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (Array.isArray(detail)) {
        cachedCallSources = detail;
        cachedCallSourcesUserId = uid;
        setCallSources(detail);
      } else {
        fetchSources(true);
      }
    };
    window.addEventListener("call_sources_updated", onSourcesUpdated);
    return () => {
      window.removeEventListener("call_sources_updated", onSourcesUpdated);
    };
  }, [isOpen, user?.id]);

  // Live duplicate patient warning when entering phone or account # on Step 2
  useEffect(() => {
    if (!isOpen || step !== "create_patient") {
      setDuplicateMatches([]);
      return;
    }
    const rawDigits = newPatient.phone_number.replace(/\D/g, "");
    const acc = newPatient.account_number.trim();
    if (rawDigits.length < 10 && acc.length < 3) {
      setDuplicateMatches([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams();
        if (rawDigits.length >= 10) params.append("phone", newPatient.phone_number.trim());
        if (acc.length >= 3) params.append("account_number", acc);
        const res = await apiClient.get<{
          has_duplicates: boolean;
          matches: { patient_id: string; name: string; matched_field: string }[];
        }>(`/patients/detect-duplicate?${params.toString()}`);
        setDuplicateMatches(res?.matches || []);
      } catch {
        setDuplicateMatches([]);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [isOpen, step, newPatient.phone_number, newPatient.account_number]);

  // Reset transient form state and handle preselected patient on open
  useEffect(() => {
    if (!isOpen) return;

    setCallDirection("Outgoing");
    setCallSource("");
    setCallOutcome("Voicemail");
    setNotes("");
    setAppointmentDate("");
    setAppointmentTime("");
    setCallbackDate("");
    setCallbackTime("");
    setFollowUpDate("");
    setPatientCreateError(null);
    setInteractionError(null);

    if (preselectedPatientId) {
      apiClient
        .get<PatientLookupResult>(`/patients/${preselectedPatientId}`)
        .then((pat) => {
          setSelectedPatient(pat);
          setStep("interaction");
        })
        .catch(() => {
          setInteractionError("Failed to load patient details.");
          setStep("lookup");
        });
    } else {
      setStep(initialStep);
      setSearchResults([]);
      setHasSearched(false);
      setSearchAccount("");
      setSearchPhone("");
      setSelectedPatient(null);
      setPatientLogs([]);
    }
  }, [isOpen, preselectedPatientId, initialStep]);

  // Live autocomplete search suggestions while typing
  useEffect(() => {
    if (!isOpen || step !== "lookup") return;
    const cleanQuery = searchAccount.trim();
    const cleanPhone = searchPhone.trim();
    if (cleanQuery.length < 2 && cleanPhone.length < 2) {
      setSearchResults([]);
      setHasSearched(false);
      return;
    }

    const timer = setTimeout(async () => {
      const seq = ++searchSeqRef.current;
      setIsSearching(true);
      setHasSearched(true);
      try {
        const params = new URLSearchParams();
        if (cleanQuery) params.append("q", cleanQuery);
        if (cleanPhone) params.append("phone_number", cleanPhone);
        if (!cleanQuery && cleanPhone) params.append("q", cleanPhone);
        const results = await apiClient.get<PatientLookupResult[]>(`/patients/lookup?${params.toString()}`);
        if (seq !== searchSeqRef.current) return;
        setSearchResults(results || []);
      } catch (err: any) {
        if (seq !== searchSeqRef.current) return;
        setSearchResults([]);
        showToast(err?.message || "Patient lookup failed", "error");
      } finally {
        if (seq === searchSeqRef.current) {
          setIsSearching(false);
        }
      }
    }, 200);

    return () => clearTimeout(timer);
  }, [isOpen, step, searchAccount, searchPhone]);

  // Load full previous interaction logs whenever an existing patient is selected
  useEffect(() => {
    if (!isOpen || !selectedPatient?.id || step !== "interaction") return;
    setIsLoadingLogs(true);
    apiClient
      .get<InteractionLogItem[]>(`/interactions/patient/${selectedPatient.id}`)
      .then((logs) => {
        setPatientLogs(logs || []);
      })
      .catch((err: any) => {
        setPatientLogs([]);
        showToast(err?.message || "Failed to load previous patient logs", "error");
      })
      .finally(() => {
        setIsLoadingLogs(false);
      });
  }, [isOpen, selectedPatient?.id, step]);

  if (!isOpen) return null;

  // Search handler
  const handleSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanAcc = searchAccount.trim();
    const cleanPh = searchPhone.trim();
    if (!cleanAcc && !cleanPh) return;

    setIsSearching(true);
    setHasSearched(true);
    try {
      const params = new URLSearchParams();
      if (cleanAcc) params.append("account_number", cleanAcc);
      if (cleanPh) params.append("phone_number", cleanPh);
      params.append("q", cleanAcc || cleanPh);

      const results = await apiClient.get<PatientLookupResult[]>(`/patients/lookup?${params.toString()}`);
      setSearchResults(results || []);
    } catch {
      setSearchResults([]);
    } finally {
      setIsSearching(false);
    }
  };

  // Create Patient Handler
  const handleCreatePatient = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newPatient.full_name.trim();
    const rawDigits = newPatient.phone_number.replace(/\D/g, "");

    if (!name) {
      setPatientCreateError("Patient full name is required.");
      return;
    }
    if (rawDigits.length < 10) {
      setPatientCreateError("Please enter a valid 10-digit phone number.");
      return;
    }

    const assignedPracticeId = newPatient.practice_id || practices[0]?.id;
    if (!assignedPracticeId) {
      setPatientCreateError("No clinical facility available. Please configure a practice in Administration.");
      return;
    }

    setPatientCreateError(null);
    setIsSubmitting(true);
    try {
      const created = await apiClient.post<PatientLookupResult>("/patients", {
        practice_id: assignedPracticeId,
        full_name: name,
        phone_number: newPatient.phone_number.trim(),
        account_number: newPatient.account_number.trim() || undefined,
        email: newPatient.email.trim() || undefined,
        address: newPatient.address.trim() || undefined,
      });

      setSelectedPatient({
        ...created,
        open_follow_ups: [],
        last_interaction: undefined,
      });

      // Immediately notify parent pages & broadcast event
      if (onSuccess) onSuccess();
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("patient_created", { detail: created }));
      }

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
        practice_id: selectedPatient.practice_id || practices[0]?.id,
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

      if (
        followUpDate &&
        (callOutcome === "Voicemail" ||
          callOutcome === "Confirmed" ||
          callOutcome === "Cancellation" ||
          callOutcome === "Others")
      ) {
        payload.follow_up_date = followUpDate;
      }

      const res = await apiClient.post<any>("/interactions", payload);

      // Immediate state & cache invalidation + close modal
      if (onSuccess) onSuccess();
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("interaction_logged", {
            detail: { ...res, patient_name: selectedPatient.full_name },
          })
        );
      }
      onClose();
    } catch (err: any) {
      setInteractionError(err?.message || "Failed to record interaction.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white rounded-lg shadow-xl border border-slate-200 overflow-hidden">
        
        {/* Modal Header */}
        <div className="shrink-0 bg-slate-900 px-5 py-3.5 flex items-center justify-between text-white border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-md bg-slate-800 border border-slate-700 flex items-center justify-center text-slate-200">
              <PhoneCall className="w-3.5 h-3.5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold tracking-tight">
                {step === "lookup" && "Find Patient"}
                {step === "create_patient" && "New Patient"}
                {step === "interaction" && "Log Interaction"}
              </h2>
              <p className="text-[11px] text-slate-400 font-mono">
                {organizationName || "Patient Services Hub"} • Work Date: {formatDisplayDate(currentWorkDate)}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-md hover:bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* STEP 1: FIND PATIENT */}
        {step === "lookup" && (
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
            <p className="text-xs text-slate-600">
              Search by name, account number, or phone number.
            </p>

            <form onSubmit={handleSearch} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Name or Account #
                </label>
                <input
                  type="text"
                  autoFocus
                  placeholder="e.g. Maria Garcia or ACC-10023"
                  value={searchAccount}
                  onChange={(e) => setSearchAccount(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Phone Number
                </label>
                <input
                  type="text"
                  placeholder="e.g. (555) 019-2834"
                  value={searchPhone}
                  onChange={(e) => setSearchPhone(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600 font-mono tabular-nums"
                />
              </div>

              <div className="sm:col-span-2 flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setNewPatient({
                      practice_id: practices[0]?.id || "",
                      full_name: "",
                      phone_number: formatPhoneInput(searchPhone.trim()),
                      account_number: searchAccount.trim(),
                      email: "",
                      address: "",
                    });
                    setPatientCreateError(null);
                    setStep("create_patient");
                  }}
                  className="flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 hover:underline"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>+ New Patient</span>
                </button>

                <button
                  type="submit"
                  disabled={isSearching || (!searchAccount.trim() && !searchPhone.trim())}
                  className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-md text-xs font-medium shadow-xs transition flex items-center gap-1.5"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>{isSearching ? "Searching..." : "Search"}</span>
                </button>
              </div>
            </form>

            {/* Live Dropdown Suggestions / Search Results */}
            {hasSearched && (
              <div className="pt-2 border-t border-slate-200">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-600 mb-2">
                  <span>Suggestions ({searchResults.length})</span>
                  {isSearching && <span className="text-[11px] font-normal text-slate-400">Searching...</span>}
                </div>

                {searchResults.length === 0 && !isSearching ? (
                  <div className="p-4 text-center bg-slate-50 rounded-md border border-dashed border-slate-300">
                    <p className="text-xs font-medium text-slate-700 mb-0.5">No matching patients found</p>
                    <p className="text-[11px] text-slate-500 mb-3">
                      No records match &quot;{searchAccount || searchPhone}&quot;.
                    </p>
                    <button
                      onClick={() => {
                        setNewPatient({
                          practice_id: practices[0]?.id || "",
                          full_name: "",
                          phone_number: formatPhoneInput(searchPhone.trim()),
                          account_number: searchAccount.trim(),
                          email: "",
                          address: "",
                        });
                        setPatientCreateError(null);
                        setStep("create_patient");
                      }}
                      className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-md shadow-xs transition inline-flex items-center gap-1.5"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Create New Patient</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {searchResults.map((pat) => (
                      <div
                        key={pat.id}
                        className="p-3 rounded-md border border-slate-200 hover:border-blue-400 bg-white hover:bg-slate-50 transition flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-xs text-slate-900">{pat.full_name}</span>
                            {(pat.account_number || pat.account_number_masked) && (
                              <span className="text-[10px] font-mono px-1.5 py-0.2 bg-slate-100 text-slate-700 rounded border border-slate-200">
                                {pat.account_number || pat.account_number_masked}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Phone: <span className="font-medium text-slate-800 font-mono tabular-nums">{pat.phone_number}</span>
                            {pat.practice_name && ` • Facility: ${pat.practice_name}`}
                          </div>

                          {pat.last_interaction && (
                            <div className="mt-1.5 text-[10px] bg-slate-50 p-1.5 rounded border border-slate-200 text-slate-700">
                              <span className="font-semibold text-slate-900">Last Touch:</span>{" "}
                              <span className="font-mono tabular-nums">{formatDisplayDate(pat.last_interaction.work_date)}</span> • {pat.last_interaction.call_direction} (Attempt #{pat.last_interaction.attempt_number}) •{" "}
                              <span className="font-medium text-blue-700">{pat.last_interaction.call_outcome}</span>
                              <div className="italic text-slate-600 truncate mt-0.5">
                                &quot;{pat.last_interaction.notes}&quot;
                              </div>
                            </div>
                          )}

                          {pat.open_follow_ups.length > 0 && (
                            <div className="mt-1 flex items-center gap-1.5 text-[10px] text-amber-700 font-medium">
                              <Clock className="w-3 h-3 shrink-0" />
                              <span>{pat.open_follow_ups.length} Open Follow-up task(s) active</span>
                            </div>
                          )}
                        </div>

                        <button
                          onClick={() => {
                            setSelectedPatient(pat);
                            setStep("interaction");
                          }}
                          className="shrink-0 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-xs font-medium shadow-xs transition flex items-center justify-center gap-1.5"
                        >
                          <span className="font-semibold text-xs">
                            Select
                          </span>
                          <ArrowRight className="w-3 h-3" />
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
          <form onSubmit={handleCreatePatient} className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-3.5">
            {patientCreateError && (
              <div className="p-2.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-red-500" />
                <span>{patientCreateError}</span>
              </div>
            )}

            {duplicateMatches.length > 0 && (
              <div className="p-2.5 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-md space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                  <span>Possible existing patient found</span>
                </div>
                <div className="space-y-0.5 pl-5">
                  {duplicateMatches.map((m) => (
                    <div key={`${m.patient_id}-${m.matched_field}`} className="flex items-center justify-between gap-2 text-[11px]">
                      <span>
                        <strong>{m.name}</strong> (matched {m.matched_field.replace("_", " ")})
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const pat = await apiClient.get<PatientLookupResult>(`/patients/${m.patient_id}`);
                            setSelectedPatient({ ...pat, open_follow_ups: [], last_interaction: undefined });
                            setStep("interaction");
                          } catch {
                            setPatientCreateError("Failed to load existing patient.");
                          }
                        }}
                        className="text-blue-700 hover:underline font-medium shrink-0"
                      >
                        Use existing
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Full Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Jane Doe"
                  value={newPatient.full_name}
                  onChange={(e) => {
                    setNewPatient({ ...newPatient, full_name: e.target.value });
                    if (patientCreateError) setPatientCreateError(null);
                  }}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Phone Number <span className="text-red-500">*</span>
                </label>
                <input
                  type="tel"
                  required
                  placeholder="e.g. (555) 019-2834"
                  value={newPatient.phone_number}
                  onChange={(e) => {
                    const formatted = formatPhoneInput(e.target.value);
                    setNewPatient({ ...newPatient, phone_number: formatted });
                    if (patientCreateError) setPatientCreateError(null);
                  }}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600 font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Account Number (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. ACC-88902"
                  value={newPatient.account_number}
                  onChange={(e) => setNewPatient({ ...newPatient, account_number: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600 font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Practice / Facility <span className="text-red-500">*</span>
                </label>
                {practices.length === 0 ? (
                  <div className="p-2 rounded-md bg-amber-50 border border-amber-200 text-[11px] text-amber-800">
                    No practices configured. Please add a facility in{" "}
                    <Link href="/admin" className="font-semibold underline">
                      Administration
                    </Link>.
                  </div>
                ) : (
                  <select
                    value={newPatient.practice_id}
                    onChange={(e) => setNewPatient({ ...newPatient, practice_id: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600 bg-white"
                  >
                    {practices.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.practice_code})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Email (Optional)
                </label>
                <input
                  type="email"
                  placeholder="jane.doe@example.com"
                  value={newPatient.email}
                  onChange={(e) => setNewPatient({ ...newPatient, email: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Address (Optional)
                </label>
                <input
                  type="text"
                  placeholder="123 Main St, Springfield"
                  value={newPatient.address}
                  onChange={(e) => setNewPatient({ ...newPatient, address: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
              </div>
            </div>
            </div>

            <div className="shrink-0 px-5 py-3 bg-slate-50 flex items-center justify-between border-t border-slate-200">
              <button
                type="button"
                onClick={() => setStep("lookup")}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                Back to Lookup
              </button>
              <button
                type="submit"
                disabled={isSubmitting || practices.length === 0}
                className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-md text-xs font-medium shadow-xs transition"
              >
                {isSubmitting ? "Saving..." : "Save & Continue"}
              </button>
            </div>
          </form>
        )}

        {/* STEP 3: INTERACTION ENTRY FORM */}
        {step === "interaction" && selectedPatient && (
          <form onSubmit={handleSubmitInteraction} className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-3.5">
            {/* Selected Patient Banner */}
            <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-md flex items-center justify-between text-xs">
              <div>
                <span className="font-semibold text-slate-900">{selectedPatient.full_name}</span>
                {selectedPatient.record_code && (
                  <span className="ml-2 font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                    {selectedPatient.record_code}
                  </span>
                )}
                <span className="text-slate-500 ml-2 font-mono tabular-nums">Phone: {selectedPatient.phone_number}</span>
                {(selectedPatient.account_number || selectedPatient.account_number_masked) && (
                  <span className="text-slate-500 ml-2 font-mono">
                    ({selectedPatient.account_number || selectedPatient.account_number_masked})
                  </span>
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

            {/* Previous Logs for Existing Patient */}
            <div className="border border-slate-200 rounded-md overflow-hidden bg-white">
              <button
                type="button"
                onClick={() => setShowLogs((prev) => !prev)}
                className="w-full px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs font-medium text-slate-700 hover:bg-slate-100 transition"
              >
                <span className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-slate-500" />
                  <span>Previous Logs ({isLoadingLogs ? "..." : patientLogs.length})</span>
                </span>
                <span className="text-[11px] text-blue-600 font-medium">
                  {showLogs ? "Hide" : "Show"}
                </span>
              </button>

              {showLogs && (
                <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 px-3">
                  {isLoadingLogs ? (
                    <div className="py-3 text-center text-[11px] text-slate-400">
                      Loading previous logs...
                    </div>
                  ) : patientLogs.length === 0 ? (
                    <div className="py-3 text-center text-[11px] text-slate-400">
                      No previous logs for this patient.
                    </div>
                  ) : (
                    patientLogs.map((log) => (
                      <div key={log.id} className="py-2 space-y-0.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono text-[11px] font-semibold text-slate-800 tabular-nums">
                              {formatDisplayDate(log.work_date)}
                            </span>
                            <span className="text-[10px] text-slate-400 font-mono tabular-nums">
                              {new Date(log.interaction_timestamp).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                            <span className="text-[11px] font-medium text-blue-700">
                              • {log.call_outcome}
                            </span>
                            <span className="text-[10px] text-slate-500">
                              ({log.call_direction} #{log.attempt_number})
                            </span>
                          </div>
                          {log.employee_name && (
                            <span className="text-[10px] text-slate-500 shrink-0">
                              {log.employee_name}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-600 leading-snug">
                          {log.notes}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {interactionError && (
              <div className="p-2.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-red-500" />
                <span>{interactionError}</span>
              </div>
            )}

            {/* Read-Only Context Fields */}
            <div className="grid grid-cols-2 gap-2 bg-slate-50 p-2.5 rounded-md border border-slate-200 text-xs text-slate-600">
              <div>
                <span className="text-slate-500">Logged by:</span>
                <div className="text-slate-900 font-medium truncate">{user?.full_name}</div>
              </div>
              <div>
                <span className="text-slate-500">Work Date:</span>
                <div className="text-slate-900 font-medium font-mono tabular-nums">{formatDisplayDate(currentWorkDate)}</div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Call Direction */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Call Direction <span className="text-red-500">*</span>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setCallDirection("Outgoing")}
                    className={`py-1.5 text-xs font-medium rounded-md border text-center transition ${
                      callDirection === "Outgoing"
                        ? "bg-slate-900 text-white border-slate-900 shadow-xs"
                        : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                    }`}
                  >
                    Outgoing
                  </button>
                  <button
                    type="button"
                    onClick={() => setCallDirection("Incoming")}
                    className={`py-1.5 text-xs font-medium rounded-md border text-center transition ${
                      callDirection === "Incoming"
                        ? "bg-slate-900 text-white border-slate-900 shadow-xs"
                        : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                    }`}
                  >
                    Incoming
                  </button>
                </div>
              </div>

              {/* Call Source (Required when Outgoing) */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-medium text-slate-700">
                    Call Source {callDirection === "Outgoing" && <span className="text-red-500">*</span>}
                  </label>
                  <button
                    type="button"
                    onClick={() => setManageCallSourcesOpen(true)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700 hover:underline cursor-pointer"
                  >
                    <Settings2 className="w-3 h-3" />
                    <span>Edit list</span>
                  </button>
                </div>
                <input
                  type="text"
                  list="call-source-presets"
                  placeholder={callDirection === "Outgoing" ? "Select or type source" : "Optional for Incoming"}
                  value={callSource}
                  required={callDirection === "Outgoing"}
                  onChange={(e) => setCallSource(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
                <datalist id="call-source-presets">
                  {callSources.map((src) => (
                    <option key={src} value={src} />
                  ))}
                </datalist>
              </div>

              {/* Call Outcome */}
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Call Outcome <span className="text-red-500">*</span>
                </label>
                <select
                  value={callOutcome}
                  onChange={(e) => setCallOutcome(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600 bg-white"
                >
                  <option value="Voicemail">Voicemail</option>
                  <option value="Confirmed">Confirmed</option>
                  <option value="Cancellation">Cancellation</option>
                  <option value="Rescheduled">Rescheduled</option>
                  <option value="Appointment Booked">Appointment Booked</option>
                  <option value="Call Back">Call Back</option>
                  <option value="Others">Others</option>
                </select>
              </div>

              {/* CONDITIONAL: Appointment Booked / Rescheduled */}
              {(callOutcome === "Appointment Booked" || callOutcome === "Rescheduled") && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {callOutcome === "Rescheduled" ? "New Appointment Date" : "Appointment Date"}{" "}
                      <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="date"
                      required
                      value={appointmentDate}
                      onChange={(e) => setAppointmentDate(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Appointment Time (Optional)
                    </label>
                    <input
                      type="time"
                      value={appointmentTime}
                      onChange={(e) => setAppointmentTime(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600 font-mono"
                    />
                  </div>
                </>
              )}

              {/* CONDITIONAL: Call Back */}
              {callOutcome === "Call Back" && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Callback Date <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="date"
                      required
                      value={callbackDate}
                      onChange={(e) => setCallbackDate(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Preferred Time (Optional)
                    </label>
                    <input
                      type="time"
                      value={callbackTime}
                      onChange={(e) => setCallbackTime(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600 font-mono"
                    />
                  </div>
                </>
              )}

              {/* CONDITIONAL: Voicemail or optional follow-up */}
              {(callOutcome === "Voicemail" ||
                callOutcome === "Confirmed" ||
                callOutcome === "Cancellation" ||
                callOutcome === "Others") && (
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Schedule Follow-up Date {callOutcome === "Voicemail" ? "(Recommended)" : "(Optional)"}
                  </label>
                  <input
                    type="date"
                    value={followUpDate}
                    onChange={(e) => setFollowUpDate(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600 font-mono"
                  />
                </div>
              )}

              {/* Interaction Notes */}
              <div className="sm:col-span-2">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-medium text-slate-700">
                    Interaction Notes <span className="text-red-500">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setManageTemplatesOpen(true)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700 hover:underline cursor-pointer"
                  >
                    <Settings2 className="w-3 h-3" />
                    <span>Manage templates</span>
                  </button>
                </div>
                {noteTemplates.length > 0 && (
                  <div className="space-y-1.5 mb-2">
                    {noteTemplates.some((t) => t.is_global === false) && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-semibold uppercase tracking-wide text-blue-700">
                          My notes:
                        </span>
                        {noteTemplates
                          .filter((t) => t.is_global === false)
                          .map((tpl) => (
                            <button
                              key={tpl.id}
                              type="button"
                              onClick={() =>
                                setNotes((prev) =>
                                  prev.trim() ? `${prev.trim()} ${tpl.content}` : tpl.content
                                )
                              }
                              title={tpl.content}
                              className="px-2 py-0.5 text-[11px] font-medium bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded transition cursor-pointer"
                            >
                              + {tpl.title}
                            </button>
                          ))}
                      </div>
                    )}
                    {noteTemplates.some((t) => t.is_global !== false) && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          Default:
                        </span>
                        {noteTemplates
                          .filter((t) => t.is_global !== false)
                          .map((tpl) => (
                            <button
                              key={tpl.id}
                              type="button"
                              onClick={() =>
                                setNotes((prev) =>
                                  prev.trim() ? `${prev.trim()} ${tpl.content}` : tpl.content
                                )
                              }
                              title={tpl.content}
                              className="px-2 py-0.5 text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 rounded transition cursor-pointer"
                            >
                              + {tpl.title}
                            </button>
                          ))}
                      </div>
                    )}
                  </div>
                )}
                <textarea
                  required
                  rows={3}
                  placeholder="Call summary and next steps..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
              </div>
            </div>
            </div>

            <div className="shrink-0 px-5 py-3 bg-slate-50 flex items-center justify-between border-t border-slate-200">
              <button
                type="button"
                onClick={() => setStep("lookup")}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                Back to Search
              </button>
              <button
                type="submit"
                disabled={isSubmitting || !notes.trim()}
                className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-md text-xs font-medium shadow-xs transition flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{isSubmitting ? "Saving..." : "Save Interaction"}</span>
              </button>
            </div>
          </form>
        )}

      </div>

      <MyNoteTemplatesModal
        isOpen={manageTemplatesOpen}
        onClose={() => setManageTemplatesOpen(false)}
      />

      <ManageCallSourcesModal
        isOpen={manageCallSourcesOpen}
        onClose={() => setManageCallSourcesOpen(false)}
        onUpdated={(list) => {
          cachedCallSources = list;
          cachedCallSourcesUserId = user?.id || null;
          setCallSources(list);
        }}
      />
    </div>
  );
}
