// Opaque per-tab session-slot selector.
// Only a random slot identifier (never a JWT or credential) lives in
// sessionStorage, which browsers isolate per tab. The backend maps each
// validated slot to its own HttpOnly cookie (`nodedr_session_s_<slot>`), so
// multiple roles can stay authenticated simultaneously inside one browser
// profile without weakening HttpOnly or RBAC protections.

export const SESSION_SLOT_HEADER = "X-RestroFlow-Session-Slot";
export const SESSION_SLOT_STORAGE_KEY = "restroflow.sessionSlot";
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

/** Return this tab's opaque session slot, creating one if absent or invalid. */
export function getSessionSlot(storage?: Storage | null): string | null {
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
    const created = mintSessionSlot();
    target.setItem(SESSION_SLOT_STORAGE_KEY, created);
    return created;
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

/** Remove this tab's slot ID (called on logout). */
export function clearSessionSlot(storage?: Storage | null): void {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== "undefined"
        ? window.sessionStorage
        : null;
  if (!target) return;
  try {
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
