"use client";

import React, { createContext, useContext, useState, useCallback } from "react";

export interface OpenInteractionModalOptions {
  patientId?: string;
  followUpId?: string;
  initialStep?: "lookup" | "create_patient";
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
