"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { Sidebar } from "./Sidebar";
import { Header } from "./Header";
import { ChangePasswordModal } from "@/components/auth/ChangePasswordModal";
import { InteractionModal } from "@/components/interactions/InteractionModal";
import { ShortcutsModal } from "@/components/ui/ShortcutsModal";
import { UserDefaultsModal } from "@/components/ui/UserDefaultsModal";
import { GlobalSearchSpotlight } from "@/components/ui/GlobalSearchSpotlight";
import { PatientChartModal } from "@/components/patients/PatientChartModal";
import { useAuth } from "@/features/auth/AuthContext";
import { useOrganization } from "@/features/organization/OrganizationContext";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import {
  InteractionModalContext,
  OpenInteractionModalOptions,
} from "@/components/interactions/InteractionModalContext";
import { apiClient } from "@/lib/api";
import { showToast, ToastEventDetail, ToastType } from "@/lib/toast";
import { CheckCircle2, AlertCircle, Info, Mail, Undo2, Lock } from "lucide-react";

interface AppShellProps {
  children: React.ReactNode;
}

interface ActiveToast {
  message: string;
  type: ToastType;
  actionLabel?: string;
  onAction?: () => void;
}

export function AppShell({ children }: AppShellProps) {
  const { user, hasRole, isLocked, lockWorkstation } = useAuth();
  const { inactivityTimeoutMinutes } = useOrganization();
  const isAdmin = hasRole("admin");
  const [lockWarningSeconds, setLockWarningSeconds] = useState<number | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const [modalOpen, setModalOpen] = useState(false);
  const [modalOpts, setModalOpts] = useState<OpenInteractionModalOptions>({});
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [defaultsModalOpen, setDefaultsModalOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [spotlightOpen, setSpotlightOpen] = useState(false);
  const [spotlightChartPatientId, setSpotlightChartPatientId] = useState<string | null>(null);
  const [toast, setToast] = useState<ActiveToast | null>(null);
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [isSendingVerifyEmail, setIsSendingVerifyEmail] = useState(false);
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!user || user.is_verified !== false) {
      setEmailEnabled(false);
      return;
    }
    apiClient
      .get<{ email_enabled?: boolean }>("/auth/email-features")
      .then((res) => setEmailEnabled(!!res?.email_enabled))
      .catch(() => setEmailEnabled(false));
  }, [user]);

  const handleSendVerificationEmail = async () => {
    setIsSendingVerifyEmail(true);
    try {
      const res = await apiClient<{ message?: string }>("/auth/verify-email/resend", {
        method: "POST",
      });
      showToast(res?.message || "Verification email sent", "success");
    } catch (err: any) {
      showToast(err?.message || "Failed to send verification email", "error");
    } finally {
      setIsSendingVerifyEmail(false);
    }
  };

  // Configurable inactivity auto-lock: sleeps via single timeout until 60s warning window (zero idle polling)
  useEffect(() => {
    if (!user || isLocked) {
      setLockWarningSeconds(null);
      return;
    }
    const timeoutMs = Math.max(5, inactivityTimeoutMinutes || 15) * 60 * 1000;
    const warningMs = 60 * 1000;
    let warnTimer: ReturnType<typeof setTimeout> | null = null;
    let countdownInterval: ReturnType<typeof setInterval> | null = null;
    let lockTriggered = false;

    const clearTimers = () => {
      if (warnTimer) {
        clearTimeout(warnTimer);
        warnTimer = null;
      }
      if (countdownInterval) {
        clearInterval(countdownInterval);
        countdownInterval = null;
      }
    };

    const scheduleWatch = () => {
      clearTimers();
      if (lockTriggered) return;
      const idleMs = Date.now() - lastActivityRef.current;
      const remainingMs = timeoutMs - idleMs;
      if (remainingMs <= 0) {
        lockTriggered = true;
        setLockWarningSeconds(null);
        lockWorkstation();
        return;
      }
      if (remainingMs <= warningMs) {
        setLockWarningSeconds(Math.ceil(remainingMs / 1000));
        countdownInterval = setInterval(() => {
          const left = timeoutMs - (Date.now() - lastActivityRef.current);
          if (left <= 0) {
            clearTimers();
            lockTriggered = true;
            setLockWarningSeconds(null);
            lockWorkstation();
          } else {
            setLockWarningSeconds(Math.ceil(left / 1000));
          }
        }, 1000);
        return;
      }
      setLockWarningSeconds((prev) => (prev !== null ? null : prev));
      warnTimer = setTimeout(scheduleWatch, remainingMs - warningMs);
    };

    let lastThrottle = Date.now();
    const recordActivity = () => {
      const now = Date.now();
      lastActivityRef.current = now;
      if (countdownInterval !== null || now - lastThrottle > 5000) {
        lastThrottle = now;
        scheduleWatch();
      }
    };

    lastActivityRef.current = Date.now();
    scheduleWatch();

    const events = ["mousedown", "keydown", "scroll", "touchstart"];
    events.forEach((ev) => window.addEventListener(ev, recordActivity, { passive: true }));

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, recordActivity));
      clearTimers();
    };
  }, [user, isLocked, inactivityTimeoutMinutes, lockWorkstation]);

  const openInteractionModal = useCallback((opts: OpenInteractionModalOptions = {}) => {
    setModalOpts(opts);
    setModalOpen(true);
  }, []);

  const closeInteractionModal = useCallback(() => {
    setModalOpen(false);
    setModalOpts({});
  }, []);

  const closeAllOverlays = useCallback(() => {
    setModalOpen(false);
    setModalOpts({});
    setPasswordModalOpen(false);
    setDefaultsModalOpen(false);
    setShortcutsOpen(false);
    setSpotlightOpen(false);
    setSpotlightChartPatientId(null);
  }, []);

  useKeyboardShortcuts({
    isAdmin,
    onOpenInteractionModal: () => openInteractionModal(),
    onOpenSpotlight: () => setSpotlightOpen(true),
    onToggleCheatSheet: () => setShortcutsOpen((prev) => !prev),
    onEscape: closeAllOverlays,
  });

  useEffect(() => {
    const triggerToast = (detail: ToastEventDetail) => {
      setToast({
        message: detail.message,
        type: detail.type || "info",
        actionLabel: detail.actionLabel,
        onAction: detail.onAction,
      });
      if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
      const duration = detail.durationMs ?? (detail.type === "error" ? 4500 : 3000);
      toastTimeoutRef.current = setTimeout(() => {
        setToast(null);
      }, duration);
    };

    const handleInteractionLogged = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      const patientName = detail?.patient_name;
      triggerToast({
        message: patientName ? `Saved for ${patientName}` : "Interaction saved",
        type: "success",
      });
    };

    const handleAppToast = (e: Event) => {
      const detail = (e as CustomEvent<ToastEventDetail>)?.detail;
      if (detail?.message) {
        triggerToast(detail);
      }
    };

    const handleOpenChartEvent = (e: Event) => {
      const pid = (e as CustomEvent<{ patientId?: string }>)?.detail?.patientId;
      if (pid) {
        setModalOpen(false);
        setModalOpts({});
        setSpotlightChartPatientId(pid);
      }
    };

    window.addEventListener("interaction_logged", handleInteractionLogged);
    window.addEventListener("app_toast", handleAppToast);
    window.addEventListener("open_patient_chart", handleOpenChartEvent);
    return () => {
      window.removeEventListener("interaction_logged", handleInteractionLogged);
      window.removeEventListener("app_toast", handleAppToast);
      window.removeEventListener("open_patient_chart", handleOpenChartEvent);
      if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    };
  }, []);

  return (
    <InteractionModalContext.Provider value={{ openInteractionModal }}>
      <div className="flex h-screen w-screen overflow-hidden bg-slate-50 font-sans text-slate-900">
        <Sidebar
          onOpenInteractionModal={() => openInteractionModal()}
          onOpenAccountModal={() => setPasswordModalOpen(true)}
          onOpenDefaults={() => setDefaultsModalOpen(true)}
          onOpenShortcuts={() => setShortcutsOpen(true)}
        />

        <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
          <Header />

          {lockWarningSeconds !== null && (
            <div className="shrink-0 px-6 py-2 bg-red-600 text-white flex flex-wrap items-center justify-between gap-2 text-xs font-medium">
              <div className="flex items-center gap-2">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Workstation auto-locks in <strong className="font-mono tabular-nums">{lockWarningSeconds}s</strong> due to inactivity. Save any open notes or click to stay signed in.
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  lastActivityRef.current = Date.now();
                  setLockWarningSeconds(null);
                }}
                className="px-2.5 py-1 bg-white text-red-700 hover:bg-red-50 rounded text-[11px] font-semibold cursor-pointer shrink-0"
              >
                Stay signed in
              </button>
            </div>
          )}

          {user && user.is_verified === false && emailEnabled && (
            <div className="shrink-0 px-6 py-2 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
              <div className="flex items-center gap-2">
                <Mail className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>
                  Your email (<span className="font-mono font-medium">{user.email}</span>) is not verified yet. Verify it to enable email login codes and recovery links.
                </span>
              </div>
              <button
                type="button"
                disabled={isSendingVerifyEmail}
                onClick={handleSendVerificationEmail}
                className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white rounded text-[11px] font-medium cursor-pointer shrink-0"
              >
                {isSendingVerifyEmail ? "Sending..." : "Verify email"}
              </button>
            </div>
          )}

          <main className="flex-1 overflow-y-auto p-6">{children}</main>
        </div>

        <ChangePasswordModal
          isOpen={passwordModalOpen}
          onClose={() => setPasswordModalOpen(false)}
        />

        <UserDefaultsModal
          isOpen={defaultsModalOpen}
          onClose={() => setDefaultsModalOpen(false)}
        />

        <ShortcutsModal
          isOpen={shortcutsOpen}
          onClose={() => setShortcutsOpen(false)}
          isAdmin={isAdmin}
        />

        <GlobalSearchSpotlight
          isOpen={spotlightOpen}
          onClose={() => setSpotlightOpen(false)}
          onLogCall={(patientId) =>
            openInteractionModal({
              patientId,
              defaultCallSource: "Phone",
            })
          }
          onOpenChart={(patientId) => setSpotlightChartPatientId(patientId)}
        />

        <PatientChartModal
          patientId={spotlightChartPatientId}
          onClose={() => setSpotlightChartPatientId(null)}
        />

        <InteractionModal
          isOpen={modalOpen}
          onClose={closeInteractionModal}
          onSuccess={modalOpts.onSuccess}
          preselectedPatientId={modalOpts.patientId}
          preselectedFollowUpId={modalOpts.followUpId}
          preselectedAppointmentId={modalOpts.appointmentId}
          initialStep={modalOpts.initialStep}
          defaultCallSource={modalOpts.defaultCallSource}
          contextBanner={modalOpts.contextBanner}
          isCallback={modalOpts.isCallback}
          showCancelInsteadOfBack={modalOpts.showCancelInsteadOfBack}
          hasNext={modalOpts.hasNext}
          onSaveAndNext={
            modalOpts.onSaveAndNext
              ? () => {
                  const nextOpts = modalOpts.onSaveAndNext?.();
                  if (nextOpts) {
                    setModalOpts(nextOpts);
                  } else {
                    closeInteractionModal();
                  }
                }
              : undefined
          }
        />

        {toast && (
          <div
            role="status"
            aria-live="polite"
            className={`fixed bottom-5 right-5 z-[70] flex items-center gap-2.5 px-3.5 py-2.5 rounded-md shadow-lg border text-xs font-medium ${
              toast.type === "error"
                ? "bg-red-950 text-red-50 border-red-800"
                : toast.type === "info"
                ? "bg-slate-900 text-slate-50 border-slate-700"
                : "bg-slate-900 text-white border-slate-700"
            }`}
          >
            {toast.type === "error" ? (
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            ) : toast.type === "info" ? (
              <Info className="w-4 h-4 text-blue-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            )}
            <span>{toast.message}</span>
            {toast.actionLabel && toast.onAction && (
              <button
                type="button"
                onClick={() => {
                  const fn = toast.onAction;
                  if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
                  setToast(null);
                  fn?.();
                }}
                className="ml-1 px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-500 text-white font-semibold inline-flex items-center gap-1 cursor-pointer transition"
              >
                <Undo2 className="w-3 h-3" />
                <span>{toast.actionLabel}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </InteractionModalContext.Provider>
  );
}
