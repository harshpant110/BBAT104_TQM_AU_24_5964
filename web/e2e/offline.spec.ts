import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { ask, look, signIn, visit } from "./people";

const dialog = (page: Page) => page.getByRole("dialog").last();
type Named = { id: number; name: string };
type Sent = { id: number; tickets: { id: number }[]; lines: { id: number; name: string }[] };

/** The device has everything it needs: what its person may do, and the files of the app. */
const packOf = (page: Page) => page.evaluate(() => localStorage.getItem(`offline-pack:${sessionStorage.getItem("offline-person")}`));
async function ready(page: Page) {
  await page.evaluate(() => localStorage.removeItem(`offline-pack:${sessionStorage.getItem("offline-person")}`)); // an older one would do for the wait below, and misses what was just done
  await page.reload();
  await expect
    .poll(
      () =>
        page.evaluate(
          async () =>
            Boolean(localStorage.getItem(`offline-pack:${sessionStorage.getItem("offline-person")}`)) &&
            Boolean(await caches.match("/staff/", { cacheName: "app" })),
        ),
      { timeout: 15_000 },
    )
    .toBe(true);
}
async function cut(context: BrowserContext, page: Page) {
  await context.setOffline(true);
  await page.getByRole("link", { name: "Go on without a connection" }).click();
  await expect(page.getByRole("heading", { name: "Without a connection" })).toBeVisible();
}
const task = (page: Page, name: string) => page.getByRole("main").getByRole("button", { name: new RegExp(`^${name}`) });

