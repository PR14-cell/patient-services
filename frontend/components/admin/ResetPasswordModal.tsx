"use client";

import React, { useState } from "react";
import { apiClient } from "@/lib/api";
import { showToast } from "@/lib/toast";
import { KeyRound, X, AlertCircle, Copy, RefreshCw, Link2 } from "lucide-react";

interface ResetPasswordModalProps {
  targetUser: { id: string; full_name: string; email: string } | null;
  currentUserId?: string;
  onClose: () => void;
}

function generateStrongPassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%&*-_";
  const all = upper + lower + digits + symbols;
  const pick = (chars: string) => {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return chars[arr[0] % chars.length];
  };
  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  for (let i = 0; i < 12; i++) chars.push(pick(all));
  // Fisher-Yates shuffle with CSPRNG
  for (let i = chars.length - 1; i > 0; i--) {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    const j = arr[0] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

export function ResetPasswordModal({
  targetUser,
  currentUserId,
  onClose,
}: ResetPasswordModalProps) {
  const [mode, setMode] = useState<"temporary" | "link">("temporary");
  const [tempPassword, setTempPassword] = useState("");
  const [requireChange, setRequireChange] = useState(true);
  const [invalidateBackupCodes, setInvalidateBackupCodes] = useState(false);
  const [resetLink, setResetLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!targetUser) return null;

  const isSelf = currentUserId === targetUser.id;

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label} copied`, "success");
    } catch {
      showToast(`Failed to copy ${label.toLowerCase()}`, "error");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === "temporary" && tempPassword.length < 12) {
      setError("Temporary password must be at least 12 characters long.");
      return;
    }

    if (isSelf) {
      const ok = window.confirm(
        "You are resetting your own account password. All your active sessions (including this one) will be signed out. Continue?"
      );
      if (!ok) return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiClient.post<{
        mode: string;
        message: string;
        reset_token?: string | null;
      }>(`/users/${targetUser.id}/reset-password`, {
        mode,
        temporary_password: mode === "temporary" ? tempPassword : undefined,
        require_change_on_login: requireChange,
        invalidate_backup_codes: invalidateBackupCodes,
      });

      if (mode === "link" && res.reset_token) {
        const origin = typeof window !== "undefined" ? window.location.origin : "";
        setResetLink(`${origin}/reset-password?token=${encodeURIComponent(res.reset_token)}`);
        showToast("One-time reset link generated", "success");
      } else {
        showToast(`Password reset for ${targetUser.full_name}`, "success");
        onClose();
      }
    } catch (err: any) {
      setError(err?.message || "Failed to reset password.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
      <div className="w-full max-w-md bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden">
        <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-slate-300" />
            <h3 className="font-semibold text-xs">Reset Password — {targetUser.full_name}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3.5 text-xs">
          <div className="text-slate-500 font-mono text-[11px]">{targetUser.email}</div>

          {isSelf && (
            <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-md text-amber-900 text-[11px]">
              Warning: Resetting your own account will immediately invalidate your current session.
            </div>
          )}

          {error && (
            <div className="p-2.5 bg-red-50 border border-red-200 rounded-md text-red-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {!resetLink ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMode("temporary");
                    setError(null);
                  }}
                  className={`py-2 px-2 rounded-md border font-medium text-center transition ${
                    mode === "temporary"
                      ? "bg-slate-900 text-white border-slate-900"
                      : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                  }`}
                >
                  Set Temporary Password
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("link");
                    setError(null);
                  }}
                  className={`py-2 px-2 rounded-md border font-medium text-center transition inline-flex items-center justify-center gap-1 ${
                    mode === "link"
                      ? "bg-slate-900 text-white border-slate-900"
                      : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                  }`}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Generate Reset Link</span>
                </button>
              </div>

              {mode === "temporary" ? (
                <div className="space-y-1.5">
                  <label className="font-medium block text-slate-700">Temporary Password *</label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      required
                      value={tempPassword}
                      onChange={(e) => setTempPassword(e.target.value)}
                      placeholder="Min 12 chars"
                      className="flex-1 p-1.5 border border-slate-300 rounded-md font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setTempPassword(generateStrongPassword())}
                      title="Generate random password"
                      className="px-2.5 py-1.5 border border-slate-300 rounded-md hover:bg-slate-50 text-slate-700 inline-flex items-center gap-1 shrink-0"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Generate</span>
                    </button>
                    {tempPassword && (
                      <button
                        type="button"
                        onClick={() => handleCopy(tempPassword, "Password")}
                        title="Copy password"
                        className="p-1.5 border border-slate-300 rounded-md hover:bg-slate-50 text-slate-700 shrink-0"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-md text-[11px] text-slate-600">
                  Generates a single-use link valid for <strong>1 hour</strong> so the user can choose their own password.
                </div>
              )}

              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                  <input
                    type="checkbox"
                    checked={requireChange}
                    onChange={(e) => setRequireChange(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Require user to change password on next login</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                  <input
                    type="checkbox"
                    checked={invalidateBackupCodes}
                    onChange={(e) => setInvalidateBackupCodes(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Invalidate existing backup recovery codes</span>
                </label>
              </div>
            </>
          ) : (
            <div className="space-y-2.5">
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-md text-emerald-900 text-[11px]">
                One-time reset link generated (expires in 1 hour). Copy and share it securely with the user.
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  readOnly
                  value={resetLink}
                  className="flex-1 p-1.5 border border-slate-300 rounded-md font-mono text-[11px] bg-slate-50"
                />
                <button
                  type="button"
                  onClick={() => handleCopy(resetLink, "Reset link")}
                  className="px-3 py-1.5 bg-slate-900 text-white rounded-md font-medium inline-flex items-center gap-1 shrink-0"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </button>
              </div>
            </div>
          )}

          <div className="pt-2 border-t border-slate-200 flex justify-end gap-2">
            {resetLink ? (
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md font-medium"
              >
                Done
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 border border-slate-300 rounded-md text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-md font-medium"
                >
                  {isSubmitting
                    ? "Processing..."
                    : mode === "temporary"
                    ? "Reset Password"
                    : "Create Reset Link"}
                </button>
              </>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
