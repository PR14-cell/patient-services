"use client";

import React, { useState, useEffect, useCallback } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { apiClient } from "@/lib/api";
import {
  Settings,
  Building2,
  Users2,
  UserCheck,
  Target,
  Plus,
  CheckCircle2,
  X,
  AlertCircle,
} from "lucide-react";

interface Practice {
  id: string;
  name: string;
  practice_code: string;
  contact_person?: string;
  phone?: string;
  time_zone: string;
  is_active: boolean;
}

interface Team {
  id: string;
  name: string;
  description?: string;
  is_active: boolean;
}

interface UserItem {
  id: string;
  email: string;
  full_name: string;
  employee_code?: string;
  team_id?: string;
  is_active: boolean;
  roles: { id: string; name: string }[];
}

interface TargetItem {
  id: string;
  target_type: string;
  user_id?: string;
  team_id?: string;
  target_metric: string;
  target_period: string;
  target_value: number;
  effective_from: string;
}

export default function AdminPage() {
  const [activeTab, setActiveTab] = useState<"practices" | "teams" | "users" | "targets">("practices");
  const [practices, setPractices] = useState<Practice[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [users, setUsers] = useState<UserItem[]>([]);
  const [targets, setTargets] = useState<TargetItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Modals
  const [modalType, setModalType] = useState<"practice" | "team" | "user" | "target" | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Form states
  const [practiceForm, setPracticeForm] = useState({ name: "", practice_code: "", phone: "", time_zone: "America/New_York" });
  const [teamForm, setTeamForm] = useState({ name: "", description: "" });
  const [userForm, setUserForm] = useState({ email: "", full_name: "", employee_code: "", team_id: "", role_names: ["employee"], password: "" });
  const [targetForm, setTargetForm] = useState({ target_type: "User", user_id: "", team_id: "", target_value: 25, effective_from: new Date().toISOString().split("T")[0] });

  const loadData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [p, t, u, tg] = await Promise.all([
        apiClient.get<Practice[]>("/practices"),
        apiClient.get<Team[]>("/teams"),
        apiClient.get<UserItem[]>("/users"),
        apiClient.get<TargetItem[]>("/production/targets"),
      ]);
      setPractices(p);
      setTeams(t);
      setUsers(u);
      setTargets(tg);
    } catch {
      // Fallback
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreatePractice = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.post("/practices", practiceForm);
      setModalType(null);
      setPracticeForm({ name: "", practice_code: "", phone: "", time_zone: "America/New_York" });
      loadData();
    } catch (err: any) {
      setError(err?.message || "Failed to create practice");
    }
  };

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.post("/teams", teamForm);
      setModalType(null);
      setTeamForm({ name: "", description: "" });
      loadData();
    } catch (err: any) {
      setError(err?.message || "Failed to create team");
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.post("/users", {
        ...userForm,
        team_id: userForm.team_id || undefined,
      });
      setModalType(null);
      setUserForm({ email: "", full_name: "", employee_code: "", team_id: "", role_names: ["employee"], password: "" });
      loadData();
    } catch (err: any) {
      setError(err?.message || "Failed to create user");
    }
  };

  const handleCreateTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.post("/production/targets", {
        target_type: targetForm.target_type,
        user_id: targetForm.target_type === "User" ? (targetForm.user_id || undefined) : undefined,
        team_id: targetForm.target_type === "Team" ? (targetForm.team_id || undefined) : undefined,
        target_value: Number(targetForm.target_value),
        target_metric: "completed_interactions",
        target_period: "Daily",
        effective_from: targetForm.effective_from,
      });
      setModalType(null);
      loadData();
    } catch (err: any) {
      setError(err?.message || "Failed to create production target");
    }
  };

  return (
    <ProtectedRoute requiredRole="manager">
      <AppShell>
        <div className="space-y-6 max-w-7xl mx-auto">
          {/* Header */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <Settings className="w-5 h-5 text-slate-700" />
                <h1 className="text-xl font-bold tracking-tight text-slate-900">
                  Operations Administration
                </h1>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                The Billing Tree • Configure client practices, operational teams, users, and daily production quotas.
              </p>
            </div>

            <div className="flex items-center gap-2">
              {activeTab === "practices" && (
                <button
                  onClick={() => { setModalType("practice"); setError(null); }}
                  className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold shadow-xs flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Practice</span>
                </button>
              )}
              {activeTab === "teams" && (
                <button
                  onClick={() => { setModalType("team"); setError(null); }}
                  className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold shadow-xs flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Team</span>
                </button>
              )}
              {activeTab === "users" && (
                <button
                  onClick={() => { setModalType("user"); setError(null); }}
                  className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold shadow-xs flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add User</span>
                </button>
              )}
              {activeTab === "targets" && (
                <button
                  onClick={() => { setModalType("target"); setError(null); }}
                  className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold shadow-xs flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>Set Target</span>
                </button>
              )}
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="flex items-center gap-2 border-b border-slate-200">
            <button
              onClick={() => setActiveTab("practices")}
              className={`flex items-center gap-2 px-4 py-3 text-xs font-bold border-b-2 transition ${
                activeTab === "practices"
                  ? "border-brand-navy-500 text-brand-navy-900"
                  : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              <Building2 className="w-4 h-4" />
              <span>Practices ({practices.length})</span>
            </button>
            <button
              onClick={() => setActiveTab("teams")}
              className={`flex items-center gap-2 px-4 py-3 text-xs font-bold border-b-2 transition ${
                activeTab === "teams"
                  ? "border-brand-navy-500 text-brand-navy-900"
                  : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              <Users2 className="w-4 h-4" />
              <span>Teams ({teams.length})</span>
            </button>
            <button
              onClick={() => setActiveTab("users")}
              className={`flex items-center gap-2 px-4 py-3 text-xs font-bold border-b-2 transition ${
                activeTab === "users"
                  ? "border-brand-navy-500 text-brand-navy-900"
                  : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              <UserCheck className="w-4 h-4" />
              <span>Users ({users.length})</span>
            </button>
            <button
              onClick={() => setActiveTab("targets")}
              className={`flex items-center gap-2 px-4 py-3 text-xs font-bold border-b-2 transition ${
                activeTab === "targets"
                  ? "border-brand-navy-500 text-brand-navy-900"
                  : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              <Target className="w-4 h-4" />
              <span>Targets ({targets.length})</span>
            </button>
          </div>

          {/* TAB 1: PRACTICES */}
          {activeTab === "practices" && (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 font-semibold uppercase tracking-wider text-[10px] border-b border-slate-200">
                    <th className="py-3 px-4">Practice Name</th>
                    <th className="py-3 px-4">Code</th>
                    <th className="py-3 px-4">Phone</th>
                    <th className="py-3 px-4">Timezone</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {practices.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-semibold text-slate-900">{p.name}</td>
                      <td className="py-3 px-4 font-mono text-slate-600">{p.practice_code}</td>
                      <td className="py-3 px-4">{p.phone || "—"}</td>
                      <td className="py-3 px-4 text-slate-500">{p.time_zone}</td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                          Active
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* TAB 2: TEAMS */}
          {activeTab === "teams" && (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 font-semibold uppercase tracking-wider text-[10px] border-b border-slate-200">
                    <th className="py-3 px-4">Team Name</th>
                    <th className="py-3 px-4">Description</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {teams.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-semibold text-slate-900">{t.name}</td>
                      <td className="py-3 px-4 text-slate-600">{t.description || "—"}</td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                          Active
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* TAB 3: USERS */}
          {activeTab === "users" && (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 font-semibold uppercase tracking-wider text-[10px] border-b border-slate-200">
                    <th className="py-3 px-4">Full Name</th>
                    <th className="py-3 px-4">Email</th>
                    <th className="py-3 px-4">Code</th>
                    <th className="py-3 px-4">Roles</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-semibold text-slate-900">{u.full_name}</td>
                      <td className="py-3 px-4 text-slate-600">{u.email}</td>
                      <td className="py-3 px-4 font-mono text-slate-500">{u.employee_code || "—"}</td>
                      <td className="py-3 px-4">
                        {u.roles.map((r) => (
                          <span key={r.id} className="px-2 py-0.5 mr-1 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800">
                            {r.name}
                          </span>
                        ))}
                      </td>
                      <td className="py-3 px-4">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          u.is_active ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"
                        }`}>
                          {u.is_active ? "Active" : "Inactive"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* TAB 4: PRODUCTION TARGETS */}
          {activeTab === "targets" && (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 font-semibold uppercase tracking-wider text-[10px] border-b border-slate-200">
                    <th className="py-3 px-4">Target Type</th>
                    <th className="py-3 px-4">Daily Credit Quota</th>
                    <th className="py-3 px-4">Metric</th>
                    <th className="py-3 px-4">Effective From</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {targets.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-slate-400">
                        No custom targets set. Default system target is 25 credits/day.
                      </td>
                    </tr>
                  ) : (
                    targets.map((tg) => (
                      <tr key={tg.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-semibold text-slate-900">{tg.target_type}</td>
                        <td className="py-3 px-4 font-mono font-bold text-emerald-700">{tg.target_value} credits</td>
                        <td className="py-3 px-4 text-slate-500">{tg.target_metric}</td>
                        <td className="py-3 px-4 font-mono">{tg.effective_from}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* MODAL: ADD PRACTICE */}
        {modalType === "practice" && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4">
            <form onSubmit={handleCreatePractice} className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
              <div className="bg-slate-900 px-6 py-4 flex items-center justify-between text-white">
                <h3 className="font-bold text-sm">Add Client Practice</h3>
                <button type="button" onClick={() => setModalType(null)} className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
              </div>
              <div className="p-6 space-y-3 text-xs">
                {error && <div className="p-2 bg-red-50 text-red-700 rounded border border-red-200">{error}</div>}
                <div>
                  <label className="font-semibold block mb-1">Practice Name *</label>
                  <input required type="text" value={practiceForm.name} onChange={(e) => setPracticeForm({ ...practiceForm, name: e.target.value })} className="w-full p-2 border rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Practice Code *</label>
                  <input required type="text" value={practiceForm.practice_code} onChange={(e) => setPracticeForm({ ...practiceForm, practice_code: e.target.value.toUpperCase() })} className="w-full p-2 border rounded-lg font-mono uppercase" />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Phone</label>
                  <input type="text" value={practiceForm.phone} onChange={(e) => setPracticeForm({ ...practiceForm, phone: e.target.value })} className="w-full p-2 border rounded-lg" />
                </div>
              </div>
              <div className="p-4 bg-slate-50 border-t flex justify-end gap-2">
                <button type="button" onClick={() => setModalType(null)} className="px-3 py-1.5 border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-1.5 bg-slate-900 text-white rounded-lg font-semibold">Save Practice</button>
              </div>
            </form>
          </div>
        )}

        {/* MODAL: ADD TEAM */}
        {modalType === "team" && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4">
            <form onSubmit={handleCreateTeam} className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
              <div className="bg-slate-900 px-6 py-4 flex items-center justify-between text-white">
                <h3 className="font-bold text-sm">Add Operations Team</h3>
                <button type="button" onClick={() => setModalType(null)} className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
              </div>
              <div className="p-6 space-y-3 text-xs">
                {error && <div className="p-2 bg-red-50 text-red-700 rounded border border-red-200">{error}</div>}
                <div>
                  <label className="font-semibold block mb-1">Team Name *</label>
                  <input required type="text" value={teamForm.name} onChange={(e) => setTeamForm({ ...teamForm, name: e.target.value })} className="w-full p-2 border rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Description</label>
                  <input type="text" value={teamForm.description} onChange={(e) => setTeamForm({ ...teamForm, description: e.target.value })} className="w-full p-2 border rounded-lg" />
                </div>
              </div>
              <div className="p-4 bg-slate-50 border-t flex justify-end gap-2">
                <button type="button" onClick={() => setModalType(null)} className="px-3 py-1.5 border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-1.5 bg-slate-900 text-white rounded-lg font-semibold">Save Team</button>
              </div>
            </form>
          </div>
        )}

        {/* MODAL: ADD USER */}
        {modalType === "user" && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4">
            <form onSubmit={handleCreateUser} className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
              <div className="bg-slate-900 px-6 py-4 flex items-center justify-between text-white">
                <h3 className="font-bold text-sm">Add User Account</h3>
                <button type="button" onClick={() => setModalType(null)} className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
              </div>
              <div className="p-6 space-y-3 text-xs">
                {error && <div className="p-2 bg-red-50 text-red-700 rounded border border-red-200">{error}</div>}
                <div>
                  <label className="font-semibold block mb-1">Full Name *</label>
                  <input required type="text" value={userForm.full_name} onChange={(e) => setUserForm({ ...userForm, full_name: e.target.value })} className="w-full p-2 border rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Email *</label>
                  <input required type="email" value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} className="w-full p-2 border rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Employee Code</label>
                  <input type="text" placeholder="EMP-102" value={userForm.employee_code} onChange={(e) => setUserForm({ ...userForm, employee_code: e.target.value })} className="w-full p-2 border rounded-lg" />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Role</label>
                  <select value={userForm.role_names[0]} onChange={(e) => setUserForm({ ...userForm, role_names: [e.target.value] })} className="w-full p-2 border rounded-lg bg-white">
                    <option value="employee">Employee</option>
                    <option value="manager">Manager / Supervisor</option>
                    <option value="admin">Administrator</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold block mb-1">Team</label>
                  <select value={userForm.team_id} onChange={(e) => setUserForm({ ...userForm, team_id: e.target.value })} className="w-full p-2 border rounded-lg bg-white">
                    <option value="">No Team Assigned</option>
                    {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="font-semibold block mb-1">Temporary Password *</label>
                  <input required type="password" value={userForm.password} onChange={(e) => setUserForm({ ...userForm, password: e.target.value })} className="w-full p-2 border rounded-lg" />
                </div>
              </div>
              <div className="p-4 bg-slate-50 border-t flex justify-end gap-2">
                <button type="button" onClick={() => setModalType(null)} className="px-3 py-1.5 border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-1.5 bg-slate-900 text-white rounded-lg font-semibold">Save User</button>
              </div>
            </form>
          </div>
        )}

        {/* MODAL: ADD TARGET */}
        {modalType === "target" && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4">
            <form onSubmit={handleCreateTarget} className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
              <div className="bg-slate-900 px-6 py-4 flex items-center justify-between text-white">
                <h3 className="font-bold text-sm">Set Production Target</h3>
                <button type="button" onClick={() => setModalType(null)} className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
              </div>
              <div className="p-6 space-y-3 text-xs">
                {error && <div className="p-2 bg-red-50 text-red-700 rounded border border-red-200">{error}</div>}
                <div>
                  <label className="font-semibold block mb-1">Target Type</label>
                  <select value={targetForm.target_type} onChange={(e) => setTargetForm({ ...targetForm, target_type: e.target.value })} className="w-full p-2 border rounded-lg bg-white">
                    <option value="User">Specific User</option>
                    <option value="Team">Entire Team</option>
                  </select>
                </div>
                {targetForm.target_type === "User" && (
                  <div>
                    <label className="font-semibold block mb-1">Select User</label>
                    <select value={targetForm.user_id} onChange={(e) => setTargetForm({ ...targetForm, user_id: e.target.value })} className="w-full p-2 border rounded-lg bg-white">
                      <option value="">Choose User</option>
                      {users.map((u) => <option key={u.id} value={u.id}>{u.full_name} ({u.email})</option>)}
                    </select>
                  </div>
                )}
                {targetForm.target_type === "Team" && (
                  <div>
                    <label className="font-semibold block mb-1">Select Team</label>
                    <select value={targetForm.team_id} onChange={(e) => setTargetForm({ ...targetForm, team_id: e.target.value })} className="w-full p-2 border rounded-lg bg-white">
                      <option value="">Choose Team</option>
                      {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </div>
                )}
                <div>
                  <label className="font-semibold block mb-1">Daily Credit Quota *</label>
                  <input required type="number" min={1} value={targetForm.target_value} onChange={(e) => setTargetForm({ ...targetForm, target_value: Number(e.target.value) })} className="w-full p-2 border rounded-lg font-mono" />
                </div>
              </div>
              <div className="p-4 bg-slate-50 border-t flex justify-end gap-2">
                <button type="button" onClick={() => setModalType(null)} className="px-3 py-1.5 border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-1.5 bg-slate-900 text-white rounded-lg font-semibold">Save Target</button>
              </div>
            </form>
          </div>
        )}
      </AppShell>
    </ProtectedRoute>
  );
}
