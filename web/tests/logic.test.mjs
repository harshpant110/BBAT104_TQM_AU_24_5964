// The parts of the screens that decide or work something out, without a browser. Run them in web/: npm test
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { createServer } from "vite";

const store = {};
const storage = {
  getItem: (name) => store[name] ?? null,
  setItem: (name, value) => void (store[name] = String(value)),
  removeItem: (name) => void delete store[name],
};
// Object.keys(localStorage) lists what is kept, as in a browser.
globalThis.localStorage = globalThis.sessionStorage = new Proxy(store, { get: (all, name) => storage[name] ?? all[name] });

const vite = await createServer({
  configFile: false,
  root: `${import.meta.dirname}/..`,
  logLevel: "error",
  appType: "custom",
  server: { middlewareMode: true, ws: false, watch: null },
});
after(() => vite.close());
const load = (name) => vite.ssrLoadModule(`/src/${name}`);
const { isTouched } = await load("touched.ts");
const { t, said, speak, many } = await load("words.ts");
const api = await load("api.ts");
const kept = await load("kept.ts");
const { movedTo, placeIn, NAV } = await load("nav.ts");

/** The server answers these, one after the other. What it was asked is in `asked`. */
const asked = [];
function answers(...list) {
  globalThis.fetch = async (path, { method, headers, body }) => {
    asked.push({ path, method, once: headers["X-Once"], body: body && JSON.parse(body) });
    const [status, data, reads] = list.shift();
    return new Response(JSON.stringify(data), { status, headers: reads ? { "X-Reads": reads } : {} });
  };
}
beforeEach(() => {
  for (const name of Object.keys(store)) delete store[name];
  asked.length = 0;
  speak("en", {});
});

test("a screen loads again only when a table it was read from changed", () => {
  assert.equal(isTouched(["service_order", "service_table"], ["service_order"]), true);
  assert.equal(isTouched(["service_dish"], ["service_order"]), false);
  assert.equal(isTouched(["service_dish"], ["*"]), true);
  assert.equal(isTouched(undefined, ["service_order"]), true, "nobody knows what it was read from");
});

test("an answer brings the tables it was read from, and a refusal none", async () => {
  answers([200, {}, "service_order,service_table"], [500, {}]);
  await api.call("GET", "orders");
  assert.deepEqual(api.readFrom.get("orders"), ["service_order", "service_table"]);
  await assert.rejects(api.call("GET", "orders"), { code: "server" });
  assert.equal(api.readFrom.has("orders"), false);
});

test("words are filled in, looked up and found again in what the server says", () => {
  assert.equal(t("{name} added", { name: "Dal" }), "Dal added");
  assert.equal(many(1, "{n} guest", "{n} guests"), "1 guest");
  speak("hi", { "{name} is sold out.": "{name} खत्म है।", "Try again.": "फिर कोशिश करें।" });
  assert.equal(said("Dal is sold out."), "Dal खत्म है।");
  assert.equal(said("Dal is sold out. Try again."), "Dal खत्म है। फिर कोशिश करें।");
  assert.equal(said("Nobody knows this."), "Nobody knows this.");
});

test("old addresses lead to the right page", () => {
  assert.equal(movedTo("/kitchen"), "/kds");
  assert.equal(movedTo("/billing/12"), "/orders/12");
  assert.equal(movedTo("/budgets"), "/accounting?tab=budgets");
  assert.equal(movedTo("/orders"), "/orders");
  assert.equal(placeIn("/reservations/calendar", NAV).to, "/reservations/calendar");
  assert.equal(placeIn("/reservations?booking=3", NAV).to, "/reservations");
});

const sale = { kind: "sale", what: "2 × Dal", amount: 40000, about: "Table 1", path: "offline/sale", body: { total: 40000 } };
const signedIn = () => {
  store["offline-person"] = "7";
  store["offline-pack:7"] = JSON.stringify({ person_id: 7, person: "Ravi", ahead: 0 });
};

test("what was sold without a connection is sent once, in order, and the count of the till last", async () => {
  signedIn();
  const first = kept.keep(sale, true);
  kept.keep({ ...sale, kind: "count", path: "till/count", body: {} }, true);
  answers([200, {}], [200, {}]);
  await kept.sendKept(7);
  assert.deepEqual(
    asked.map(({ path }) => path),
    ["/api/offline/sale", "/api/till/count"],
  );
  assert.equal(asked[0].once, first);
  assert.equal(kept.readKept().length, 0);
});

test("a refused sale stays on the device and holds back the count", async () => {
  signedIn();
  kept.keep(sale, true);
  kept.keep({ ...sale, kind: "count", path: "till/count", body: {} }, true);
  answers([409, { code: "day_closed", message: "This day is closed." }]);
  await kept.sendKept(7);
  assert.equal(asked.length, 1);
  assert.deepEqual(
    kept.readKept().map(({ refused }) => refused),
    ["This day is closed.", undefined],
  );
});

test("nobody sends what another person kept, nor what they have not looked at", async () => {
  signedIn();
  kept.keep(sale, true);
  await kept.sendKept(8);
  kept.lookFirst(7);
  await kept.sendKept(7);
  assert.equal(asked.length, 0);
  assert.equal(kept.readKept().length, 1);
});

test("the kitchen sees its own steps before the server has them", () => {
  const line = (status) => ({ status });
  const kitchen = [
    { id: 2, is_priority: false, lines: [line("new"), line("cancelled")] },
    { id: 3, is_priority: true, lines: [line("new")] },
  ];
  const now = kept.ticketsNow({ kitchen }, [{ kind: "ticket", id: 2, body: { to: "ready" } }]);
  assert.deepEqual(
    now.map(({ id, lines }) => [id, ...lines.map(({ status }) => status)]),
    [
      [3, "new"],
      [2, "ready", "cancelled"],
    ],
  );
});
