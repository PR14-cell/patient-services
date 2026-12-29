"use client";

import React from "react";
import { Keyboard, X } from "lucide-react";

interface ShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
  isAdmin: boolean;
}

export function ShortcutsModal({ isOpen, onClose, isAdmin }: ShortcutsModalProps) {
  if (!isOpen) return null;

  const rows = [
    { keys: ["L", "N"], desc: "Log Interaction" },
    { keys: ["/"], desc: "Quick-jump Patient Spotlight" },
    { keys: ["Ctrl", "Enter"], desc: "Save Log Interaction form" },
    { keys: ["G", "D"], desc: "Go to Dashboard" },
    { keys: ["G", "F"], desc: "Go to Follow-ups" },
    { keys: ["G", "P"], desc: "Go to Patients" },
    { keys: ["G", "R"], desc: "Go to Reports" },
    ...(isAdmin ? [{ keys: ["G", "A"], desc: "Go to Admin" }] : []),
    { keys: ["?"], desc: "Toggle shortcuts help" },
    { keys: ["Esc"], desc: "Close open modal" },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
      <div className="w-full max-w-sm bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden">
        <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white">
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-slate-300" />
            <h3 className="text-xs font-semibold">Keyboard Shortcuts</h3>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 divide-y divide-slate-100 text-xs">
          {rows.map((row) => (
            <div key={row.desc} className="py-2 flex items-center justify-between gap-4">
              <span className="text-slate-700">{row.desc}</span>
              <span className="flex items-center gap-1 shrink-0">
                {row.keys.map((k, i) => (
                  <React.Fragment key={k}>
                    {i > 0 && (
                      <span className="text-[10px] text-slate-400">
                        {row.keys[0] === "G" ? "then" : "/"}
                      </span>
                    )}
                    <kbd className="px-1.5 py-0.5 bg-slate-100 border border-slate-300 rounded text-[10px] font-mono font-semibold text-slate-800">
                      {k}
                    </kbd>
                  </React.Fragment>
                ))}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
