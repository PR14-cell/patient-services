"use client";

import React, { useState, useEffect, useRef } from "react";
import { apiClient } from "@/lib/api";
import { Search, PhoneCall, Eye, X, Clock } from "lucide-react";

interface SpotlightPatient {
  id: string;
  record_code?: string | null;
  full_name: string;
  phone_number: string;
  account_number?: string | null;
  account_number_masked?: string | null;
  practice_name?: string | null;
  insurance_name?: string | null;
  open_follow_ups?: { id: string }[];
}

interface GlobalSearchSpotlightProps {
  isOpen: boolean;
  onClose: () => void;
  onLogCall: (patientId: string) => void;
  onOpenChart: (patientId: string) => void;
}

export function GlobalSearchSpotlight({
  isOpen,
  onClose,
  onLogCall,
  onOpenChart,
}: GlobalSearchSpotlightProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SpotlightPatient[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    if (!isOpen) return;
    setQuery("");
    setResults([]);
    setSelectedIdx(0);
    setTimeout(() => inputRef.current?.focus(), 10);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setIsLoading(false);
      return;
    }
    const timer = setTimeout(async () => {
      const seq = ++seqRef.current;
      setIsLoading(true);
      try {
        const res = await apiClient.get<SpotlightPatient[]>(
          `/patients/lookup?q=${encodeURIComponent(trimmed)}`
        );
        if (seq !== seqRef.current) return;
        setResults(res || []);
        setSelectedIdx(0);
      } catch {
        if (seq !== seqRef.current) return;
        setResults([]);
      } finally {
        if (seq === seqRef.current) setIsLoading(false);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [isOpen, query]);

  if (!isOpen) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIdx((i) => (results.length > 0 ? (i + 1) % results.length : 0));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIdx((i) => (results.length > 0 ? (i - 1 + results.length) % results.length : 0));
      return;
    }
    if (e.key === "Enter" && results[selectedIdx]) {
      e.preventDefault();
      const target = results[selectedIdx];
      onClose();
      if (e.shiftKey) {
        onOpenChart(target.id);
      } else {
        onLogCall(target.id);
      }
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Global Patient Spotlight"
      className="fixed inset-0 z-[60] flex items-start justify-center bg-slate-950/55 pt-20 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl bg-white rounded-lg shadow-2xl border border-slate-200 overflow-hidden">
        <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-slate-200 bg-slate-50">
          <Search className="w-4 h-4 text-slate-500 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Quick-jump patient by name, phone, PT-#, or ACC-#..."
            className="flex-1 bg-transparent text-xs font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
            title="Close (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
          {query.trim().length < 2 ? (
            <div className="py-8 px-4 text-center text-xs text-slate-400">
              Type at least 2 characters to jump to a patient.
            </div>
          ) : isLoading ? (
            <div className="py-8 text-center text-xs text-slate-400">Searching...</div>
          ) : results.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              No patients match &quot;{query.trim()}&quot;.
            </div>
          ) : (
            results.map((pat, idx) => {
              const active = idx === selectedIdx;
              return (
                <div
                  key={pat.id}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  className={`px-3.5 py-2.5 flex items-center justify-between gap-3 transition ${
                    active ? "bg-blue-50/70" : "hover:bg-slate-50"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-semibold text-slate-900 truncate">
                        {pat.full_name}
                      </span>
                      {pat.record_code && (
                        <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 bg-blue-50 text-blue-700 border border-blue-200 rounded">
                          {pat.record_code}
                        </span>
                      )}
                      {(pat.account_number || pat.account_number_masked) && (
                        <span className="text-[10px] font-mono text-slate-500">
                          {pat.account_number || pat.account_number_masked}
                        </span>
                      )}
                      {(pat.open_follow_ups?.length ?? 0) > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] text-amber-700 font-medium">
                          <Clock className="w-2.5 h-2.5" />
                          {pat.open_follow_ups?.length} open
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate mt-0.5">
                      <span className="font-mono tabular-nums">{pat.phone_number}</span>
                      {pat.practice_name && ` • ${pat.practice_name}`}
                      {pat.insurance_name && ` • ${pat.insurance_name}`}
                    </div>
                  </div>
                  <div className="shrink-0 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenChart(pat.id);
                      }}
                      className="px-2 py-1 border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 rounded text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Eye className="w-3 h-3" />
                      <span>Open Chart</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onLogCall(pat.id);
                      }}
                      className="px-2 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      <PhoneCall className="w-3 h-3" />
                      <span>Log Call</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="px-3.5 py-1.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-500">
          <div className="flex items-center gap-3">
            <span><kbd className="px-1 py-0.5 bg-white border border-slate-200 rounded font-mono">↑↓</kbd> Navigate</span>
            <span><kbd className="px-1 py-0.5 bg-white border border-slate-200 rounded font-mono">Enter</kbd> Log Call</span>
            <span><kbd className="px-1 py-0.5 bg-white border border-slate-200 rounded font-mono">Shift+Enter</kbd> Open Chart</span>
          </div>
          <span><kbd className="px-1 py-0.5 bg-white border border-slate-200 rounded font-mono">Esc</kbd> Close</span>
        </div>
      </div>
    </div>
  );
}
