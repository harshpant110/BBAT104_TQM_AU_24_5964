import { expect, type Page, test } from "@playwright/test";
import { ask, go, look, plate, signIn, visit } from "./people";

const dialog = (page: Page) => page.getByRole("dialog").last();
type Named = { id: number; name: string };
/** A scanner types faster than a busy computer passes on single keys, so the page gets them all at once. */
const scan = (page: Page, code: string) =>
  page.evaluate(
    (keys) => {
      for (const key of keys) {
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
        if (key.length === 1) document.execCommand("insertText", false, key);
      }
    },
    [...code, "Enter"],
  );

test("kiosk: a guest orders alone, pays at the counter, and leaves nothing behind", async ({ browser }) => {
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram");
  await expect(m.getByRole("heading", { level: 1, name: "Manager workspace" })).toBeVisible();
  let menu = await ask<{ categories: Named[] }>(m, "POST", "menu/categories", { name: "Mains" });
  menu = await ask(m, "POST", "menu/categories", { name: "Drinks" });
  const [mains, drinks] = menu.categories.map((category) => category.id);
  const dish = (category_id: number, name: string, price: number, more = {}) =>
    ask<Named>(m, "POST", "menu/dishes", { category_id, name, price, food_type: "veg", ...more });
  const thali = await dish(mains!, "Paneer butter masala thali", 34000, { description: "With dal, two rotis, rice and pickle." });
  const biryani = await dish(mains!, "Vegetable biryani", 26000, { is_vegan: true, barcode: "8901234567894" });
  await dish(drinks!, "Sweet lassi", 9000, {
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
  await m.goto("/staff/menu");
  for (const [name, a, b] of [
    ["Paneer butter masala thali", "#c96f2e", "#f0c27b"],
    ["Vegetable biryani", "#6b3a24", "#e8c9a0"],
  ] as const) {
    await m.getByRole("button", { name: `Edit item ${name}` }).click();
    await dialog(m)
      .locator("input[type=file]")
      .setInputFiles(await plate(m, a, b));
    await dialog(m).getByRole("button", { name: "Save" }).last().click();
    await expect(m.getByRole("dialog")).toHaveCount(0);
  }

  const owner = await visit(browser);
  const o = owner.page;
  await signIn(o, "asha");
  await expect(o.getByRole("heading", { level: 1, name: "Owner workspace" })).toBeVisible();
  let address = "";
  await test.step("The Owner switches it on", async () => {
    await o.goto("/staff/settings/customer-experience");
    await o.getByRole("button", { name: "Enable kiosk" }).click();
    address = await o.getByLabel("Kiosk address (open this on the kiosk)").inputValue();
    await expect(o.getByRole("switch", { name: "Offer “Eat here”" })).toBeChecked();
    await expect(o.getByRole("switch", { name: "Offer “Take away”" })).toBeChecked();
    await look(o, "kiosk-settings");
  });

  const stand = await browser.newContext({ viewport: { width: 1080, height: 1500 }, locale: "en-IN", timezoneId: "Asia/Kolkata", hasTouch: true });
  const k = await stand.newPage();
  const errors: string[] = [];
  k.on("pageerror", (error) => errors.push(error.message));
  await k.clock.install();
  let number = "";
  await test.step("A guest orders to eat here", async () => {
    await k.goto(address);
    await expect(k.getByRole("button", { name: "Touch the screen to start" })).toBeVisible();
    await look(k, "kiosk-start");
    await k.getByRole("button", { name: "Touch the screen to start" }).click();
    await look(k, "kiosk-way");
    await k.getByRole("button", { name: "Eat here" }).click();
    await k.getByRole("button", { name: "Add Paneer butter masala thali" }).click();
    await k.getByRole("button", { name: "Add Vegetable biryani" }).click();
    await k.getByRole("button", { name: "Add Sweet lassi" }).click();
    await dialog(k).getByRole("radio", { name: /Large/ }).click();
    await look(k, "kiosk-dish");
    await dialog(k)
      .getByRole("button", { name: /^Add to order/ })
      .click();
    await look(k, "kiosk-menu");
    await k.getByRole("button", { name: /Review order/ }).click();
    await expect(k.getByText("₹767.00")).toBeVisible(); // 730 and 5% GST
    await look(k, "kiosk-check");
  });

  await test.step("A dish sells out while the guest looks", async () => {
    await ask(m, "PUT", `dishes/${biryani.id}/availability`, { is_available: false });
    await k.clock.runFor(16_000);
    await expect(k.getByText("Remove paused items to send this order.")).toBeVisible();
    await expect(k.getByRole("button", { name: "Confirm order" })).toBeDisabled();
    await look(k, "kiosk-sold-out");
    await k.getByRole("button", { name: "Remove Vegetable biryani" }).click();
    await expect(k.getByText("₹494.00")).toBeVisible(); // 470 and 5% GST
  });

  await test.step("The connection breaks after the order has arrived, and it is still one order", async () => {
    await k.route("**/api/site/kiosk/*/orders", async (route) => {
      await route.fetch();
      await route.abort();
    });
    await k.getByRole("button", { name: "Confirm order" }).click();
    await expect(k.getByText("No connection to the restaurant")).toBeVisible();
    await look(k, "kiosk-broken");
    await k.unroute("**/api/site/kiosk/*/orders");
    await k.getByRole("button", { name: "Try again" }).click();
    await expect(k.getByRole("heading", { name: "Order sent!" })).toBeVisible();
    await expect(k.getByText("Please pay at the counter. Your order is not paid yet.")).toBeVisible();
    number = (
      await k
        .getByText(/^\d{8}-\d{4}$/)
        .first()
        .innerText()
    ).trim();
    await look(k, "kiosk-number");
    await k.clock.runFor(61_000);
    await expect(k.getByRole("button", { name: "Touch the screen to start" })).toBeVisible();
  });

  await test.step("A guest walks away, and the next one starts clean", async () => {
    await k.getByRole("button", { name: "Touch the screen to start" }).click();
    await k.getByRole("button", { name: "Take away" }).click();
    await k.getByRole("button", { name: "Add Paneer butter masala thali" }).click();
    await k.clock.runFor(61_000);
    await expect(k.getByRole("dialog", { name: "Are you still there?" })).toBeVisible();
    await look(k, "kiosk-still-there");
    await k.getByRole("button", { name: "I'm still here" }).click();
    await expect(k.getByRole("button", { name: /Review order/ })).toBeEnabled();
    await k.clock.runFor(61_000);
    await expect(k.getByRole("dialog", { name: "Are you still there?" })).toBeVisible();
    await k.clock.runFor(31_000);
    await k.getByRole("button", { name: "Touch the screen to start" }).click();
    await k.getByRole("button", { name: "Eat here" }).click();
    await expect(k.getByText("You haven't added anything yet").first()).toBeVisible();
    await k.getByRole("button", { name: "Cancel" }).click();
    await expect(k.getByRole("button", { name: "Touch the screen to start" })).toBeVisible();
  });

  const chef = await visit(browser, "tablet");
  const f = chef.page;
  const cashier = await visit(browser);
  const c = cashier.page;
  await test.step("The kitchen accepts it, and the guest pays at the counter", async () => {
    await signIn(f, "farah");
    await expect(f.getByRole("heading", { level: 1, name: "Kitchen workspace" })).toBeVisible();
    await go(f, "Kitchen Display");
    await expect(f.getByRole("heading", { name: "Incoming - needs a decision 1" })).toBeVisible();
    await f.getByRole("button", { name: `Accept order #${number}` }).click();
    await expect(f.getByRole("article", { name: `Order #${number}` })).toContainText("Sweet lassi");
    await expect(f.getByRole("article")).toHaveCount(1);
    await signIn(c, "meera");
    await expect(c.getByRole("heading", { level: 1, name: "Cashier workspace" })).toBeVisible();
    // The cashier scans the number the guest got on paper. The scanner types it and presses Enter.
    const { order_id } = await ask<{ order_id: number }>(c, "GET", `orders/find?code=${number}`);
    await scan(c, `${new URL(address).origin}/staff/orders/${order_id}`);
    await look(c, "kiosk-order");
    await dialog(c).getByRole("button", { name: "Bill & take payment" }).click();
    const sheet = c.getByRole("dialog", { name: /^Record a payment/ });
    await expect(sheet).toContainText("₹494.00");
    await look(c, "kiosk-bill");
    await sheet.getByRole("button", { name: "Card", exact: true }).click();
    await sheet.getByRole("button", { name: /^Complete payment/ }).click();
    await expect(sheet.getByText("Payment status: PAID")).toBeVisible();
    await c.keyboard.press("Escape");
    await dialog(c).getByRole("button", { name: "Close" }).click();
    await expect(c.getByRole("dialog")).toHaveCount(0);
  });

  await test.step("A barcode adds its dish, also while the cursor is in the search field", async () => {
    await ask(m, "PUT", `dishes/${biryani.id}/availability`, { is_available: true });
    await go(c, "Point of Sale", "Choose order type");
    await c.getByRole("button", { name: /^Takeaway/ }).click();
    const search = c.getByPlaceholder(/^Search/).first();
    await search.fill("las");
    await expect(c.getByRole("button", { name: /^Sweet lassi/ })).toBeVisible();
    await expect(c.getByRole("button", { name: /Vegetable biryani/ })).toHaveCount(0);
    await search.focus();
    await c.waitForTimeout(100); // the scanner comes a moment after the typing
    await scan(c, "8901234567894");
    await expect(search).toHaveValue("las");
    await expect(c.getByText("Vegetable biryani").first()).toBeVisible();
  });

  await test.step("The kitchen calls a table, and the phone on it rings", async () => {
    await ask(m, "POST", "tables", { name: "4", seats: 4, section: "" });
    const { tables } = await ask<{ tables: Named[] }>(m, "GET", "tables");
    const table = tables.find((one) => one.name === "4")!;
    await o.goto("/staff/settings/buzzers");
    await o.getByLabel("Name", { exact: true }).fill("Buzzer 7");
    await o.getByRole("combobox", { name: "Table" }).selectOption({ label: "4" });
    await o.getByRole("button", { name: "Add buzzer" }).click();
    await expect(o.getByText("Buzzer added")).toBeVisible();
    const link = (await o.getByRole("link", { name: "Open its page" }).getAttribute("href"))!;
    await look(o, "buzzers");
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "en-IN" });
    const b = await phone.newPage();
    b.on("pageerror", (error) => errors.push(error.message));
    await b.goto(link);
    await expect(b.getByRole("heading", { name: "Table 4" })).toBeVisible();
    await look(b, "buzzer-quiet");
    await b.getByRole("button", { name: "Tap once, so it can ring" }).click();

    const order = await ask<Named>(m, "POST", "orders", { key: crypto.randomUUID(), kind: "dine_in", table_id: table.id, guests: 2 });
    await ask(m, "POST", `orders/${order.id}/send`, { key: crypto.randomUUID(), items: [{ dish_id: thali.id, quantity: 2 }] });
    const slip = f.getByRole("article").filter({ hasText: "Table 4" });
    for (const next of ["Accept", "Start preparing", "Mark ready"]) await slip.getByRole("button", { name: next, exact: true }).click();
    await slip.getByRole("button", { name: "Call buzzer" }).click();
    await expect(slip.getByRole("button", { name: "Ringing. Stop" })).toBeVisible();
    await look(f, "buzzer-kitchen");
    await expect(b.getByRole("heading", { name: "Your food is ready" })).toBeVisible();
    await look(b, "buzzer-rings");
    await b.getByRole("button", { name: "We are coming" }).click();
    await expect(b.getByRole("heading", { name: "Table 4" })).toBeVisible();
    await expect(slip.getByRole("button", { name: "Call buzzer" })).toBeVisible();
    await slip.getByRole("button", { name: "Mark served" }).click();
    await expect(slip).toHaveCount(0);
  });

  await test.step("A new address stops the old one", async () => {
    await o.goto("/staff/settings/customer-experience");
    await o.getByRole("button", { name: "Create new address" }).click();
    await o.getByRole("button", { name: "Yes, replace it" }).click();
    await expect(o.getByText("New kiosk address created")).toBeVisible();
    await expect(o.getByLabel("Kiosk address (open this on the kiosk)")).not.toHaveValue(address);
    await k.clock.runFor(21_000);
    await expect(k.getByText("This kiosk is not available")).toBeVisible();
  });
  expect([...errors, ...manager.problems, ...owner.problems, ...cashier.problems, ...chef.problems]).toEqual([]);
});
