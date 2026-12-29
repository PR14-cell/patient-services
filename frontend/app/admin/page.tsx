"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { apiClient, apiFetchBlob } from "@/lib/api";
import { formatDisplayDate, formatDisplayDateTime, parseServerDate } from "@/lib/date";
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
  Mail,
  Send,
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
  is_verified?: boolean;
  must_change_password?: boolean;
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
  last_download_at?: string | null;
  last_restore_at?: string | null;
}

interface SmtpSettingsForm {
  is_enabled: boolean;
  is_ready?: boolean;
  host: string;
  port: number;
  use_tls: boolean;
  use_ssl: boolean;
  username: string;
  password: string;
  has_password?: boolean;
  from_email: string;
  from_name: string;
  app_base_url: string;
  enable_login_otp: boolean;
  enable_password_reset_email: boolean;
  enable_email_verification: boolean;
  enable_notifications: boolean;
}

interface BackupPreview {
  valid: boolean;
  encrypted: boolean;
  schema_version: number;
  app_version?: string | null;
  exported_at_utc?: string | null;
  database_type?: string | null;
  total_rows: number;
  table_counts: { table: string; rows: number }[];
  table_errors: { table: string; error: string }[];
  includes_users: boolean;
}

function formatRelativeTime(iso?: string | null): string {
  const date = parseServerDate(iso);
  if (!date) return "Never";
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

function formatAuditKey(key: string): string {
  const labels: Record<string, string> = {
    updated_fields: "Changed",
    insurance_name: "Insurance",
    practice_name: "Facility",
    is_active: "Active",
    has_account_number: "Has Account #",
    has_logo: "Logo Set",
    new_name: "Name",
    inactivity_timeout_minutes: "Auto-Lock (min)",
    created_count: "Created",
    error_count: "Errors",
    row_count: "Rows",
    format: "Format",
    target_type: "Target Type",
    target_value: "Target",
    effective_from: "Effective",
    previous_status: "From",
    new_status: "To",
  };
  return labels[key] || key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatAuditValue(key: string, val: unknown): string {
  if (key === "updated_fields" && Array.isArray(val)) {
    return val
      .map((f) => String(f).replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()))
      .join(", ");
  }
  if (Array.isArray(val)) {
    return val.map((v) => String(v)).join(", ");
  }
  if (typeof val === "boolean") return val ? "Yes" : "No";
  if (typeof val === "object" && val !== null) {
    return Object.entries(val as Record<string, unknown>)
      .map(([k, v]) => `${formatAuditKey(k)}: ${String(v)}`)
      .join(" • ");
  }
  return String(val);
}

export default function AdminPage() {
  const { user: currentUser, hasPermission, hasRole } = useAuth();
  const { organizationName, organizationSubtitle, logoUrl, currentWorkDate, inactivityTimeoutMinutes, updateOrganization } = useOrganization();

  const isAdmin = hasRole("admin");
  const canManageBrandingAndUsers = hasPermission("users:manage");
  const canManagePractices = hasPermission("practices:manage");
  const canManageTeams = hasPermission("teams:manage");
  const canManageTargets = hasPermission("production:targets:manage");
  const canReadAudit = hasPermission("audit:read");

  const [activeTab, setActiveTab] = useState<"organization" | "practices" | "teams" | "users" | "targets" | "templates" | "audit" | "backup" | "email">("organization");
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
  const [orgFormTimeout, setOrgFormTimeout] = useState<number>(inactivityTimeoutMinutes || 15);
  const [isSavingOrg, setIsSavingOrg] = useState(false);
  const [orgSuccessMsg, setOrgSuccessMsg] = useState<string | null>(null);
  const [orgErrorMsg, setOrgErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Restore & Config Export states
  const restoreFileRef = useRef<HTMLInputElement>(null);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restorePreview, setRestorePreview] = useState<BackupPreview | null>(null);
  const [isPreviewingRestore, setIsPreviewingRestore] = useState(false);
  const [restoreMode, setRestoreMode] = useState<"merge" | "overwrite">("merge");
  const [restoreConfirmText, setRestoreConfirmText] = useState("");
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreResult, setRestoreResult] = useState<{ inserted: number; updated: number; skipped: number; mode: string } | null>(null);
  const [isExportingConfig, setIsExportingConfig] = useState(false);
  const [showRecoveryModal, setShowRecoveryModal] = useState(false);
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [isDownloadingRecovery, setIsDownloadingRecovery] = useState(false);

  // Email / SMTP states
  const [smtpForm, setSmtpForm] = useState<SmtpSettingsForm>({
    is_enabled: false,
    is_ready: false,
    host: "smtp.gmail.com",
    port: 587,
    use_tls: true,
    use_ssl: false,
    username: "",
    password: "",
    has_password: false,
    from_email: "",
    from_name: "Patient Services Hub",
    app_base_url: "",
    enable_login_otp: false,
    enable_password_reset_email: true,
    enable_email_verification: false,
    enable_notifications: true,
  });
  const [isSavingSmtp, setIsSavingSmtp] = useState(false);
  const [testEmailTo, setTestEmailTo] = useState("");
  const [isSendingTestEmail, setIsSendingTestEmail] = useState(false);

  // Sync initial branding when context loads
  useEffect(() => {
    if (organizationName) setOrgFormName(organizationName);
    setOrgFormSubtitle(organizationSubtitle || "");
    setOrgFormLogo(logoUrl || null);
    setOrgFormTimeout(inactivityTimeoutMinutes || 15);
  }, [organizationName, organizationSubtitle, logoUrl, inactivityTimeoutMinutes]);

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

  const loadSmtpSettings = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const data = await apiClient<Omit<SmtpSettingsForm, "password">>("/admin/smtp");
      setSmtpForm({
        ...data,
        password: "",
        username: data.username || "",
        from_email: data.from_email || "",
        from_name: data.from_name || "Patient Services Hub",
        app_base_url: data.app_base_url || "",
      });
      if (currentUser?.email) {
        setTestEmailTo((prev) => prev || currentUser.email);
      }
    } catch (err: any) {
      showToast(err?.message || "Failed to load email settings", "error");
    }
  }, [isAdmin, currentUser?.email]);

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
    } else if (activeTab === "email" && isAdmin) {
      loadSmtpSettings();
    }
  }, [activeTab, canReadAudit, isAdmin, loadAuditLogs, loadNoteTemplates, loadBackupStatus, loadSmtpSettings]);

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
        organization_subtitle: orgFormSubtitle.trim(),
        logo_url: orgFormLogo || "",
        inactivity_timeout_minutes: Math.min(120, Math.max(5, Number(orgFormTimeout) || 15)),
      });
      setOrgSuccessMsg("Organization settings and branding updated successfully.");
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
          phone: practiceForm.phone.trim(),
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
          description: teamForm.description.trim(),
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
          employee_code: userForm.employee_code.trim(),
          team_id: userForm.team_id || null,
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
      const { blob } = await apiFetchBlob(`/audit/logs/export/csv?${params.toString()}`);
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
      const { blob, response: res } = await apiFetchBlob("/admin/backup/download?format=json");
      const disposition = res.headers.get("Content-Disposition") || "";
      const match = disposition.match(/filename="([^"]+)"/);
      const filename = match ? match[1] : `patient_hub_backup_${Date.now()}.json.enc`;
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

  const handleRestoreFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    setRestoreFile(file);
    setRestorePreview(null);
    setRestoreConfirmText("");
    setRestoreResult(null);
  };

  const handlePreviewRestore = async () => {
    if (!restoreFile) return;
    setIsPreviewingRestore(true);
    setRestorePreview(null);
    setRestoreResult(null);
    try {
      const fd = new FormData();
      fd.append("file", restoreFile);
      const preview = await apiClient<BackupPreview>("/admin/backup/restore/preview", {
        method: "POST",
        body: fd,
      });
      setRestorePreview(preview);
    } catch (err: any) {
      showToast(err?.message || "Could not validate backup file", "error");
    } finally {
      setIsPreviewingRestore(false);
    }
  };

  const handleExecuteRestore = async () => {
    if (!restoreFile || restoreConfirmText.trim().toUpperCase() !== "RESTORE") return;
    setIsRestoring(true);
    try {
      const fd = new FormData();
      fd.append("file", restoreFile);
      fd.append("mode", restoreMode);
      fd.append("confirmation", restoreConfirmText.trim().toUpperCase());
      const res = await apiClient<{ inserted: number; updated: number; skipped: number; mode: string }>(
        "/admin/backup/restore",
        { method: "POST", body: fd }
      );
      setRestoreResult(res);
      setRestoreConfirmText("");
      showToast(
        `Restore complete: ${res.inserted} added, ${res.updated} updated, ${res.skipped} skipped`,
        "success"
      );
      loadBackupStatus();
      loadData();
      window.dispatchEvent(new CustomEvent("organization_updated"));
      window.dispatchEvent(new CustomEvent("practices_updated"));
      window.dispatchEvent(new CustomEvent("note_templates_updated"));
    } catch (err: any) {
      showToast(err?.message || "Backup restore failed", "error");
    } finally {
      setIsRestoring(false);
    }
  };

  const handleExportConfig = async () => {
    setIsExportingConfig(true);
    try {
      const { blob, response: res } = await apiFetchBlob("/admin/backup/config/export");
      const disposition = res.headers.get("Content-Disposition") || "";
      const match = disposition.match(/filename="([^"]+)"/);
      const filename = match ? match[1] : `patient_hub_config_${Date.now()}.json`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast("Config settings downloaded", "success");
    } catch (err: any) {
      showToast(err?.message || "Failed to download config settings", "error");
    } finally {
      setIsExportingConfig(false);
    }
  };

  const handleDownloadRecoveryEnv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recoveryPassword) return;
    setRecoveryError(null);
    setIsDownloadingRecovery(true);
    try {
      const { blob, response: res } = await apiFetchBlob("/admin/backup/config/export-recovery", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ current_password: recoveryPassword }),
      });
      const disposition = res.headers.get("Content-Disposition") || "";
      const match = disposition.match(/filename="([^"]+)"/);
      const filename = match ? match[1] : `patient_hub_recovery_${Date.now()}.env`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setShowRecoveryModal(false);
      setRecoveryPassword("");
      showToast("Recovery .env downloaded — store it securely", "success");
    } catch (err: any) {
      setRecoveryError(err?.message || "Failed to download recovery .env");
    } finally {
      setIsDownloadingRecovery(false);
    }
  };

  const handleSaveSmtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingSmtp(true);
    try {
      const payload: Record<string, any> = {
        is_enabled: smtpForm.is_enabled,
        host: smtpForm.host.trim(),
        port: Number(smtpForm.port),
        use_tls: smtpForm.use_tls,
        use_ssl: smtpForm.use_ssl,
        username: smtpForm.username.trim(),
        from_email: smtpForm.from_email.trim(),
        from_name: smtpForm.from_name.trim(),
        app_base_url: smtpForm.app_base_url.trim(),
        enable_login_otp: smtpForm.enable_login_otp,
        enable_password_reset_email: smtpForm.enable_password_reset_email,
        enable_email_verification: smtpForm.enable_email_verification,
        enable_notifications: smtpForm.enable_notifications,
      };
      if (smtpForm.password.trim()) {
        payload.password = smtpForm.password.trim();
      }
      const updated = await apiClient<Omit<SmtpSettingsForm, "password">>("/admin/smtp", {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      setSmtpForm({
        ...updated,
        password: "",
        username: updated.username || "",
        from_email: updated.from_email || "",
        from_name: updated.from_name || "Patient Services Hub",
        app_base_url: updated.app_base_url || "",
      });
      showToast("Email (SMTP) settings saved", "success");
    } catch (err: any) {
      showToast(err?.message || "Failed to save email settings", "error");
    } finally {
      setIsSavingSmtp(false);
    }
  };

  const handleSendTestEmail = async () => {
    setIsSendingTestEmail(true);
    try {
      const res = await apiClient<{ message: string }>("/admin/smtp/test", {
        method: "POST",
        body: JSON.stringify({ to_email: testEmailTo.trim() || undefined }),
      });
      showToast(res.message || "Test email sent", "success");
    } catch (err: any) {
      showToast(err?.message || "Failed to send test email", "error");
    } finally {
      setIsSendingTestEmail(false);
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

          {/* Admin Layout: Vertical Left Sub-Sidebar + Content */}
          <div className="flex flex-col md:flex-row gap-4 items-start">
            <nav
              aria-label="Admin sections"
              className="w-full md:w-52 shrink-0 bg-white rounded-md border border-slate-200 shadow-xs p-2 flex flex-row md:flex-col gap-0.5 overflow-x-auto md:overflow-visible text-xs"
            >
              <button
                onClick={() => setActiveTab("organization")}
                className={`w-auto md:w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md font-medium transition whitespace-nowrap cursor-pointer ${
                  activeTab === "organization"
                    ? "bg-blue-50 text-blue-700 font-semibold"
                    : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                }`}
              >
                <span className="flex items-center gap-2">
                  <Building2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Branding & Security</span>
                </span>
              </button>
              <button
                onClick={() => setActiveTab("practices")}
                className={`w-auto md:w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md font-medium transition whitespace-nowrap cursor-pointer ${
                  activeTab === "practices"
                    ? "bg-blue-50 text-blue-700 font-semibold"
                    : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                }`}
              >
                <span className="flex items-center gap-2">
                  <Building2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Practices</span>
                </span>
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{practices.length}</span>
              </button>
              <button
                onClick={() => setActiveTab("teams")}
                className={`w-auto md:w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md font-medium transition whitespace-nowrap cursor-pointer ${
                  activeTab === "teams"
                    ? "bg-blue-50 text-blue-700 font-semibold"
                    : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                }`}
              >
                <span className="flex items-center gap-2">
                  <Users2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Teams</span>
                </span>
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{teams.length}</span>
              </button>
              <button
                onClick={() => setActiveTab("users")}
                className={`w-auto md:w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md font-medium transition whitespace-nowrap cursor-pointer ${
                  activeTab === "users"
                    ? "bg-blue-50 text-blue-700 font-semibold"
                    : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                }`}
              >
                <span className="flex items-center gap-2">
                  <UserCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>Users</span>
                </span>
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{users.length}</span>
              </button>
              <button
                onClick={() => setActiveTab("targets")}
                className={`w-auto md:w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md font-medium transition whitespace-nowrap cursor-pointer ${
                  activeTab === "targets"
                    ? "bg-blue-50 text-blue-700 font-semibold"
                    : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                }`}
              >
                <span className="flex items-center gap-2">
                  <Target className="w-3.5 h-3.5 shrink-0" />
                  <span>Targets</span>
                </span>
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{targets.length}</span>
              </button>
              <button
                onClick={() => setActiveTab("templates")}
                className={`w-auto md:w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md font-medium transition whitespace-nowrap cursor-pointer ${
                  activeTab === "templates"
                    ? "bg-blue-50 text-blue-700 font-semibold"
                    : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                }`}
              >
                <span className="flex items-center gap-2">
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                  <span>Note Templates</span>
                </span>
              </button>
              {canReadAudit && (
                <button
                  onClick={() => setActiveTab("audit")}
                  className={`w-auto md:w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md font-medium transition whitespace-nowrap cursor-pointer ${
                    activeTab === "audit"
                      ? "bg-blue-50 text-blue-700 font-semibold"
                      : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                    <span>Audit Logs</span>
                  </span>
                </button>
              )}
              {isAdmin && (
                <>
                  <div className="hidden md:block my-1.5 border-t border-slate-100" />
                  <button
                    onClick={() => setActiveTab("email")}
                    className={`w-auto md:w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md font-medium transition whitespace-nowrap cursor-pointer ${
                      activeTab === "email"
                        ? "bg-blue-50 text-blue-700 font-semibold"
                        : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Mail className="w-3.5 h-3.5 shrink-0" />
                      <span>Email</span>
                    </span>
                  </button>
                  <button
                    onClick={() => setActiveTab("backup")}
                    className={`w-auto md:w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md font-medium transition whitespace-nowrap cursor-pointer ${
                      activeTab === "backup"
                        ? "bg-blue-50 text-blue-700 font-semibold"
                        : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Database className="w-3.5 h-3.5 shrink-0" />
                      <span>Database Backup</span>
                    </span>
                  </button>
                </>
              )}
            </nav>

            <div className="flex-1 min-w-0 w-full space-y-4">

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

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Inactivity Auto-Lock (minutes)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={120}
                    value={orgFormTimeout}
                    onChange={(e) => setOrgFormTimeout(Number(e.target.value))}
                    className="w-32 px-3 py-2 border border-slate-300 rounded-md text-xs text-slate-900 font-mono focus:outline-none focus:ring-1 focus:ring-blue-600"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Shows a 60-second countdown warning before locking idle workstations (5–120 min, default 15).
                  </p>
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
            <div className="bg-white rounded-md border border-slate-200 shadow-xs overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 font-medium text-[11px] border-b border-slate-200">
                    <th className="py-2.5 px-3">Practice Name</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Practice Code</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Phone</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Timezone</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
                    {canManagePractices && <th className="py-2.5 px-3 text-right whitespace-nowrap">Actions</th>}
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
                        <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">{p.practice_code}</td>
                        <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">{p.phone || "—"}</td>
                        <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">{p.time_zone}</td>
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
            <div className="bg-white rounded-md border border-slate-200 shadow-xs overflow-x-auto">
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
            <div className="bg-white rounded-md border border-slate-200 shadow-xs overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 font-medium text-[11px] border-b border-slate-200">
                    <th className="py-2 px-2.5 whitespace-nowrap">Name</th>
                    <th className="py-2 px-2.5 whitespace-nowrap">Email</th>
                    <th className="py-2 px-2.5 whitespace-nowrap">Code</th>
                    <th className="py-2 px-2.5 whitespace-nowrap">Roles</th>
                    <th className="py-2 px-2.5 whitespace-nowrap">Last Login</th>
                    <th className="py-2 px-2.5 whitespace-nowrap">Status</th>
                    {canManageBrandingAndUsers && <th className="py-2 px-2.5 text-right whitespace-nowrap">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/70 align-middle">
                      <td className="py-2 px-2.5 font-semibold text-slate-900 whitespace-nowrap">{u.full_name}</td>
                      <td className="py-2 px-2.5 text-slate-600 font-mono text-[11px] max-w-[180px] truncate" title={u.email}>{u.email}</td>
                      <td className="py-2 px-2.5 font-mono text-slate-500 text-[11px] whitespace-nowrap">{u.employee_code || "—"}</td>
                      <td className="py-2 px-2.5 whitespace-nowrap">
                        {u.roles.map((r) => (
                          <span key={r.id} className="px-1.5 py-0.5 mr-1 rounded text-[10px] font-medium bg-blue-50 text-blue-700 border border-blue-200">
                            {r.name}
                          </span>
                        ))}
                      </td>
                      <td
                        className="py-2 px-2.5 text-slate-500 font-mono text-[11px] tabular-nums whitespace-nowrap"
                        title={u.last_login_at ? formatDisplayDateTime(u.last_login_at) : "Never logged in"}
                      >
                        {formatRelativeTime(u.last_login_at)}
                      </td>
                      <td className="py-2 px-2.5">
                        <div className="flex items-center gap-1 flex-wrap">
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium whitespace-nowrap ${
                            u.is_active ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : "bg-red-50 text-red-700 border border-red-200"
                          }`}>
                            {u.is_active ? "Active" : "Inactive"}
                          </span>
                          {u.is_verified === false && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">
                              Unverified
                            </span>
                          )}
                          {u.must_change_password && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-700 border border-slate-200 whitespace-nowrap">
                              Temp PW
                            </span>
                          )}
                        </div>
                      </td>
                      {canManageBrandingAndUsers && (
                        <td className="py-2 px-2.5 text-right">
                          <div className="inline-flex items-center justify-end flex-wrap gap-x-2.5 gap-y-1">
                            {isAdmin && (
                              <>
                                <button
                                  type="button"
                                  disabled={u.id === currentUser?.id}
                                  title={u.id === currentUser?.id ? "Cannot revoke your own active session" : "Revoke all active sessions"}
                                  onClick={() => handleRevokeSessions(u)}
                                  className="inline-flex items-center gap-1 text-[11px] text-amber-700 hover:underline font-medium whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed disabled:no-underline"
                                >
                                  <LogOut className="w-3 h-3" /> Revoke
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setResetTargetUser(u)}
                                  className="inline-flex items-center gap-1 text-[11px] text-blue-600 hover:underline font-medium whitespace-nowrap cursor-pointer"
                                >
                                  <KeyRound className="w-3 h-3" /> Reset PW
                                </button>
                              </>
                            )}
                            <button
                              type="button"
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
                              className="inline-flex items-center gap-1 text-[11px] text-slate-600 hover:text-slate-900 whitespace-nowrap cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" /> Edit
                            </button>
                            <button
                              type="button"
                              disabled={u.id === currentUser?.id}
                              title={u.id === currentUser?.id ? "Cannot deactivate your own account" : undefined}
                              onClick={() => handleToggleUser(u)}
                              className={`text-[11px] font-medium whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed disabled:no-underline ${u.is_active ? "text-red-600 hover:underline" : "text-emerald-700 hover:underline"}`}
                            >
                              {u.is_active ? "Deactivate" : "Activate"}
                            </button>
                          </div>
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
                        <td className="py-2.5 px-3 font-mono tabular-nums">{formatDisplayDate(tg.effective_from)}</td>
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
                      <th className="py-2 px-2.5 w-36">Title</th>
                      <th className="py-2 px-2.5 whitespace-nowrap">Scope</th>
                      <th className="py-2 px-2.5 whitespace-nowrap">Category</th>
                      <th className="py-2 px-2.5 min-w-[140px]">Content</th>
                      <th className="py-2 px-2.5 whitespace-nowrap">Status</th>
                      {isAdmin && <th className="py-2 px-2.5 text-right whitespace-nowrap w-28">Actions</th>}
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
                          <td className="py-2 px-2.5 font-semibold text-slate-900 break-words">{tpl.title}</td>
                          <td className="py-2 px-2.5 whitespace-nowrap">
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${
                              tpl.is_global
                                ? "bg-slate-100 text-slate-700 border-slate-200"
                                : "bg-blue-50 text-blue-700 border-blue-200"
                            }`}>
                              {tpl.is_global ? "Global" : (tpl.owner_name || "Personal")}
                            </span>
                          </td>
                          <td className="py-2 px-2.5 text-slate-600 whitespace-nowrap">{tpl.category}</td>
                          <td className="py-2 px-2.5 text-slate-600 whitespace-normal break-words max-w-[260px]">{tpl.content}</td>
                          <td className="py-2 px-2.5 whitespace-nowrap">
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${
                              tpl.is_active ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-100 text-slate-600 border-slate-200"
                            }`}>
                              {tpl.is_active ? "Active" : "Inactive"}
                            </span>
                          </td>
                          {isAdmin && (
                            <td className="py-2 px-2.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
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
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 text-[10px] break-words max-w-[280px]"
                                    >
                                      <span className="text-slate-500 font-medium shrink-0">{formatAuditKey(k)}:</span>
                                      <span className="font-medium break-words min-w-0">{formatAuditValue(k, v)}</span>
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

          {/* TAB: EMAIL (GMAIL / SMTP) */}
          {activeTab === "email" && isAdmin && (
            <div className="space-y-4 max-w-3xl">
              <form onSubmit={handleSaveSmtp} className="bg-white rounded-md border border-slate-200 shadow-xs p-5 space-y-4 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">Email (Gmail / SMTP)</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Configure Gmail SMTP for login OTP codes, password reset links, email verification, and alerts.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-md border border-slate-200 bg-slate-50 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={smtpForm.is_enabled}
                      onChange={(e) => setSmtpForm({ ...smtpForm, is_enabled: e.target.checked })}
                    />
                    <span className="font-medium text-slate-800">Enable Email</span>
                  </label>
                </div>

                <div className="p-2.5 rounded-md bg-blue-50 border border-blue-200 text-blue-900 text-[11px] flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <strong>Gmail tip:</strong> Use <span className="font-mono">smtp.gmail.com</span> port <span className="font-mono">587</span> (STARTTLS) and a 16-character <strong>Google App Password</strong> (not your regular Gmail password).
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setSmtpForm((prev) => ({
                        ...prev,
                        host: "smtp.gmail.com",
                        port: 587,
                        use_tls: true,
                        use_ssl: false,
                      }))
                    }
                    className="px-2 py-0.5 bg-white border border-blue-300 rounded text-blue-700 font-medium hover:bg-blue-100 shrink-0"
                  >
                    Apply Gmail Preset
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700 mb-1">SMTP Host</label>
                    <input
                      type="text"
                      required
                      value={smtpForm.host}
                      onChange={(e) => setSmtpForm({ ...smtpForm, host: e.target.value })}
                      placeholder="smtp.gmail.com"
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Port</label>
                    <input
                      type="number"
                      required
                      min={1}
                      max={65535}
                      value={smtpForm.port}
                      onChange={(e) => {
                        const p = Number(e.target.value) || 587;
                        setSmtpForm({ ...smtpForm, port: p, use_ssl: p === 465, use_tls: p !== 465 });
                      }}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono tabular-nums"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Gmail / SMTP Username</label>
                    <input
                      type="text"
                      value={smtpForm.username}
                      onChange={(e) => setSmtpForm({ ...smtpForm, username: e.target.value })}
                      placeholder="yourclinic@gmail.com"
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      App Password {smtpForm.has_password && <span className="text-emerald-700 font-normal">(saved)</span>}
                    </label>
                    <input
                      type="password"
                      value={smtpForm.password}
                      onChange={(e) => setSmtpForm({ ...smtpForm, password: e.target.value })}
                      placeholder={smtpForm.has_password ? "Leave blank to keep saved password" : "16-character App Password"}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">From Email</label>
                    <input
                      type="email"
                      value={smtpForm.from_email}
                      onChange={(e) => setSmtpForm({ ...smtpForm, from_email: e.target.value })}
                      placeholder="yourclinic@gmail.com"
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">From Name</label>
                    <input
                      type="text"
                      value={smtpForm.from_name}
                      onChange={(e) => setSmtpForm({ ...smtpForm, from_name: e.target.value })}
                      placeholder="Patient Services Hub"
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">App Base URL (for links)</label>
                    <input
                      type="url"
                      value={smtpForm.app_base_url}
                      onChange={(e) => setSmtpForm({ ...smtpForm, app_base_url: e.target.value })}
                      placeholder="https://hub.example.com"
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                    />
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200 space-y-2">
                  <div className="font-medium text-slate-700">Email Features</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="flex items-start gap-2 p-2.5 rounded-md border border-slate-200 bg-slate-50 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={smtpForm.enable_login_otp}
                        onChange={(e) => setSmtpForm({ ...smtpForm, enable_login_otp: e.target.checked })}
                        className="mt-0.5"
                      />
                      <div>
                        <div className="font-medium text-slate-900">Login OTP (6-digit code)</div>
                        <div className="text-[11px] text-slate-500">Require email verification code at every sign-in.</div>
                      </div>
                    </label>
                    <label className="flex items-start gap-2 p-2.5 rounded-md border border-slate-200 bg-slate-50 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={smtpForm.enable_password_reset_email}
                        onChange={(e) => setSmtpForm({ ...smtpForm, enable_password_reset_email: e.target.checked })}
                        className="mt-0.5"
                      />
                      <div>
                        <div className="font-medium text-slate-900">Password Reset Emails</div>
                        <div className="text-[11px] text-slate-500">Allow users to request 1-hour reset links by email.</div>
                      </div>
                    </label>
                    <label className="flex items-start gap-2 p-2.5 rounded-md border border-slate-200 bg-slate-50 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={smtpForm.enable_email_verification}
                        onChange={(e) => setSmtpForm({ ...smtpForm, enable_email_verification: e.target.checked })}
                        className="mt-0.5"
                      />
                      <div>
                        <div className="font-medium text-slate-900">Email Verification</div>
                        <div className="text-[11px] text-slate-500">Send verification links when adding new users.</div>
                      </div>
                    </label>
                    <label className="flex items-start gap-2 p-2.5 rounded-md border border-slate-200 bg-slate-50 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={smtpForm.enable_notifications}
                        onChange={(e) => setSmtpForm({ ...smtpForm, enable_notifications: e.target.checked })}
                        className="mt-0.5"
                      />
                      <div>
                        <div className="font-medium text-slate-900">Account Notifications</div>
                        <div className="text-[11px] text-slate-500">Welcome, password-changed, and reset alerts (no patient PHI).</div>
                      </div>
                    </label>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-3">
                  <span className="text-[11px] text-slate-500">
                    Test your credentials below after saving. Test email works even before enabling globally.
                  </span>
                  <button
                    type="submit"
                    disabled={isSavingSmtp}
                    className="shrink-0 px-4 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-md font-medium cursor-pointer"
                  >
                    {isSavingSmtp ? "Saving..." : "Save Email Settings"}
                  </button>
                </div>
              </form>

              <div className="bg-white rounded-md border border-slate-200 shadow-xs p-5 space-y-3 text-xs">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Send Test Email</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Verify your Gmail / SMTP connection using the saved settings above.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <input
                    type="email"
                    value={testEmailTo}
                    onChange={(e) => setTestEmailTo(e.target.value)}
                    placeholder="recipient@example.com"
                    className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded-md"
                  />
                  <button
                    type="button"
                    disabled={isSendingTestEmail || !smtpForm.has_password}
                    onClick={handleSendTestEmail}
                    className="shrink-0 flex items-center justify-center gap-1.5 px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-md font-medium cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{isSendingTestEmail ? "Sending..." : "Send Test Email"}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB: DATABASE BACKUP */}
          {activeTab === "backup" && isAdmin && (
            <div className="space-y-4 max-w-3xl">
              {/* Card 1: Status & Download */}
              <div className="bg-white rounded-md border border-slate-200 shadow-xs p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">Database Backup & Status</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Monitor database connectivity and download a full restorable snapshot.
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
                    <div className="text-[11px] font-medium text-slate-500">Last Backup</div>
                    {backupStatus?.last_backup_at ? (
                      <>
                        <div className="font-semibold text-slate-900 font-mono tabular-nums">
                          {formatDisplayDateTime(backupStatus.last_backup_at)}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono truncate" title={backupStatus.last_backup_filename || ""}>
                          {backupStatus.last_backup_filename} • {formatBytes(backupStatus.last_backup_size_bytes)}
                        </div>
                      </>
                    ) : backupStatus?.last_download_at ? (
                      <>
                        <div className="font-semibold text-slate-900 font-mono tabular-nums">
                          {formatDisplayDateTime(backupStatus.last_download_at)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Last downloaded
                          {backupStatus.last_restore_at && ` • Restored ${formatDisplayDateTime(backupStatus.last_restore_at)}`}
                        </div>
                      </>
                    ) : (
                      <div className="text-slate-500">No backup recorded yet</div>
                    )}
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <span className="text-[11px] text-slate-500">
                    Downloads a full snapshot (.json.enc) including users, roles, practices, patients, interactions, and audit logs.
                  </span>
                  <button
                    type="button"
                    disabled={isDownloadingBackup}
                    onClick={handleDownloadBackup}
                    className="shrink-0 flex items-center justify-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-md text-xs font-medium shadow-xs transition cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{isDownloadingBackup ? "Preparing..." : "Download Backup"}</span>
                  </button>
                </div>
              </div>

              {/* Card 2: Restore from Backup */}
              <div className="bg-white rounded-md border border-slate-200 shadow-xs p-5 space-y-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Restore from Backup</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Upload a <span className="font-mono">.json.enc</span> or decrypted <span className="font-mono">.json</span> backup file, preview its contents, and restore.
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                  <input
                    ref={restoreFileRef}
                    type="file"
                    accept=".enc,.json"
                    onChange={handleRestoreFileChange}
                    className="flex-1 text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 file:text-xs file:font-medium file:bg-slate-50 file:text-slate-700 hover:file:bg-slate-100"
                  />
                  <button
                    type="button"
                    disabled={!restoreFile || isPreviewingRestore}
                    onClick={handlePreviewRestore}
                    className="shrink-0 flex items-center justify-center gap-1.5 px-3.5 py-1.5 border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-800 rounded-md text-xs font-medium transition cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{isPreviewingRestore ? "Validating..." : "Validate & Preview"}</span>
                  </button>
                </div>

                {restoreResult && (
                  <div className="p-3 rounded-md border border-emerald-200 bg-emerald-50 text-xs text-emerald-800 flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                    <div>
                      <div className="font-semibold">Restore completed ({restoreResult.mode} mode)</div>
                      <div className="font-mono text-[11px] mt-0.5 tabular-nums">
                        {restoreResult.inserted} added • {restoreResult.updated} updated • {restoreResult.skipped} skipped
                      </div>
                    </div>
                  </div>
                )}

                {restorePreview && (
                  <div className="p-4 rounded-md border border-slate-200 bg-slate-50 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-slate-900">Backup Validated</span>
                        <span className="text-slate-500 ml-2 font-mono text-[11px] tabular-nums">
                          {restorePreview.exported_at_utc ? formatDisplayDateTime(restorePreview.exported_at_utc) : "Unknown date"}
                          {restorePreview.database_type && ` • ${restorePreview.database_type.toUpperCase()}`}
                        </span>
                      </div>
                      <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 font-mono font-semibold text-[10px] tabular-nums">
                        {restorePreview.total_rows} total rows
                      </span>
                    </div>

                    {restorePreview.table_errors.length > 0 && (
                      <div className="p-2 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[11px]">
                        Warning: This backup recorded read errors on {restorePreview.table_errors.map((e) => e.table).join(", ")}.
                      </div>
                    )}

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-44 overflow-y-auto pr-1">
                      {restorePreview.table_counts.map((tc) => (
                        <div
                          key={tc.table}
                          className="flex items-center justify-between px-2 py-1 rounded bg-white border border-slate-200 text-[11px]"
                        >
                          <span className="font-mono text-slate-600 truncate mr-2">{tc.table}</span>
                          <span className="font-mono font-semibold text-slate-900 tabular-nums">{tc.rows}</span>
                        </div>
                      ))}
                    </div>

                    <div className="pt-2 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className={`flex items-start gap-2 p-2.5 rounded-md border cursor-pointer ${restoreMode === "merge" ? "bg-white border-blue-500 ring-1 ring-blue-500" : "bg-white border-slate-200"}`}>
                        <input
                          type="radio"
                          name="restoreMode"
                          checked={restoreMode === "merge"}
                          onChange={() => setRestoreMode("merge")}
                          className="mt-0.5"
                        />
                        <div>
                          <div className="font-medium text-slate-900">Merge (Recommended)</div>
                          <div className="text-[11px] text-slate-500">Adds missing records only. Existing data is untouched.</div>
                        </div>
                      </label>
                      <label className={`flex items-start gap-2 p-2.5 rounded-md border cursor-pointer ${restoreMode === "overwrite" ? "bg-white border-amber-500 ring-1 ring-amber-500" : "bg-white border-slate-200"}`}>
                        <input
                          type="radio"
                          name="restoreMode"
                          checked={restoreMode === "overwrite"}
                          onChange={() => setRestoreMode("overwrite")}
                          className="mt-0.5"
                        />
                        <div>
                          <div className="font-medium text-slate-900">Overwrite matching</div>
                          <div className="text-[11px] text-slate-500">Updates records matching backup IDs. Audit logs stay append-only.</div>
                        </div>
                      </label>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
                      <input
                        type="text"
                        value={restoreConfirmText}
                        onChange={(e) => setRestoreConfirmText(e.target.value)}
                        placeholder='Type RESTORE to confirm'
                        className="flex-1 px-2.5 py-1.5 bg-white border border-slate-300 rounded-md text-xs font-mono uppercase focus:outline-none focus:ring-1 focus:ring-blue-600"
                      />
                      <button
                        type="button"
                        disabled={isRestoring || restoreConfirmText.trim().toUpperCase() !== "RESTORE"}
                        onClick={handleExecuteRestore}
                        className="shrink-0 px-4 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-md text-xs font-medium transition cursor-pointer"
                      >
                        {isRestoring ? "Restoring..." : "Restore Backup"}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Card 3: App Configuration Settings Export */}
              <div className="bg-white rounded-md border border-slate-200 shadow-xs p-5 space-y-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Configuration Settings</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Save your app configuration and recovery environment file so you can restore the app on a new server.
                  </p>
                </div>

                <div className="pt-2 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-[11px] text-slate-500">
                    <span className="font-medium text-slate-700">Config JSON:</span> non-secret runtime settings, timezone, CORS, branding, practices, teams, and note templates.
                  </div>
                  <button
                    type="button"
                    disabled={isExportingConfig}
                    onClick={handleExportConfig}
                    className="shrink-0 flex items-center justify-center gap-1.5 px-3 py-1.5 border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-800 rounded-md text-xs font-medium transition cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{isExportingConfig ? "Exporting..." : "Download Config (.json)"}</span>
                  </button>
                </div>

                <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-[11px] text-slate-500">
                    <span className="font-medium text-slate-700">Recovery .env:</span> includes the required environment keys to decrypt backups on a fresh install. Password verification required.
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setRecoveryPassword("");
                      setRecoveryError(null);
                      setShowRecoveryModal(true);
                    }}
                    className="shrink-0 flex items-center justify-center gap-1.5 px-3 py-1.5 border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 rounded-md text-xs font-medium transition cursor-pointer"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Download Recovery .env</span>
                  </button>
                </div>
              </div>
            </div>
          )}
            </div>
          </div>
        </div>

        {/* MODAL: CONFIRM PASSWORD FOR RECOVERY .ENV */}
        {showRecoveryModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
            <form
              onSubmit={handleDownloadRecoveryEnv}
              className="w-full max-w-sm bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden"
            >
              <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white">
                <h3 className="font-semibold text-xs">Confirm Password</h3>
                <button
                  type="button"
                  onClick={() => setShowRecoveryModal(false)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-4 space-y-3 text-xs">
                <p className="text-slate-600">
                  Store the downloaded <span className="font-mono">.env</span> file in a password manager or encrypted vault. It is required to restore backups onto a new server.
                </p>
                {recoveryError && (
                  <div className="p-2 rounded bg-red-50 border border-red-200 text-red-700 text-[11px]">
                    {recoveryError}
                  </div>
                )}
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Your current password</label>
                  <input
                    type="password"
                    required
                    autoFocus
                    value={recoveryPassword}
                    onChange={(e) => setRecoveryPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-slate-900"
                  />
                </div>
              </div>
              <div className="p-3 bg-slate-50 border-t flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowRecoveryModal(false)}
                  className="px-3 py-1.5 border border-slate-300 rounded-md text-xs text-slate-700 hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isDownloadingRecovery || !recoveryPassword}
                  className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-md text-xs font-medium"
                >
                  {isDownloadingRecovery ? "Downloading..." : "Download Recovery .env"}
                </button>
              </div>
            </form>
          </div>
        )}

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
