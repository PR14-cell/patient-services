export type ToastType = "success" | "error" | "info";

export interface ToastEventDetail {
  message: string;
  type: ToastType;
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

export function showToast(
  message: string,
  type: ToastType = "success",
  options?: { actionLabel?: string; onAction?: () => void; durationMs?: number }
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<ToastEventDetail>("app_toast", {
      detail: {
        message,
        type,
        actionLabel: options?.actionLabel,
        onAction: options?.onAction,
        durationMs: options?.durationMs,
      },
    })
  );
}
