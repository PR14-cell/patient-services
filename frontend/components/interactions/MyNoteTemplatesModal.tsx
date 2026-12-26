"use client";

import React, { useState, useEffect, useCallback } from "react";
import { apiClient } from "@/lib/api";
import { showToast } from "@/lib/toast";
import { X, Plus, Pencil, Trash2, RotateCcw } from "lucide-react";

export interface ManagedNoteTemplate {
  id: string;
  title: string;
  content: string;
  category: string;
  is_active: boolean;
  user_id?: string | null;
  owner_name?: string | null;
  is_global: boolean;
}

interface MyNoteTemplatesModalProps {
  isOpen: boolean;
  onClose: () => void;
  onChanged?: () => void;
}

export function MyNoteTemplatesModal({
  isOpen,
  onClose,
  onChanged,
}: MyNoteTemplatesModalProps) {
  const [templates, setTemplates] = useState<ManagedNoteTemplate[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [editingTpl, setEditingTpl] = useState<ManagedNoteTemplate | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("General");
  const [content, setContent] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadTemplates = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await apiClient.get<ManagedNoteTemplate[]>(
        "/note-templates?include_inactive=true"
      );
      setTemplates(data || []);
    } catch (err: any) {
      showToast(err?.message || "Failed to load note templates", "error");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    loadTemplates();
    setShowForm(false);
    setEditingTpl(null);
    setError(null);
  }, [isOpen, loadTemplates]);

  if (!isOpen) return null;

  const personal = templates.filter((t) => !t.is_global);
  const globals = templates.filter((t) => t.is_global);

  const resetForm = () => {
    setEditingTpl(null);
    setTitle("");
    setCategory("General");
    setContent("");
    setIsActive(true);
    setError(null);
    setShowForm(false);
  };

  const openCreate = () => {
    setEditingTpl(null);
    setTitle("");
    setCategory("General");
    setContent("");
    setIsActive(true);
    setError(null);
    setShowForm(true);
  };

  const openEdit = (tpl: ManagedNoteTemplate) => {
    setEditingTpl(tpl);
    setTitle(tpl.title);
    setCategory(tpl.category || "General");
    setContent(tpl.content);
    setIsActive(tpl.is_active);
    setError(null);
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) {
      setError("Title and template text are required.");
      return;
    }
    setIsSaving(true);
    setError(null);
    try {
      if (editingTpl) {
        if (editingTpl.is_global) {
          // Copy-on-edit: hides global template for THIS user and creates a personal copy
          await apiClient.post(`/note-templates/${editingTpl.id}/override`, {
            title: title.trim(),
            category: category.trim() || "General",
            content: content.trim(),
            is_active: isActive,
          });
          showToast("Saved personal copy for your login", "success");
        } else {
          await apiClient.patch(`/note-templates/${editingTpl.id}`, {
            title: title.trim(),
            category: category.trim() || "General",
            content: content.trim(),
            is_active: isActive,
          });
          showToast("Template updated", "success");
        }
      } else {
        await apiClient.post("/note-templates", {
          title: title.trim(),
          category: category.trim() || "General",
          content: content.trim(),
          is_active: isActive,
          is_global: false,
        });
        showToast("Personal template added", "success");
      }
      window.dispatchEvent(new CustomEvent("note_templates_updated"));
      resetForm();
      await loadTemplates();
      onChanged?.();
    } catch (err: any) {
      setError(err?.message || "Failed to save template");
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemove = async (tpl: ManagedNoteTemplate) => {
    const promptMsg = tpl.is_global
      ? `Remove "${tpl.title}" from your login? Other users will still see it.`
      : `Delete your template "${tpl.title}"?`;
    if (!window.confirm(promptMsg)) return;
    try {
      if (tpl.is_global) {
        await apiClient.post(`/note-templates/${tpl.id}/hide`);
        showToast("Removed from your login", "success");
      } else {
        await apiClient.delete(`/note-templates/${tpl.id}`);
        showToast("Template deleted", "success");
      }
      window.dispatchEvent(new CustomEvent("note_templates_updated"));
      await loadTemplates();
      onChanged?.();
    } catch (err: any) {
      showToast(err?.message || "Failed to remove template", "error");
    }
  };

  const handleRestoreDefaults = async () => {
    if (!window.confirm("Restore any default note templates you removed or replaced?")) return;
    try {
      await apiClient.post("/note-templates/reset-defaults");
      window.dispatchEvent(new CustomEvent("note_templates_updated"));
      showToast("Default templates restored", "success");
      await loadTemplates();
      onChanged?.();
    } catch (err: any) {
      showToast(err?.message || "Failed to restore defaults", "error");
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden my-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white">
          <div>
            <h3 className="text-xs font-semibold">My Note Templates</h3>
            <p className="text-[11px] text-slate-400">
              Changes apply only to your login.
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

        <div className="p-4 space-y-4 text-xs max-h-[70vh] overflow-y-auto">
          {showForm ? (
            <form
              onSubmit={handleSave}
              className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-2.5"
            >
              <div className="font-semibold text-slate-800">
                {editingTpl
                  ? editingTpl.is_global
                    ? "Customize Default Template (Your Login Only)"
                    : "Edit Personal Template"
                  : "New Personal Template"}
              </div>
              {error && (
                <div className="p-2 bg-red-50 border border-red-200 text-red-700 rounded text-[11px]">
                  {error}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Title *
                  </label>
                  <input
                    required
                    type="text"
                    placeholder="e.g. Sent Portal Link"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Category
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Outreach"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Template Text *
                </label>
                <textarea
                  required
                  rows={3}
                  placeholder="Text inserted into the interaction notes..."
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                />
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <label className="flex items-center gap-1.5 text-slate-700">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                  />
                  <span>Active</span>
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={resetForm}
                    className="px-3 py-1 border border-slate-300 rounded-md bg-white text-slate-600"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="px-3 py-1 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-md font-medium"
                  >
                    {isSaving ? "Saving..." : editingTpl ? "Save Changes" : "Add Template"}
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-800">
                My Personal Templates ({personal.length})
              </span>
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-md font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Template</span>
              </button>
            </div>
          )}

          {/* Personal Templates List */}
          <div className="border border-slate-200 rounded-md divide-y divide-slate-100">
            {isLoading ? (
              <div className="p-4 text-center text-slate-400">Loading...</div>
            ) : personal.length === 0 ? (
              <div className="p-4 text-center text-slate-400">
                No personal templates yet. Only you can see and edit templates you add here.
              </div>
            ) : (
              personal.map((tpl) => (
                <div
                  key={tpl.id}
                  className="p-3 flex items-start justify-between gap-3 hover:bg-slate-50/70"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center flex-wrap gap-1.5">
                      <span className="font-semibold text-slate-900">{tpl.title}</span>
                      <span className="px-1.5 py-0.5 text-[10px] rounded bg-blue-50 text-blue-700 border border-blue-200">
                        {tpl.category || "General"}
                      </span>
                      {!tpl.is_active && (
                        <span className="px-1.5 py-0.5 text-[10px] rounded bg-slate-100 text-slate-500 border border-slate-200">
                          Inactive
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 break-words whitespace-normal">
                      {tpl.content}
                    </p>
                  </div>
                  <div className="shrink-0 flex items-center gap-2.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => openEdit(tpl)}
                      className="inline-flex items-center gap-1 text-[11px] text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemove(tpl)}
                      className="inline-flex items-center gap-1 text-[11px] text-red-600 hover:underline font-medium cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" /> Delete
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Default Templates (Individually editable & removable per user login) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-600">
                Default Templates ({globals.length})
              </span>
              <button
                type="button"
                onClick={handleRestoreDefaults}
                className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Restore defaults</span>
              </button>
            </div>
            {globals.length === 0 ? (
              <div className="p-3 border border-slate-200 rounded-md text-center text-slate-400">
                All default templates are hidden for your login. Click &quot;Restore defaults&quot; to bring them back.
              </div>
            ) : (
              <div className="border border-slate-200 rounded-md divide-y divide-slate-100 bg-slate-50/50">
                {globals.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="p-2.5 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center flex-wrap gap-1.5">
                        <span className="font-medium text-slate-800">{tpl.title}</span>
                        <span className="px-1.5 py-0.5 text-[10px] rounded bg-slate-100 text-slate-600 border border-slate-200">
                          Default
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 break-words whitespace-normal">
                        {tpl.content}
                      </p>
                    </div>
                    <div className="shrink-0 flex items-center gap-2.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => openEdit(tpl)}
                        className="inline-flex items-center gap-1 text-[11px] text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemove(tpl)}
                        className="inline-flex items-center gap-1 text-[11px] text-red-600 hover:underline font-medium cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" /> Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md text-xs font-medium cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
