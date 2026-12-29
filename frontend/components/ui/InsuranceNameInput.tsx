"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";

export const INSURANCE_PRESETS = [
  "Aetna",
  "Cigna",
  "UnitedHealthcare",
  "Blue Cross Blue Shield",
  "Medicare",
  "Medicaid",
  "Humana",
  "Kaiser Permanente",
  "Tricare",
  "Other",
];

interface InsuranceNameInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  id?: string;
}

export function InsuranceNameInput({
  value,
  onChange,
  placeholder = "Search or enter insurance name",
  className = "",
  id,
}: InsuranceNameInputProps) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  const updatePosition = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpward = spaceBelow < 220 && rect.top > 200;
    setMenuStyle({
      position: "fixed",
      left: rect.left,
      width: rect.width,
      zIndex: 9999,
      ...(openUpward
        ? { bottom: window.innerHeight - rect.top + 4 }
        : { top: rect.bottom + 4 }),
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    const handleReposition = () => updatePosition();
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("scroll", handleReposition, true);
    window.addEventListener("resize", handleReposition);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("scroll", handleReposition, true);
      window.removeEventListener("resize", handleReposition);
    };
  }, [open, updatePosition]);

  const query = value.trim().toLowerCase();
  const filtered = query
    ? INSURANCE_PRESETS.filter((name) => name.toLowerCase().includes(query))
    : INSURANCE_PRESETS;

  const menu =
    open && mounted
      ? createPortal(
          <div
            ref={menuRef}
            style={menuStyle}
            className="max-h-44 overflow-y-auto bg-white border border-slate-200 rounded-md shadow-xl py-1 text-xs"
          >
            {filtered.map((opt) => (
              <button
                key={opt}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(opt === "Other" ? "" : opt);
                  setOpen(false);
                }}
                className={`w-full text-left px-3 py-1.5 hover:bg-blue-50 hover:text-blue-700 transition cursor-pointer ${
                  value.trim().toLowerCase() === opt.toLowerCase()
                    ? "bg-blue-50 text-blue-700 font-medium"
                    : "text-slate-700"
                }`}
              >
                {opt}
              </button>
            ))}
            {query && !INSURANCE_PRESETS.some((p) => p.toLowerCase() === query) && (
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(value.trim());
                  setOpen(false);
                }}
                className="w-full text-left px-3 py-1.5 border-t border-slate-100 text-blue-700 hover:bg-blue-50 font-medium cursor-pointer"
              >
                Use &quot;{value.trim()}&quot;
              </button>
            )}
          </div>,
          document.body
        )
      : null;

  return (
    <div ref={containerRef} className="relative">
      <div className="relative">
        <input
          ref={inputRef}
          id={id}
          type="text"
          value={value}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onChange(e.target.value);
            if (!open) setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && open) {
              e.stopPropagation();
              setOpen(false);
            } else if ((e.key === "Tab" || e.key === "Enter") && open) {
              setOpen(false);
            }
          }}
          placeholder={placeholder}
          autoComplete="off"
          className={`w-full px-3 py-1.5 pr-8 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600 bg-white ${className}`}
        />
        <button
          type="button"
          tabIndex={-1}
          onClick={() => setOpen((prev) => !prev)}
          aria-label="Toggle insurance suggestions"
          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
        >
          <ChevronDown className="w-3.5 h-3.5" />
        </button>
      </div>
      {menu}
    </div>
  );
}
