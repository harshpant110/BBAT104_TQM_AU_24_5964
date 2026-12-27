/* The words on the screens. Every text is written in English in the code; for people who chose another language,
   its words are looked up here. Those of guests are in site/words, those of the staff in words, and scripts/check-words.mjs finds what they miss. */

let words: Record<string, string> = {};
let heard = new Map<string, string>();
/** Sentences with something in them, such as an amount, to find them again in what the server says. */
let patterns: { key: string; names: string[]; fits: RegExp; short: boolean }[] = [];
export let language = "en";
export let locale = "en-GB";
const rightToLeft = ["ar", "ur"];
export let zone: string | undefined;

type Filled = string | number | boolean | null | undefined;
export function t(text: string, values: Record<string, Filled> = {}) {
  // Between Arabic words, a phone number or an English name keeps its own direction.
  const [from, to] = rightToLeft.includes(language) ? ["\u2068", "\u2069"] : ["", ""];
  return (words[text] ?? text).replace(/\{(\w+)\}/g, (_, name) => {
    const value = values[name];
    return value === undefined || value === null || typeof value === "boolean" ? "" : from + String(value) + to; // as React does
  });
}
/** t("{n} guest", "{n} guests") for one and for more. */
export const many = (n: number, one: string, more: string) => t(n === 1 ? one : more, { n });

/** For texts that only the staff see, in files that the pages of guests use too. */
export const ours = t;

/** What the server says. It writes English, so its sentences are looked up here. One we do not know stays as it is. */
export function said(text: string): string {
  if (language === "en" || words[text]) return words[text] ?? text;
  let answer = heard.get(text);
  if (answer === undefined) heard.set(text, (answer = lookUp(text)));
  return answer;
}
function lookUp(text: string): string {
  for (const { key, names, fits, short } of patterns) {
    const found = fits.exec(text);
    // “{since} to {until}” is a period or a time, but not “Rickshaw to the market”, which somebody typed.
    if (found && (!short || found.slice(1).every((part) => /\d/.test(part) || words[part])))
      return t(key, Object.fromEntries(names.map((name, i) => [name, said(found[i + 1]!)])));
  }
  const sentences = text.split(/(?<=[.?!]) /);
  return sentences.length > 1 ? sentences.map(said).join(" ") : text;
}

export function speak(next: string, nextWords: Record<string, string>, fromServer: string[] = []) {
  words = nextWords;
  heard = new Map();
  language = next;
  patterns = [...new Set([...Object.keys(words).filter((key) => key.endsWith(".") || key === "Table {name}"), ...fromServer])]
    .map((key) => ({ key, fixed: key.replace(/\{\w+\}/g, "").trim() }))
    .filter(({ key, fixed }) => key.includes("{") && fixed)
    .sort((a, b) => b.fixed.length - a.fixed.length)
    .map(({ key, fixed }) => ({
      key,
      short: /^[a-z ]{1,4}$/.test(fixed),
      names: [...key.matchAll(/\{(\w+)\}/g)].map((found) => found[1]!),
      fits: new RegExp(`^${key.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\w+\}/g, "(.*?)")}$`),
    }));
  // Prices, dates and times always use ordinary digits.
  locale = next === "en" ? "en-GB" : `${next}-u-nu-latn`;
  if (typeof document === "undefined") return; // behind the pages, see worker.ts
  document.documentElement.lang = next === "en" ? "en-IN" : next;
  document.documentElement.dir = rightToLeft.includes(next) ? "rtl" : "ltr";
}
/** Guests read every time as it is at the restaurant, wherever their phone thinks it is. */
export function setZone(next: string, dayStartsAt = 0) {
  zone = next;
  startsAt = dayStartsAt;
}
let startsAt = 0;
/** The working day at the restaurant, today or so many days later. Work after midnight still belongs to the evening before. */
export const workingDay = (later = 0) => new Date(Date.now() + later * 86_400_000 - startsAt * 3_600_000).toLocaleDateString("en-CA", { timeZone: zone });
/** The date of a moment at the restaurant, and its time as 18:30. */
export const dateOf = (moment: string) => new Date(moment).toLocaleDateString("en-CA", { timeZone: zone });
export const timeOf = (moment: string) => new Date(moment).toLocaleTimeString("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" });
