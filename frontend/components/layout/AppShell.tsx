"use client";

import React, { useState, useEffect, useCallback } from "react";
import { Sidebar } from "./Sidebar";
import { Header } from "./Header";
import { ChangePasswordModal } from "@/components/auth/ChangePasswordModal";
import { InteractionModal } from "@/components/interactions/InteractionModal";
import { ShortcutsModal } from "@/components/ui/ShortcutsModal";
import { useAuth } from "@/features/auth/AuthContext";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import {
  InteractionModalContext,
  OpenInteractionModalOptions,
} from "@/components/interactions/InteractionModalContext";
import { apiClient } from "@/lib/api";
import { showToast, ToastType } from "@/lib/toast";
import { CheckCircle2, AlertCircle, Info, Mail } from "lucide-react";

interface AppShellProps {
  children: React.ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const { user, hasRole } = useAuth();
  const isAdmin = hasRole("admin");
  const [modalOpen, setModalOpen] = useState(false);
  const [modalOpts, setModalOpts] = useState<OpenInteractionModalOptions>({});
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null);
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [isSendingVerifyEmail, setIsSendingVerifyEmail] = useState(false);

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
    setShortcutsOpen(false);
  }, []);

  useKeyboardShortcuts({
    isAdmin,
    onOpenInteractionModal: () => openInteractionModal(),
    onToggleCheatSheet: () => setShortcutsOpen((prev) => !prev),
    onEscape: closeAllOverlays,
  });

  useEffect(() => {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const triggerToast = (message: string, type: ToastType = "success") => {
      setToast({ message, type });
      if (timeoutId) clearTimeout(timeoutId);
      timeoutId = setTimeout(
        () => {
          setToast(null);
        },
        type === "error" ? 4500 : 3000
      );
    };

    const handleInteractionLogged = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      const patientName = detail?.patient_name;
      triggerToast(patientName ? `Saved for ${patientName}` : "Interaction saved", "success");
    };

    const handleAppToast = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.message) {
        triggerToast(detail.message, detail.type || "info");
      }
    };

    window.addEventListener("interaction_logged", handleInteractionLogged);
    window.addEventListener("app_toast", handleAppToast);
    return () => {
      window.removeEventListener("interaction_logged", handleInteractionLogged);
      window.removeEventListener("app_toast", handleAppToast);
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, []);

  return (
    <InteractionModalContext.Provider value={{ openInteractionModal }}>
      <div className="flex h-screen w-screen overflow-hidden bg-slate-50 font-sans text-slate-900">
        <Sidebar
          onOpenInteractionModal={() => openInteractionModal()}
          onOpenAccountModal={() => setPasswordModalOpen(true)}
          onOpenShortcuts={() => setShortcutsOpen(true)}
        />

        <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
          <Header onOpenInteractionModal={() => openInteractionModal()} />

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

        <ShortcutsModal
          isOpen={shortcutsOpen}
          onClose={() => setShortcutsOpen(false)}
          isAdmin={isAdmin}
        />

        <InteractionModal
          isOpen={modalOpen}
          onClose={closeInteractionModal}
          preselectedPatientId={modalOpts.patientId}
          preselectedFollowUpId={modalOpts.followUpId}
          initialStep={modalOpts.initialStep}
          onSuccess={modalOpts.onSuccess}
        />

        {toast && (
          <div
            className={`fixed bottom-5 right-5 z-50 flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md shadow-lg border ${
              toast.type === "error"
                ? "bg-red-700 text-white border-red-800"
                : toast.type === "info"
                ? "bg-slate-800 text-white border-slate-700"
                : "bg-slate-900 text-white border-slate-700"
            }`}
          >
            {toast.type === "error" ? (
              <AlertCircle className="w-3.5 h-3.5 text-red-200 shrink-0" />
            ) : toast.type === "info" ? (
              <Info className="w-3.5 h-3.5 text-blue-300 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            )}
            <span>{toast.message}</span>
          </div>
        )}
      </div>
    </InteractionModalContext.Provider>
  );
}
