import { language, speak } from "./words";

/** What the staff screens speak. For another language: its name here and in server/people/models.py, its words in words. */
export const LANGUAGES: Record<string, string> = { en: "English", hi: "हिन्दी" };
const own = import.meta.glob<{ default: Record<"screens" | "server", Record<string, string>> }>("./words/*.json");
const shared = import.meta.glob<{ default: Record<string, string> }>("./site/words/*.json");
const KEPT = "staff-language";
const kept = () => localStorage.getItem(KEPT) ?? "en";

/** Before anything is drawn. Without the words, the screens stay English. */
export async function loadWords() {
  const next = kept();
  if (!own[`./words/${next}.json`]) return;
  const [{ default: ours }, { default: ofGuests }] = await Promise.all([own[`./words/${next}.json`]!(), shared[`./site/words/${next}.json`]!()]);
  speak(next, { ...ofGuests, ...ours.screens, ...ours.server }, Object.keys(ours.server));
}

/** For the page where people sign in. */
export function chooseForDevice(next: string) {
  localStorage.setItem(KEPT, next);
  location.reload();
}

/** Everybody sees their own language, also on a device that somebody else used before. */
export function speakAs(chosen: string) {
  if (!chosen || chosen === kept()) return;
  localStorage.setItem(KEPT, chosen);
  if (chosen !== language) location.reload();
}
