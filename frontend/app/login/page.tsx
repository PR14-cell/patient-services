"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/features/auth/AuthContext";
import { Building2, Lock, AlertCircle, ArrowRight, ShieldCheck } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const { login, isInstalled } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return;

    setError(null);
    setIsSubmitting(true);
    try {
      await login(email, password);
      router.push("/dashboard");
    } catch (err: any) {
      setError(err?.message || "Invalid email or password. Please verify your credentials.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-screen flex flex-col justify-center items-center bg-slate-900 p-4 relative overflow-hidden font-sans">
      {/* Background Gradient Orbs */}
      <div className="absolute top-1/4 -left-20 w-96 h-96 bg-brand-surgical-600/20 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-1/4 -right-20 w-96 h-96 bg-brand-accent-600/20 rounded-full blur-3xl pointer-events-none" />

      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-800 overflow-hidden relative z-10 animate-in fade-in zoom-in-95 duration-200">
        {/* Card Header */}
        <div className="bg-slate-950 px-8 py-8 text-center text-white border-b border-slate-800">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-brand-surgical-600 to-brand-accent-500 flex items-center justify-center mx-auto mb-3 shadow-lg shadow-brand-surgical-900/40">
            <Building2 className="w-7 h-7 text-white" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-white">The Billing Tree</h1>
          <p className="text-xs font-medium text-slate-400 mt-1">
            Patient Services Operations Hub
          </p>
        </div>

        {/* Card Body */}
        <form onSubmit={handleSubmit} className="p-8 space-y-4">
          {error && (
            <div className="flex items-center gap-2.5 p-3.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Work Email
            </label>
            <input
              type="email"
              required
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="employee@billingtree.com"
              className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-navy-500 focus:border-brand-navy-500 transition"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Password
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-navy-500 focus:border-brand-navy-500 transition"
            />
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-brand-navy-900 hover:bg-brand-navy-800 disabled:opacity-50 text-white text-sm font-semibold rounded-xl shadow-lg shadow-brand-navy-950/20 active:scale-[0.99] transition"
            >
              <span>{isSubmitting ? "Authenticating..." : "Sign In to Operations"}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          {isInstalled === false && (
            <div className="pt-4 text-center border-t border-slate-100">
              <a
                href="/setup"
                className="text-xs text-blue-600 hover:underline font-semibold"
              >
                First-time setup? Initialize Administrator Account
              </a>
            </div>
          )}
        </form>

        {/* Security Notice Footer */}
        <div className="px-8 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-center gap-2 text-[11px] text-slate-500">
          <ShieldCheck className="w-3.5 h-3.5 text-slate-400" />
          <span>Restricted Healthcare Operations System • HIPAA Compliant</span>
        </div>
      </div>
    </div>
  );
}
