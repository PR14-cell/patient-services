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
  address?: string;
  practice_code?: string;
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
  const [fileName, setFileName] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);

  if (!isOpen) return null;

  const handleDownloadTemplate = () => {
    const sample = [
      "full_name,phone_number,account_number,email,address,practice_code",
      '"Jane Doe","(555) 123-4567","ACC-1001","jane@example.com","123 Main St","MAIN-MED"',
      '"John Smith","5559876543","","john@example.com","","MAIN-MED"',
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
    const reader = new FileReader();
    reader.onload = () => {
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
    };
    reader.readAsText(file);
  };

  const handleImport = async () => {
    if (rows.length === 0) return;
    setIsImporting(true);
    try {
      const res = await apiClient.post<{
        created_count: number;
        error_count: number;
        errors: { row: number; error: string }[];
      }>("/patients/import/csv", { rows });

      if (res.errors?.length) {
        setValidationErrors(res.errors);
      }
      showToast(`Imported ${res.created_count} patient(s)` + (res.error_count ? ` (${res.error_count} skipped)` : ""), res.created_count > 0 ? "success" : "error");
      if (res.created_count > 0) {
        onSuccess();
        if (res.error_count === 0) {
          setRows([]);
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

  return (
    <div className="fixed inset-0 !mt-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
      <div className="w-full max-w-2xl bg-white rounded-md shadow-xl border border-slate-200 overflow-hidden my-6">
        <div className="bg-slate-900 px-4 py-3 flex items-center justify-between text-white">
          <div className="flex items-center gap-2">
            <Upload className="w-4 h-4 text-slate-300" />
            <h3 className="text-xs font-semibold">Import Patients from CSV</h3>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">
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
              className="inline-flex items-center gap-1.5 text-blue-600 hover:underline font-medium"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download sample CSV</span>
            </button>
          </div>

          {validationErrors.length > 0 && (
            <div className="p-2.5 bg-red-50 border border-red-200 rounded-md text-red-700 space-y-1 max-h-28 overflow-y-auto">
              <div className="font-semibold flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{validationErrors.length} validation issue(s)</span>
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
                {validationErrors.length === 0 && (
                  <span className="text-emerald-700 inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" /> Valid
                  </span>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-50 text-slate-500 border-b">
                    <tr>
                      <th className="py-1.5 px-2">Full Name</th>
                      <th className="py-1.5 px-2">Phone</th>
                      <th className="py-1.5 px-2">Account #</th>
                      <th className="py-1.5 px-2">Email</th>
                      <th className="py-1.5 px-2">Practice</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.slice(0, 5).map((r, i) => (
                      <tr key={i}>
                        <td className="py-1.5 px-2 font-medium">{r.full_name || "—"}</td>
                        <td className="py-1.5 px-2 font-mono">{r.phone_number || "—"}</td>
                        <td className="py-1.5 px-2 font-mono">{r.account_number || "—"}</td>
                        <td className="py-1.5 px-2">{r.email || "—"}</td>
                        <td className="py-1.5 px-2 font-mono">{r.practice_code || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="pt-2 border-t border-slate-200 flex justify-end gap-2">
            <button type="button" onClick={onClose} className="px-3 py-1.5 border border-slate-300 rounded-md text-slate-600">
              Cancel
            </button>
            <button
              type="button"
              disabled={isImporting || rows.length === 0}
              onClick={handleImport}
              className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-md font-medium"
            >
              {isImporting ? "Importing..." : `Import ${rows.length} Row(s)`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
