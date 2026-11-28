"use client";

import React, { useState, useEffect } from "react";
import { Sidebar } from "./Sidebar";
import { Header } from "./Header";
import { WorkstationLockModal } from "@/components/auth/WorkstationLockModal";
import { InteractionModal } from "@/components/interactions/InteractionModal";
import { CheckCircle2 } from "lucide-react";

interface AppShellProps {
  children: React.ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const [isInteractionModalOpen, setIsInteractionModalOpen] = useState(false);
  const [saveToast, setSaveToast] = useState<string | null>(null);

  useEffect(() => {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const handleInteractionLogged = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      const patientName = detail?.patient_name;
      setSaveToast(patientName ? `Saved for ${patientName}` : "Interaction saved");

      if (timeoutId) clearTimeout(timeoutId);
      timeoutId = setTimeout(() => {
        setSaveToast(null);
      }, 3000);
    };

    window.addEventListener("interaction_logged", handleInteractionLogged);
    return () => {
      window.removeEventListener("interaction_logged", handleInteractionLogged);
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, []);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-50 font-sans text-slate-900">
      <Sidebar onOpenInteractionModal={() => setIsInteractionModalOpen(true)} />
      
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        <Header onOpenInteractionModal={() => setIsInteractionModalOpen(true)} />
        
        <main className="flex-1 overflow-y-auto p-6">
          {children}
        </main>
      </div>

      <WorkstationLockModal />
      
      <InteractionModal
        isOpen={isInteractionModalOpen}
        onClose={() => setIsInteractionModalOpen(false)}
      />

      {saveToast && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 px-3.5 py-2 bg-slate-900 text-white text-xs font-medium rounded-md shadow-lg border border-slate-700">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>{saveToast}</span>
        </div>
      )}
    </div>
  );
}
