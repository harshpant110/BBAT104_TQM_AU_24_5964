import assert from "node:assert/strict";
import { test } from "node:test";
import { localOriginRedirectUrl } from "./local-origin.ts";

test("redirects localhost to canonical 127.0.0.1 origin preserving path and query", () => {
  assert.equal(
    localOriginRedirectUrl("localhost:1995", "/pos", "?tableId=t1&tab=new", "http://127.0.0.1:1995"),
    "http://127.0.0.1:1995/pos?tableId=t1&tab=new",
  );
  assert.equal(
    localOriginRedirectUrl("LOCALHOST:1995", "/", "", "http://127.0.0.1:1995"),
    "http://127.0.0.1:1995/",
  );
});

test("never loops on 127.0.0.1 and never redirects hosted production origins", () => {
  assert.equal(
    localOriginRedirectUrl("127.0.0.1:1995", "/dashboard", "", "http://127.0.0.1:1995"),
    null,
  );
  assert.equal(
    localOriginRedirectUrl("localhost:1995", "/dashboard", "", "https://pos.example.com"),
    null,
  );
  assert.equal(
    localOriginRedirectUrl("pos.example.com", "/dashboard", "", "http://127.0.0.1:1995"),
    null,
  );
  assert.equal(
    localOriginRedirectUrl("localhost:1995", "/dashboard", "", undefined),
    null,
  );
  assert.equal(
    localOriginRedirectUrl("localhost:3000", "/dashboard", "", "http://127.0.0.1:1995"),
    null,
  );
});
