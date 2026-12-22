import assert from "node:assert/strict";
import { test } from "node:test";
import { currentClosure, directionsUrl, gridSrc, hasHours, hoursToday, pickDishes, safeNext, telHref, todayIn, upcomingClosures, weeklyRows } from "./restaurant-website.ts";

const address = { line1: null, line2: null, city: null, region: null, postalCode: null, country: null };

test("today is taken in the restaurant's timezone, not the visitor's", () => {
  // 19:00 UTC on 16 Dec is already 17 Dec in India.
  assert.equal(todayIn("Asia/Kolkata", new Date("2026-12-16T19:00:00Z")), "2026-12-17");
  assert.equal(todayIn("America/New_York", new Date("2026-12-16T19:00:00Z")), "2026-12-16");
  assert.equal(todayIn("Not/AZone", new Date("2026-12-16T19:00:00Z")), "2026-12-16");
});

test("a closure covers its first and last day; later ones are upcoming", () => {
  const closures = [
    { startsOn: "2026-12-20", endsOn: "2026-12-22", note: "Renovation" },
    { startsOn: "2027-01-05", endsOn: "2027-01-05", note: null },
  ];
  assert.equal(currentClosure(closures, "2026-12-19"), null);
  assert.equal(currentClosure(closures, "2026-12-20")?.note, "Renovation");
  assert.equal(currentClosure(closures, "2026-12-22")?.note, "Renovation");
  assert.equal(currentClosure(closures, "2026-12-23"), null);
  assert.deepEqual(upcomingClosures(closures, "2026-12-21").map((c) => c.startsOn), ["2027-01-05"]);
});

test("weekly rows start on Monday, sort periods and leave days off empty", () => {
  const rows = weeklyRows([
    { dayOfWeek: 3, opensAt: "19:00", closesAt: "23:00" },
    { dayOfWeek: 3, opensAt: "12:00", closesAt: "15:00" },
    { dayOfWeek: 0, opensAt: "10:00", closesAt: "14:00" },
  ]);
  assert.deepEqual(rows.map((r) => r.dayOfWeek), [1, 2, 3, 4, 5, 6, 0]);
  assert.deepEqual(rows[2].periods, ["12:00–15:00", "19:00–23:00"]);
  assert.deepEqual(rows[0].periods, []);
  assert.deepEqual(rows[6].periods, ["10:00–14:00"]);
});

test("the hours block shows when any hours, special day or closure exists", () => {
  assert.equal(hasHours({ openingHours: [], specialHours: [], closures: [] }), false);
  assert.equal(hasHours({ openingHours: [], specialHours: [], closures: [{ startsOn: "2026-12-20", endsOn: "2026-12-20", note: null }] }), true);
});

test("grids prefer the thumbnail", () => {
  assert.equal(gridSrc({ url: "/api/uploads/a.webp", thumbnailUrl: "/api/uploads/a-thumb.webp" }), "/api/uploads/a-thumb.webp");
  assert.equal(gridSrc({ url: "/api/uploads/a.png", thumbnailUrl: null }), "/api/uploads/a.png");
});

test("directions use the map position first, then the address, else nothing", () => {
  assert.equal(directionsUrl({ address, location: null }), null);
  assert.match(directionsUrl({ address, location: { latitude: 18.52, longitude: 73.85 } })!, /destination=18\.52%2C73\.85$/);
  assert.match(directionsUrl({ address: { ...address, line1: "12 Market Road", city: "Pune" }, location: null })!, /12%20Market%20Road%2C%20Pune/);
});

test("phone links keep only dialable characters", () => {
  assert.equal(telHref("+91 20 5555-0101"), "tel:+912055550101");
  assert.equal(telHref(null), null);
  assert.equal(telHref("call us"), null);
});

test("after signing in, only pages of this website are opened", () => {
  assert.equal(safeNext("/takeaway"), "/takeaway");
  assert.equal(safeNext("/order-online?type=dine-in"), "/order-online?type=dine-in");
  for (const bad of [null, undefined, "", "takeaway", "//evil.test", "/\\evil.test", "https://evil.test", "javascript:alert(1)", "/\t/evil.test", "/a\\b"]) assert.equal(safeNext(bad), "/account", String(bad));
});

test("the front page shows one dish with a photo per category first, in the menu's own order", () => {
  const dish = (id: string, photo = true) => ({ id, imageUrl: photo ? `/api/uploads/${id}.webp` : null });
  const menu = [{ items: [dish("a1"), dish("a2")] }, { items: [dish("b1", false)] }, { items: [dish("c1", false), dish("c2")] }];
  assert.deepEqual(pickDishes(menu, 5).map((d) => d.id), ["a1", "c2", "a2"]);
  assert.deepEqual(pickDishes(menu, 1).map((d) => d.id), ["a1"]);
  assert.deepEqual(pickDishes([], 5), []);
});

test("today's hours: a special date wins over the week, a closure over both", () => {
  const openingHours = [{ dayOfWeek: 3, opensAt: "12:00", closesAt: "15:00" }]; // Wednesday
  const special = { date: "2026-12-23", closed: false, opensAt: "18:00", closesAt: "22:00", note: null };
  assert.equal(hoursToday({ openingHours, specialHours: [], closures: [] }, "2026-12-23"), "12:00–15:00");
  assert.equal(hoursToday({ openingHours, specialHours: [], closures: [] }, "2026-12-24"), null);
  assert.equal(hoursToday({ openingHours, specialHours: [special], closures: [] }, "2026-12-23"), "18:00–22:00");
  assert.equal(hoursToday({ openingHours, specialHours: [{ ...special, closed: true }], closures: [] }, "2026-12-23"), null);
  assert.equal(hoursToday({ openingHours, specialHours: [special], closures: [{ startsOn: "2026-12-20", endsOn: "2026-12-30", note: null }] }, "2026-12-23"), null);
});
