"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/features/auth/AuthContext";

export default function RootPage() {
  const router = useRouter();
  const { isLoading, isAuthenticated, isInstalled } = useAuth();

  useEffect(() => {
    if (isLoading) return;
    if (isInstalled === false) {
      router.replace("/setup");
      return;
    }
    router.replace(isAuthenticated ? "/dashboard" : "/login");
  }, [isLoading, isAuthenticated, isInstalled, router]);

  return null;
}
