/* The staff screens as an app on a phone: installing it, and messages while it is closed. */
import { call } from "./api";
import { t } from "./words";

const WANTED = "messages";
/** What this browser can do here. An iPhone has messages only once the app is on its home screen; a page without https never has them. */
export const isApp = matchMedia("(display-mode: standalone)").matches || ("standalone" in navigator && navigator.standalone === true);
export const isApple = /iPhone|iPad/.test(navigator.userAgent) || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
export const canGetMessages = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

type Offer = Event & { prompt(): Promise<unknown> };
/** Chrome says when the app can be installed. The button in My account uses it. */
export let offer: Offer | null = null;

export function startPhone() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/staff/worker.js").catch(() => {}); // then without messages
  setTimeout(() => void keepApp().catch(() => {}), 5000); // once everything it needs is there
  addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    offer = event as Offer;
  });
  addEventListener("appinstalled", () => (offer = null));
}

/** Keeps the files of this app on the device, so that it opens without a connection too, see worker.ts. */
async function keepApp() {
  if (!("caches" in window)) return; // no https
  const page = await fetch("/staff/");
  const used = [...(await page.clone().text()).matchAll(/"(\/static\/app\/[^"]+\.(?:js|css))"/g)].map((found) => found[1]!);
  const loaded = new Set(
    performance
      .getEntriesByType("resource")
      .map(({ name }) => new URL(name))
      .filter(({ origin, pathname }) => origin === location.origin && pathname.startsWith("/static/app/"))
      .map(({ pathname }) => pathname),
  );
  if (!page.ok || used.some((path) => !loaded.has(path))) return; // the server has a newer version than what runs here
  const kept = await caches.open("app");
  const missing: string[] = [];
  for (const path of loaded) if (!(await kept.match(path)) || !path.includes("/assets/")) missing.push(path);
  await kept.addAll(missing);
  await kept.put("/staff/", page);
  for (const { url } of await kept.keys()) if (!["/staff/", ...loaded].includes(new URL(url).pathname)) await kept.delete(url);
}

const bytes = (text: string) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (letter) => letter.charCodeAt(0));
const text = (raw: ArrayBuffer | null) =>
  btoa(String.fromCharCode(...new Uint8Array(raw!)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

export type Messages = { key: string; is_on: boolean; is_mine: boolean };

async function subscribe() {
  const { key } = await call<Messages>("GET", "me/messages");
  const { pushManager } = await navigator.serviceWorker.ready;
  const old = await pushManager.getSubscription();
  if (old && text(old.options.applicationServerKey) !== key) await old.unsubscribe(); // our key is new
  const found = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }).catch(() => {
    throw new Error(t("Your browser could not switch on messages. Check that this phone is on the internet, then try again."));
  });
  return call<Messages>("POST", "me/messages", { endpoint: found.endpoint, p256dh: text(found.getKey("p256dh")), auth: text(found.getKey("auth")) }, true);
}

/** Null when the person said no to their browser. */
export async function startMessages() {
  if ((await Notification.requestPermission()) !== "granted") return null;
  const state = await subscribe();
  localStorage.setItem(WANTED, "on");
  return state;
}

export function stopMessages() {
  localStorage.removeItem(WANTED);
  return call<Messages>("POST", "me/messages/off");
}

/** After each sign-in: the messages of this phone go to whoever signed in last. Opening a tab of somebody else again does not change that. */
export async function keepMessages() {
  if (!canGetMessages || localStorage.getItem(WANTED) !== "on" || Notification.permission !== "granted") return;
  await call<Messages>("GET", "me/messages", undefined, true)
    .then(({ is_mine }) => (is_mine ? subscribe() : null))
    .catch(() => {});
}
