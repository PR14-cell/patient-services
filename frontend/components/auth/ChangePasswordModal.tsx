"use client";

import React, { useState, useEffect, useCallback } from "react";
import { apiClient } from "@/lib/api";
import { showToast } from "@/lib/toast";
import { KeyRound, ShieldCheck, X, AlertCircle, Copy, Download, RefreshCw } from "lucide-react";

interface ChangePasswordModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface BackupCodesStatus {
  remaining_count: number;
  total_count: number;
  last_generated_at?: string | null;
}

export function ChangePasswordModal({ isOpen, onClose }: ChangePasswordModalProps) {
  const [activeTab, setActiveTab] = useState<"password" | "recovery">("password");

  // Password change state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Recovery codes state
  const [codesStatus, setCodesStatus] = useState<BackupCodesStatus | null>(null);
  const [generatedCodes, setGeneratedCodes] = useState<string[] | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);

  const loadCodesStatus = useCallback(async () => {
    try {
      const data = await apiClient.get<BackupCodesStatus>("/auth/backup-codes/status");
      setCodesStatus(data);
    } catch {
      setCodesStatus(null);
    }
  }, []);

  useEffect(() => {
    if (isOpen && activeTab === "recovery") {
      loadCodesStatus();
    }
    if (!isOpen) {
      setGeneratedCodes(null);
      setError(null);
    }
  }, [isOpen, activeTab, loadCodesStatus]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 12) {
      setError("New password must be at least 12 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("New passwords do not match.");
      return;
    }
    setIsSubmitting(true);
    try {
      await apiClient.post("/auth/change-password", {
        current_password: currentPassword,
        new_password: newPassword,
      });
      showToast("Password updated", "success");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      onClose();
    } catch (err: any) {
      setError(err?.message || "Failed to update password.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGenerateCodes = async () => {
    if (codesStatus && codesStatus.remaining_count > 0) {
      const ok = window.confirm(
        "Regenerating backup codes will invalidate all previous unused codes. Continue?"
      );
      if (!ok) return;
    }
    setError(null);
    setIsGenerating(true);
    try {
      const res = await apiClient.post<{ codes: string[]; remaining_count: number }>(
        "/auth/backup-codes/generate"
      );
      setGeneratedCodes(res.codes || []);
      setCodesStatus({
        remaining_count: res.remaining_count,
        total_count: res.remaining_count,
        last_generated_at: new Date().toISOString(),
      });
      showToast("New backup recovery codes generated", "success");
    } catch (err: any) {
      setError(err?.message || "Failed to generate backup codes.");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCopyAll = async () => {
    if (!generatedCodes) return;
    try {
      await navigator.clipboard.writeText(generatedCodes.join("\n"));
      showToast("Recovery codes copied", "success");
    } catch {
      showToast("Failed to copy codes", "error");
    }
  };

  const handleDownloadTxt = () => {
    if (!generatedCodes) return;
    const content = [
      "Patient Services Operations Hub - Backup Recovery Codes",
      "Each code can only be used once to reset your password.",
      "",
      ...generatedCodes,
      "",
    ].join("\n");
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "backup-recovery-codes.txt";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
      <div className="w-full max-w-md bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden">
        <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white border-b border-slate-800">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-slate-300" />
            <h3 className="text-xs font-semibold">Account & Recovery</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-md hover:bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-slate-200 bg-slate-50 px-4 text-xs">
          <button
            type="button"
            onClick={() => {
              setError(null);
              setActiveTab("password");
            }}
            className={`px-3 py-2 font-medium border-b-2 transition ${
              activeTab === "password"
                ? "border-blue-600 text-blue-600"
                : "border-transparent text-slate-500 hover:text-slate-900"
            }`}
          >
            Password
          </button>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setActiveTab("recovery");
            }}
            className={`px-3 py-2 font-medium border-b-2 transition flex items-center gap-1.5 ${
              activeTab === "recovery"
                ? "border-blue-600 text-blue-600"
                : "border-transparent text-slate-500 hover:text-slate-900"
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Recovery Codes</span>
          </button>
        </div>

        {activeTab === "password" ? (
          <form onSubmit={handleSubmit} className="p-4 space-y-3 text-xs">
            {error && (
              <div className="p-2.5 bg-red-50 border border-red-200 rounded-md text-red-700 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label className="block font-medium text-slate-700 mb-1">Current Password</label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">New Password</label>
              <input
                type="password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min 12 chars, upper, lower, digit, symbol"
                className="w-full px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Confirm New Password</label>
              <input
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-600"
              />
            </div>

            <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 border border-slate-200 rounded-md text-slate-600 hover:bg-slate-50 font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-md font-medium"
              >
                {isSubmitting ? "Saving..." : "Update Password"}
              </button>
            </div>
          </form>
        ) : (
          <div className="p-4 space-y-3 text-xs">
            {error && (
              <div className="p-2.5 bg-red-50 border border-red-200 rounded-md text-red-700 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md flex items-center justify-between">
              <div>
                <div className="font-semibold text-slate-900">Unused Backup Codes</div>
                <div className="text-[11px] text-slate-500">
                  Use one on the login screen if you forget your password.
                </div>
              </div>
              <span className="px-2.5 py-1 rounded bg-white border border-slate-200 font-mono font-bold text-slate-900 tabular-nums">
                {codesStatus?.remaining_count ?? 0}
              </span>
            </div>

            {generatedCodes && (
              <div className="space-y-2.5">
                <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-md text-[11px] text-amber-900">
                  Save these codes now—they will only be shown once. Each code can be used once.
                </div>

                <div className="grid grid-cols-2 gap-1.5 p-3 bg-slate-900 text-slate-100 rounded-md font-mono text-xs text-center tracking-wider">
                  {generatedCodes.map((code) => (
                    <div key={code} className="py-1 px-2 bg-slate-800 rounded">
                      {code}
                    </div>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyAll}
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 border border-slate-300 hover:bg-slate-50 rounded-md font-medium text-slate-700"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy All</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadTxt}
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 border border-slate-300 hover:bg-slate-50 rounded-md font-medium text-slate-700"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download (.txt)</span>
                  </button>
                </div>
              </div>
            )}

            <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500">
                Regenerating invalidates unused codes.
              </span>
              <button
                type="button"
                onClick={handleGenerateCodes}
                disabled={isGenerating}
                className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-md font-medium"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isGenerating ? "animate-spin" : ""}`} />
                <span>
                  {codesStatus && codesStatus.remaining_count > 0 ? "Regenerate 8 Codes" : "Generate 8 Codes"}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
