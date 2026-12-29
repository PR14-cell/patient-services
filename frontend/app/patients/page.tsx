"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { apiClient } from "@/lib/api";
import { formatDisplayDate, formatRelativePastLabel } from "@/lib/date";
import { showToast } from "@/lib/toast";
import { useOrganization } from "@/features/organization/OrganizationContext";
import { useInteractionModal } from "@/components/interactions/InteractionModalContext";
import { ImportCsvModal } from "@/components/patients/ImportCsvModal";
import { PatientChartModal, ChartPatient } from "@/components/patients/PatientChartModal";
import {
  Users,
  Search,
  PhoneCall,
  Eye,
  Plus,
  Pencil,
  Upload,
} from "lucide-react";

interface Patient extends ChartPatient {
  is_active: boolean;
  created_at: string;
  last_interaction_date?: string | null;
  last_interaction_outcome?: string | null;
  last_interaction_timestamp?: string | null;
}

const PAGE_SIZE = 50;

function PatientsContent() {
  const { currentWorkDate } = useOrganization();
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

  // Unified Patient Chart modal
  const [chartState, setChartState] = useState<{
    patientId: string;
    initialPatient: Patient;
    openEditInitially?: boolean;
  } | null>(null);

  // CSV Import modal
  const [importModalOpen, setImportModalOpen] = useState(false);

  const openChart = useCallback((patient: Patient, openEditInitially = false) => {
    setChartState({
      patientId: patient.id,
      initialPatient: patient,
      openEditInitially,
    });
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
          openChart(match);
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
  }, [openChart]);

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
    };
    window.addEventListener("patient_created", handleRefresh);
    window.addEventListener("patient_updated", handleRefresh);
    window.addEventListener("interaction_logged", handleRefresh);
    return () => {
      window.removeEventListener("patient_created", handleRefresh);
      window.removeEventListener("patient_updated", handleRefresh);
      window.removeEventListener("interaction_logged", handleRefresh);
    };
  }, [loadPatients, searchTerm, offset]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setOffset(0);
    loadPatients(searchTerm, 0);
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
            onClick={() =>
              openInteractionModal({
                initialStep: "create_patient",
                showCancelInsteadOfBack: true,
              })
            }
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
                <th className="py-2 px-1.5 whitespace-nowrap">Record ID</th>
                <th className="py-2 px-1.5">Name</th>
                <th className="py-2 px-1.5 whitespace-nowrap">Account #</th>
                <th className="py-2 px-1.5">Phone / Email</th>
                <th className="py-2 px-1.5">Facility</th>
                <th className="py-2 px-1.5">Insurance</th>
                <th className="py-2 px-1.5 whitespace-nowrap">Last Touch</th>
                <th className="py-2 px-1.5 whitespace-nowrap">Added</th>
                <th className="py-2 px-1.5 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-800">
              {isLoading ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-400">
                    Loading patients...
                  </td>
                </tr>
              ) : loadError ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-red-600 space-y-2">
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
                  <td colSpan={9} className="py-10 text-center text-slate-400">
                    No patients found.
                  </td>
                </tr>
              ) : (
                patients.map((pat) => (
                  <tr key={pat.id} className="hover:bg-slate-50 transition text-[11px] align-top">
                    <td className="py-2 px-1.5 font-mono font-semibold text-blue-700 whitespace-nowrap">
                      {pat.record_code ? (
                        <button
                          type="button"
                          onClick={() => openChart(pat)}
                          title="Open patient chart"
                          className="hover:underline cursor-pointer"
                        >
                          {pat.record_code}
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="py-2 px-1.5 font-semibold text-slate-900 max-w-[135px] truncate" title={pat.full_name}>
                      <button
                        type="button"
                        onClick={() => openChart(pat)}
                        title="Open patient chart"
                        className="hover:text-blue-700 hover:underline cursor-pointer text-left truncate max-w-full"
                      >
                        {pat.full_name}
                      </button>
                    </td>
                    <td className="py-2 px-1.5 font-mono text-slate-600 whitespace-nowrap max-w-[85px] truncate" title={pat.account_number || pat.account_number_masked || undefined}>
                      {pat.account_number || pat.account_number_masked || "—"}
                    </td>
                    <td className="py-2 px-1.5 max-w-[140px]">
                      <div className="font-mono tabular-nums text-slate-800 whitespace-nowrap">{pat.phone_number}</div>
                      {pat.email && (
                        <div className="text-[10px] text-slate-500 truncate" title={pat.email}>
                          {pat.email}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-1.5 text-slate-600 max-w-[105px] truncate" title={pat.practice_name || undefined}>
                      {pat.practice_name || "—"}
                    </td>
                    <td className="py-2 px-1.5 text-slate-700 max-w-[125px] truncate" title={pat.insurance_name || undefined}>
                      {pat.insurance_name || "—"}
                    </td>
                    <td className="py-2 px-1.5 text-slate-600 whitespace-nowrap">
                      {pat.last_interaction_date ? (
                        <span className="text-[10px]" title={`${formatDisplayDate(pat.last_interaction_date)} • ${pat.last_interaction_outcome || ""}`}>
                          <span className="font-medium text-slate-800">
                            {formatRelativePastLabel(pat.last_interaction_date, currentWorkDate)}
                          </span>
                          {pat.last_interaction_outcome && (
                            <span className="text-slate-500"> • {pat.last_interaction_outcome}</span>
                          )}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-2 px-1.5 text-slate-500 font-mono tabular-nums whitespace-nowrap">
                      {formatDisplayDate(pat.created_at)}
                    </td>
                    <td className="py-2 px-1.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          onClick={() => openChart(pat, true)}
                          title="Edit patient in chart"
                          className="p-1 border border-slate-200 hover:bg-slate-100 rounded text-slate-600 transition cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          onClick={() => openChart(pat)}
                          className="px-1.5 py-1 border border-slate-200 hover:bg-slate-100 rounded text-[10px] font-medium text-slate-700 inline-flex items-center gap-1 transition cursor-pointer"
                        >
                          <Eye className="w-3 h-3 text-slate-500" />
                          <span>Chart</span>
                        </button>
                        <button
                          onClick={() => openInteractionModal({ patientId: pat.id })}
                          className="px-1.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-[10px] font-medium inline-flex items-center gap-1 transition shadow-xs cursor-pointer"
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

      <PatientChartModal
        patientId={chartState?.patientId || null}
        initialPatient={chartState?.initialPatient || null}
        openEditInitially={chartState?.openEditInitially || false}
        onClose={() => setChartState(null)}
        onUpdated={() => loadPatients(searchTerm, offset)}
      />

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
