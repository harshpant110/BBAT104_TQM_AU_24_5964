"use client";

import { useEffect } from "react";
import { api } from "@/lib/api";
import { isIdle, keepsAlive, pingInterval, shouldPing } from "@/lib/idle-session";

const INPUT_EVENTS = ["pointerdown", "keydown", "touchstart", "wheel"] as const;

/**
 * RestroFlow staff idle timeout. Reports real use to the server (which extends the session)
 * and, once the screen has been left alone past the limit, asks the server: its 401
 * SESSION_IDLE sends the shell to the sign-in page. Polling and live updates never count
 * as use. The kitchen display keeps itself signed in.
 */
export function useIdleSession(timeoutMinutes: number | undefined, pathname: string) {
  useEffect(() => {
    if (!timeoutMinutes) return;
    let lastInput = Date.now();
    let lastPing = Date.now();
    let asked = false;
    const every = pingInterval(timeoutMinutes);
    const ping = () => {
      lastPing = Date.now();
      void api.post("/auth/activity").catch(() => undefined);
    };
    const onInput = () => {
      lastInput = Date.now();
      asked = false;
      if (shouldPing(lastInput, lastInput, lastPing, every)) ping();
    };
    for (const e of INPUT_EVENTS) window.addEventListener(e, onInput, { passive: true, capture: true });
    const timer = window.setInterval(() => {
      const now = Date.now();
      if (keepsAlive(pathname)) {
        if (shouldPing(now, now, lastPing, every)) ping();
        return;
      }
      if (shouldPing(now, lastInput, lastPing, every)) ping();
      else if (!asked && isIdle(now, lastInput, timeoutMinutes)) {
        asked = true;
        void api.get("/auth/me").catch(() => undefined);
      }
    }, Math.min(15_000, every));
    return () => {
      for (const e of INPUT_EVENTS) window.removeEventListener(e, onInput, { capture: true });
      window.clearInterval(timer);
    };
  }, [timeoutMinutes, pathname]);
}
