// RestroFlow staff idle timeout (phase 7). The server decides (it refuses a
// session whose last reported activity is older than STAFF_IDLE_TIMEOUT_MINUTES);
// the browser only reports real use and asks the server once the screen has
// been left alone, so an unattended screen goes back to the sign-in page.

/** At most one activity report a minute per screen, and always well inside the limit. */
export const ACTIVITY_PING_MS = 60_000;
export function pingInterval(timeoutMinutes: number): number {
  return Math.min(ACTIVITY_PING_MS, (timeoutMinutes * 60_000) / 4);
}

/** Wall screens nobody touches for long stretches (the kitchen display) stay signed in. */
const KEEP_ALIVE_PREFIXES = ["/kds"];

export function keepsAlive(pathname: string): boolean {
  return KEEP_ALIVE_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** Report activity when the person used the screen since the last report, and the interval has passed. */
export function shouldPing(now: number, lastInput: number, lastPing: number, interval = ACTIVITY_PING_MS): boolean {
  return lastInput > lastPing && now - lastPing >= interval;
}

export function isIdle(now: number, lastInput: number, timeoutMinutes: number): boolean {
  return timeoutMinutes > 0 && now - lastInput > timeoutMinutes * 60_000;
}
