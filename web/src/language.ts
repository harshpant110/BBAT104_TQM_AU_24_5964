import { language, speak } from "./words";

/** What the staff screens speak. For another language: its name here and in server/people/models.py, its words in words. */
export const LANGUAGES: Record<string, string> = { en: "English", hi: "हिन्दी" };
const own = import.meta.glob<{ default: Record<"screens" | "server", Record<string, string>> }>("./words/*.json");
const shared = import.meta.glob<{ default: Record<string, string> }>("./site/words/*.json");
const KEPT = "staff-language";
/** The people in other tabs may read another language. A new tab starts with the last one chosen. */
const kept = () => sessionStorage.getItem(KEPT) ?? localStorage.getItem(KEPT) ?? "en";
const keep = (next: string) => (sessionStorage.setItem(KEPT, next), localStorage.setItem(KEPT, next));

/** Before anything is drawn. Without the words, the screens stay English. */
export async function loadWords() {
  const next = kept();
  if (!own[`./words/${next}.json`]) return void remember().catch(() => {});
  const [{ default: ours }, { default: ofGuests }] = await Promise.all([own[`./words/${next}.json`]!(), shared[`./site/words/${next}.json`]!()]);
  const words = { ...ofGuests, ...ours.screens, ...ours.server };
  speak(next, words, Object.keys(ours.server));
  void remember({ language: next, words, fromServer: Object.keys(ours.server) }).catch(() => {});
}

/** For the messages that this phone shows while the app is closed, see worker.ts. */
async function remember(what?: { language: string; words: Record<string, string>; fromServer: string[] }) {
  if (!("caches" in window)) return; // no https, so no messages either
  const cache = await caches.open("words");
  if (what) await cache.put("/staff/words", new Response(JSON.stringify(what)));
  else await cache.delete("/staff/words");
}

/** For the page where people sign in. */
export function chooseForDevice(next: string) {
  keep(next);
  location.reload();
}

/** Everybody sees their own language, also on a device that somebody else used before. */
export function speakAs(chosen: string) {
  if (!chosen || chosen === kept()) return;
  keep(chosen);
  if (chosen !== language) location.reload();
}
