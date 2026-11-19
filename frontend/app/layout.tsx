import "./globals.css";
import React from "react";
import { AuthProvider } from "@/features/auth/AuthContext";

export const metadata = {
  title: "Patient Services Operations Hub | The Billing Tree",
  description: "Internal patient interaction tracking and daily production system",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="antialiased min-h-screen bg-slate-50 text-slate-900 font-sans">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
