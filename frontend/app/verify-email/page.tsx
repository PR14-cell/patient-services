"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { apiClient } from "@/lib/api";
import { MailCheck, AlertCircle, Loader2 } from "lucide-react";

function VerifyEmailContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") || "";
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState("Verifying your email address...");

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setMessage("Verification token is missing from the link.");
      return;
    }
    apiClient
      .post<{ status: string; message: string }>("/auth/verify-email", { token })
      .then((res) => {
        setStatus("success");
        setMessage(res.message || "Your email address has been verified.");
      })
      .catch((err: any) => {
        setStatus("error");
        setMessage(err?.message || "Verification link is invalid or has expired.");
      });
  }, [token]);

  return (
    <div className="p-6 text-center space-y-3 text-xs">
      {status === "loading" && (
        <>
          <Loader2 className="w-8 h-8 animate-spin text-slate-600 mx-auto" />
          <p className="text-slate-600">{message}</p>
        </>
      )}
      {status === "success" && (
        <>
          <MailCheck className="w-9 h-9 text-emerald-600 mx-auto" />
          <h2 className="text-sm font-semibold text-slate-900">Email Verified</h2>
          <p className="text-slate-600">{message}</p>
        </>
      )}
      {status === "error" && (
        <>
          <AlertCircle className="w-9 h-9 text-red-600 mx-auto" />
          <h2 className="text-sm font-semibold text-slate-900">Verification Failed</h2>
          <p className="text-red-700">{message}</p>
        </>
      )}

      <div className="pt-3 border-t border-slate-100">
        <Link
          href="/login"
          className="inline-block px-4 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md font-medium"
        >
          Go to sign in
        </Link>
      </div>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <div className="min-h-screen w-screen flex flex-col justify-center items-center bg-slate-50 p-4 font-sans text-slate-900">
      <div className="w-full max-w-sm bg-white rounded-md shadow-sm border border-slate-200 overflow-hidden">
        <div className="px-6 pt-6 pb-4 text-center border-b border-slate-100">
          <h1 className="text-base font-semibold text-slate-900 tracking-tight">
            Email Verification
          </h1>
        </div>
        <Suspense fallback={<div className="p-6 text-center text-xs text-slate-400">Loading...</div>}>
          <VerifyEmailContent />
        </Suspense>
      </div>
    </div>
  );
}
