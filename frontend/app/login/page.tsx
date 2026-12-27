"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/features/auth/AuthContext";
import { useOrganization } from "@/features/organization/OrganizationContext";
import { apiClient } from "@/lib/api";
import { Building2, AlertCircle, ArrowRight, CheckCircle2, Mail } from "lucide-react";

interface EmailFeatures {
  email_enabled: boolean;
  login_otp_enabled: boolean;
  password_reset_email_enabled: boolean;
}

export default function LoginPage() {
  const router = useRouter();
  const { login, verifyLoginOtp, isInstalled } = useAuth();
  const { organizationName, organizationSubtitle, logoUrl } = useOrganization();
  const [mode, setMode] = useState<"login" | "otp" | "forgot">("login");
  const [forgotMethod, setForgotMethod] = useState<"email" | "backup">("backup");
  const [emailFeatures, setEmailFeatures] = useState<EmailFeatures>({
    email_enabled: false,
    login_otp_enabled: false,
    password_reset_email_enabled: false,
  });

  // Login state
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Forgot password via backup code state
  const [backupCode, setBackupCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  useEffect(() => {
    apiClient
      .get<EmailFeatures>("/auth/email-features")
      .then((res) => {
        setEmailFeatures(res);
        if (res.password_reset_email_enabled) {
          setForgotMethod("email");
        }
      })
      .catch(() => {
        // Default to non-email auth when unreachable
      });
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return;

    setError(null);
    setSuccessMsg(null);
    setIsSubmitting(true);
    try {
      const res = await login(email, password);
      if (res.requiresOtp) {
        setOtpCode("");
        setSuccessMsg(res.message || "Verification code sent to your email.");
        setMode("otp");
      } else if (res.mustChangePassword) {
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

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (otpCode.trim().length !== 6) {
      setError("Enter the 6-digit verification code from your email.");
      return;
    }
    setError(null);
    setSuccessMsg(null);
    setIsSubmitting(true);
    try {
      const res = await verifyLoginOtp(email, otpCode.trim());
      if (res.mustChangePassword) {
        router.replace("/change-password");
      } else {
        router.push("/dashboard");
      }
    } catch (err: any) {
      setError(err?.message || "Incorrect or expired verification code.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    setError(null);
    setSuccessMsg(null);
    setIsSubmitting(true);
    try {
      const res = await apiClient<{ message: string }>("/auth/otp/resend", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      setSuccessMsg(res.message || "A new verification code has been sent.");
    } catch (err: any) {
      setError(err?.message || "Could not resend verification code.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleForgotEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setError(null);
    setSuccessMsg(null);
    setIsSubmitting(true);
    try {
      const res = await apiClient<{ message: string }>("/auth/forgot-password", {
        method: "POST",
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });
      setSuccessMsg(res.message || "If an account exists for that email, a reset link has been sent.");
    } catch (err: any) {
      setError(err?.message || "Could not send password reset email.");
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

        {mode === "login" && (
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
        )}

        {mode === "otp" && (
          <form onSubmit={handleVerifyOtp} className="p-6 space-y-4 text-xs">
            <div className="flex items-center gap-2 text-slate-700">
              <Mail className="w-4 h-4 text-blue-600 shrink-0" />
              <span>Enter the 6-digit code sent to <span className="font-semibold">{email}</span>.</span>
            </div>

            {successMsg && (
              <div className="flex items-start gap-2 p-2.5 text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                <span>{successMsg}</span>
              </div>
            )}

            {error && (
              <div className="flex items-start gap-2 p-2.5 text-red-700 bg-red-50 border border-red-200 rounded-md">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label className="block font-medium text-slate-700 mb-1">Verification Code</label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                autoFocus
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="123456"
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-center font-mono text-base tracking-[0.4em] focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting || otpCode.length !== 6}
              className="w-full px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-medium rounded-md transition cursor-pointer"
            >
              {isSubmitting ? "Verifying..." : "Verify & Sign in"}
            </button>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleResendOtp}
                className="text-blue-600 hover:underline font-medium"
              >
                Resend code
              </button>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setSuccessMsg(null);
                  setOtpCode("");
                  setMode("login");
                }}
                className="text-slate-500 hover:text-slate-800 font-medium"
              >
                Back to sign in
              </button>
            </div>
          </form>
        )}

        {mode === "forgot" && (
          <div className="p-6 space-y-3.5 text-xs">
            {emailFeatures.password_reset_email_enabled && (
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-md text-[11px] font-medium">
                <button
                  type="button"
                  onClick={() => { setError(null); setSuccessMsg(null); setForgotMethod("email"); }}
                  className={`py-1 rounded transition ${forgotMethod === "email" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"}`}
                >
                  Email Reset Link
                </button>
                <button
                  type="button"
                  onClick={() => { setError(null); setSuccessMsg(null); setForgotMethod("backup"); }}
                  className={`py-1 rounded transition ${forgotMethod === "backup" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"}`}
                >
                  Backup Code
                </button>
              </div>
            )}

            {successMsg && (
              <div className="flex items-start gap-2 p-2.5 text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                <span>{successMsg}</span>
              </div>
            )}

            {error && (
              <div className="flex items-start gap-2 p-2.5 text-red-700 bg-red-50 border border-red-200 rounded-md">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {forgotMethod === "email" && emailFeatures.password_reset_email_enabled ? (
              <form onSubmit={handleForgotEmail} className="space-y-3.5">
                <div className="text-slate-600">
                  Enter your work email and we will send you a one-time password reset link.
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Work email</label>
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
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-medium rounded-md transition"
                >
                  {isSubmitting ? "Sending..." : "Send Reset Link"}
                </button>
              </form>
            ) : (
              <form onSubmit={handleBackupReset} className="space-y-3.5">
                <div className="text-slate-600">
                  Use one of your single-use backup recovery codes to set a new password.
                </div>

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
              </form>
            )}

            <div className="pt-2 text-center border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setSuccessMsg(null);
                  setMode("login");
                }}
                className="text-blue-600 hover:underline font-medium"
              >
                Back to sign in
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
