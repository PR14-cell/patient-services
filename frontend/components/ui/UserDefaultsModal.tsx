"use client";

import React, { useEffect, useState } from "react";
import { apiClient } from "@/lib/api";
import { useAuth } from "@/features/auth/AuthContext";
import {
  DEFAULT_USER_PREFERENCES,
  UserPreferences,
  fetchUserPreferences,
  saveUserPreferences,
} from "@/lib/preferences";
import { showToast } from "@/lib/toast";
import { SlidersHorizontal, X, RotateCcw } from "lucide-react";

interface PracticeOption {
  id: string;
  name: string;
  practice_code: string;
}

interface UserDefaultsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function UserDefaultsModal({ isOpen, onClose }: UserDefaultsModalProps) {
  const { user, hasRole, hasPermission } = useAuth();
  const canUseTeamQueue =
    hasRole("admin") ||
    hasRole("management") ||
    hasRole("manager") ||
    hasRole("supervisor") ||
    hasPermission("followups:manage") ||
    hasPermission("production:read:team") ||
    hasPermission("production:read:all");

  const [form, setForm] = useState<UserPreferences>(DEFAULT_USER_PREFERENCES);
  const [practices, setPractices] = useState<PracticeOption[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setIsLoading(true);
    Promise.all([
      fetchUserPreferences(user?.id, true),
      apiClient.get<PracticeOption[]>("/practices").catch(() => []),
    ])
      .then(([prefs, pracList]) => {
        setForm(prefs);
        setPractices(pracList || []);
      })
      .catch((err: any) => {
        showToast(err?.message || "Failed to load saved defaults", "error");
      })
      .finally(() => setIsLoading(false));
  }, [isOpen, user?.id]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      await saveUserPreferences(form, user?.id, true);
      showToast("Personal defaults saved to your login", "success");
      onClose();
    } catch (err: any) {
      showToast(err?.message || "Failed to save defaults", "error");
    } finally {
      setIsSaving(false);
    }
  };

  const handleReset = async () => {
    setIsSaving(true);
    try {
      const reset = await saveUserPreferences(DEFAULT_USER_PREFERENCES, user?.id, true);
      setForm(reset);
      showToast("Personal defaults reset", "info");
    } catch (err: any) {
      showToast(err?.message || "Failed to reset defaults", "error");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="My Saved Defaults"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSave}
        className="w-full max-w-md bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden"
      >
        <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-blue-300" />
            <div>
              <h3 className="text-xs font-semibold">My Defaults</h3>
              <p className="text-[10px] text-slate-400">Saved per login across sessions &amp; devices</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3.5 text-xs">
          {isLoading ? (
            <div className="py-6 text-center text-slate-400">Loading your defaults...</div>
          ) : (
            <>
              {canUseTeamQueue && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Default Follow-ups Queue
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, default_queue_scope: "mine" })}
                      className={`py-1.5 rounded-md border font-medium transition cursor-pointer ${
                        form.default_queue_scope === "mine"
                          ? "bg-slate-900 text-white border-slate-900"
                          : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                      }`}
                    >
                      My Queue
                    </button>
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, default_queue_scope: "team" })}
                      className={`py-1.5 rounded-md border font-medium transition cursor-pointer ${
                        form.default_queue_scope === "team"
                          ? "bg-slate-900 text-white border-slate-900"
                          : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                      }`}
                    >
                      Team Queue
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Default Practice / Facility Filter
                </label>
                <select
                  value={form.default_practice_id || ""}
                  onChange={(e) =>
                    setForm({ ...form, default_practice_id: e.target.value || null })
                  }
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white text-slate-900"
                >
                  <option value="">All Practices / Facilities</option>
                  {practices.map((pr) => (
                    <option key={pr.id} value={pr.id}>
                      {pr.name} ({pr.practice_code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Default Call Outcome
                </label>
                <select
                  value={form.default_call_outcome}
                  onChange={(e) => setForm({ ...form, default_call_outcome: e.target.value })}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white text-slate-900"
                >
                  <option value="Voicemail">Voicemail</option>
                  <option value="Confirmed">Confirmed</option>
                  <option value="Cancellation">Cancellation</option>
                  <option value="Rescheduled">Rescheduled</option>
                  <option value="Appointment Booked">Appointment Booked</option>
                  <option value="Call Back">Call Back</option>
                  <option value="Others">Others</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Voicemail follow-up (bus. days)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={form.voicemail_followup_business_days}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        voicemail_followup_business_days: Math.max(
                          0,
                          Math.min(30, Number(e.target.value) || 0)
                        ),
                      })
                    }
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono text-slate-900"
                  />
                  <span className="text-[10px] text-slate-500">0 = leave blank</span>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Callback default (bus. days)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={form.callback_default_business_days}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        callback_default_business_days: Math.max(
                          0,
                          Math.min(30, Number(e.target.value) || 0)
                        ),
                      })
                    }
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono text-slate-900"
                  />
                  <span className="text-[10px] text-slate-500">0 = leave blank</span>
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                Business days automatically skip Saturdays &amp; Sundays. Changing queue view or practice filter on Follow-ups also updates your saved defaults automatically.
              </p>
            </>
          )}
        </div>

        <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={isLoading || isSaving}
            onClick={handleReset}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 disabled:opacity-50 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset defaults</span>
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 border border-slate-300 bg-white rounded-md text-xs text-slate-600 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isLoading || isSaving}
              className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-md text-xs font-medium cursor-pointer"
            >
              {isSaving ? "Saving..." : "Save Defaults"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
