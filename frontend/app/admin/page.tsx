"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { apiClient, resolveApiUrl } from "@/lib/api";
import { formatDisplayDate, formatDisplayDateTime } from "@/lib/date";
import { showToast } from "@/lib/toast";
import { useAuth } from "@/features/auth/AuthContext";
import { useOrganization } from "@/features/organization/OrganizationContext";
import { ResetPasswordModal } from "@/components/admin/ResetPasswordModal";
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
  Upload,
  Trash2,
  Image as ImageIcon,
  Pencil,
  ShieldAlert,
  RefreshCw,
  KeyRound,
  FileText,
  Database,
  Download,
  LogOut,
} from "lucide-react";

interface AuditLogItem {
  id: string;
  action: string;
  entity_type: string;
  entity_id?: string;
  user_id?: string;
  user_name?: string | null;
  user_email?: string | null;
  ip_address?: string;
  created_at: string;
  new_values?: Record<string, unknown>;
}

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
  last_login_at?: string | null;
  roles: { id: string; name: string }[];
}

interface NoteTemplateItem {
  id: string;
  title: string;
  content: string;
  category: string;
  is_active: boolean;
  user_id?: string | null;
  owner_name?: string | null;
  is_global: boolean;
  created_at: string;
}

interface BackupStatus {
  database_healthy: boolean;
  database_type: string;
  latency_ms?: number | null;
  message?: string;
  last_backup_at?: string | null;
  last_backup_size_bytes?: number | null;
  last_backup_filename?: string | null;
}

function formatRelativeTime(iso?: string | null): string {
  if (!iso) return "Never";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Never";
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return formatDisplayDate(date);
}

