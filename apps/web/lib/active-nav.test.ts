import assert from "node:assert/strict";
import { test } from "node:test";
import { activeHref } from "./active-nav.ts";

test("only the most specific menu entry is active", () => {
  const hrefs = ["/reservations", "/reservations/calendar", "/orders"];
  assert.equal(activeHref("/reservations/calendar", hrefs), "/reservations/calendar");
  assert.equal(activeHref("/reservations", hrefs), "/reservations");
  assert.equal(activeHref("/orders/42", hrefs), "/orders");
  assert.equal(activeHref("/orders-archive", hrefs), undefined);
  assert.equal(activeHref(null, hrefs), undefined);
});
