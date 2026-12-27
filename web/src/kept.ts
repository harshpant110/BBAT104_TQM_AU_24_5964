/* Going on without a connection: what this device takes along for it, and what it keeps until there is one again. */
import { useSyncExternalStore } from "react";
import { ApiError, call, type KitchenTicket, type Menu, type Method, newKey, type Session, type Upi } from "./api";

/** What the person of this device needs to go on, see server/offline/api.py. A part is there when their role has the right for it. */
export type Pack = {
  now: string;
  person_id: number;
  person: string;
  restaurant: string;
  zone: string;
  day_starts_at: number;
  till?: { is_open: boolean; is_needed: boolean };
  collect?: { order_id: number; place: string; bill: string; due: number }[];
  upi?: Upi | null;
  sell?: { menu: Menu; prices: string; rates: Record<string, string>; is_igst: boolean; with_gst?: boolean; round_to_rupee: boolean };
  refund?: { limit: number | null; bills: { bill_id: number; bill: string; place: string; refunded: number; left: Partial<Record<Method, number>> }[] };
  expense?: { categories: string[] };
  kitchen?: KitchenTicket[];
  /** How far the clock of the server is ahead of the one of this device. */
  ahead: number;
};

export type Kind = "sale" | "payment" | "refund" | "expense" | "count" | "ticket";
export type Kept = {
  key: string;
  person_id: number;
  person: string;
  kind: Kind;
  /** What it was, for people to read. */
  what: string;
  amount: number;
  /** The table, the bill or the ticket. Never the name of a guest: it can end up in the audit log. */
  about: string;
  /** The order, bill or ticket it belongs to. */
  id?: number;
  made_at: string;
  path: string;
  body: Record<string, unknown>;
  /** Somebody who was signed in made it. Anything else waits until its person has looked at it. */
  sure: boolean;
  /** Why the server did not take it, in its own words. */
  refused?: string;
};

/** Everything stands in the storage of the browser, each entry under a name of its own, so that two open windows never overwrite each other. */
const PACK = "offline-pack:";
/** Whose pack this tab uses. When nobody was signed in here yet, it is that of the last person on this device. */
const WHOSE = "offline-person";
const packName = () => PACK + (sessionStorage.getItem(WHOSE) ?? localStorage.getItem(WHOSE));
const ENTRY = "offline:";
const watching = new Set<() => void>();
const changed = () => watching.forEach((look) => look());
function watch(look: () => void) {
  watching.add(look);
  addEventListener("storage", look);
  return () => {
    watching.delete(look);
    removeEventListener("storage", look);
  };
}

let pack: { raw: string | null; read: Pack | null } = { raw: null, read: null };
export function readPack() {
  const raw = localStorage.getItem(packName());
  if (raw !== pack.raw) pack = { raw, read: raw ? JSON.parse(raw) : null };
  return pack.read;
}
export const usePack = () => useSyncExternalStore(watch, readPack);
/** A device that was blocked keeps those of nobody. */
export const forgetPacks = () => (
  Object.keys(localStorage)
    .filter((name) => name.startsWith("offline-pack"))
    .forEach((name) => localStorage.removeItem(name)),
  changed()
);
export function forgetPack() {
  localStorage.removeItem(packName());
  changed();
}

let entries: { raw: string; read: Kept[] } = { raw: "", read: [] };
export function readKept() {
  const found = Object.keys(localStorage)
    .filter((name) => name.startsWith(ENTRY))
    .map((name) => localStorage.getItem(name) ?? "null");
  const raw = found.join();
  if (raw !== entries.raw)
    entries = {
      raw,
      read: found
        .map((one) => JSON.parse(one) as Kept | null)
        .filter((one) => one !== null)
        .sort((a, b) => a.made_at.localeCompare(b.made_at)),
    };
  return entries.read;
}
export const useKept = () => useSyncExternalStore(watch, readKept);
const write = (entry: Kept) => (localStorage.setItem(ENTRY + entry.key, JSON.stringify(entry)), changed());
const drop = (key: string) => (localStorage.removeItem(ENTRY + key), changed());

/** Keeps it on this device. It goes to the server as soon as that can be reached. */
export function keep(what: Omit<Kept, "key" | "person_id" | "person" | "made_at" | "sure" | "refused">, isSure: boolean) {
  const { person_id, person, ahead } = readPack()!;
  void navigator.storage?.persist?.(); // so that the browser does not clear this when the device gets full
  // Never the same moment twice, because they are sent in this order.
  const last = Date.parse(readKept().at(-1)?.made_at ?? "") || 0;
  const key = newKey();
  write({ ...what, key, person_id, person, sure: isSure, made_at: new Date(Math.max(Date.now() + ahead, last + 1)).toISOString() });
  return key;
}

/** The person looked at it: send it, also when it was refused before. */
export const sendAgain = (found: Kept[]) => found.forEach((entry) => write({ ...entry, sure: true, refused: undefined }));
/** Somebody signs in. What was kept in their name before may be from another hand, so they look at it first. Other tabs have other people. */
export const lookFirst = (personId: number) => readKept().forEach((entry) => entry.person_id === personId && entry.sure && write({ ...entry, sure: false }));

