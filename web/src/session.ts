import { QueryClient, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { ApiError, call, lastCall, type Me, type Session } from "./api";
import { ownAllergens } from "./dishes";
import { lookFirst } from "./kept";
import { speakAs } from "./language";
import { setZone } from "./words";

export const queries = new QueryClient({
  defaultOptions: {
    // "always": without a connection people are told at once. Otherwise the browser would hold on to a payment and send it later by itself.
    queries: { networkMode: "always", retry: (count, error) => count < 2 && error instanceof ApiError && error.code === "offline", staleTime: 10_000 },
    mutations: { networkMode: "always" },
  },
});

export function useSession() {
  return useQuery({
    queryKey: ["session"],
    queryFn: async () => {
      const session = await call<Session>("GET", "session");
      setZone(session.zone, session.day_starts_at);
      ownAllergens(session.allergen_names);
      if (session.me) speakAs(session.me.language);
      return session;
    },
    staleTime: Infinity,
  });
}

export function useMe(): Me {
  const me = useSession().data?.me;
  if (!me) throw new Error("useMe is only for screens behind sign-in");
  return me;
}

/** The sign-in page says why it is there. */
export let endedByItself = false;

/** After sign-in, sign-out or a profile change: keep the new session, drop everything the last person loaded. */
export function setSession(session: Session) {
  if (session.me) endedByItself = false;
  if (queries.getQueryData<Session>(["session"])?.me?.id !== session.me?.id) {
    if (session.me) lookFirst(session.me.id);
    queries.removeQueries({ predicate: (query) => query.queryKey[0] !== "session" });
  }
  queries.setQueryData(["session"], session);
  if (session.me) speakAs(session.me.language);
}

async function checkSession(background: boolean) {
  const before = queries.getQueryData<Session>(["session"])?.me;
  const session = await call<Session>("GET", "session", undefined, background);
  setSession(session);
  if (before && !session.me) endedByItself = true;
}

export const keepSignedIn = () => checkSession(false).catch(() => {});

// Any call can discover that the session has ended or that a password must be chosen.
function onFailure(error: Error) {
  if (error instanceof ApiError && ["signed_out", "change_password_first"].includes(error.code)) {
    checkSession(true).catch(() => {});
  }
}
queries.getQueryCache().config.onError = onFailure;
queries.getMutationCache().config.onError = onFailure;

/** Keeps the session alive while someone is typing, and shows the sign-in screen once it has ended. */
export function useSessionWatch(idleSeconds: number) {
  useEffect(() => {
    let lastTouch = Date.now();
    const touch = () => {
      lastTouch = Date.now();
    };
    const events = ["pointerdown", "keydown"] as const;
    for (const event of events) addEventListener(event, touch);
    const timer = setInterval(() => {
      const quiet = Date.now() - lastCall;
      if (lastTouch > lastCall && quiet > 120_000) checkSession(false).catch(() => {});
      else if (quiet > idleSeconds * 1000) checkSession(true).catch(() => {});
    }, 30_000);
    return () => {
      for (const event of events) removeEventListener(event, touch);
      clearInterval(timer);
    };
  }, [idleSeconds]);
}
