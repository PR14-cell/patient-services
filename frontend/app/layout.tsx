import "./globals.css";
import React from "react";
import { AuthProvider } from "@/features/auth/AuthContext";
import { OrganizationProvider } from "@/features/organization/OrganizationContext";

export const metadata = {
  title: "Patient Services Operations Hub",
  description: "Enterprise healthcare operations and employee daily production platform",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="antialiased min-h-screen bg-slate-50 text-slate-900 font-sans">
        <AuthProvider>
          <OrganizationProvider>{children}</OrganizationProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