test("offline: selling, collecting, giving back, spending, counting and cooking without a connection", async ({ browser }) => {
  const m = (await visit(browser)).page;
  await signIn(m, "vikram");
  await expect(m.getByRole("heading", { level: 1, name: "Manager workspace" })).toBeVisible();
  const o = (await visit(browser)).page;
  await signIn(o, "asha");
  await expect(o.getByRole("heading", { level: 1, name: "Owner workspace" })).toBeVisible();

  const { rules } = await ask<{ rules: object }>(o, "GET", "money-rules");
  await ask(o, "PUT", "money-rules", { ...rules, refund_limit: 20000, expense_limit: 50000, upi_address: "neemclay@okbank", cash_needs_till: true });
  const { categories } = await ask<{ categories: Named[] }>(m, "POST", "menu/categories", { name: "Mains" });
  const dish = (name: string, price: number, more = {}) =>
    ask<Named>(m, "POST", "menu/dishes", { category_id: categories[0]!.id, name, price, food_type: "veg", ...more });
  const thali = await dish("Thali", 25000);
  const lassi = await dish("Lassi", 9050, {
    option_groups: [
      {
        name: "Size",
        pick_min: 1,
        pick_max: 1,
        options: [
          { name: "Small", price: 0 },
          { name: "Large", price: 4000 },
        ],
      },
    ],
  });
  for (const name of ["1", "2"]) await ask(m, "POST", "tables", { name, seats: 4, section: "Hall" });
  const { tables } = await ask<{ tables: Named[] }>(m, "GET", "tables");

  const waiter = (await visit(browser)).page;
  await signIn(waiter, "ravi");
  await expect(waiter.getByRole("heading", { level: 1, name: "Waiter workspace" })).toBeVisible();
  const order = async (table: string, items: object[]) => {
    const { id } = await ask<Named>(waiter, "POST", "orders", {
      key: crypto.randomUUID(),
      kind: "dine_in",
      table_id: tables.find(({ name }) => name === table)!.id,
    });
    return ask<Sent>(waiter, "POST", `orders/${id}/send`, { key: crypto.randomUUID(), items });
  };
  const first = await order("1", [{ dish_id: thali.id, quantity: 2 }]);
  const second = await order("2", [
    { dish_id: thali.id, quantity: 1 },
    { dish_id: lassi.id, quantity: 1, options: [await smallOf(m, lassi.id)] },
  ]);

  const cashier = await visit(browser, "phone");
  const c = cashier.page;
  await signIn(c, "meera");
  await expect(c.getByRole("heading", { level: 1, name: "Cashier workspace" })).toBeVisible();
  await ask(c, "POST", "till/open", { opening_cash: 100000 });
  const paid = await ask<{ bill: { number: string } }>(c, "POST", "quick-orders", {
    key: crypto.randomUUID(),
    kind: "takeaway",
    items: [{ dish_id: thali.id, quantity: 1 }],
    method: "upi",
    total: 26300,
  });
  await ready(c);

  await test.step("The connection breaks, and the cashier sells from the menu", async () => {
    await cut(c.context(), c);
    await look(c, "offline-home");
    await task(c, "Sell").click();
    await c.getByRole("button", { name: /^Thali/ }).click();
    await c.getByRole("button", { name: /^Lassi/ }).click();
    await dialog(c).getByText("Large").click();
    await dialog(c).getByRole("button", { name: /^Add/ }).click();
    await look(c, "offline-sell");
    await c.getByRole("button", { name: "Take the payment" }).click();
    // 250 + 130.50 = 380.50, with 2 × 9.51 GST 399.52, rounded
    await expect(dialog(c).getByText("₹400.00", { exact: true })).toBeVisible();
    await dialog(c).getByLabel("Cash given").fill("500");
    await expect(dialog(c).getByText("Change: ₹100.00")).toBeVisible();
    await dialog(c).getByLabel("For whom").fill("Blue shirt");
    await look(c, "offline-pay");
    await dialog(c).getByRole("button", { name: "₹400.00 received by Cash" }).click();
    await expect(dialog(c).getByText("Change: ₹100.00")).toBeVisible();
    await dialog(c).getByRole("button", { name: "Next order" }).click();
    await c.getByRole("button", { name: "Back", exact: true }).click();
  });

  await test.step("She collects at two tables, gives money back and pays for milk", async () => {
    await task(c, "Collect").click();
    await look(c, "offline-collect");
    await dialog(c)
      .getByRole("button", { name: /Table 1/ })
      .click();
    await dialog(c).getByRole("button", { name: "UPI" }).click();
    await expect(dialog(c).getByRole("img", { name: /UPI code/ })).toBeVisible();
    await dialog(c).getByRole("button", { name: "₹525.00 received by UPI" }).click();
    await task(c, "Collect").click();
    await expect(dialog(c).getByRole("button", { name: /Table 1/ })).toHaveCount(0);
    await dialog(c)
      .getByRole("button", { name: /Table 2/ })
      .click();
    await dialog(c)
      .getByRole("button", { name: /received by Cash/ })
      .click();

    await task(c, "Refund").click();
    await dialog(c)
      .getByRole("button", { name: new RegExp(paid.bill.number) })
      .click();
    await dialog(c).getByLabel("Amount").fill("250");
    await expect(dialog(c).getByText("At most ₹200.00 without a connection.")).toBeVisible();
    await dialog(c).getByLabel("Amount").fill("50");
    await dialog(c).getByLabel("Why").fill("The bread was cold");
    await dialog(c).getByRole("button", { name: "Give it back" }).click();

    await task(c, "Expense").click();
    await dialog(c).getByLabel("What for").fill("Milk");
    await dialog(c).getByLabel("Amount").fill("64");
    await dialog(c).getByLabel("Note").fill("Two litres");
    await dialog(c).getByRole("button", { name: "Save" }).click();
    await expect(c.getByRole("region", { name: "Kept on this device" }).getByRole("listitem")).toHaveCount(5);
  });

  await test.step("The app also opens without a connection", async () => {
    await c.reload();
    await expect(c.getByRole("heading", { name: "Without a connection" })).toBeVisible();
    await task(c, "Sell").click();
    await c.getByRole("button", { name: /^Thali/ }).click();
    await c.getByRole("button", { name: "Take the payment" }).click();
    await dialog(c).getByRole("button", { name: "Card" }).click();
    await dialog(c).getByRole("button", { name: "₹263.00 received by Card" }).click();
    await dialog(c).getByRole("button", { name: "Next order" }).click();
    await c.getByRole("button", { name: "Back", exact: true }).click();
    await task(c, "Count the till").click();
    // 1,000 to begin with, 400 and 358 taken, 64 spent: the money of table 2 is in it too, which will be refused
    await dialog(c).getByLabel("Cash you counted").fill("1694");
    await dialog(c).getByRole("button", { name: "Keep the count" }).click();
    await expect(task(c, "Count the till")).toBeDisabled();
    await look(c, "offline-cold");
  });

  await test.step("Meanwhile prices change and table 2 orders more", async () => {
    await ask(waiter, "POST", `orders/${second.id}/send`, { key: crypto.randomUUID(), items: [{ dish_id: thali.id, quantity: 1 }] });
    const { categories: menu } = await ask<{ categories: { dishes: Named[] }[] }>(m, "GET", "menu/edit");
    await ask(m, "PUT", `menu/dishes/${thali.id}`, { ...menu[0]!.dishes.find(({ id }) => id === thali.id)!, price: 99900 });
  });

  const kept = c.getByRole("region", { name: "Kept on this device" });
  await test.step("The connection is back: what was hers goes by itself, what is open waits for a look", async () => {
    await c.context().setOffline(false);
    await expect(c.getByText("The connection is back. Go on with the usual screens, they know more.")).toBeVisible();
    await expect(c.getByText("Table 2 paid")).toBeVisible();
    await expect(kept.getByText(/^Refused: The order changed\. The total is now/)).toBeVisible();
    await expect(kept.getByRole("listitem")).toHaveCount(3); // refused, made while nobody was signed in, and the count that waits
    await look(c, "offline-back");
    await go2(c, "Orders");
    await expect(c.getByText("3 things you kept without a connection need a look.")).toBeVisible();
    await c.getByRole("link", { name: "Look at it" }).click();
    await kept.getByRole("button", { name: "All of this is mine, send it" }).click();
    await expect(kept.getByRole("listitem")).toHaveCount(2);
    await expect(kept.getByText("Waits for the others")).toBeVisible();
  });

  await test.step("What was refused is put right by hand, and set aside", async () => {
    const bill = await ask<{ id: number; figures: { total: number } }>(c, "POST", `orders/${second.id}/bill`);
    const issued = await ask<{ due: number }>(c, "POST", `bills/${bill.id}/issue`, { total: bill.figures.total });
    await ask(c, "POST", `bills/${bill.id}/payments`, { key: crypto.randomUUID(), method: "cash", amount: 35800 });
    expect(issued.due).toBeGreaterThan(35800);
    await kept.getByRole("button", { name: "Set aside" }).click();
    await dialog(c).getByLabel("Why").fill("Written on the bill by hand");
    await dialog(c).getByRole("button", { name: "Set aside" }).click();
    await expect(kept).toHaveCount(0);
  });

  await test.step("The Manager finds it all: the bills at the old prices, the count, and what was set aside", async () => {
    const { bills } = await ask<{ bills: { number: string; total: number }[] }>(m, "GET", "bills");
    expect(
      bills
        .map(({ total }) => total)
        .sort((a, b) => a - b)
        .slice(0, 4),
    ).toEqual([26300, 26300, 40000, 52500]);
    const tills = await ask<{ running: { counts: { difference: number }[] }[] }>(m, "GET", "tills");
    expect(tills.running[0]!.counts[0]!.difference).toBe(0);
    await m.getByRole("button", { name: /^Notifications/ }).click();
    await expect(m.getByText(/Meera .* set aside: Payment without a connection, Table 2/)).toBeVisible();
    await o.goto("/staff/settings/audit-log");
    await o
      .getByRole("row", { name: /Counted a till/ })
      .getByRole("button", { name: "View" })
      .click();
    await expect(o.getByText("made without a connection").first()).toBeVisible();
    await look(o, "offline-audit");
  });

  await test.step("The kitchen goes on too, and a change that no longer fits is refused", async () => {
    const { id } = await ask<Named>(waiter, "POST", "orders", { key: crypto.randomUUID(), kind: "takeaway" });
    const third = await ask<Sent>(waiter, "POST", `orders/${id}/send`, { key: crypto.randomUUID(), items: [{ dish_id: thali.id, quantity: 3 }] });
    const chef = await visit(browser, "tablet");
    const k = chef.page;
    await signIn(k, "farah");
    await expect(k.getByRole("heading", { name: "Kitchen workspace" })).toBeVisible();
    await ready(k);
    await cut(k.context(), k);
    await task(k, "Kitchen").click();
    const slip = (place: string) => k.getByRole("article").filter({ hasText: place }).first();
    await slip("Table 1").getByRole("button", { name: "Start cooking" }).click();
    await slip("Table 1").getByRole("button", { name: "All ready" }).click();
    await slip("3 × Thali").getByRole("button", { name: "Accept" }).click();
    await look(k, "offline-kitchen");
    await ask(m, "POST", `kitchen/tickets/${third.tickets[0]!.id}/refuse`, { reason: "No milk today" });
    await k.context().setOffline(false);
    await k.getByRole("button", { name: "Back", exact: true }).click();
    await expect(k.getByText("Refused: This ticket has changed since. Look at it again.")).toBeVisible();
    await expect(k.getByRole("region", { name: "Kept on this device" }).getByRole("listitem")).toHaveCount(1);
    await k.getByRole("button", { name: "Set aside" }).click();
    await dialog(k).getByLabel("Why").fill("It was cancelled");
    await dialog(k).getByRole("button", { name: "Set aside" }).click();
    await expect(k.getByRole("region", { name: "Kept on this device" })).toHaveCount(0);
    const { tickets } = await ask<{ tickets: { id: number; lines: { status: string }[] }[] }>(k, "GET", "kitchen");
    expect(tickets.find(({ id }) => id === first.tickets[0]!.id)!.lines.map(({ status }) => status)).toEqual(["ready"]);
    expect(chef.problems).toEqual([]);
  });

  await test.step("Signing out by hand clears the device", async () => {
    await c.getByRole("button", { name: "Meera Iyer" }).click();
    await c.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(c.getByLabel("Email or phone number")).toBeVisible();
    expect(await packOf(c)).toBeNull();
  });
  expect(cashier.problems).toEqual([]);
});

const smallOf = async (page: Page, dishId: number) => {
  const { categories } = await ask<{ categories: { dishes: { id: number; option_groups: { options: Named[] }[] }[] }[] }>(page, "GET", "menu/edit");
  return categories.flatMap(({ dishes }) => dishes).find(({ id }) => id === dishId)!.option_groups[0]!.options[0]!.id;
};

/** On a phone the usual screens are at the bottom. */
const go2 = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Primary", exact: true })
    .getByRole("link", { name: new RegExp(`^${name}`) })
    .click();
