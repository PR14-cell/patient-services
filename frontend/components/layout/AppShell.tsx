"use client";

import React, { useState } from "react";
import { Sidebar } from "./Sidebar";
import { Header } from "./Header";
import { WorkstationLockModal } from "@/components/auth/WorkstationLockModal";
import { InteractionModal } from "@/components/interactions/InteractionModal";

interface AppShellProps {
  children: React.ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const [isInteractionModalOpen, setIsInteractionModalOpen] = useState(false);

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
    </div>
  );
}
