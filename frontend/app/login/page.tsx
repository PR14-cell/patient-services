"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/features/auth/AuthContext";
import { useOrganization } from "@/features/organization/OrganizationContext";
import { Building2, AlertCircle, ArrowRight, ShieldCheck } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const { login, isInstalled } = useAuth();
  const { organizationName, organizationSubtitle, logoUrl } = useOrganization();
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
    <div className="min-h-screen w-screen flex flex-col justify-center items-center bg-slate-50 p-4 font-sans text-slate-900">
      <div className="w-full max-w-sm bg-white rounded-md shadow-sm border border-slate-200 overflow-hidden">
        {/* Header */}
        <div className="px-6 pt-6 pb-5 text-center border-b border-slate-100 bg-white">
          <div className="flex items-center justify-center mb-3">
            {logoUrl ? (
              <img
                src={logoUrl}
                alt={organizationName}
                className="w-10 h-10 object-contain rounded-md border border-slate-200 p-0.5"
              />
            ) : (
              <div className="w-10 h-10 rounded-md bg-slate-900 text-white flex items-center justify-center shadow-sm">
                <Building2 className="w-5 h-5" />
              </div>
            )}
          </div>
          <h1 className="text-base font-semibold text-slate-900 tracking-tight">
            {organizationName || "Patient Services Hub"}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 font-normal">
            {organizationSubtitle || "Operations hub"}
          </p>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="flex items-start gap-2 p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Work email
            </label>
            <input
              type="email"
              required
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@organization.com"
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-900 focus:border-slate-900 transition"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Password
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-900 focus:border-slate-900 transition"
            />
          </div>

          <div className="pt-1">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full flex items-center justify-center gap-2 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium rounded-md shadow-sm transition cursor-pointer"
            >
              <span>{isSubmitting ? "Authenticating..." : "Sign in to operations"}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {isInstalled === false && (
            <div className="pt-3 text-center border-t border-slate-100">
              <a
                href="/setup"
                className="text-xs text-blue-600 hover:underline font-medium"
              >
                First-time setup? Initialize administrator account
              </a>
            </div>
          )}
        </form>

        {/* Security Notice Footer */}
        <div className="px-6 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
          <ShieldCheck className="w-3.5 h-3.5 text-slate-400" />
          <span>Restricted healthcare operations system • HIPAA compliant</span>
        </div>
      </div>
    </div>
  );
}