/** It leaves this device and never counts, but the Managers hear of it. */
export async function putAside(entry: Kept, reason: string) {
  const { kind, amount, about, refused = "" } = entry;
  await call("POST", "offline/set-aside", { kind, amount, about, refused, reason }, false, { "X-Once": newKey(), "X-Made-At": entry.made_at });
  drop(entry.key);
}

/** The count of a till waits for all that came before it. Otherwise that money would be missing in it. */
const canGo = (entry: Kept, before: Kept[]) => entry.sure && !entry.refused && !(entry.kind === "count" && before.length);

const NOT_NOW = ["offline", "server", "signed_out", "change_password_first"];
let isSending = false;
let quietUntil = 0;
const faults = new Map<string, number>();
/** Sends what this person made, one after the other. Each has a key, so it counts once, however often it is sent. */
export async function sendKept(personId: number) {
  if (isSending || Date.now() < quietUntil) return;
  isSending = true;
  try {
    for (;;) {
      const mine = readKept().filter((entry) => entry.person_id === personId);
      const next = mine.find((entry, i) => canGo(entry, mine.slice(0, i)));
      if (!next) return;
      try {
        await call("POST", next.path, { ...next.body, key: next.key }, true, { "X-Once": next.key, "X-Made-At": next.made_at });
        drop(next.key);
        loadedAt = 0; // what this device knows is old now
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        faults.set(next.key, (faults.get(next.key) ?? 0) + Number(error.code === "server"));
        if (NOT_NOW.includes(error.code) && faults.get(next.key)! < 5) {
          quietUntil = Date.now() + 10_000;
          return; // it stays, and goes later
        }
        write({ ...next, refused: error.english });
      }
    }
  } finally {
    isSending = false;
  }
}

/** Tells the server how much waits here, so that a Manager sees it under Phones. Only when that changed. */
export async function tellKept() {
  const entries = readKept();
  const trouble = entries.findLast((entry) => entry.refused);
  // Never what it was: that can have the name of a guest in it, and the Owner sees this page too.
  const body = JSON.stringify({ waits: entries.length, trouble: trouble ? [trouble.about, trouble.refused].filter(Boolean).join(": ").slice(0, 300) : "" });
  const before = localStorage.getItem("told-kept") ?? '{"waits":0,"trouble":""}';
  if (body === before) return;
  await call("POST", "me/phone/kept", JSON.parse(body), true).then(
    () => localStorage.setItem("told-kept", body),
    () => {},
  );
}

const NEEDS = ["take_payments", "give_refunds", "record_expenses", "work_kitchen"];
let loadedAt = 0;
let loadedVersion = 0;
/** Keeps the pack up to date while there is a connection: soon after something changed, and now and then for the clock and the happy hours. */
export async function keepPack({ me, zone, day_starts_at }: Session, version: number) {
  if (!me) return;
  sessionStorage.setItem(WHOSE, String(me.id));
  if (!NEEDS.some((code) => me.permissions.includes(code))) return readPack() && forgetPack();
  const age = Date.now() - loadedAt;
  if (readPack() && age < (version === loadedVersion ? 600_000 : 60_000)) return;
  loadedAt = Date.now();
  loadedVersion = version;
  const found = await call<Omit<Pack, "ahead">>("GET", "offline/pack", undefined, true).catch(() => null);
  if (!found) return;
  // The photos of the dishes stay on the server.
  found.sell?.menu.categories.forEach((category) => category.dishes.forEach((dish) => ((dish.photo = null), (dish.photo_thumb = null))));
  // Of whoever was here before. The pack of somebody in another tab is never this old: it is renewed every ten minutes.
  for (const name of Object.keys(localStorage))
    if (name.startsWith("offline-pack") && name !== packName() && Date.now() - (JSON.parse(localStorage.getItem(name)!).kept_at ?? 0) > 30 * 60_000)
      localStorage.removeItem(name);
  try {
    localStorage.setItem(WHOSE, String(me.id));
    localStorage.setItem(packName(), JSON.stringify({ ...found, zone, day_starts_at, ahead: Date.parse(found.now) - Date.now(), kept_at: Date.now() }));
  } catch {
    forgetPack(); // no room on this device: then it cannot go on alone
  }
  changed();
}

/** The tickets as they are for this kitchen, with what it did since the connection broke. */
export function ticketsNow({ kitchen = [] }: Pack, kept: Kept[]): KitchenTicket[] {
  return kitchen
    .map((ticket) => {
      const last = kept.findLast((entry) => entry.kind === "ticket" && entry.id === ticket.id && !entry.refused);
      const to = last?.body.to as KitchenTicket["lines"][number]["status"] | undefined;
      return to ? { ...ticket, lines: ticket.lines.map((line) => (isOver(line) ? line : { ...line, status: to })) } : ticket;
    })
    .sort((a, b) => Number(b.is_priority) - Number(a.is_priority) || a.id - b.id);
}
export const isOver = (line: { status: string }) => ["served", "cancelled"].includes(line.status);
