"use client";

import React, { useState, useEffect, useCallback } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { apiClient } from "@/lib/api";
import {
  Users,
  Award,
  PhoneCall,
  AlertTriangle,
  Target,
  BarChart3,
  Calendar,
  Search,
  Filter,
  Eye,
  X,
  Building2,
  RefreshCw,
} from "lucide-react";

interface DailySummary {
  work_date: string;
  total_interactions: number;
  unique_patients_worked: number;
  patient_level_production_credits: number;
  non_creditable_additional_interactions: number;
  target_value?: number;
  target_percentage?: number;
}

interface EmployeeItem {
  employee_id: string;
  employee_name: string;
  employee_code?: string;
  team_id?: string;
  team_name?: string;
  total_interactions: number;
  unique_patients_worked: number;
  patient_level_production_credits: number;
  non_creditable_additional_interactions: number;
  target_value?: number;
  target_percentage?: number;
}

interface ManagerData {
  work_date: string;
  summary: DailySummary;
  employee_breakdown: EmployeeItem[];
}

interface InteractionDetail {
  id: string;
  patient_id: string;
  work_date: string;
  interaction_timestamp: string;
  call_direction: string;
  attempt_number: number;
  call_outcome: string;
  notes: string;
  is_production_credited: boolean;
  credit_value: string;
  credit_reason?: string;
}

