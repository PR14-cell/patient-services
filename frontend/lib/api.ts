/**
 * Centralized API client for Patient Services Operations Hub.
 * Manages credentialed requests, CSRF token propagation, session lock (423), and error handling.
 */

export function getApiBaseUrl(): string {
  if (typeof window === "undefined") {
    const rawInternal = process.env.INTERNAL_API_URL || "http://backend:8000";
    const base = rawInternal.replace(/\/+$/, "");
    return base.endsWith("/api/v1") ? base : `${base}/api/v1`;
  }

  const envUrl = process.env.NEXT_PUBLIC_API_BASE_URL || process.env.NEXT_PUBLIC_API_URL;

  if (envUrl && envUrl.startsWith("/")) {
    return envUrl.replace(/\/+$/, "");
  }

  if (envUrl && (envUrl.startsWith("http://") || envUrl.startsWith("https://"))) {
    try {
      const parsed = new URL(envUrl);
      const isEnvLocalhost =
        parsed.hostname === "localhost" ||
        parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "0.0.0.0";
      const isBrowserLocalhost =
        window.location.hostname === "localhost" ||
        window.location.hostname === "127.0.0.1" ||
        window.location.hostname === "[::1]";

      // Only use an explicit localhost API URL when actually browsing on localhost
      if (!isEnvLocalhost || isBrowserLocalhost) {
        return envUrl.replace(/\/+$/, "");
      }
    } catch {
      // Fall through to same-origin proxy
    }
  }

  // Same-origin relative path works on any IP, hostname, port, or reverse proxy
  return "/api/v1";
}

export function resolveApiUrl(endpoint: string): string {
  if (endpoint.startsWith("http://") || endpoint.startsWith("https://")) {
    return endpoint;
  }
  const base = getApiBaseUrl().replace(/\/+$/, "");
  let path = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;

  if (base.endsWith("/api/v1")) {
    if (path.startsWith("/api/v1/")) {
      path = path.substring(7);
    }
    return `${base}${path}`;
  }

  if (!path.startsWith("/api/v1")) {
    path = `/api/v1${path}`;
  }
  return `${base}${path}`;
}

export interface ApiErrorPayload {
  code: string;
  message: string;
  details?: unknown[];
  request_id?: string;
}

export class ApiException extends Error {
  status: number;
  errorPayload: ApiErrorPayload;

  constructor(status: number, errorPayload: ApiErrorPayload) {
    super(errorPayload.message || "An API error occurred");
    this.status = status;
    this.errorPayload = errorPayload;
    this.name = "ApiException";
  }
}

export { ApiException as ApiError };

function getCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(new RegExp("(^|;\\s*)(" + name + ")=([^;]*)"));
  return match ? decodeURIComponent(match[3]) : null;
}

export async function apiClient<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const url = resolveApiUrl(endpoint);

  const headers = new Headers(options.headers || {});
  if (!headers.has("Content-Type") && !(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  headers.set("X-Requested-With", "XMLHttpRequest");

  const csrfToken = getCookie("csrf_token");
  if (csrfToken && !headers.has("X-CSRF-Token")) {
    headers.set("X-CSRF-Token", csrfToken);
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      headers,
      credentials: "include",
    });
  } catch (fetchErr: any) {
    const method = (options.method || "GET").toUpperCase();
    const isIdempotent = method === "GET" || method === "HEAD" || method === "OPTIONS";
    if (isIdempotent && typeof window !== "undefined") {
      try {
        if (url.startsWith("http://") || url.startsWith("https://")) {
          const parsed = new URL(url);
          const relativeUrl = parsed.pathname + parsed.search;
          response = await fetch(relativeUrl, {
            ...options,
            headers,
            credentials: "include",
          });
        } else {
          // Single quick retry for transient network hiccups on idempotent GETs
          await new Promise((resolve) => setTimeout(resolve, 250));
          response = await fetch(url, {
            ...options,
            headers,
            credentials: "include",
          });
        }
      } catch {
        throw fetchErr;
      }
    } else {
      throw fetchErr;
    }
  }

  if (response.status === 204) {
    return {} as T;
  }

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const errorDetail = typeof (data?.detail || data?.error?.message) === "string"
      ? (data.detail || data.error.message)
      : "";
    const isCredentialRejection =
      endpoint.includes("/auth/login") ||
      endpoint.includes("/auth/otp/verify") ||
      endpoint.includes("/auth/otp/resend") ||
      (endpoint.includes("/auth/unlock") && errorDetail.toLowerCase().includes("incorrect password"));
    if (response.status === 423 && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("workstation_locked"));
    }
    if (response.status === 401 && !isCredentialRejection && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("auth_session_expired"));
    }
    const errorPayload: ApiErrorPayload = data.error || {
      code: `HTTP_${response.status}`,
      message: data.detail || response.statusText || "Request failed",
    };
    throw new ApiException(response.status, errorPayload);
  }

  return data as T;
}

apiClient.get = function <T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  return apiClient<T>(endpoint, { ...options, method: "GET" });
};

apiClient.post = function <T>(
  endpoint: string,
  body?: unknown,
  options: RequestInit = {}
): Promise<T> {
  return apiClient<T>(endpoint, {
    ...options,
    method: "POST",
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
};

apiClient.patch = function <T>(
  endpoint: string,
  body?: unknown,
  options: RequestInit = {}
): Promise<T> {
  return apiClient<T>(endpoint, {
    ...options,
    method: "PATCH",
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
};

apiClient.put = function <T>(
  endpoint: string,
  body?: unknown,
  options: RequestInit = {}
): Promise<T> {
  return apiClient<T>(endpoint, {
    ...options,
    method: "PUT",
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
};

apiClient.delete = function <T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  return apiClient<T>(endpoint, { ...options, method: "DELETE" });
};

/** Fetches a binary/blob response with full CSRF, 423 lock, and 401 expiry handling. */
export async function apiFetchBlob(
  endpoint: string,
  options: RequestInit = {}
): Promise<{ blob: Blob; response: Response }> {
  const url = resolveApiUrl(endpoint);
  const headers = new Headers(options.headers || {});
  headers.set("X-Requested-With", "XMLHttpRequest");
  const csrfToken = getCookie("csrf_token");
  if (csrfToken && !headers.has("X-CSRF-Token")) {
    headers.set("X-CSRF-Token", csrfToken);
  }

  const response = await fetch(url, {
    ...options,
    method: options.method || "GET",
    headers,
    credentials: "include",
  });

  if (!response.ok) {
    if (response.status === 423 && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("workstation_locked"));
    }
    if (response.status === 401 && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("auth_session_expired"));
    }
    const errData = await response.json().catch(() => ({}));
    const errorPayload: ApiErrorPayload = errData.error || {
      code: `HTTP_${response.status}`,
      message: errData.detail || response.statusText || `Request failed (HTTP ${response.status})`,
    };
    throw new ApiException(response.status, errorPayload);
  }

  const blob = await response.blob();
  return { blob, response };
}
