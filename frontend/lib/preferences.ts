"use client";

import { apiClient } from "@/lib/api";

export interface UserPreferences {
  default_queue_scope: "mine" | "team";
  default_practice_id: string | null;
  default_call_outcome: string;
  voicemail_followup_business_days: number;
  callback_default_business_days: number;
}

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  default_queue_scope: "mine",
  default_practice_id: null,
  default_call_outcome: "Voicemail",
  voicemail_followup_business_days: 1,
  callback_default_business_days: 1,
};

let cachedPrefs: UserPreferences | null = null;
let cachedUserId: string | null = null;

if (typeof window !== "undefined") {
  window.addEventListener("auth_caches_clear", () => {
    cachedPrefs = null;
    cachedUserId = null;
  });
}

/** Adds N business days (skipping Saturday & Sunday) to an ISO YYYY-MM-DD calendar date. */
export function addBusinessDays(isoDate: string, businessDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((isoDate || "").trim());
  if (!m || businessDays <= 0) return "";
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  let remaining = Math.floor(businessDays);
  while (remaining > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) {
      remaining -= 1;
    }
  }
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const da = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${da}`;
}

export async function fetchUserPreferences(
  userId?: string | null,
  force = false
): Promise<UserPreferences> {
  const uid = userId || null;
  if (!force && cachedPrefs && cachedUserId === uid) {
    return cachedPrefs;
  }
  const data = await apiClient.get<UserPreferences>("/users/me/preferences");
  const normalized: UserPreferences = {
    default_queue_scope: data?.default_queue_scope === "team" ? "team" : "mine",
    default_practice_id: data?.default_practice_id || null,
    default_call_outcome: data?.default_call_outcome || "Voicemail",
    voicemail_followup_business_days:
      typeof data?.voicemail_followup_business_days === "number"
        ? data.voicemail_followup_business_days
        : 1,
    callback_default_business_days:
      typeof data?.callback_default_business_days === "number"
        ? data.callback_default_business_days
        : 1,
  };
  cachedPrefs = normalized;
  cachedUserId = uid;
  return normalized;
}

export async function saveUserPreferences(
  patch: Partial<UserPreferences>,
  userId?: string | null,
  emitEvent = true
): Promise<UserPreferences> {
  const data = await apiClient.patch<UserPreferences>("/users/me/preferences", patch);
  const normalized: UserPreferences = {
    default_queue_scope: data?.default_queue_scope === "team" ? "team" : "mine",
    default_practice_id: data?.default_practice_id || null,
    default_call_outcome: data?.default_call_outcome || "Voicemail",
    voicemail_followup_business_days:
      typeof data?.voicemail_followup_business_days === "number"
        ? data.voicemail_followup_business_days
        : 1,
    callback_default_business_days:
      typeof data?.callback_default_business_days === "number"
        ? data.callback_default_business_days
        : 1,
  };
  cachedPrefs = normalized;
  cachedUserId = userId || null;
  if (emitEvent && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("user_preferences_updated", { detail: normalized }));
  }
  return normalized;
}
