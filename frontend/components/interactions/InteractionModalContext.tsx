"use client";

import React, { createContext, useContext } from "react";

export interface OpenInteractionModalOptions {
  patientId?: string;
  followUpId?: string;
  appointmentId?: string;
  initialStep?: "lookup" | "create_patient";
  defaultCallSource?: string;
  contextBanner?: string;
  isCallback?: boolean;
  showCancelInsteadOfBack?: boolean;
  hasNext?: boolean;
  onSaveAndNext?: () => OpenInteractionModalOptions | null;
  onSuccess?: () => void;
}

interface InteractionModalContextType {
  openInteractionModal: (opts?: OpenInteractionModalOptions) => void;
}

const InteractionModalContext = createContext<InteractionModalContextType>({
  openInteractionModal: () => {},
});

export function useInteractionModal() {
  return useContext(InteractionModalContext);
}

export { InteractionModalContext };
