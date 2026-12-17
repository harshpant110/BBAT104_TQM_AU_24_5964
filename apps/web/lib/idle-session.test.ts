import assert from "node:assert/strict";
import { test } from "node:test";
import { isIdle, keepsAlive, pingInterval, shouldPing } from "./idle-session.ts";

test("only the kitchen display keeps itself signed in", () => {
  assert.equal(keepsAlive("/kds"), true);
  assert.equal(keepsAlive("/kds/station"), true);
  assert.equal(keepsAlive("/kdsx"), false);
  assert.equal(keepsAlive("/pos"), false);
  assert.equal(keepsAlive("/dashboard"), false);
});

test("activity is reported at most once a minute, and only after real use", () => {
  const t = 1_000_000;
  assert.equal(shouldPing(t + 30_000, t + 10_000, t), false); // used, but under a minute
  assert.equal(shouldPing(t + 60_000, t + 10_000, t), true);
  assert.equal(shouldPing(t + 600_000, t - 1, t), false); // nobody touched it since
});

test("idle after the limit; 0 means never", () => {
  const t = 5_000_000;
  assert.equal(isIdle(t + 30 * 60_000, t, 30), false);
  assert.equal(isIdle(t + 30 * 60_000 + 1, t, 30), true);
  assert.equal(isIdle(t + 999 * 60_000, t, 0), false);
});

test("reports come well inside a short limit", () => {
  assert.equal(pingInterval(30), 60_000);
  assert.equal(pingInterval(1), 15_000);
  const t = 2_000_000;
  assert.equal(shouldPing(t + 15_000, t + 1, t, pingInterval(1)), true);
});
