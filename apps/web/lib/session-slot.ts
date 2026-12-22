// Opaque per-tab session-slot selector.
// Only a random slot identifier (never a JWT or credential) lives in
// sessionStorage, which browsers isolate per tab. The backend maps each
// validated slot to its own HttpOnly cookie (`nodedr_session_s_<slot>`), so
// multiple roles can stay authenticated simultaneously inside one browser
// profile without weakening HttpOnly or RBAC protections.

export const SESSION_SLOT_HEADER = "X-RestroFlow-Session-Slot";
export const SESSION_SLOT_STORAGE_KEY = "restroflow.sessionSlot";
/** localStorage: the slot that signed in last, so a tab opened from a typed address or a link starts signed in. */
export const LAST_SESSION_SLOT_KEY = "restroflow.lastSessionSlot";
export const SESSION_SLOT_PATTERN = /^[0-9a-f]{16,32}$/;

/** Generate a fresh 96-bit lowercase hex slot ID. */
export function mintSessionSlot(): string {
  const bytes = new Uint8Array(12);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    throw new Error("Secure random generator unavailable");
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The browser-wide store, used only together with the real sessionStorage (tests pass their own). */
function sharedStorage(storage?: Storage | null): Storage | null {
  if (storage !== undefined || typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Return this tab's opaque session slot: its own, else the last one signed in, else a new one. */
export function getSessionSlot(storage?: Storage | null, shared = sharedStorage(storage)): string | null {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== "undefined"
        ? window.sessionStorage
        : null;
  if (!target) return null;
  try {
    const existing = target.getItem(SESSION_SLOT_STORAGE_KEY);
    if (existing && SESSION_SLOT_PATTERN.test(existing)) return existing;
    const last = shared?.getItem(LAST_SESSION_SLOT_KEY);
    const slot = last && SESSION_SLOT_PATTERN.test(last) ? last : mintSessionSlot();
    target.setItem(SESSION_SLOT_STORAGE_KEY, slot);
    return slot;
  } catch {
    return null;
  }
}

/**
 * Rotate to a brand-new slot ID before signing in.
 * Prevents session fixation and guarantees a duplicated tab logging in as a
 * different role never overwrites the source tab's HttpOnly session cookie.
 */
export function rotateSessionSlot(storage?: Storage | null): string | null {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== "undefined"
        ? window.sessionStorage
        : null;
  if (!target) return null;
  try {
    const created = mintSessionSlot();
    target.setItem(SESSION_SLOT_STORAGE_KEY, created);
    return created;
  } catch {
    return null;
  }
}

/** Point new tabs at this tab's slot. Only after the sign-in succeeded: a refused one has no session. */
export function rememberSessionSlot(storage?: Storage | null, shared = sharedStorage(storage)): void {
  const slot = getSessionSlot(storage, shared);
  try {
    if (slot) shared?.setItem(LAST_SESSION_SLOT_KEY, slot);
  } catch {
    // storage blocked
  }
}

/** Remove this tab's slot ID (called on logout). */
export function clearSessionSlot(storage?: Storage | null, shared = sharedStorage(storage)): void {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== "undefined"
        ? window.sessionStorage
        : null;
  if (!target) return;
  try {
    const own = target.getItem(SESSION_SLOT_STORAGE_KEY);
    if (own && shared?.getItem(LAST_SESSION_SLOT_KEY) === own) shared.removeItem(LAST_SESSION_SLOT_KEY);
    target.removeItem(SESSION_SLOT_STORAGE_KEY);
  } catch {
    // storage blocked
  }
}

/** Header object selecting this tab's HttpOnly session cookie slot. */
export function sessionSlotHeaders(storage?: Storage | null): Record<string, string> {
  const slot = getSessionSlot(storage);
  return slot ? { [SESSION_SLOT_HEADER]: slot } : {};
}

/** Socket.IO handshake auth callback bound to this tab's live slot ID. */
export function socketSessionAuth() {
  return (cb: (data: { sessionSlot?: string }) => void) => {
    const slot = getSessionSlot();
    cb(slot ? { sessionSlot: slot } : {});
  };
}

/** Fetch helper that includes credentials plus this tab's session slot header. */
export function fetchWithSession(input: RequestInfo | URL, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  const slot = getSessionSlot();
  if (slot) headers.set(SESSION_SLOT_HEADER, slot);
  return fetch(input, {
    ...init,
    credentials: "include",
    headers,
  });
}

/** Download an authenticated file using this tab's session slot header. */
export async function downloadWithSession(url: string, fallbackName = "download"): Promise<void> {
  const res = await fetchWithSession(url);
  if (!res.ok) {
    throw new Error(`Download failed (${res.status})`);
  }
  const disposition = res.headers.get("content-disposition") ?? "";
  const match = /filename\*?=(?:UTF-8''|")?([^";]+)/i.exec(disposition);
  const filename = match ? decodeURIComponent(match[1].replace(/"/g, "")) : fallbackName;
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
