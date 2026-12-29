"use client";

import React, { useState } from "react";
import { apiClient } from "@/lib/api";
import { showToast } from "@/lib/toast";
import { Upload, Download, X, AlertCircle, CheckCircle2 } from "lucide-react";

interface ImportCsvModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

interface ParsedRow {
  full_name: string;
  phone_number: string;
  account_number?: string;
  email?: string;
  insurance_name?: string;
  practice_code?: string;
}

interface RowStatus {
  row: number;
  status: "new" | "duplicate" | "invalid";
  reason?: string | null;
}

interface PreviewSummary {
  total_rows: number;
  new_count: number;
  duplicate_count: number;
  invalid_count: number;
  row_statuses: RowStatus[];
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' && line[i + 1] === '"') {
      cur += '"';
      i++;
    } else if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      result.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

export function ImportCsvModal({ isOpen, onClose, onSuccess }: ImportCsvModalProps) {
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [validationErrors, setValidationErrors] = useState<{ row: number; error: string }[]>([]);
  const [previewSummary, setPreviewSummary] = useState<PreviewSummary | null>(null);
  const [isCheckingDuplicates, setIsCheckingDuplicates] = useState(false);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [fileName, setFileName] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);

  if (!isOpen) return null;

  const handleDownloadTemplate = () => {
    const sample = [
      "full_name,phone_number,account_number,email,insurance_name,practice_code",
      '"Jane Doe","(555) 123-4567","ACC-1001","jane@example.com","Blue Cross Blue Shield","MAIN-MED"',
      '"John Smith","5559876543","","john@example.com","Medicare","MAIN-MED"',
    ].join("\n");
    const blob = new Blob([sample], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "patients_import_template.csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setFileName(file.name);
    setValidationErrors([]);
    setPreviewSummary(null);
    const reader = new FileReader();
    reader.onload = async () => {
      const text = String(reader.result || "").replace(/^\uFEFF/, "").trim();
      const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length < 2) {
        setValidationErrors([{ row: 0, error: "CSV must include a header row and at least one data row." }]);
        setRows([]);
        return;
      }
      const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase().trim());
      if (!headers.includes("full_name") || !headers.includes("phone_number")) {
        setValidationErrors([{ row: 0, error: "Required columns missing: full_name, phone_number." }]);
        setRows([]);
        return;
      }
      const parsed: ParsedRow[] = [];
      const errs: { row: number; error: string }[] = [];
      for (let i = 1; i < lines.length; i++) {
        const vals = parseCsvLine(lines[i]);
        const obj: any = {};
        headers.forEach((h, idx) => {
          obj[h] = vals[idx] || "";
        });
        const digits = String(obj.phone_number || "").replace(/\D/g, "");
        if (!obj.full_name?.trim()) {
          errs.push({ row: i, error: "Missing full_name" });
        } else if (digits.length < 10) {
          errs.push({ row: i, error: "phone_number must have at least 10 digits" });
        }
        parsed.push(obj);
      }
      setRows(parsed);
      setValidationErrors(errs);

      if (parsed.length > 0) {
        setIsCheckingDuplicates(true);
        try {
          const summary = await apiClient.post<PreviewSummary>("/patients/import/csv/preview", {
            rows: parsed,
          });
          setPreviewSummary(summary);
        } catch {
          setPreviewSummary(null);
        } finally {
          setIsCheckingDuplicates(false);
        }
      }
    };
    reader.readAsText(file);
  };

  const handleImport = async () => {
    if (rows.length === 0) return;
    setIsImporting(true);
    try {
      const res = await apiClient.post<{
        created_count: number;
        skipped_duplicates?: number;
        error_count: number;
        errors: { row: number; error: string }[];
      }>("/patients/import/csv", { rows, skip_duplicates: skipDuplicates });

      if (res.errors?.length) {
        setValidationErrors(res.errors);
      }
      const skippedMsg = res.skipped_duplicates ? ` • ${res.skipped_duplicates} duplicate(s) skipped` : "";
      showToast(
        `Imported ${res.created_count} patient(s)${skippedMsg}`,
        res.created_count > 0 ? "success" : "info"
      );
      if (res.created_count > 0) {
        onSuccess();
        if (res.error_count === 0) {
          setRows([]);
          setPreviewSummary(null);
          setFileName(null);
          onClose();
        }
      }
    } catch (err: any) {
      showToast(err?.message || "CSV import failed", "error");
    } finally {
      setIsImporting(false);
    }
  };

  const statusByRow = new Map<number, RowStatus>();
  previewSummary?.row_statuses?.forEach((s) => statusByRow.set(s.row, s));

  return (
    <div className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
      <div className="w-full max-w-2xl bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden my-6">
        <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white">
          <div className="flex items-center gap-2">
            <Upload className="w-4 h-4 text-slate-300" />
            <h3 className="text-xs font-semibold">Import Patients from CSV</h3>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-slate-50 border border-slate-200 rounded-md">
            <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 rounded-md font-medium text-slate-700">
              <Upload className="w-3.5 h-3.5" />
              <span>{fileName || "Choose CSV file"}</span>
              <input type="file" accept=".csv,text/csv" onChange={handleFileChange} className="hidden" />
            </label>

            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="inline-flex items-center gap-1.5 text-blue-600 hover:underline font-medium cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download sample CSV</span>
            </button>
          </div>

          {isCheckingDuplicates && (
            <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-md text-slate-600 text-[11px]">
              Checking for duplicate patients...
            </div>
          )}

          {previewSummary && (
            <div className="p-2.5 bg-blue-50/70 border border-blue-200 rounded-md flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-3 font-medium">
                <span className="text-emerald-700">New: <strong>{previewSummary.new_count}</strong></span>
                <span className="text-amber-700">Duplicates: <strong>{previewSummary.duplicate_count}</strong></span>
                <span className="text-red-700">Invalid: <strong>{previewSummary.invalid_count}</strong></span>
              </div>
              {previewSummary.duplicate_count > 0 && (
                <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={skipDuplicates}
                    onChange={(e) => setSkipDuplicates(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>Skip duplicate rows</span>
                </label>
              )}
            </div>
          )}

          {validationErrors.length > 0 && (
            <div className="p-2.5 bg-red-50 border border-red-200 rounded-md text-red-700 space-y-1 max-h-28 overflow-y-auto">
              <div className="font-semibold flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{validationErrors.length} issue(s)</span>
              </div>
              {validationErrors.slice(0, 10).map((err, i) => (
                <div key={i} className="text-[11px] pl-5">
                  {err.row > 0 ? `Row ${err.row}: ` : ""}
                  {err.error}
                </div>
              ))}
            </div>
          )}

          {rows.length > 0 && (
            <div className="border border-slate-200 rounded-md overflow-hidden">
              <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 text-[11px] font-medium text-slate-600 flex items-center justify-between">
                <span>Preview (first {Math.min(5, rows.length)} of {rows.length} rows)</span>
                {validationErrors.length === 0 && (previewSummary?.duplicate_count ?? 0) === 0 && (
                  <span className="text-emerald-700 inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" /> Valid
                  </span>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-50 text-slate-500 border-b">
                    <tr>
                      <th className="py-1.5 px-2">Status</th>
                      <th className="py-1.5 px-2">Full Name</th>
                      <th className="py-1.5 px-2">Phone</th>
                      <th className="py-1.5 px-2">Account #</th>
                      <th className="py-1.5 px-2">Insurance</th>
                      <th className="py-1.5 px-2">Practice</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.slice(0, 5).map((r, i) => {
                      const st = statusByRow.get(i + 1);
                      return (
                        <tr key={i} className={st?.status === "duplicate" ? "bg-amber-50/50" : st?.status === "invalid" ? "bg-red-50/50" : ""}>
                          <td className="py-1.5 px-2 whitespace-nowrap">
                            {st?.status === "duplicate" ? (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium text-[10px]" title={st.reason || undefined}>
                                Duplicate
                              </span>
                            ) : st?.status === "invalid" ? (
                              <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-medium text-[10px]" title={st.reason || undefined}>
                                Invalid
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-medium text-[10px]">
                                New
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 font-medium">{r.full_name || "—"}</td>
                          <td className="py-1.5 px-2 font-mono">{r.phone_number || "—"}</td>
                          <td className="py-1.5 px-2 font-mono">{r.account_number || "—"}</td>
                          <td className="py-1.5 px-2">{r.insurance_name || "—"}</td>
                          <td className="py-1.5 px-2 font-mono">{r.practice_code || "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="pt-2 border-t border-slate-200 flex justify-end gap-2">
            <button type="button" onClick={onClose} className="px-3 py-1.5 border border-slate-300 rounded-md text-slate-600 cursor-pointer">
              Cancel
            </button>
            <button
              type="button"
              disabled={isImporting || rows.length === 0 || (previewSummary !== null && previewSummary.new_count === 0 && skipDuplicates)}
              onClick={handleImport}
              className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-md font-medium cursor-pointer"
            >
              {isImporting
                ? "Importing..."
                : `Import ${skipDuplicates && previewSummary ? previewSummary.new_count : rows.length} Row(s)`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
