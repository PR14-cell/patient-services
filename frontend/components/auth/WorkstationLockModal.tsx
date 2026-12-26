"use client";

import React, { useState } from "react";
import { useAuth } from "@/features/auth/AuthContext";
import { Lock, AlertCircle, LogOut } from "lucide-react";

export function WorkstationLockModal() {
  const { user, lockedUserHint, isLocked, unlockWorkstation, logout } = useAuth();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!isLocked) return null;

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) return;

    setError(null);
    setIsSubmitting(true);
    try {
      await unlockWorkstation(password);
      setPassword("");
    } catch (err: any) {
      setError(err?.message || "Incorrect password. Workstation remains locked.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4">
      <div className="w-full max-w-sm bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden">
        <div className="bg-slate-900 px-5 py-5 text-center text-white border-b border-slate-800">
          <div className="w-10 h-10 bg-slate-800 rounded-md flex items-center justify-center mx-auto mb-2.5 border border-slate-700">
            <Lock className="w-5 h-5 text-amber-400" />
          </div>
          <h2 className="text-sm font-semibold tracking-tight">Screen locked</h2>
          <p className="text-xs text-slate-400 mt-1">
            Locked due to inactivity. Enter your password to continue.
          </p>
        </div>

        <form onSubmit={handleUnlock} className="p-5 space-y-3.5">
          <div className="bg-slate-50 px-3 py-2 rounded-md border border-slate-200 flex items-center justify-between text-xs text-slate-600">
            <span>Signed in as:</span>
            <span className="font-semibold text-slate-900 truncate ml-2">
              {user?.full_name || user?.email || lockedUserHint?.full_name || lockedUserHint?.email || "Active session"}
            </span>
          </div>

          {error && (
            <div className="flex items-start gap-2 p-2.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Enter password to unlock
            </label>
            <input
              type="password"
              required
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900 focus:border-slate-900"
            />
          </div>

          <div className="pt-1 flex items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={logout}
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-red-600 transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign out</span>
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !password}
              className="flex-1 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium rounded-md shadow-xs transition"
            >
              {isSubmitting ? "Unlocking..." : "Unlock workstation"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
