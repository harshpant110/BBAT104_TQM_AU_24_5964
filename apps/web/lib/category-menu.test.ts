import assert from "node:assert/strict";
import test from "node:test";
import { activationPoints, activeSectionIndex, filterSections, groupByCategory, guestSections, moveBy } from "./category-menu.ts";

const dish = (id: string, categoryId: string, name = id) => ({ id, name, categoryId, category: { id: categoryId, name: `Cat ${categoryId}` } });
const cats = [{ id: "soups", name: "Soups" }, { id: "empty", name: "Empty" }, { id: "mains", name: "Mains" }];

test("dishes are grouped in the server's category order and empty categories are left out", () => {
  const items = [dish("dal", "mains"), dish("tomato", "soups"), dish("naan", "mains")];
  assert.deepEqual(
    groupByCategory(cats, items).map((s) => [s.name, s.items.map((i) => i.id)]),
    [["Soups", ["tomato"]], ["Mains", ["dal", "naan"]]],
  );
  assert.deepEqual(groupByCategory([...cats].reverse(), items).map((s) => s.id), ["mains", "soups"]);
});

test("a dish whose category is not in the list still gets a heading", () => {
  assert.deepEqual(
    groupByCategory(cats, [dish("tomato", "soups"), dish("new", "fresh")]).map((s) => [s.id, s.name]),
    [["soups", "Soups"], ["fresh", "Cat fresh"]],
  );
  assert.equal(groupByCategory([], [dish("tomato", "soups")]).length, 1);
});

test("search keeps headings only for categories with a match, and does not change the full menu", () => {
  const all = groupByCategory(cats, [dish("tomato", "soups"), dish("corn", "soups"), dish("tomato rice", "mains")]);
  const found = filterSections(all, (i) => i.name.includes("tomato"));
  assert.deepEqual(found.map((s) => [s.id, s.items.length]), [["soups", 1], ["mains", 1]]);
  assert.deepEqual(filterSections(all, (i) => i.name === "corn").map((s) => s.id), ["soups"]);
  assert.deepEqual(filterSections(all, () => false), []);
  assert.equal(all[0].items.length, 2);
});

test("the active category changes exactly when its heading reaches the bar", () => {
  const tops = [0, 500, 1200];
  assert.equal(activeSectionIndex(tops, 0, 2000), 0);
  assert.equal(activeSectionIndex(tops, 498, 2000), 0);
  assert.equal(activeSectionIndex(tops, 499.5, 2000), 1);
  assert.equal(activeSectionIndex(tops, 1200, 2000), 2);
  assert.equal(activeSectionIndex(tops, 2000, 2000), 2);
});

test("short last categories that cannot reach the bar are each highlighted before the end", () => {
  const tops = [0, 500, 1100, 1200, 1300];
  assert.deepEqual(activationPoints(tops, 800), [0, 500, 600, 700, 800]);
  assert.deepEqual([500, 600, 700, 800].map((y) => activeSectionIndex(tops, y, 800)), [1, 2, 3, 4]);
});

test("a menu that does not scroll, or a page still above the menu, highlights the first category", () => {
  assert.equal(activeSectionIndex([0, 100, 200], 0, 0), 0);
  assert.equal(activeSectionIndex([300, 900], 0, 2000), 0);
  assert.equal(activeSectionIndex([], 0, 100), 0);
});

test("guests do not see a category where nothing can be ordered right now", () => {
  const all = [
    { id: "soups", name: "Soups", items: [{ id: "corn", name: "Corn" }, { id: "tomato", name: "Tomato" }] },
    { id: "breads", name: "Breads", items: [{ id: "naan", name: "Naan" }] },
    { id: "empty", name: "Empty", items: [] },
  ];
  const shown = (query: string, ...paused: string[]) =>
    guestSections(all, query, new Set(paused)).map((s) => [s.id, s.items.map((i) => i.id)]);
  assert.deepEqual(shown(""), [["soups", ["corn", "tomato"]], ["breads", ["naan"]]]);
  // One paused dish stays visible with its label; a fully paused category goes, and comes back when a pause ends.
  assert.deepEqual(shown("", "corn", "naan"), [["soups", ["corn", "tomato"]]]);
  assert.deepEqual(shown("corn", "corn"), [["soups", ["corn"]]]);
  assert.deepEqual(shown("naan", "naan"), []);
});

test("moving a category swaps it with its neighbour and stops at the ends", () => {
  const order = ["a", "b", "c"];
  assert.deepEqual(moveBy(order, "b", -1), ["b", "a", "c"]);
  assert.deepEqual(moveBy(order, "b", 1), ["a", "c", "b"]);
  assert.deepEqual(moveBy(order, "a", -1), order);
  assert.deepEqual(moveBy(order, "c", 1), order);
  assert.deepEqual(order, ["a", "b", "c"]);
});
