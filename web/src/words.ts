/* The words on the screens. Every text is written in English in the code; for guests who chose another language,
   its words are looked up here. Staff screens stay in English. */

let words: Record<string, string> = {};
export let locale = "en-IN";
export let zone: string | undefined;

export function t(text: string, values: Record<string, string | number> = {}) {
  return (words[text] ?? text).replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ""));
}
/** t("{n} guest", "{n} guests") for one and for more. */
export const many = (n: number, one: string, more: string) => t(n === 1 ? one : more, { n });

export function speak(next: string, nextWords: Record<string, string>) {
  words = nextWords;
  // Prices, dates and times always use ordinary digits.
  locale = `${next}-u-nu-latn`;
}
/** Guests read every time as it is at the restaurant, wherever their phone thinks it is. */
export function setZone(next: string) {
  zone = next;
}
/** The date of a moment at the restaurant, and its time as 18:30. */
export const dateOf = (moment: string) => new Date(moment).toLocaleDateString("en-CA", { timeZone: zone });
export const timeOf = (moment: string) => new Date(moment).toLocaleTimeString("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" });
