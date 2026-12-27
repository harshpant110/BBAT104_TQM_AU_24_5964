import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { createContext, type ReactNode, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { type Alert, ApiError, call, readFrom, type Session } from "./api";
import { keepPack, sendKept, tellKept, usePack } from "./kept";
import { queries } from "./session";
import { ring } from "./sound";
import { isTouched } from "./touched";
import { t } from "./words";

/** Data that other people change too. It loads again as soon as anything changes on the server. */
export function useLive<T>(path: string, { keep = false, on = true, every = 0 } = {}) {
  return useQuery<T, ApiError>({
    queryKey: ["live", path],
    enabled: on,
    // Loading again by itself is not the person using the app, so it does not keep them signed in.
    queryFn: () => call<T>("GET", path, undefined, queries.getQueryData(["live", path]) !== undefined),
    placeholderData: keep ? keepPreviousData : undefined,
    refetchInterval: every ? every * 1000 : false,
  });
}

/** What is on the screen loads again, or only what was read from the tables that changed. Everything else is forgotten, so nobody ever sees an old figure first. */
export function refresh(changed = ["*"]) {
  queries.removeQueries({ queryKey: ["live"], type: "inactive" });
  return queries.invalidateQueries({ queryKey: ["live"], predicate: ({ queryKey: [, path] }) => isTouched(readFrom.get(String(path)), changed) });
}

/** Something the person does. The button stays busy until the screen shows the result. */
export function useAct<V = void, T = unknown>(run: (values: V) => Promise<T>, done?: (result: T, values: V) => void) {
  const act = useMutation<T, ApiError, V>({
    // `done` as it was at the click. Its later self may already see the screen after the change: a bill with nothing left to pay opened no drawer.
    mutationFn: async (values) => {
      const result = await run(values);
      done?.(result, values);
      return result;
    },
    onSuccess: () => refresh(),
  });
  type Then = { onSuccess?: (result: T) => void; onError?: (error: ApiError) => void; onSettled?: () => void };
  // What comes after one call also comes when its window is closed by then: a message that something worked, or did not.
  const mutate = (values: V, then?: Then) =>
    void act
      .mutateAsync(values)
      .then(then?.onSuccess, then?.onError ?? (() => {}))
      .finally(then?.onSettled);
  return { ...act, mutate };
}

/** Asks the server about once a second whether anything changed. Shows its children once it knows where it stands. */
/** Whether the server answers right now. */
export const Connected = createContext(true);

export function Live({ children }: { children: ReactNode }) {
  const pack = usePack();
  const { pathname } = useLocation();
  const [state, setState] = useState<"starting" | "on" | "off">("starting");
  useEffect(() => {
    let version: number | null = null;
    let failed = 0;
    let timer = 0;
    let over = false;
    async function ask() {
      try {
        const pulse = await call<{ version: number; changed: string[] }>("GET", version === null ? "pulse" : `pulse?since=${version}`, undefined, true);
        if (over) return;
        if (version !== null && pulse.version !== version) void refresh(pulse.changed);
        version = pulse.version;
        failed = 0;
        setState("on");
        const session = queries.getQueryData<Session>(["session"]);
        if (session?.me) void sendKept(session.me.id).then(() => (void tellKept(), keepPack(session, pulse.version)));
      } catch (error) {
        if (over) return;
        if (error instanceof ApiError && error.code === "signed_out") refresh();
        else if (++failed > 1) setState("off");
      }
      timer = window.setTimeout(ask, document.hidden ? 3000 : 1000);
    }
    ask();
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, []);
  return (
    <>
      {state === "off" && (
        <p role="alert" className="sticky top-0 z-30 bg-destructive px-4 py-2 text-center font-medium text-background">
          {pathname === "/offline" ? t("No connection.") : t("No connection. What you see may be old, and nothing is sent.")}{" "}
          {pack && pathname !== "/offline" && (
            <Link to="/offline" className="whitespace-nowrap underline">
              {t("Go on without a connection")}
            </Link>
          )}
        </p>
      )}
      {state !== "starting" && <Connected value={state === "on"}>{children}</Connected>}
    </>
  );
}

/** Draws the screen again now and then, for anything that shows how long something takes. */
export function useTick(ms: number) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), ms);
    return () => clearInterval(timer);
  }, [ms]);
}

export const useAlerts = () => useLive<{ alerts: Alert[] }>("alerts").data?.alerts ?? [];
export const useUnread = () => useLive<{ unread: number }>("alerts").data?.unread ?? 0;

/** New alerts ring. What they say is under the bell, see Shell.tsx. */
export function Alerts() {
  const alerts = useAlerts();
  const loaded = useLive("alerts").isSuccess;
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!loaded) return;
    const fresh = alerts.filter((alert) => known.current && !known.current.has(alert.key));
    known.current = new Set([...(known.current ?? []), ...alerts.map((alert) => alert.key)]);
    if (fresh.length) ring(fresh.some((alert) => alert.kind === "ticket"));
  }, [alerts, loaded]);
  return null;
}
