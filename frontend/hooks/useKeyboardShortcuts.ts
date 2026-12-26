"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

interface ShortcutOptions {
  isAdmin: boolean;
  onOpenInteractionModal: () => void;
  onToggleCheatSheet: () => void;
  onEscape: () => void;
}

function isEditableElement(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName.toLowerCase();
  return (
    tag === "input" ||
    tag === "textarea" ||
    tag === "select" ||
    el.isContentEditable ||
    el.getAttribute("contenteditable") === "true"
  );
}

/**
 * Single global browser-safe keyboard shortcuts listener.
 * Never overrides Ctrl/Cmd/Alt browser shortcuts and ignores typing in editable controls.
 */
export function useKeyboardShortcuts({
  isAdmin,
  onOpenInteractionModal,
  onToggleCheatSheet,
  onEscape,
}: ShortcutOptions) {
  const router = useRouter();
  const pendingG = useRef(false);
  const gTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const clearG = () => {
      pendingG.current = false;
      if (gTimer.current) {
        clearTimeout(gTimer.current);
        gTimer.current = null;
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      // Allow Escape everywhere to close open modals
      if (event.key === "Escape") {
        clearG();
        onEscape();
        window.dispatchEvent(new CustomEvent("app_close_modals"));
        return;
      }

      // Strictly ignore modifier combos and editable fields
      if (event.ctrlKey || event.metaKey || event.altKey) {
        clearG();
        return;
      }
      if (isEditableElement(event.target)) {
        clearG();
        return;
      }

      const key = event.key.toLowerCase();

      // Handle G-then-X navigation sequences
      if (pendingG.current) {
        clearG();
        if (key === "d") {
          event.preventDefault();
          router.push("/dashboard");
        } else if (key === "f") {
          event.preventDefault();
          router.push("/follow-ups");
        } else if (key === "p") {
          event.preventDefault();
          router.push("/patients");
        } else if (key === "r") {
          event.preventDefault();
          router.push("/reports");
        } else if (key === "a" && isAdmin) {
          event.preventDefault();
          router.push("/admin");
        }
        return;
      }

      if (key === "g") {
        pendingG.current = true;
        gTimer.current = setTimeout(clearG, 1000);
        return;
      }

      if (key === "n" || key === "l") {
        event.preventDefault();
        onOpenInteractionModal();
        return;
      }

      if (event.key === "?" || (event.key === "/" && event.shiftKey)) {
        event.preventDefault();
        onToggleCheatSheet();
        return;
      }

      if (event.key === "/") {
        const searchInput = document.querySelector<HTMLInputElement>(
          'input[data-global-search="true"], input[placeholder*="Search" i]'
        );
        if (searchInput) {
          event.preventDefault();
          searchInput.focus();
          searchInput.select();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      clearG();
    };
  }, [router, isAdmin, onOpenInteractionModal, onToggleCheatSheet, onEscape]);
}
