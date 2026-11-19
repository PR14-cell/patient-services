"use client";

import React, { useState } from "react";
import { useAuth } from "@/features/auth/AuthContext";
import { Lock, AlertCircle, LogOut } from "lucide-react";

export function WorkstationLockModal() {
  const { user, isLocked, unlockWorkstation, logout } = useAuth();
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-md p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        <div className="bg-brand-navy-900 px-6 py-8 text-center text-white">
          <div className="w-16 h-16 bg-brand-navy-700/80 rounded-2xl flex items-center justify-center mx-auto mb-4 border border-brand-navy-500/30">
            <Lock className="w-8 h-8 text-amber-400" />
          </div>
          <h2 className="text-xl font-bold tracking-tight">Workstation Locked</h2>
          <p className="text-sm text-slate-300 mt-1">
            Session suspended due to inactivity to protect patient health information.
          </p>
        </div>

        <form onSubmit={handleUnlock} className="p-6 space-y-4">
          <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 flex items-center justify-between text-xs text-slate-600">
            <span>Signed in as:</span>
            <span className="font-semibold text-slate-900">{user?.full_name || user?.email}</span>
          </div>

          {error && (
            <div className="flex items-center gap-2 p-3 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Enter Password to Unlock
            </label>
            <input
              type="password"
              required
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-navy-500 focus:border-brand-navy-500"
            />
          </div>

          <div className="pt-2 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={logout}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-red-600 transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out Instead
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !password}
              className="flex-1 px-4 py-2.5 bg-brand-navy-900 hover:bg-brand-navy-800 disabled:opacity-50 text-white text-sm font-semibold rounded-lg shadow transition"
            >
              {isSubmitting ? "Unlocking..." : "Unlock Workstation"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
