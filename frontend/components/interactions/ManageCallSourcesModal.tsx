"use client";

import React, { useState, useEffect, useCallback } from "react";
import { apiClient } from "@/lib/api";
import { showToast } from "@/lib/toast";
import { X, Plus, Trash2, RotateCcw } from "lucide-react";

interface CallSourcesResponse {
  sources: string[];
  defaults: string[];
  is_customized: boolean;
}

interface ManageCallSourcesModalProps {
  isOpen: boolean;
  onClose: () => void;
  onUpdated: (sources: string[]) => void;
}

export function ManageCallSourcesModal({
  isOpen,
  onClose,
  onUpdated,
}: ManageCallSourcesModalProps) {
  const [sources, setSources] = useState<string[]>([]);
  const [isCustomized, setIsCustomized] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSources = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await apiClient.get<CallSourcesResponse>("/call-sources");
      setSources(data.sources || []);
      setIsCustomized(!!data.is_customized);
    } catch (err: any) {
      setError(err?.message || "Failed to load call sources.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setNewLabel("");
    loadSources();
  }, [isOpen, loadSources]);

  if (!isOpen) return null;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newLabel.trim();
    if (!trimmed) return;
    setIsSaving(true);
    setError(null);
    try {
      const data = await apiClient.post<CallSourcesResponse>("/call-sources", {
        label: trimmed,
      });
      setSources(data.sources);
      setIsCustomized(true);
      setNewLabel("");
      onUpdated(data.sources);
      window.dispatchEvent(new CustomEvent("call_sources_updated", { detail: data.sources }));
      showToast(`Added "${trimmed}"`, "success");
    } catch (err: any) {
      setError(err?.message || "Failed to add call source.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemove = async (label: string) => {
    setIsSaving(true);
    setError(null);
    try {
      const data = await apiClient.delete<CallSourcesResponse>(
        `/call-sources?label=${encodeURIComponent(label)}`
      );
      setSources(data.sources);
      setIsCustomized(true);
      onUpdated(data.sources);
      window.dispatchEvent(new CustomEvent("call_sources_updated", { detail: data.sources }));
    } catch (err: any) {
      setError(err?.message || "Failed to remove call source.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleReset = async () => {
    if (!window.confirm("Reset your Call Source options back to the default list?")) return;
    setIsSaving(true);
    setError(null);
    try {
      const data = await apiClient.post<CallSourcesResponse>("/call-sources/reset");
      setSources(data.sources);
      setIsCustomized(false);
      onUpdated(data.sources);
      window.dispatchEvent(new CustomEvent("call_sources_updated", { detail: data.sources }));
      showToast("Reset to default call sources", "success");
    } catch (err: any) {
      setError(err?.message || "Failed to reset call sources.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white">
          <div>
            <h3 className="text-xs font-semibold">My Call Sources</h3>
            <p className="text-[11px] text-slate-400">
              Saved privately to your login only.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs">
          {error && (
            <div className="p-2 bg-red-50 border border-red-200 text-red-700 rounded text-[11px]">
              {error}
            </div>
          )}

          <form onSubmit={handleAdd} className="flex items-center gap-2">
            <input
              type="text"
              placeholder="Add new call source..."
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              maxLength={80}
              className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
            <button
              type="submit"
              disabled={isSaving || !newLabel.trim()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-md font-medium cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
          </form>

          <div className="border border-slate-200 rounded-md divide-y divide-slate-100 max-h-60 overflow-y-auto">
            {isLoading ? (
              <div className="p-4 text-center text-slate-400">Loading...</div>
            ) : sources.length === 0 ? (
              <div className="p-4 text-center text-slate-400">
                No call sources left. Add one above or reset defaults.
              </div>
            ) : (
              sources.map((src) => (
                <div
                  key={src}
                  className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-slate-50"
                >
                  <span className="text-slate-800 truncate">{src}</span>
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => handleRemove(src)}
                    title={`Remove ${src}`}
                    className="p-1 text-slate-400 hover:text-red-600 disabled:opacity-40 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="pt-1 flex items-center justify-between">
            {isCustomized ? (
              <button
                type="button"
                disabled={isSaving}
                onClick={handleReset}
                className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset defaults</span>
              </button>
            ) : (
              <span className="text-[11px] text-slate-400">Using default list</span>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md font-medium cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
