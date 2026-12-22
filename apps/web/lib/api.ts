import type { ReportedPause } from "./menu-pauses";
import { SESSION_SLOT_HEADER, getSessionSlot } from "./session-slot";

const API_BASE = "/api/v1";

// Calls made by signed-out pages. A 401 there is expected (login form, public
// menu/kiosk), so it must never bounce the user to /login.
const PUBLIC_PREFIXES = ["/auth/", "/public/", "/customer/", "/display/", "/setup"];
const isPublicCall = (path: string) => PUBLIC_PREFIXES.some((p) => path.startsWith(p));

let onUnauthorized: ((code?: string) => void) | null = null;
/** Lets the app shell override the fallback (e.g. React Query cache cleanup). Gets the server's error code (SESSION_IDLE, ...). */
export function setUnauthorizedHandler(fn: ((code?: string) => void) | null) {
  onUnauthorized = fn;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public issues?: unknown,
    public code?: string,
    public pausedItems: ReportedPause[] = [],
  ) {
    super(message);
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  // A FormData body (file upload) must NOT get a manual Content-Type — the
  // browser sets one with the multipart boundary itself; forcing
  // application/json here makes the upload arrive unparseable server-side.
  const isFormData = options.body instanceof FormData;
  const headers = new Headers(options.headers);
  if (!isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const slot = getSessionSlot();
  if (slot) headers.set(SESSION_SLOT_HEADER, slot);
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    credentials: "include",
    headers,
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({ message: res.statusText }));
    if (res.status === 401 && !isPublicCall(path) && typeof window !== "undefined") {
      // The JWT can expire mid-shift. Without this, every query fails 401 but
      // the shell keeps rendering the last cached user and the operator is
      // stuck in error states until they manually navigate to sign-in.
      if (onUnauthorized) onUnauthorized(body.code);
      else window.location.replace(body.code === "SESSION_IDLE" ? "/login?reason=idle" : "/login");
    }
    throw new ApiError(body.message ?? "Request failed", res.status, body.issues, body.code, body.pausedItems);
  }

  if (res.status === 204) return undefined as T;
  // A handler that returns null (e.g. "not clocked in") answers 200 with an
  // empty body, which res.json() would reject as a network failure.
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

export const api = {
  get: <T>(path: string, init?: RequestInit) => request<T>(path, init),
  post: <T>(path: string, body?: unknown, init?: RequestInit) =>
    request<T>(path, { ...init, method: "POST", body: body ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body?: unknown, init?: RequestInit) =>
    request<T>(path, { ...init, method: "PATCH", body: body ? JSON.stringify(body) : undefined }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PUT", body: body ? JSON.stringify(body) : undefined }),
  delete: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "DELETE", body: body ? JSON.stringify(body) : undefined }),
  postForm: <T>(path: string, form: FormData) => request<T>(path, { method: "POST", body: form }),
  upload: <T>(path: string, file: File) => {
    const formData = new FormData();
    formData.append("file", file);
    return request<T>(path, { method: "POST", body: formData });
  },
};
