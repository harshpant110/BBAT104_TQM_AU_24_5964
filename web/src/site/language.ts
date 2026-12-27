import { useSyncExternalStore } from "react";
import { language, speak } from "../words";

/** Each by its own name, so everybody finds theirs. */
export const LANGUAGES: Record<string, string> = {
  en: "English",
  zh: "中文（简体）",
  hi: "हिन्दी",
  es: "Español",
  fr: "Français",
  ar: "العربية",
  bn: "বাংলা",
  pt: "Português (Brasil)",
  ru: "Русский",
  ur: "اردو",
  id: "Bahasa Indonesia",
  de: "Deutsch",
  ja: "日本語",
  mr: "मराठी",
  te: "తెలుగు",
  tr: "Türkçe",
  ta: "தமிழ்",
  vi: "Tiếng Việt",
  ko: "한국어",
  it: "Italiano",
}; // prettier-ignore
const files = import.meta.glob<{ default: Record<string, string> }>("./words/*.json");
const KEPT = "guest-language";
const waiting = new Set<() => void>();

/** What this device chose before, or else what its owner set the phone to. */
function usual() {
  const kept = localStorage.getItem(KEPT);
  return [kept, ...navigator.languages.map((one) => one.slice(0, 2))].find((one) => one && one in LANGUAGES) ?? "en";
}

/** Only the words of the chosen language are loaded. Without them the page stays in the language it has. */
export async function choose(next = usual(), keep = true) {
  if (next !== language) {
    speak(next, next === "en" ? {} : (await files[`./words/${next}.json`]!()).default);
    for (const tell of waiting) tell();
  }
  if (keep) localStorage.setItem(KEPT, next);
}

const listen = (tell: () => void) => {
  waiting.add(tell);
  return () => void waiting.delete(tell);
};
/** Draws a page again when somebody chooses another language. */
export const useLanguage = () => useSyncExternalStore(listen, () => language);
