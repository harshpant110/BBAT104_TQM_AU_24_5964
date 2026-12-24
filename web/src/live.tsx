import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { type Alert, ApiError, call, type Session } from "./api";
import { keepPack, sendKept, tellKept, usePack } from "./kept";
import { queries } from "./session";
import { ring } from "./sound";
import { said, t } from "./words";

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

/** What is on the screen loads again. Everything else is forgotten, so nobody ever sees an old figure first. */
export function refresh() {
  queries.removeQueries({ queryKey: ["live"], type: "inactive" });
  return queries.invalidateQueries({ queryKey: ["live"] });
}

/** Something the person does. The button stays busy until the screen shows the result. */
export function useAct<V = void, T = unknown>(run: (values: V) => Promise<T>, done?: (result: T) => void) {
  return useMutation<T, ApiError, V>({
    mutationFn: run,
    onSuccess: (result) => {
      done?.(result);
      return refresh();
    },
  });
}

/** Asks the server about once a second whether anything changed. Shows its children once it knows where it stands. */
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
        const pulse = await call<{ version: number }>("GET", "pulse", undefined, true);
        if (over) return;
        if (version !== null && pulse.version !== version) refresh();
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
        <p role="alert" className="sticky top-0 z-30 bg-bad px-4 py-2 text-center font-medium text-ground">
          {pathname === "/offline" ? t("No connection.") : t("No connection. What you see may be old, and nothing is sent.")}{" "}
          {pack && pathname !== "/offline" && (
            <Link to="/offline" className="whitespace-nowrap underline">
              {t("Go on without a connection")}
            </Link>
          )}
        </p>
      )}
      {state !== "starting" && children}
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

/** New alerts: a sound, and a note that leads to the right screen. */
export function Alerts() {
  const alerts = useAlerts();
  const loaded = useLive("alerts").isSuccess;
  const known = useRef<Set<string> | null>(null);
  const [notes, setNotes] = useState<Alert[]>([]);

  useEffect(() => {
    if (!loaded) return;
    const fresh = alerts.filter((alert) => known.current && !known.current.has(alert.key));
    known.current = new Set([...(known.current ?? []), ...alerts.map((alert) => alert.key)]);
    // A note goes away by itself once the thing is dealt with, whoever did it.
    setNotes((old) => [...old.filter((note) => alerts.some((alert) => alert.key === note.key)), ...fresh].slice(-4));
    // Notes lie over the screen, so they leave soon. The numbers in the menu stay until the thing is done.
    if (fresh.length) setTimeout(() => setNotes((old) => old.filter((note) => !fresh.includes(note))), 10_000);
    if (fresh.length) ring(fresh.some((alert) => alert.kind === "ticket"));
  }, [alerts, loaded]);

  const { pathname } = useLocation();
  const read = useAct((key: string) => call("POST", "notes/read", { keys: [key] }));
  const drop = (key: string) => setNotes((old) => old.filter((note) => note.key !== key));
  return (
    <div role="status" className="pointer-events-none fixed inset-x-3 top-3 z-20 grid gap-2 md:top-auto md:end-4 md:bottom-4 md:start-auto md:w-96">
      {/* On the kitchen screen the ticket itself is the message. */}
      {notes.filter((note) => note.kind !== "ticket" || note.to !== pathname).map((note) => (
        <div key={note.key} className="pointer-events-auto flex w-full items-stretch rounded-md border border-accent bg-panel shadow-lg shadow-black/30">
          <Link to={note.to} onClick={() => (drop(note.key), read.mutate(note.key))} className="min-w-0 flex-1 px-4 py-3 font-medium hover:bg-raised">
            {said(note.text)}
          </Link>
          <button type="button" onClick={() => drop(note.key)} aria-label={t("Hide: {text}", { text: said(note.text) })} className="px-4 text-xl text-quiet hover:bg-raised">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

