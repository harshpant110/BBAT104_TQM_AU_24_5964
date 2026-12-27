/* Runs on the phone behind the staff app, also while the app is closed: it shows what the server sends, and opens the app when there is no connection. */
import { said, speak } from "./words";

type Sent = { title: string; body: string; to: string; tag: string; who?: number };
type Goal = { to: string; who?: number };
/** The few things of a service worker that are used here. Its full types do not go together with those of a page. */
type Asked = { request: Request; respondWith(answer: Promise<Response>): void };
type Worker = {
  addEventListener(name: "fetch", then: (event: Asked) => void): void;
  addEventListener(
    name: "install" | "activate" | "push" | "notificationclick",
    then: (event: { waitUntil(work: Promise<unknown>): void; data?: { json(): Sent } | null; notification: { data: Goal; close(): void } }) => void,
  ): void;
  skipWaiting(): Promise<void>;
  registration: { showNotification(title: string, options: object): Promise<void> };
  clients: {
    claim(): Promise<void>;
    openWindow(url: string): Promise<unknown>;
    matchAll(what: object): Promise<{ url: string; focus(): Promise<unknown>; postMessage(what: object, ports: MessagePort[]): void }[]>;
  };
};
const phone = self as unknown as Worker;

phone.addEventListener("install", (event) => event.waitUntil(phone.skipWaiting()));
phone.addEventListener("activate", (event) => event.waitUntil(phone.clients.claim()));

/* The page put its own files here (see phone.ts). They are only used when the server cannot be reached, so nobody ever works with an old version. */
phone.addEventListener("fetch", (event) => {
  const { method, mode, url } = event.request;
  const { origin, pathname } = new URL(url);
  if (method !== "GET" || origin !== self.origin) return;
  if (mode === "navigate" && /^\/staff(\/|$)/.test(pathname)) event.respondWith(ownFile(event.request, "/staff/"));
  else if (pathname.startsWith("/static/app/")) event.respondWith(ownFile(event.request, pathname));
});

async function ownFile(request: Request, name: string) {
  const answer = await fetch(request).catch(() => null);
  if (answer && answer.status < 500) return answer;
  return (await caches.match(name, { cacheName: "app" })) ?? answer ?? Response.error();
}

phone.addEventListener("push", (event) => {
  if (event.data) event.waitUntil(show(event.data.json()));
});

async function show({ title, body, to, tag, who }: Sent) {
  // The page put the words of its language here (see language.ts), so a message is in the same language as the screens.
  const kept = await caches.match("/staff/words", { cacheName: "words" });
  if (kept) {
    const { language, words, fromServer } = await kept.json();
    speak(language, words, fromServer);
  } else speak("en", {});
  await phone.registration.showNotification(title, { body: said(body), tag, data: { to, who } satisfies Goal, icon: "/staff/icon-192.png" });
}

phone.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(open(event.notification.data));
});

/** In the tab of the person it is for. When they are in none of them, a new one asks them to sign in. */
async function open({ to, who }: Goal) {
  const pages = await phone.clients.matchAll({ type: "window", includeUncontrolled: true });
  const answers = pages
    .filter(({ url }) => new URL(url).pathname.startsWith("/staff"))
    .map(
      (page) =>
        new Promise<typeof page>((mine) => {
          const { port1, port2 } = new MessageChannel();
          port1.onmessage = () => mine(page);
          page.postMessage({ open: to, who }, [port2]);
        }),
    );
  const page = await Promise.race([...answers, new Promise<null>((none) => setTimeout(none, 500, null))]);
  return page ? page.focus() : phone.clients.openWindow(`/staff${to}`);
}
