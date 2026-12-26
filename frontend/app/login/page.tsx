"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/features/auth/AuthContext";
import { useOrganization } from "@/features/organization/OrganizationContext";
import { apiClient } from "@/lib/api";
import { Building2, AlertCircle, ArrowRight, CheckCircle2 } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const { login, isInstalled } = useAuth();
  const { organizationName, organizationSubtitle, logoUrl } = useOrganization();
  const [mode, setMode] = useState<"login" | "forgot">("login");

  // Login state
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Forgot password via backup code state
  const [backupCode, setBackupCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return;

    setError(null);
    setSuccessMsg(null);
    setIsSubmitting(true);
    try {
      const res = await login(email, password);
      if (res.mustChangePassword) {
        router.replace("/change-password");
      } else {
        router.push("/dashboard");
      }
    } catch (err: any) {
      setError(err?.message || "Invalid email or password. Please verify your credentials.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleBackupReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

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
      await apiClient.post("/auth/reset-password/backup-code", {
        email: email.trim().toLowerCase(),
        backup_code: backupCode.trim(),
        new_password: newPassword,
      });
      setSuccessMsg("Password reset. You can now sign in with your new password.");
      setBackupCode("");
      setNewPassword("");
      setConfirmPassword("");
      setPassword("");
      setMode("login");
    } catch (err: any) {
      setError(err?.message || "Invalid email or backup recovery code.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-screen flex flex-col justify-center items-center bg-slate-50 p-4 font-sans text-slate-900">
      <div className="w-full max-w-sm bg-white rounded-md shadow-sm border border-slate-200 overflow-hidden">
        {/* Header */}
        <div className="px-6 pt-6 pb-5 text-center border-b border-slate-100 bg-white">
          <div className="flex items-center justify-center mb-3">
            {logoUrl ? (
              <img
                src={logoUrl}
                alt={organizationName}
                className="w-10 h-10 object-contain rounded-md border border-slate-200 p-0.5"
              />
            ) : (
              <div className="w-10 h-10 rounded-md bg-slate-900 text-white flex items-center justify-center shadow-sm">
                <Building2 className="w-5 h-5" />
              </div>
            )}
          </div>
          <h1 className="text-base font-semibold text-slate-900 tracking-tight">
            {organizationName || "Patient Services Hub"}
          </h1>
          {organizationSubtitle && (
            <p className="text-xs text-slate-500 mt-0.5 font-normal">{organizationSubtitle}</p>
          )}
        </div>

        {mode === "login" ? (
          <form onSubmit={handleSubmit} className="p-6 space-y-4">
            {successMsg && (
              <div className="flex items-start gap-2 p-3 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                <span>{successMsg}</span>
              </div>
            )}

            {error && (
              <div className="flex items-start gap-2 p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Work email</label>
              <input
                type="email"
                required
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@organization.com"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-900 focus:border-slate-900 transition"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-slate-700">Password</label>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setSuccessMsg(null);
                    setMode("forgot");
                  }}
                  className="text-[11px] text-blue-600 hover:underline font-medium"
                >
                  Forgot password?
                </button>
              </div>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-900 focus:border-slate-900 transition"
              />
            </div>

            <div className="pt-1">
              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full flex items-center justify-center gap-2 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium rounded-md shadow-sm transition cursor-pointer"
              >
                <span>{isSubmitting ? "Signing in..." : "Sign in"}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {isInstalled === false && (
              <div className="pt-3 text-center border-t border-slate-100">
                <a href="/setup" className="text-xs text-blue-600 hover:underline font-medium">
                  First-time setup
                </a>
              </div>
            )}
          </form>
        ) : (
          <form onSubmit={handleBackupReset} className="p-6 space-y-3.5 text-xs">
            <div className="text-slate-600">
              Use one of your single-use backup recovery codes to set a new password.
            </div>

            {error && (
              <div className="flex items-start gap-2 p-2.5 text-red-700 bg-red-50 border border-red-200 rounded-md">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label className="block font-medium text-slate-700 mb-1">Username / Email</label>
              <input
                type="email"
                required
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@organization.com"
                className="w-full px-3 py-2 border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Backup Recovery Code</label>
              <input
                type="text"
                required
                value={backupCode}
                onChange={(e) => setBackupCode(e.target.value.toUpperCase())}
                placeholder="XXXX-XXXX"
                className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono uppercase focus:outline-none focus:ring-1 focus:ring-slate-900"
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
                className="w-full px-3 py-2 border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Confirm New Password</label>
              <input
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-medium rounded-md transition"
            >
              {isSubmitting ? "Resetting..." : "Reset Password"}
            </button>

            <div className="pt-2 text-center border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setMode("login");
                }}
                className="text-blue-600 hover:underline font-medium"
              >
                Back to sign in
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
