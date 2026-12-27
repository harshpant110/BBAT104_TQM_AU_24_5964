import { useMutation } from "@tanstack/react-query";
import { type ApiError, call, type Me, type Session } from "./api";
import { queries } from "./session";

/* The colours of the staff screens. Everybody has their own, kept with their account; style.css holds the colours themselves. */
type Mode = "light" | "dark";
export const THEMES = [
  { id: "default-light", mode: "light", both: false, colours: ["#f7f7f5", "#ffffff", "#27272a", "#ececee", "#e4e4e7", "#18181b"] },
  { id: "midnight-dark", mode: "dark", both: false, colours: ["#111114", "#19191e", "#a18aff", "#30284b", "#34343c", "#f4f4f5"] },
  { id: "ocean-blue", mode: "light", both: true, colours: ["#f3f7fb", "#ffffff", "#0369a1", "#e0f2fe", "#d6e3ef", "#0f172a"] },
  { id: "emerald-green", mode: "light", both: true, colours: ["#f3f8f5", "#ffffff", "#047857", "#d1fae5", "#cfe0d7", "#102018"] },
  { id: "violet", mode: "light", both: true, colours: ["#f6f5fa", "#ffffff", "#6d4aff", "#f0ebff", "#e2dcee", "#18181b"] },
] as const satisfies { id: string; mode: Mode; both: boolean; colours: string[] }[];
type Look = { theme: string; theme_mode: string };
const themeOf = (id: string) => THEMES.find((theme) => theme.id === id) ?? THEMES[1];
const modeOf = (look: Look): Mode => (themeOf(look.theme).both && look.theme_mode ? (look.theme_mode as Mode) : themeOf(look.theme).mode);

/** Before sign-in everybody sees Midnight Dark. The tab remembers its look, so loading it again does not flash, see public/theme.js. */
export function showTheme(me: Me | null) {
  const look = me ?? { theme: "midnight-dark", theme_mode: "" };
  Object.assign(document.documentElement.dataset, { theme: themeOf(look.theme).id, mode: modeOf(look) });
  if (me) {
    sessionStorage.setItem("theme", look.theme);
    sessionStorage.setItem("mode", modeOf(look));
  } else {
    sessionStorage.removeItem("theme");
    sessionStorage.removeItem("mode");
  }
}

/** Shows a choice at once and saves it. When that fails, the old look comes back. */
export function useTheme(me: Me) {
  const show = (look: Look) => {
    queries.setQueryData<Session>(["session"], (session) => (session?.me ? { ...session, me: { ...session.me, ...look } } : session));
    showTheme({ ...me, ...look });
  };
  const save = useMutation<unknown, ApiError, Look, Look>({
    scope: { id: "theme" },
    mutationFn: (look) => call("PUT", "me/theme", look),
    onMutate: (look) => {
      show(look);
      return { theme: me.theme, theme_mode: me.theme_mode };
    },
    onError: (_error, _look, before) => before && show(before),
  });
  const mode = modeOf(me);
  /** The plain light and the plain dark theme change into each other; the coloured ones have both sides. */
  const setMode = (next: Mode) =>
    save.mutate(
      themeOf(me.theme).both ? { theme: me.theme, theme_mode: next } : { theme: next === "dark" ? "midnight-dark" : "default-light", theme_mode: "" },
    );
  return { active: themeOf(me.theme), mode, setMode, choose: (theme: string) => save.mutate({ theme, theme_mode: "" }), save };
}