function formatBytes(bytes?: number | null): string {
  if (bytes === null || bytes === undefined) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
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
  const { user: currentUser, hasPermission, hasRole } = useAuth();
  const { organizationName, organizationSubtitle, logoUrl, currentWorkDate, updateOrganization } = useOrganization();

  const isAdmin = hasRole("admin");
  const canManageBrandingAndUsers = hasPermission("users:manage");
  const canManagePractices = hasPermission("practices:manage");
  const canManageTeams = hasPermission("teams:manage");
  const canManageTargets = hasPermission("production:targets:manage");
  const canReadAudit = hasPermission("audit:read");

  const [activeTab, setActiveTab] = useState<"organization" | "practices" | "teams" | "users" | "targets" | "templates" | "audit" | "backup">("organization");
  const [practices, setPractices] = useState<Practice[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [users, setUsers] = useState<UserItem[]>([]);
  const [targets, setTargets] = useState<TargetItem[]>([]);
  const [noteTemplates, setNoteTemplates] = useState<NoteTemplateItem[]>([]);
  const [backupStatus, setBackupStatus] = useState<BackupStatus | null>(null);
  const [isLoadingBackup, setIsLoadingBackup] = useState(false);
  const [isDownloadingBackup, setIsDownloadingBackup] = useState(false);
  const [isExportingAuditCsv, setIsExportingAuditCsv] = useState(false);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [auditActionFilter, setAuditActionFilter] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [resetTargetUser, setResetTargetUser] = useState<UserItem | null>(null);

  // Organization branding form states
  const [orgFormName, setOrgFormName] = useState(organizationName || "");
  const [orgFormSubtitle, setOrgFormSubtitle] = useState(organizationSubtitle || "");
  const [orgFormLogo, setOrgFormLogo] = useState<string | null>(logoUrl || null);
  const [isSavingOrg, setIsSavingOrg] = useState(false);
  const [orgSuccessMsg, setOrgSuccessMsg] = useState<string | null>(null);
  const [orgErrorMsg, setOrgErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Sync initial branding when context loads
  useEffect(() => {
    if (organizationName) setOrgFormName(organizationName);
    if (organizationSubtitle) setOrgFormSubtitle(organizationSubtitle);
    setOrgFormLogo(logoUrl || null);
  }, [organizationName, organizationSubtitle, logoUrl]);

  // Modals
  const [modalType, setModalType] = useState<"practice" | "team" | "user" | "target" | "template" | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Form states
  const [practiceForm, setPracticeForm] = useState({ name: "", practice_code: "", phone: "", time_zone: "America/New_York" });
  const [teamForm, setTeamForm] = useState({ name: "", description: "" });
  const [userForm, setUserForm] = useState({ email: "", full_name: "", employee_code: "", team_id: "", role_names: ["employee"], password: "" });
  const [targetForm, setTargetForm] = useState({ target_type: "User", user_id: "", team_id: "", target_value: "", effective_from: currentWorkDate });
  const [templateForm, setTemplateForm] = useState({ title: "", category: "General", content: "", is_active: true, is_global: true });
  const [templateScopeFilter, setTemplateScopeFilter] = useState<"global" | "all">("global");
  const [templateUserFilter, setTemplateUserFilter] = useState<string>("");

  useEffect(() => {
    if (currentWorkDate) {
      setTargetForm((prev) => ({ ...prev, effective_from: currentWorkDate }));
    }
  }, [currentWorkDate]);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [p, t, u, tg] = await Promise.all([
        apiClient.get<Practice[]>("/practices?include_inactive=true"),
        apiClient.get<Team[]>("/teams?include_inactive=true"),
        apiClient.get<UserItem[]>("/users"),
        apiClient.get<TargetItem[]>("/production/targets"),
      ]);
      setPractices(p || []);
      setTeams(t || []);
      setUsers(u || []);
      setTargets(tg || []);
    } catch (err: any) {
      showToast(err?.message || "Failed to load admin data", "error");
    } finally {
      setIsLoading(false);
    }
  }, []);

  const loadAuditLogs = useCallback(async () => {
    if (!canReadAudit) return;
    try {
      const params = new URLSearchParams({ limit: "100" });
      if (auditActionFilter.trim()) params.append("q", auditActionFilter.trim());
      const logs = await apiClient.get<AuditLogItem[]>(`/audit/logs?${params.toString()}`);
      setAuditLogs(logs || []);
    } catch (err: any) {
      showToast(err?.message || "Failed to load audit logs", "error");
    }
  }, [canReadAudit, auditActionFilter]);

  const loadNoteTemplates = useCallback(async () => {
    try {
      const params = new URLSearchParams({ include_inactive: "true" });
      if (isAdmin && templateScopeFilter === "all") {
        params.set("scope", "all");
        if (templateUserFilter) params.set("user_id", templateUserFilter);
      } else {
        params.set("scope", "global");
      }
      const list = await apiClient.get<NoteTemplateItem[]>(`/note-templates?${params.toString()}`);
      setNoteTemplates(list || []);
    } catch (err: any) {
      showToast(err?.message || "Failed to load note templates", "error");
    }
  }, [isAdmin, templateScopeFilter, templateUserFilter]);

  const loadBackupStatus = useCallback(async () => {
    if (!isAdmin) return;
    setIsLoadingBackup(true);
    try {
      const status = await apiClient.get<BackupStatus>("/admin/backup/status");
      setBackupStatus(status);
    } catch (err: any) {
      showToast(err?.message || "Failed to check database status", "error");
    } finally {
      setIsLoadingBackup(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    if (activeTab === "audit" && canReadAudit) {
      const timer = setTimeout(() => {
        loadAuditLogs();
      }, 200);
      return () => clearTimeout(timer);
    } else if (activeTab === "templates") {
      loadNoteTemplates();
    } else if (activeTab === "backup" && isAdmin) {
      loadBackupStatus();
    }
  }, [activeTab, canReadAudit, isAdmin, loadAuditLogs, loadNoteTemplates, loadBackupStatus]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Handle Logo Upload
  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate size (max 2MB)
    if (file.size > 2 * 1024 * 1024) {
      setOrgErrorMsg("Logo file must be smaller than 2MB.");
      return;
    }

    // Validate file type (raster images only; blocks raw SVG scripts)
    const validTypes = ["image/png", "image/jpeg", "image/webp"];
    if (!validTypes.includes(file.type)) {
      setOrgErrorMsg("Please upload a PNG, JPG, or WebP image.");
      return;
    }

    setOrgErrorMsg(null);
    const reader = new FileReader();
    reader.onload = () => {
      setOrgFormLogo(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveLogo = () => {
    setOrgFormLogo(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleSaveOrganization = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgFormName.trim()) {
      setOrgErrorMsg("Organization Name is required.");
      return;
    }

    setIsSavingOrg(true);
    setOrgErrorMsg(null);
    setOrgSuccessMsg(null);

    try {
      await updateOrganization({
        organization_name: orgFormName.trim(),
        organization_subtitle: orgFormSubtitle.trim() || undefined,
        logo_url: orgFormLogo || "",
      });
      setOrgSuccessMsg("Organization branding and logo updated successfully.");
      setTimeout(() => setOrgSuccessMsg(null), 4000);
    } catch (err: any) {
      setOrgErrorMsg(err?.message || "Failed to update organization branding.");
    } finally {
      setIsSavingOrg(false);
    }
  };

  const handleCreatePractice = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (editingId) {
        await apiClient.patch(`/practices/${editingId}`, {
          name: practiceForm.name.trim(),
          phone: practiceForm.phone.trim() || undefined,
        });
        showToast("Practice updated", "success");
      } else {
        await apiClient.post("/practices", {
          name: practiceForm.name.trim(),
          practice_code: practiceForm.practice_code.trim().toUpperCase(),
          phone: practiceForm.phone.trim() || undefined,
          time_zone: practiceForm.time_zone,
        });
        showToast("Practice added", "success");
      }
      window.dispatchEvent(new CustomEvent("practices_updated"));
      setModalType(null);
      setEditingId(null);
      setPracticeForm({ name: "", practice_code: "", phone: "", time_zone: "America/New_York" });
      loadData();
    } catch (err: any) {
      setError(err?.message || "Failed to save practice");
    }
  };

  const handleTogglePractice = async (p: Practice) => {
    try {
      await apiClient.patch(`/practices/${p.id}`, { is_active: !p.is_active });
      window.dispatchEvent(new CustomEvent("practices_updated"));
      showToast(p.is_active ? "Practice deactivated" : "Practice activated", "success");
      loadData();
    } catch (err: any) {
      showToast(err?.message || "Failed to update practice", "error");
    }
  };

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (editingId) {
        await apiClient.patch(`/teams/${editingId}`, {
          name: teamForm.name.trim(),
          description: teamForm.description.trim() || undefined,
        });
        showToast("Team updated", "success");
      } else {
        await apiClient.post("/teams", {
          name: teamForm.name.trim(),
          description: teamForm.description.trim() || undefined,
        });
        showToast("Team added", "success");
      }
      setModalType(null);
      setEditingId(null);
      setTeamForm({ name: "", description: "" });
      loadData();
    } catch (err: any) {
      setError(err?.message || "Failed to save team");
    }
  };

  const handleToggleTeam = async (t: Team) => {
    try {
      await apiClient.patch(`/teams/${t.id}`, { is_active: !t.is_active });
      showToast(t.is_active ? "Team deactivated" : "Team activated", "success");
      loadData();
    } catch (err: any) {
      showToast(err?.message || "Failed to update team", "error");
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (editingId) {
        await apiClient.patch(`/users/${editingId}`, {
          full_name: userForm.full_name.trim(),
          employee_code: userForm.employee_code.trim() || undefined,
          team_id: userForm.team_id || undefined,
          role_names: userForm.role_names,
        });
        showToast("User updated", "success");
      } else {
        await apiClient.post("/users", {
          email: userForm.email.trim(),
          full_name: userForm.full_name.trim(),
          employee_code: userForm.employee_code.trim() || undefined,
          team_id: userForm.team_id || undefined,
          role_names: userForm.role_names,
          password: userForm.password,
        });
        showToast("User added", "success");
      }
      setModalType(null);
      setEditingId(null);
      setUserForm({ email: "", full_name: "", employee_code: "", team_id: "", role_names: ["employee"], password: "" });
      loadData();
    } catch (err: any) {
      setError(err?.message || "Failed to save user");
    }
  };

  const handleToggleUser = async (u: UserItem) => {
    try {
      await apiClient.patch(`/users/${u.id}`, { is_active: !u.is_active });
      showToast(u.is_active ? "User deactivated" : "User activated", "success");
      loadData();
    } catch (err: any) {
      showToast(err?.message || "Failed to update user", "error");
    }
  };

  const handleRevokeSessions = async (u: UserItem) => {
    if (!window.confirm(`Revoke all active sessions for ${u.full_name}? They will be signed out immediately.`)) return;
    try {
      const res = await apiClient.post<{ revoked_count: number; message: string }>(`/users/${u.id}/revoke-sessions`);
      showToast(res.message || "Sessions revoked", "success");
    } catch (err: any) {
      showToast(err?.message || "Failed to revoke sessions", "error");
    }
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (editingId) {
        await apiClient.patch(`/note-templates/${editingId}`, {
          title: templateForm.title.trim(),
          category: templateForm.category.trim() || "General",
          content: templateForm.content.trim(),
          is_active: templateForm.is_active,
        });
        showToast("Template updated", "success");
      } else {
        await apiClient.post("/note-templates", {
          title: templateForm.title.trim(),
          category: templateForm.category.trim() || "General",
          content: templateForm.content.trim(),
          is_active: templateForm.is_active,
          is_global: isAdmin ? templateForm.is_global : false,
        });
        showToast("Template added", "success");
      }
      window.dispatchEvent(new CustomEvent("note_templates_updated"));
      setModalType(null);
      setEditingId(null);
      setTemplateForm({ title: "", category: "General", content: "", is_active: true, is_global: true });
      loadNoteTemplates();
    } catch (err: any) {
      setError(err?.message || "Failed to save template");
    }
  };

  const handleDeleteTemplate = async (tpl: NoteTemplateItem) => {
    if (!window.confirm(`Delete template "${tpl.title}"?`)) return;
    try {
      await apiClient.delete(`/note-templates/${tpl.id}`);
      window.dispatchEvent(new CustomEvent("note_templates_updated"));
      showToast("Template deleted", "success");
      loadNoteTemplates();
    } catch (err: any) {
      showToast(err?.message || "Failed to delete template", "error");
    }
  };

  const handleExportAuditCsv = async () => {
    setIsExportingAuditCsv(true);
    try {
      const params = new URLSearchParams();
      if (auditActionFilter.trim()) params.append("q", auditActionFilter.trim());
      const res = await fetch(resolveApiUrl(`/audit/logs/export/csv?${params.toString()}`), {
        method: "GET",
        credentials: "include",
      });
      if (!res.ok) throw new Error(`Export failed (HTTP ${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "audit_logs.csv";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err: any) {
      showToast(err?.message || "Failed to export audit logs", "error");
    } finally {
      setIsExportingAuditCsv(false);
    }
  };

  const handleDownloadBackup = async () => {
    setIsDownloadingBackup(true);
    try {
      const res = await fetch(resolveApiUrl("/admin/backup/download"), {
        method: "GET",
        credentials: "include",
      });
      if (!res.ok) throw new Error(`Backup download failed (HTTP ${res.status})`);
      const disposition = res.headers.get("Content-Disposition") || "";
      const match = disposition.match(/filename="([^"]+)"/);
      const filename = match ? match[1] : `patient_hub_backup_${Date.now()}.bin`;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast("Backup downloaded", "success");
      loadBackupStatus();
    } catch (err: any) {
      showToast(err?.message || "Failed to download backup", "error");
    } finally {
      setIsDownloadingBackup(false);
    }
  };

  const handleCreateTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsedTarget = Number(targetForm.target_value);
    if (!targetForm.target_value || !Number.isFinite(parsedTarget) || parsedTarget < 1) {
      setError("Enter a daily credit target of 1 or more.");
      return;
    }
    try {
      await apiClient.post("/production/targets", {
        target_type: targetForm.target_type,
        user_id: targetForm.target_type === "User" ? targetForm.user_id : undefined,
        team_id: targetForm.target_type === "Team" ? targetForm.team_id : undefined,
        target_value: Math.floor(parsedTarget),
        target_metric: "completed_interactions",
        target_period: "Daily",
        effective_from: targetForm.effective_from,
      });
      setTargetForm((prev) => ({ ...prev, target_value: "" }));
      setModalType(null);
      loadData();
    } catch (err: any) {
      setError(err?.message || "Failed to create production target");
    }
  };

  return (
    <ProtectedRoute requiredRole="manager">
      <AppShell>
        <div className="space-y-5 max-w-7xl mx-auto">
          {/* Header */}
          <div className="bg-white p-4 rounded-md border border-slate-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Settings className="w-4 h-4 text-slate-700" />
                <h1 className="text-base font-semibold tracking-tight text-slate-900">
                  Admin
                </h1>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Manage branding, practices, teams, users, and targets.
              </p>
            </div>

            <div className="flex items-center gap-2">
              {activeTab === "practices" && canManagePractices && (
                <button
                  onClick={() => { setEditingId(null); setPracticeForm({ name: "", practice_code: "", phone: "", time_zone: "America/New_York" }); setModalType("practice"); setError(null); }}
                  className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md text-xs font-medium shadow-xs flex items-center gap-1.5 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Practice</span>
                </button>
              )}
              {activeTab === "teams" && canManageTeams && (
                <button
                  onClick={() => { setEditingId(null); setTeamForm({ name: "", description: "" }); setModalType("team"); setError(null); }}
                  className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md text-xs font-medium shadow-xs flex items-center gap-1.5 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Team</span>
                </button>
              )}
              {activeTab === "users" && canManageBrandingAndUsers && (
                <button
                  onClick={() => { setEditingId(null); setUserForm({ email: "", full_name: "", employee_code: "", team_id: "", role_names: ["employee"], password: "" }); setModalType("user"); setError(null); }}
                  className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md text-xs font-medium shadow-xs flex items-center gap-1.5 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add User</span>
                </button>
              )}
              {activeTab === "targets" && canManageTargets && (
                <button
                  onClick={() => { setTargetForm({ target_type: "User", user_id: "", team_id: "", target_value: "", effective_from: currentWorkDate }); setModalType("target"); setError(null); }}
                  className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md text-xs font-medium shadow-xs flex items-center gap-1.5 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Set Target</span>
                </button>
              )}
              {activeTab === "templates" && isAdmin && (
                <button
                  onClick={() => { setEditingId(null); setTemplateForm({ title: "", category: "General", content: "", is_active: true, is_global: true }); setModalType("template"); setError(null); }}
                  className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md text-xs font-medium shadow-xs flex items-center gap-1.5 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Template</span>
                </button>
              )}
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="flex items-center gap-0.5 border-b border-slate-200 text-xs overflow-x-auto">
            <button
              onClick={() => setActiveTab("organization")}
              className={`flex items-center gap-1.5 px-2.5 py-2 font-medium border-b-2 transition whitespace-nowrap shrink-0 ${
                activeTab === "organization"
                  ? "border-blue-600 text-blue-600 font-semibold"
                  : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              <Building2 className="w-3.5 h-3.5 shrink-0" />
              <span>Branding</span>
            </button>
            <button
              onClick={() => setActiveTab("practices")}
              className={`flex items-center gap-1.5 px-2.5 py-2 font-medium border-b-2 transition whitespace-nowrap shrink-0 ${
                activeTab === "practices"
                  ? "border-blue-600 text-blue-600 font-semibold"
                  : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              <Building2 className="w-3.5 h-3.5 shrink-0" />
              <span>Practices ({practices.length})</span>
            </button>
            <button
              onClick={() => setActiveTab("teams")}
              className={`flex items-center gap-1.5 px-2.5 py-2 font-medium border-b-2 transition whitespace-nowrap shrink-0 ${
                activeTab === "teams"
                  ? "border-blue-600 text-blue-600 font-semibold"
                  : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              <Users2 className="w-3.5 h-3.5 shrink-0" />
              <span>Teams ({teams.length})</span>
            </button>
            <button
              onClick={() => setActiveTab("users")}
              className={`flex items-center gap-1.5 px-2.5 py-2 font-medium border-b-2 transition whitespace-nowrap shrink-0 ${
                activeTab === "users"
                  ? "border-blue-600 text-blue-600 font-semibold"
                  : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              <UserCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Users ({users.length})</span>
            </button>
            <button
              onClick={() => setActiveTab("targets")}
              className={`flex items-center gap-1.5 px-2.5 py-2 font-medium border-b-2 transition whitespace-nowrap shrink-0 ${
                activeTab === "targets"
                  ? "border-blue-600 text-blue-600 font-semibold"
                  : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              <Target className="w-3.5 h-3.5 shrink-0" />
              <span>Targets ({targets.length})</span>
            </button>
            <button
              onClick={() => setActiveTab("templates")}
              className={`flex items-center gap-1.5 px-2.5 py-2 font-medium border-b-2 transition whitespace-nowrap shrink-0 ${
                activeTab === "templates"
                  ? "border-blue-600 text-blue-600 font-semibold"
                  : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span>Note Templates</span>
            </button>
            {canReadAudit && (
              <button
                onClick={() => setActiveTab("audit")}
                className={`flex items-center gap-1.5 px-2.5 py-2 font-medium border-b-2 transition whitespace-nowrap shrink-0 ${
                  activeTab === "audit"
                    ? "border-blue-600 text-blue-600 font-semibold"
                    : "border-transparent text-slate-500 hover:text-slate-900"
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                <span>Audit Logs</span>
              </button>
            )}
            {isAdmin && (
              <button
                onClick={() => setActiveTab("backup")}
                className={`flex items-center gap-1.5 px-2.5 py-2 font-medium border-b-2 transition whitespace-nowrap shrink-0 ${
                  activeTab === "backup"
                    ? "border-blue-600 text-blue-600 font-semibold"
                    : "border-transparent text-slate-500 hover:text-slate-900"
                }`}
              >
                <Database className="w-3.5 h-3.5 shrink-0" />
                <span>Database Backup</span>
              </button>
            )}
          </div>

          {/* TAB 0: ORGANIZATION & BRANDING */}
          {activeTab === "organization" && (
            <div className="bg-white rounded-md border border-slate-200 shadow-xs p-5 max-w-2xl">
              <div className="mb-4">
                <h2 className="text-sm font-semibold text-slate-900">Organization Branding</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Set your organization name, subtitle, and logo.
                </p>
              </div>

              {orgSuccessMsg && (
                <div className="mb-4 p-2.5 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{orgSuccessMsg}</span>
                </div>
              )}

              {orgErrorMsg && (
                <div className="mb-4 p-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-800 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                  <span>{orgErrorMsg}</span>
                </div>
              )}

              <form onSubmit={handleSaveOrganization} className="space-y-4 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Organization Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={orgFormName}
                    onChange={(e) => setOrgFormName(e.target.value)}
                    placeholder="e.g. Apex Health"
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Subtitle (Optional)
                  </label>
                  <input
                    type="text"
                    value={orgFormSubtitle}
                    onChange={(e) => setOrgFormSubtitle(e.target.value)}
                    placeholder="e.g. Patient Operations"
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600"
                  />
                </div>

                {/* Logo Uploader */}
                <div>
                  <label className="block font-medium text-slate-700 mb-1.5">
                    Organization Logo (Optional)
                  </label>
                  <div className="flex items-start gap-4 p-3 bg-slate-50 rounded-md border border-slate-200">
                    <div className="w-16 h-16 rounded-md bg-white border border-slate-300 flex items-center justify-center shrink-0 overflow-hidden shadow-xs">
                      {orgFormLogo ? (
                        <img
                          src={orgFormLogo}
                          alt="Logo Preview"
                          className="w-full h-full object-contain p-1"
                        />
                      ) : (
                        <ImageIcon className="w-6 h-6 text-slate-400" />
                      )}
                    </div>

                    <div className="flex-1 space-y-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="file"
                          ref={fileInputRef}
                          accept="image/png, image/jpeg, image/webp"
                          onChange={handleLogoFileChange}
                          className="hidden"
                          id="logo-upload-input"
                        />
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 rounded-md text-xs font-medium text-slate-700 flex items-center gap-1.5 shadow-xs transition"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>{orgFormLogo ? "Change Logo" : "Upload Logo"}</span>
                        </button>

                        {orgFormLogo && (
                          <button
                            type="button"
                            onClick={handleRemoveLogo}
                            className="px-2.5 py-1.5 text-xs text-red-600 hover:text-red-700 hover:bg-red-50 rounded-md flex items-center gap-1 transition"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remove</span>
                          </button>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500">
                        PNG, JPG, or WebP. Recommended max height 64px, maximum file size 2MB.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200 flex justify-end">
                  {canManageBrandingAndUsers ? (
                    <button
                      type="submit"
                      disabled={isSavingOrg}
                      className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-md text-xs font-medium shadow-xs transition"
                    >
                      {isSavingOrg ? "Saving..." : "Save Changes"}
                    </button>
                  ) : (
                    <span className="text-[11px] text-slate-500">
                      Only administrators can modify organization branding.
                    </span>
                  )}
                </div>
              </form>
            </div>
          )}

          {/* TAB 1: PRACTICES */}
          {activeTab === "practices" && (
            <div className="bg-white rounded-md border border-slate-200 shadow-xs overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 font-medium text-[11px] border-b border-slate-200">
                    <th className="py-2.5 px-3">Practice Name</th>
                    <th className="py-2.5 px-3">Practice Code</th>
                    <th className="py-2.5 px-3">Phone</th>
                    <th className="py-2.5 px-3">Timezone</th>
                    <th className="py-2.5 px-3">Status</th>
                    {canManagePractices && <th className="py-2.5 px-3 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {practices.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        No practices configured yet. Click &quot;Add Practice&quot; to add one.
                      </td>
                    </tr>
                  ) : (
                    practices.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 font-semibold text-slate-900">{p.name}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-600">{p.practice_code}</td>
                        <td className="py-2.5 px-3 font-mono tabular-nums">{p.phone || "—"}</td>
                        <td className="py-2.5 px-3 text-slate-500">{p.time_zone}</td>
                        <td className="py-2.5 px-3">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-medium border ${
                            p.is_active ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-red-50 text-red-700 border-red-200"
                          }`}>
                            {p.is_active ? "Active" : "Inactive"}
                          </span>
                        </td>
                        {canManagePractices && (
                          <td className="py-2.5 px-3 text-right space-x-2">
                            <button
                              onClick={() => {
                                setEditingId(p.id);
                                setPracticeForm({ name: p.name, practice_code: p.practice_code, phone: p.phone || "", time_zone: p.time_zone });
                                setError(null);
                                setModalType("practice");
                              }}
                              className="inline-flex items-center gap-1 text-[11px] text-slate-600 hover:text-slate-900"
                            >
                              <Pencil className="w-3 h-3" /> Edit
                            </button>
                            <button
                              onClick={() => handleTogglePractice(p)}
                              className={`text-[11px] font-medium ${p.is_active ? "text-red-600 hover:underline" : "text-emerald-700 hover:underline"}`}
                            >
                              {p.is_active ? "Deactivate" : "Activate"}
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* TAB 2: TEAMS */}
          {activeTab === "teams" && (
            <div className="bg-white rounded-md border border-slate-200 shadow-xs overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 font-medium text-[11px] border-b border-slate-200">
                    <th className="py-2.5 px-3">Team Name</th>
                    <th className="py-2.5 px-3">Description</th>
                    <th className="py-2.5 px-3">Status</th>
                    {canManageTeams && <th className="py-2.5 px-3 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {teams.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-semibold text-slate-900">{t.name}</td>
                      <td className="py-2.5 px-3 text-slate-600">{t.description || "—"}</td>
                      <td className="py-2.5 px-3">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-medium border ${
                          t.is_active ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-red-50 text-red-700 border-red-200"
                        }`}>
                          {t.is_active ? "Active" : "Inactive"}
                        </span>
                      </td>
                      {canManageTeams && (
                        <td className="py-2.5 px-3 text-right space-x-2">
                          <button
                            onClick={() => {
                              setEditingId(t.id);
                              setTeamForm({ name: t.name, description: t.description || "" });
                              setError(null);
                              setModalType("team");
                            }}
                            className="inline-flex items-center gap-1 text-[11px] text-slate-600 hover:text-slate-900"
                          >
                            <Pencil className="w-3 h-3" /> Edit
                          </button>
                          <button
                            onClick={() => handleToggleTeam(t)}
                            className={`text-[11px] font-medium ${t.is_active ? "text-red-600 hover:underline" : "text-emerald-700 hover:underline"}`}
                          >
                            {t.is_active ? "Deactivate" : "Activate"}
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* TAB 3: USERS */}
          {activeTab === "users" && (
            <div className="bg-white rounded-md border border-slate-200 shadow-xs overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 font-medium text-[11px] border-b border-slate-200">
                    <th className="py-2.5 px-3">Full Name</th>
                    <th className="py-2.5 px-3">Email Address</th>
                    <th className="py-2.5 px-3">Code</th>
                    <th className="py-2.5 px-3">Assigned Roles</th>
                    <th className="py-2.5 px-3">Last Login</th>
                    <th className="py-2.5 px-3">Status</th>
                    {canManageBrandingAndUsers && <th className="py-2.5 px-3 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-semibold text-slate-900">{u.full_name}</td>
                      <td className="py-2.5 px-3 text-slate-600 font-mono">{u.email}</td>
                      <td className="py-2.5 px-3 font-mono text-slate-500">{u.employee_code || "—"}</td>
                      <td className="py-2.5 px-3">
                        {u.roles.map((r) => (
                          <span key={r.id} className="px-1.5 py-0.5 mr-1 rounded text-[10px] font-medium bg-blue-50 text-blue-700 border border-blue-200">
                            {r.name}
                          </span>
                        ))}
                      </td>
                      <td
                        className="py-2.5 px-3 text-slate-500 font-mono text-[11px] tabular-nums whitespace-nowrap"
                        title={u.last_login_at ? formatDisplayDateTime(u.last_login_at) : "Never logged in"}
                      >
                        {formatRelativeTime(u.last_login_at)}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-medium ${
                          u.is_active ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : "bg-red-50 text-red-700 border border-red-200"
                        }`}>
                          {u.is_active ? "Active" : "Inactive"}
                        </span>
                      </td>
                      {canManageBrandingAndUsers && (
                        <td className="py-2.5 px-3 text-right space-x-2 whitespace-nowrap">
                          {isAdmin && (
                            <>
                              <button
                                onClick={() => handleRevokeSessions(u)}
                                className="inline-flex items-center gap-1 text-[11px] text-amber-700 hover:underline font-medium"
                              >
                                <LogOut className="w-3 h-3" /> Revoke Sessions
                              </button>
                              <button
                                onClick={() => setResetTargetUser(u)}
                                className="inline-flex items-center gap-1 text-[11px] text-blue-600 hover:underline font-medium"
                              >
                                <KeyRound className="w-3 h-3" /> Reset Password
                              </button>
                            </>
                          )}
                          <button
                            onClick={() => {
                              setEditingId(u.id);
                              setUserForm({
                                email: u.email,
                                full_name: u.full_name,
                                employee_code: u.employee_code || "",
                                team_id: u.team_id || "",
                                role_names: u.roles.map((r) => r.name),
                                password: "",
                              });
                              setError(null);
                              setModalType("user");
                            }}
                            className="inline-flex items-center gap-1 text-[11px] text-slate-600 hover:text-slate-900"
                          >
                            <Pencil className="w-3 h-3" /> Edit
                          </button>
                          <button
                            onClick={() => handleToggleUser(u)}
                            className={`text-[11px] font-medium ${u.is_active ? "text-red-600 hover:underline" : "text-emerald-700 hover:underline"}`}
                          >
                            {u.is_active ? "Deactivate" : "Activate"}
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* TAB 4: PRODUCTION TARGETS */}
          {activeTab === "targets" && (
            <div className="bg-white rounded-md border border-slate-200 shadow-xs overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 font-medium text-[11px] border-b border-slate-200">
                    <th className="py-2.5 px-3">Target Scope</th>
                    <th className="py-2.5 px-3">Daily Credit Target</th>
                    <th className="py-2.5 px-3">Metric</th>
                    <th className="py-2.5 px-3">Effective From</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {targets.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-slate-400">
                        No custom targets set.
                      </td>
                    </tr>
                  ) : (
                    targets.map((tg) => (
                      <tr key={tg.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 font-semibold text-slate-900">{tg.target_type}</td>
                        <td className="py-2.5 px-3 font-mono font-bold text-emerald-700 tabular-nums">{tg.target_value} credits</td>
                        <td className="py-2.5 px-3 text-slate-500">{tg.target_metric}</td>
                        <td className="py-2.5 px-3 font-mono tabular-nums">{tg.effective_from}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* TAB: NOTE TEMPLATES */}
          {activeTab === "templates" && (
            <div className="bg-white rounded-md border border-slate-200 shadow-xs overflow-hidden">
              {isAdmin && (
                <div className="p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1 bg-slate-200/70 p-0.5 rounded-md">
                    <button
                      type="button"
                      onClick={() => { setTemplateScopeFilter("global"); setTemplateUserFilter(""); }}
                      className={`px-2.5 py-1 rounded-sm font-medium transition cursor-pointer ${
                        templateScopeFilter === "global" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      Global Defaults
                    </button>
                    <button
                      type="button"
                      onClick={() => setTemplateScopeFilter("all")}
                      className={`px-2.5 py-1 rounded-sm font-medium transition cursor-pointer ${
                        templateScopeFilter === "all" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      All Users
                    </button>
                  </div>
                  {templateScopeFilter === "all" && (
                    <select
                      value={templateUserFilter}
                      onChange={(e) => setTemplateUserFilter(e.target.value)}
                      className="px-2.5 py-1 border border-slate-300 rounded-md bg-white text-xs text-slate-700"
                    >
                      <option value="">All users &amp; global</option>
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.full_name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-slate-600 font-medium text-[11px] border-b border-slate-200">
                      <th className="py-2.5 px-3 whitespace-nowrap">Title</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Scope</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Category</th>
                      <th className="py-2.5 px-3 min-w-[200px]">Content</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
                      {isAdmin && <th className="py-2.5 px-3 text-right whitespace-nowrap w-32">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {noteTemplates.length === 0 ? (
                      <tr>
                        <td colSpan={isAdmin ? 6 : 5} className="py-8 text-center text-slate-400">
                          No note templates found.
                        </td>
                      </tr>
                    ) : (
                      noteTemplates.map((tpl) => (
                        <tr key={tpl.id} className="hover:bg-slate-50/70 align-top">
                          <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">{tpl.title}</td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-medium border ${
                              tpl.is_global
                                ? "bg-slate-100 text-slate-700 border-slate-200"
                                : "bg-blue-50 text-blue-700 border-blue-200"
                            }`}>
                              {tpl.is_global ? "Global" : (tpl.owner_name || "Personal")}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{tpl.category}</td>
                          <td className="py-2.5 px-3 text-slate-600 whitespace-normal break-words max-w-md">{tpl.content}</td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-medium border ${
                              tpl.is_active ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-100 text-slate-600 border-slate-200"
                            }`}>
                              {tpl.is_active ? "Active" : "Inactive"}
                            </span>
                          </td>
                          {isAdmin && (
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-3">
                                <button
                                  onClick={() => {
                                    setEditingId(tpl.id);
                                    setTemplateForm({
                                      title: tpl.title,
                                      category: tpl.category,
                                      content: tpl.content,
                                      is_active: tpl.is_active,
                                      is_global: tpl.is_global,
                                    });
                                    setError(null);
                                    setModalType("template");
                                  }}
                                  className="inline-flex items-center gap-1 text-[11px] text-slate-600 hover:text-slate-900 cursor-pointer"
                                >
                                  <Pencil className="w-3 h-3" /> Edit
                                </button>
                                <button
                                  onClick={() => handleDeleteTemplate(tpl)}
                                  className="inline-flex items-center gap-1 text-[11px] text-red-600 hover:underline font-medium cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" /> Delete
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 5: AUDIT LOGS */}
          {activeTab === "audit" && canReadAudit && (
            <div className="bg-white rounded-md border border-slate-200 shadow-xs overflow-hidden">
              <div className="p-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                <input
                  type="text"
                  placeholder="Search by action, user, or PT-#..."
                  value={auditActionFilter}
                  onChange={(e) => setAuditActionFilter(e.target.value)}
                  className="flex-1 max-w-xs px-2.5 py-1 border border-slate-300 rounded-md text-xs bg-white"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isExportingAuditCsv}
                    onClick={handleExportAuditCsv}
                    className="flex items-center gap-1.5 px-2.5 py-1 border border-slate-300 rounded-md bg-white hover:bg-slate-100 disabled:opacity-50 text-xs font-medium text-slate-700 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{isExportingAuditCsv ? "Exporting..." : "Export CSV"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={loadAuditLogs}
                    className="flex items-center gap-1.5 px-2.5 py-1 border border-slate-200 rounded-md bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Refresh</span>
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-slate-600 font-medium text-[11px] border-b border-slate-200">
                      <th className="py-2.5 px-3">Timestamp</th>
                      <th className="py-2.5 px-3">Action</th>
                      <th className="py-2.5 px-3">Changed By</th>
                      <th className="py-2.5 px-3">IP</th>
                      <th className="py-2.5 px-3">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auditLogs.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-slate-400">
                          No audit logs found.
                        </td>
                      </tr>
                    ) : (
                      auditLogs.map((log) => (
                        <tr key={log.id} className="hover:bg-slate-50/70">
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                            {formatDisplayDateTime(log.created_at)}
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px] font-semibold text-slate-800 whitespace-nowrap">{log.action}</td>
                          <td
                            className="py-2 px-3 text-slate-700 whitespace-nowrap"
                            title={log.user_email ? `${log.user_email} • ${log.entity_type}` : log.entity_type}
                          >
                            <span className="font-medium">{log.user_name || "System"}</span>
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-500">{log.ip_address || "—"}</td>
                          <td className="py-2 px-3 text-[11px] text-slate-600 align-top">
                            {log.new_values && Object.keys(log.new_values).length > 0 ? (() => {
                              const entries = Object.entries(log.new_values).filter(
                                ([k, v]) => k !== "patient_id" && k !== "patient_code" && v !== null && v !== undefined && v !== ""
                              );
                              const code = typeof log.new_values.patient_code === "string" ? log.new_values.patient_code : null;
                              if (!code && entries.length === 0) return "—";
                              return (
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {code && (
                                    <Link
                                      href={`/patients?open=${encodeURIComponent(code)}`}
                                      title="Open patient chart"
                                      className="px-1.5 py-0.5 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 font-mono font-semibold text-[10px] shrink-0 hover:underline transition"
                                    >
                                      {code}
                                    </Link>
                                  )}
                                  {entries.map(([k, v]) => (
                                    <span
                                      key={k}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-mono break-all"
                                    >
                                      <span className="text-slate-500">{k}:</span>
                                      <span>{typeof v === "object" ? JSON.stringify(v) : String(v)}</span>
                                    </span>
                                  ))}
                                </div>
                              );
                            })() : (
                              "—"
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB: DATABASE BACKUP */}
          {activeTab === "backup" && isAdmin && (
            <div className="bg-white rounded-md border border-slate-200 shadow-xs p-5 max-w-2xl space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Database Backup & Status</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Monitor database connectivity and download an on-demand backup.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={loadBackupStatus}
                  disabled={isLoadingBackup}
                  className="flex items-center gap-1.5 px-2.5 py-1 border border-slate-200 rounded-md bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingBackup ? "animate-spin" : ""}`} />
                  <span>Refresh</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-md border border-slate-200 bg-slate-50 space-y-1">
                  <div className="text-[11px] font-medium text-slate-500">Database Status</div>
                  <div className="flex items-center gap-2 font-semibold text-slate-900">
                    <span className={`w-2 h-2 rounded-full ${backupStatus?.database_healthy ? "bg-emerald-500" : "bg-red-500"}`} />
                    <span>{backupStatus ? (backupStatus.database_healthy ? "Healthy / Connected" : "Unavailable") : "Checking..."}</span>
                  </div>
                  {backupStatus && (
                    <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                      Engine: {backupStatus.database_type.toUpperCase()}
                      {backupStatus.latency_ms !== null && backupStatus.latency_ms !== undefined && ` • ${backupStatus.latency_ms.toFixed(1)} ms`}
                    </div>
                  )}
                </div>

                <div className="p-3 rounded-md border border-slate-200 bg-slate-50 space-y-1">
                  <div className="text-[11px] font-medium text-slate-500">Last Saved Backup</div>
                  {backupStatus?.last_backup_at ? (
                    <>
                      <div className="font-semibold text-slate-900 font-mono tabular-nums">
                        {formatDisplayDateTime(backupStatus.last_backup_at)}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono truncate" title={backupStatus.last_backup_filename || ""}>
                        {backupStatus.last_backup_filename} • {formatBytes(backupStatus.last_backup_size_bytes)}
                      </div>
                    </>
                  ) : (
                    <div className="text-slate-500">No saved backup file found</div>
                  )}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-3">
                <span className="text-[11px] text-slate-500">
                  Downloads a safe snapshot directly from the server and records an audit log entry.
                </span>
                <button
                  type="button"
                  disabled={isDownloadingBackup}
                  onClick={handleDownloadBackup}
                  className="shrink-0 flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-md text-xs font-medium shadow-xs transition cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{isDownloadingBackup ? "Preparing..." : "Download Backup"}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* MODAL: ADD / EDIT PRACTICE */}
        {modalType === "practice" && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
            <form onSubmit={handleCreatePractice} className="w-full max-w-md bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden">
              <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white">
                <h3 className="font-semibold text-xs">{editingId ? "Edit Practice" : "Add Practice"}</h3>
                <button type="button" onClick={() => { setModalType(null); setEditingId(null); }} className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
              </div>
              <div className="p-4 space-y-3 text-xs">
                {error && <div className="p-2 bg-red-50 text-red-700 rounded border border-red-200">{error}</div>}
                <div>
                  <label className="font-medium block mb-1">Practice Name *</label>
                  <input required type="text" value={practiceForm.name} onChange={(e) => setPracticeForm({ ...practiceForm, name: e.target.value })} className="w-full p-1.5 border border-slate-300 rounded-md" />
                </div>
                {!editingId && (
                  <div>
                    <label className="font-medium block mb-1">Practice Code *</label>
                    <input required type="text" value={practiceForm.practice_code} onChange={(e) => setPracticeForm({ ...practiceForm, practice_code: e.target.value.toUpperCase() })} className="w-full p-1.5 border border-slate-300 rounded-md font-mono uppercase" />
                  </div>
                )}
                <div>
                  <label className="font-medium block mb-1">Phone</label>
                  <input type="text" value={practiceForm.phone} onChange={(e) => setPracticeForm({ ...practiceForm, phone: e.target.value })} className="w-full p-1.5 border border-slate-300 rounded-md font-mono" />
                </div>
              </div>
              <div className="p-3 bg-slate-50 border-t flex justify-end gap-2">
                <button type="button" onClick={() => { setModalType(null); setEditingId(null); }} className="px-3 py-1.5 border border-slate-300 rounded-md text-xs">Cancel</button>
                <button type="submit" className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-xs font-medium">Save Practice</button>
              </div>
            </form>
          </div>
        )}

        {/* MODAL: ADD / EDIT TEAM */}
        {modalType === "team" && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
            <form onSubmit={handleCreateTeam} className="w-full max-w-md bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden">
              <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white">
                <h3 className="font-semibold text-xs">{editingId ? "Edit Team" : "Add Team"}</h3>
                <button type="button" onClick={() => { setModalType(null); setEditingId(null); }} className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
              </div>
              <div className="p-4 space-y-3 text-xs">
                {error && <div className="p-2 bg-red-50 text-red-700 rounded border border-red-200">{error}</div>}
                <div>
                  <label className="font-medium block mb-1">Team Name *</label>
                  <input required type="text" value={teamForm.name} onChange={(e) => setTeamForm({ ...teamForm, name: e.target.value })} className="w-full p-1.5 border border-slate-300 rounded-md" />
                </div>
                <div>
                  <label className="font-medium block mb-1">Description</label>
                  <input type="text" value={teamForm.description} onChange={(e) => setTeamForm({ ...teamForm, description: e.target.value })} className="w-full p-1.5 border border-slate-300 rounded-md" />
                </div>
              </div>
              <div className="p-3 bg-slate-50 border-t flex justify-end gap-2">
                <button type="button" onClick={() => { setModalType(null); setEditingId(null); }} className="px-3 py-1.5 border border-slate-300 rounded-md text-xs">Cancel</button>
                <button type="submit" className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-xs font-medium">Save Team</button>
              </div>
            </form>
          </div>
        )}

        {/* MODAL: ADD / EDIT USER */}
        {modalType === "user" && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
            <form onSubmit={handleCreateUser} className="w-full max-w-md bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden">
              <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white">
                <h3 className="font-semibold text-xs">{editingId ? "Edit User" : "Add User"}</h3>
                <button type="button" onClick={() => { setModalType(null); setEditingId(null); }} className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
              </div>
              <div className="p-4 space-y-3 text-xs">
                {error && <div className="p-2 bg-red-50 text-red-700 rounded border border-red-200">{error}</div>}
                <div>
                  <label className="font-medium block mb-1">Full Name *</label>
                  <input required type="text" value={userForm.full_name} onChange={(e) => setUserForm({ ...userForm, full_name: e.target.value })} className="w-full p-1.5 border border-slate-300 rounded-md" />
                </div>
                {!editingId && (
                  <div>
                    <label className="font-medium block mb-1">Email *</label>
                    <input required type="email" value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} className="w-full p-1.5 border border-slate-300 rounded-md font-mono" />
                  </div>
                )}
                <div>
                  <label className="font-medium block mb-1">Employee Code</label>
                  <input type="text" placeholder="EMP-102" value={userForm.employee_code} onChange={(e) => setUserForm({ ...userForm, employee_code: e.target.value })} className="w-full p-1.5 border border-slate-300 rounded-md font-mono" />
                </div>
                <div>
                  <label className="font-medium block mb-1">Role</label>
                  <select value={userForm.role_names[0]} onChange={(e) => setUserForm({ ...userForm, role_names: [e.target.value] })} className="w-full p-1.5 border border-slate-300 rounded-md bg-white">
                    <option value="employee">Employee</option>
                    <option value="management">Manager / Supervisor</option>
                    <option value="admin">Administrator</option>
                  </select>
                </div>
                <div>
                  <label className="font-medium block mb-1">Team</label>
                  <select value={userForm.team_id} onChange={(e) => setUserForm({ ...userForm, team_id: e.target.value })} className="w-full p-1.5 border border-slate-300 rounded-md bg-white">
                    <option value="">No Team Assigned</option>
                    {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </div>
                {!editingId && (
                  <div>
                    <label className="font-medium block mb-1">Temporary Password *</label>
                    <input required type="password" value={userForm.password} onChange={(e) => setUserForm({ ...userForm, password: e.target.value })} className="w-full p-1.5 border border-slate-300 rounded-md" />
                  </div>
                )}
              </div>
              <div className="p-3 bg-slate-50 border-t flex justify-end gap-2">
                <button type="button" onClick={() => { setModalType(null); setEditingId(null); }} className="px-3 py-1.5 border border-slate-300 rounded-md text-xs">Cancel</button>
                <button type="submit" className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-xs font-medium">Save User</button>
              </div>
            </form>
          </div>
        )}

        {/* MODAL: ADD TARGET */}
        {modalType === "target" && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
            <form onSubmit={handleCreateTarget} className="w-full max-w-md bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden">
              <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white">
                <h3 className="font-semibold text-xs">Set Production Target</h3>
                <button type="button" onClick={() => setModalType(null)} className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
              </div>
              <div className="p-4 space-y-3 text-xs">
                {error && <div className="p-2 bg-red-50 text-red-700 rounded border border-red-200">{error}</div>}
                <div>
                  <label className="font-medium block mb-1">Target Type</label>
                  <select value={targetForm.target_type} onChange={(e) => setTargetForm({ ...targetForm, target_type: e.target.value })} className="w-full p-1.5 border border-slate-300 rounded-md bg-white">
                    <option value="User">Specific User</option>
                    <option value="Team">Entire Team</option>
                  </select>
                </div>
                {targetForm.target_type === "User" && (
                  <div>
                    <label className="font-medium block mb-1">Select User</label>
                    <select value={targetForm.user_id} onChange={(e) => setTargetForm({ ...targetForm, user_id: e.target.value })} className="w-full p-1.5 border border-slate-300 rounded-md bg-white">
                      <option value="">Choose User</option>
                      {users.map((u) => <option key={u.id} value={u.id}>{u.full_name} ({u.email})</option>)}
                    </select>
                  </div>
                )}
                {targetForm.target_type === "Team" && (
                  <div>
                    <label className="font-medium block mb-1">Select Team</label>
                    <select value={targetForm.team_id} onChange={(e) => setTargetForm({ ...targetForm, team_id: e.target.value })} className="w-full p-1.5 border border-slate-300 rounded-md bg-white">
                      <option value="">Choose Team</option>
                      {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </div>
                )}
                <div>
                  <label className="font-medium block mb-1">Daily Credit Quota *</label>
                  <input required type="number" min={1} placeholder="Enter daily target" value={targetForm.target_value} onChange={(e) => setTargetForm({ ...targetForm, target_value: e.target.value })} className="w-full p-1.5 border border-slate-300 rounded-md font-mono tabular-nums" />
                </div>
              </div>
              <div className="p-3 bg-slate-50 border-t flex justify-end gap-2">
                <button type="button" onClick={() => setModalType(null)} className="px-3 py-1.5 border border-slate-300 rounded-md text-xs">Cancel</button>
                <button type="submit" className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-xs font-medium">Save Target</button>
              </div>
            </form>
          </div>
        )}
        {/* MODAL: ADD / EDIT NOTE TEMPLATE */}
        {modalType === "template" && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
            <form onSubmit={handleSaveTemplate} className="w-full max-w-md bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden">
              <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white">
                <h3 className="font-semibold text-xs">{editingId ? "Edit Note Template" : "Add Note Template"}</h3>
                <button type="button" onClick={() => { setModalType(null); setEditingId(null); }} className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
              </div>
              <div className="p-4 space-y-3 text-xs">
                {error && <div className="p-2 bg-red-50 text-red-700 rounded border border-red-200">{error}</div>}
                <div>
                  <label className="font-medium block mb-1">Title *</label>
                  <input required type="text" placeholder="e.g. Left Voicemail" value={templateForm.title} onChange={(e) => setTemplateForm({ ...templateForm, title: e.target.value })} className="w-full p-1.5 border border-slate-300 rounded-md" />
                </div>
                <div>
                  <label className="font-medium block mb-1">Category</label>
                  <input type="text" placeholder="e.g. Outreach" value={templateForm.category} onChange={(e) => setTemplateForm({ ...templateForm, category: e.target.value })} className="w-full p-1.5 border border-slate-300 rounded-md" />
                </div>
                <div>
                  <label className="font-medium block mb-1">Template Text *</label>
                  <textarea required rows={3} placeholder="Text inserted into the interaction notes..." value={templateForm.content} onChange={(e) => setTemplateForm({ ...templateForm, content: e.target.value })} className="w-full p-1.5 border border-slate-300 rounded-md" />
                </div>
                <label className="flex items-center gap-2 text-slate-700">
                  <input type="checkbox" checked={templateForm.is_active} onChange={(e) => setTemplateForm({ ...templateForm, is_active: e.target.checked })} />
                  <span>Active (visible in Log Interaction modal)</span>
                </label>
                {isAdmin && !editingId && (
                  <label className="flex items-center gap-2 text-slate-700">
                    <input type="checkbox" checked={templateForm.is_global} onChange={(e) => setTemplateForm({ ...templateForm, is_global: e.target.checked })} />
                    <span>Global template (visible to all users)</span>
                  </label>
                )}
              </div>
              <div className="p-3 bg-slate-50 border-t flex justify-end gap-2">
                <button type="button" onClick={() => { setModalType(null); setEditingId(null); }} className="px-3 py-1.5 border border-slate-300 rounded-md text-xs">Cancel</button>
                <button type="submit" className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-xs font-medium">Save Template</button>
              </div>
            </form>
          </div>
        )}

        <ResetPasswordModal
          targetUser={resetTargetUser}
          currentUserId={currentUser?.id}
          onClose={() => setResetTargetUser(null)}
        />
      </AppShell>
    </ProtectedRoute>
  );
}
