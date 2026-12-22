import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LAST_SESSION_SLOT_KEY,
  SESSION_SLOT_HEADER,
  SESSION_SLOT_PATTERN,
  SESSION_SLOT_STORAGE_KEY,
  clearSessionSlot,
  getSessionSlot,
  rememberSessionSlot,
  mintSessionSlot,
  rotateSessionSlot,
  sessionSlotHeaders,
} from "./session-slot.ts";

function fakeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.get(k) ?? null;
    },
    key(i: number) {
      return [...map.keys()][i] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
  };
}

test("mints unique valid lowercase hex session slots", () => {
  const a = mintSessionSlot();
  const b = mintSessionSlot();
  assert.match(a, SESSION_SLOT_PATTERN);
  assert.match(b, SESSION_SLOT_PATTERN);
  assert.notEqual(a, b);
});

test("isolates session slots across tabs and preserves a slot across refreshes", () => {
  const tabA = fakeStorage();
  const tabB = fakeStorage();

  const slotA1 = getSessionSlot(tabA);
  const slotA2 = getSessionSlot(tabA); // simulated refresh in Tab A
  const slotB1 = getSessionSlot(tabB);

  assert.equal(slotA1, slotA2);
  assert.notEqual(slotA1, slotB1);
  assert.deepEqual(sessionSlotHeaders(tabA), { [SESSION_SLOT_HEADER]: slotA1! });
  assert.deepEqual(sessionSlotHeaders(tabB), { [SESSION_SLOT_HEADER]: slotB1! });
});

test("replaces invalid tampered slot values and clears only the affected tab", () => {
  const tabA = fakeStorage();
  const tabB = fakeStorage();
  const slotA = getSessionSlot(tabA);

  tabB.setItem(SESSION_SLOT_STORAGE_KEY, "nodedr_session;bad");
  const replacedB = getSessionSlot(tabB);
  assert.ok(replacedB && SESSION_SLOT_PATTERN.test(replacedB));
  assert.notEqual(replacedB, "nodedr_session;bad");

  clearSessionSlot(tabB);
  assert.equal(tabB.getItem(SESSION_SLOT_STORAGE_KEY), null);
  assert.equal(tabA.getItem(SESSION_SLOT_STORAGE_KEY), slotA);
});

test("rotateSessionSlot mints a new slot without affecting another tab", () => {
  const tabA = fakeStorage();
  const tabB = fakeStorage();
  const slotA = getSessionSlot(tabA)!;
  tabB.setItem(SESSION_SLOT_STORAGE_KEY, slotA); // simulated duplicated tab

  const rotatedB = rotateSessionSlot(tabB);
  assert.ok(rotatedB && SESSION_SLOT_PATTERN.test(rotatedB));
  assert.notEqual(rotatedB, slotA);
  assert.equal(getSessionSlot(tabA), slotA);
});

test("a fresh tab starts on the last signed-in slot, and logging out forgets it", () => {
  const shared = fakeStorage();
  const tabA = fakeStorage();
  const tabB = fakeStorage();
  const manager = rotateSessionSlot(tabA);
  rememberSessionSlot(tabA, shared);
  assert.equal(getSessionSlot(tabB, shared), manager);

  // Signing in as someone else in tab B leaves tab A alone.
  const cashier = rotateSessionSlot(tabB);
  // A refused sign-in stops here: new tabs still open in the manager's session.
  assert.equal(getSessionSlot(fakeStorage(), shared), manager);
  rememberSessionSlot(tabB, shared);
  assert.equal(getSessionSlot(fakeStorage(), shared), cashier);
  assert.notEqual(cashier, manager);
  assert.equal(getSessionSlot(tabA, shared), manager);

  // Tab A logging out must not sign new tabs out of tab B's session.
  clearSessionSlot(tabA, shared);
  assert.equal(shared.getItem(LAST_SESSION_SLOT_KEY), cashier);
  clearSessionSlot(tabB, shared);
  assert.equal(shared.getItem(LAST_SESSION_SLOT_KEY), null);
});