export default function ManagementDashboardPage() {
  const [data, setData] = useState<ManagerData | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>(
    new Date().toISOString().split("T")[0]
  );
  const [searchTerm, setSearchTerm] = useState("");
  const [isLoading, setIsLoading] = useState(true);

  // Drilldown modal for employee activity
  const [drilldownEmployee, setDrilldownEmployee] = useState<EmployeeItem | null>(null);
  const [drilldownInteractions, setDrilldownInteractions] = useState<InteractionDetail[]>([]);
  const [isDrilldownLoading, setIsDrilldownLoading] = useState(false);

  const loadManagementData = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await apiClient.get<ManagerData>(
        `/production/manager/metrics?work_date=${selectedDate}`
      );
      setData(res);
    } catch {
      // Fallback
    } finally {
      setIsLoading(false);
    }
  }, [selectedDate]);

  useEffect(() => {
    loadManagementData();
  }, [loadManagementData]);

  const handleOpenDrilldown = async (emp: EmployeeItem) => {
    setDrilldownEmployee(emp);
    setIsDrilldownLoading(true);
    try {
      const res = await apiClient.get<InteractionDetail[]>(
        `/interactions/employee/${emp.employee_id}?work_date=${selectedDate}`
      );
      setDrilldownInteractions(res);
    } catch {
      setDrilldownInteractions([]);
    } finally {
      setIsDrilldownLoading(false);
    }
  };

  const filteredEmployees = (data?.employee_breakdown || []).filter((emp) =>
    emp.employee_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    (emp.team_name && emp.team_name.toLowerCase().includes(searchTerm.toLowerCase()))
  );

  const summary = data?.summary;

  return (
    <ProtectedRoute requiredRole="manager">
      <AppShell>
        <div className="space-y-6 max-w-7xl mx-auto">
          {/* Header Controls */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
            <div>
              <div className="flex items-center gap-2">
                <Building2 className="w-5 h-5 text-brand-navy-500" />
                <h1 className="text-xl font-bold tracking-tight text-slate-900">
                  Management & Production Matrix
                </h1>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                The Billing Tree • Team Production Attainment & Real-Time Production Ledger
              </p>
            </div>

            {/* Date Picker & Refresh */}
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-100 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700">
                <Calendar className="w-3.5 h-3.5 text-slate-500" />
                <span>Work Date:</span>
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="bg-transparent border-none text-xs font-bold text-slate-900 focus:outline-none cursor-pointer"
                />
              </div>

              <button
                onClick={loadManagementData}
                disabled={isLoading}
                className="p-2 border border-slate-200 hover:bg-slate-50 rounded-lg text-slate-600 transition"
                title="Refresh Matrix"
              >
                <RefreshCw className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`} />
              </button>
            </div>
          </div>

          {/* TEAM SUMMARY TILES */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Organization Interactions
              </span>
              <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
                {summary?.total_interactions ?? 0}
              </div>
              <p className="text-[11px] text-slate-500 mt-1">Total touches recorded</p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Unique Patients Serviced
              </span>
              <div className="mt-2 text-2xl font-bold tracking-tight text-teal-700">
                {summary?.unique_patients_worked ?? 0}
              </div>
              <p className="text-[11px] text-slate-500 mt-1">Distinct patients reached</p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm ring-1 ring-emerald-500/20 bg-gradient-to-br from-white to-emerald-50/20">
              <span className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                Credited Production
              </span>
              <div className="mt-2 text-2xl font-black tracking-tight text-emerald-700">
                {summary?.patient_level_production_credits ?? 0}
              </div>
              <p className="text-[11px] text-emerald-700/80 mt-1">Deduplicated patient credits</p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Duplicate Same-Day Touches
              </span>
              <div className="mt-2 text-2xl font-bold tracking-tight text-slate-600">
                {summary?.non_creditable_additional_interactions ?? 0}
              </div>
              <p className="text-[11px] text-slate-500 mt-1">Credit value 0.00</p>
            </div>
          </div>

          {/* EMPLOYEE PRODUCTION MATRIX TABLE */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-slate-700" />
                <h2 className="text-sm font-bold text-slate-900">
                  Employee Daily Production & Target Attainment
                </h2>
              </div>

              {/* Search Bar */}
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Filter by employee or team..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-brand-navy-500"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100/60 text-slate-600 font-semibold uppercase tracking-wider text-[10px] border-b border-slate-200">
                    <th className="py-3 px-4">Employee</th>
                    <th className="py-3 px-4">Team</th>
                    <th className="py-3 px-4 text-right">Interactions</th>
                    <th className="py-3 px-4 text-right">Unique Patients</th>
                    <th className="py-3 px-4 text-right text-emerald-800 font-bold">Credits Earned</th>
                    <th className="py-3 px-4 text-right">Target</th>
                    <th className="py-3 px-4 text-right">Attainment</th>
                    <th className="py-3 px-4 text-center">Inspect Activity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
                  {filteredEmployees.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-slate-400">
                        No employee production records found for {selectedDate}.
                      </td>
                    </tr>
                  ) : (
                    filteredEmployees.map((emp) => {
                      const target = emp.target_value || 25;
                      const attainment = Math.round((emp.patient_level_production_credits / target) * 100);

                      return (
                        <tr key={emp.employee_id} className="hover:bg-slate-50/80 transition">
                          <td className="py-3 px-4 font-semibold text-slate-900">
                            {emp.employee_name}
                            {emp.employee_code && (
                              <span className="text-[10px] text-slate-400 font-mono ml-1.5">
                                ({emp.employee_code})
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-slate-500">{emp.team_name || "General"}</td>
                          <td className="py-3 px-4 text-right font-mono">{emp.total_interactions}</td>
                          <td className="py-3 px-4 text-right font-mono">{emp.unique_patients_worked}</td>
                          <td className="py-3 px-4 text-right font-mono font-bold text-emerald-700">
                            {emp.patient_level_production_credits}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-slate-500">{target}</td>
                          <td className="py-3 px-4 text-right">
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-full font-bold text-[10px] ${
                              attainment >= 100
                                ? "bg-emerald-100 text-emerald-800"
                                : attainment >= 70
                                ? "bg-blue-100 text-blue-800"
                                : "bg-amber-100 text-amber-800"
                            }`}>
                              {attainment}%
                            </span>
                          </td>
                          <td className="py-3 px-4 text-center">
                            <button
                              onClick={() => handleOpenDrilldown(emp)}
                              className="px-2.5 py-1 border border-slate-200 hover:bg-slate-100 rounded text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1 transition"
                            >
                              <Eye className="w-3.5 h-3.5 text-slate-500" />
                              <span>Drill-down</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* DRILLDOWN ACTIVITY MODAL */}
        {drilldownEmployee && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4 overflow-y-auto">
            <div className="w-full max-w-3xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-8 animate-in fade-in zoom-in-95 duration-150">
              <div className="bg-slate-900 px-6 py-4 flex items-center justify-between text-white border-b border-slate-800">
                <div>
                  <h3 className="text-base font-bold">
                    Activity Audit: {drilldownEmployee.employee_name}
                  </h3>
                  <p className="text-xs text-slate-400">
                    Work Date: {selectedDate} • {drilldownInteractions.length} Total Recorded Touches
                  </p>
                </div>
                <button
                  onClick={() => setDrilldownEmployee(null)}
                  className="w-8 h-8 rounded-lg hover:bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 max-h-[500px] overflow-y-auto divide-y divide-slate-100">
                {isDrilldownLoading ? (
                  <div className="py-12 text-center text-slate-500 text-xs">
                    Loading interaction audit...
                  </div>
                ) : drilldownInteractions.length === 0 ? (
                  <div className="py-12 text-center text-slate-400 text-xs">
                    No recorded interactions for this employee on {selectedDate}.
                  </div>
                ) : (
                  drilldownInteractions.map((item) => (
                    <div key={item.id} className="py-3 space-y-1">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            item.is_production_credited
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-slate-100 text-slate-600"
                          }`}>
                            Credit: {item.credit_value}
                          </span>
                          <span className="text-xs font-bold text-slate-900">
                            Attempt #{item.attempt_number} • {item.call_direction}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono text-slate-400">
                          {new Date(item.interaction_timestamp).toLocaleTimeString()}
                        </span>
                      </div>

                      <div className="text-xs font-semibold text-blue-800">
                        Outcome: {item.call_outcome}
                      </div>

                      <p className="text-xs text-slate-600 italic bg-slate-50 p-2.5 rounded-lg border border-slate-100">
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

              <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end">
                <button
                  onClick={() => setDrilldownEmployee(null)}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}
      </AppShell>
    </ProtectedRoute>
  );
}
