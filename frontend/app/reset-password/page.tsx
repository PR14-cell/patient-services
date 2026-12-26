"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { apiClient } from "@/lib/api";
import { KeyRound, AlertCircle, CheckCircle2 } from "lucide-react";

function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const token = searchParams.get("token") || "";

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!token) {
      setError("Reset token is missing from the link.");
      return;
    }
    if (newPassword.length < 12) {
      setError("New password must be at least 12 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setIsSubmitting(true);
    try {
      await apiClient.post("/auth/reset-password/token", {
        token,
        new_password: newPassword,
      });
      setSuccess(true);
      setTimeout(() => router.replace("/login"), 2000);
    } catch (err: any) {
      setError(err?.message || "Reset link is invalid or expired.");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (success) {
    return (
      <div className="p-6 text-center space-y-3 text-xs">
        <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
        <h2 className="text-sm font-semibold text-slate-900">Password Updated</h2>
        <p className="text-slate-500">Redirecting to sign in...</p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="p-6 space-y-3.5 text-xs">
      {!token && (
        <div className="flex items-start gap-2 p-2.5 text-red-700 bg-red-50 border border-red-200 rounded-md">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>Invalid reset link. Request a new link from an administrator.</span>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 p-2.5 text-red-700 bg-red-50 border border-red-200 rounded-md">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <div>
        <label className="block font-medium text-slate-700 mb-1">New Password</label>
        <input
          type="password"
          required
          autoFocus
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
        disabled={isSubmitting || !token}
        className="w-full px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-medium rounded-md transition"
      >
        {isSubmitting ? "Resetting..." : "Reset Password"}
      </button>

      <div className="pt-2 text-center border-t border-slate-100">
        <Link href="/login" className="text-blue-600 hover:underline font-medium">
          Back to sign in
        </Link>
      </div>
    </form>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="min-h-screen w-screen flex flex-col justify-center items-center bg-slate-50 p-4 font-sans text-slate-900">
      <div className="w-full max-w-sm bg-white rounded-md shadow-sm border border-slate-200 overflow-hidden">
        <div className="px-6 pt-6 pb-4 text-center border-b border-slate-100">
          <div className="w-10 h-10 rounded-md bg-slate-900 text-white flex items-center justify-center mx-auto mb-3 shadow-sm">
            <KeyRound className="w-5 h-5" />
          </div>
          <h1 className="text-base font-semibold text-slate-900 tracking-tight">
            Reset Password
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Enter a new password for your account.
          </p>
        </div>
        <Suspense fallback={<div className="p-6 text-center text-xs text-slate-400">Loading...</div>}>
          <ResetPasswordForm />
        </Suspense>
      </div>
    </div>
  );
}
