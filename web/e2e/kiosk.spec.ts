import { expect, type Locator, type Page, test } from "@playwright/test";
import { ask, go, look, plate, signIn, visit } from "./people";

const dialog = (page: Page): Locator => page.getByRole("dialog").last();
type Named = { id: number; name: string };

test("kiosk: a guest orders alone, pays at the counter, and leaves nothing behind", async ({ browser }) => {
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram");
  await expect(m.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  let menu = await ask<{ categories: Named[] }>(m, "POST", "menu/categories", { name: "Mains" });
  menu = await ask(m, "POST", "menu/categories", { name: "Drinks" });
  const [mains, drinks] = menu.categories.map((category) => category.id);
  const dish = (category_id: number, name: string, price: number, more = {}) => ask<Named>(m, "POST", "menu/dishes", { category_id, name, price, food_type: "veg", ...more });
  const thali = await dish(mains!, "Paneer butter masala thali", 34000, { description: "With dal, two rotis, rice and pickle." });
  const biryani = await dish(mains!, "Vegetable biryani", 26000, { is_vegan: true, barcode: "8901234567894" });
  await dish(drinks!, "Sweet lassi", 9000, { option_groups: [{ name: "Size", pick_min: 1, pick_max: 1, options: [{ name: "Small", price: 0 }, { name: "Large", price: 4000 }] }] });
  for (const [one, a, b] of [[thali, "#c96f2e", "#f0c27b"], [biryani, "#6b3a24", "#e8c9a0"]] as const) {
    await m.goto(`/staff/menu/dish/${one.id}`);
    await m.getByLabel("Choose a photo").setInputFiles(await plate(m, a, b));
    await m.getByRole("button", { name: "Save" }).click();
    await expect(m.getByRole("heading", { name: "Menu" })).toBeVisible();
  }

  const owner = await visit(browser);
  const o = owner.page;
  await signIn(o, "asha");
  let address = "";
  await test.step("The Owner switches it on", async () => {
    await go(o, "Kiosk");
    await o.getByLabel("Eat here").check();
    await o.getByLabel("Take away").check();
    await o.getByRole("button", { name: "Save" }).click();
    await expect(o.getByText("Saved", { exact: true })).toBeVisible();
    address = (await o.getByRole("link", { name: /\/kiosk\// }).getAttribute("href"))!;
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
    await look(k, "kiosk-start");
    await k.getByRole("button", { name: "Tap to order" }).click();
    await look(k, "kiosk-way");
    await k.getByRole("button", { name: "Eat here" }).click();
    await k.getByRole("button", { name: "Add Paneer butter masala thali" }).click();
    await k.getByRole("button", { name: "Add Vegetable biryani" }).click();
    await k.getByRole("button", { name: "Add Sweet lassi" }).click();
    await dialog(k).getByLabel(/Large/).check();
    await look(k, "kiosk-dish");
    await dialog(k).getByRole("button", { name: /^Add, / }).click();
    await look(k, "kiosk-menu");
    await k.getByRole("button", { name: /See your order/ }).click();
    await expect(k.getByText("₹767")).toBeVisible(); // 730 and 5% GST
    await look(k, "kiosk-check");
  });

  await test.step("A dish sells out while the guest looks", async () => {
    await ask(m, "PUT", `dishes/${biryani.id}/availability`, { is_available: false });
    await k.clock.runFor(16_000);
    await expect(dialog(k)).toContainText("Vegetable biryani. We took it out of your order.");
    await look(k, "kiosk-sold-out");
    await dialog(k).getByRole("button", { name: "All right" }).click();
    await expect(k.getByText("₹494")).toBeVisible(); // 470 and 5% GST
  });

  await test.step("The connection breaks after the order has arrived, and it is still one order", async () => {
    await k.route("**/api/site/kiosk/*/orders", async (route) => {
      await route.fetch();
      await route.abort();
    });
    await k.getByRole("button", { name: "Send the order" }).click();
    await expect(k.getByText("The connection broke while sending.")).toBeVisible();
    await expect(k.getByRole("button", { name: "Add more" })).toBeDisabled();
    await look(k, "kiosk-broken");
    await k.unroute("**/api/site/kiosk/*/orders");
    await k.getByRole("button", { name: "Send it again" }).click();
    number = await k.locator("h1 strong").innerText();
    await expect(k.getByText("Please pay ₹494 at the counter.")).toBeVisible();
    await look(k, "kiosk-number");
    const { orders } = await ask<{ orders: Named[] }>(m, "GET", "guest-orders");
    expect(orders.map((order) => String(order.id))).toEqual([number]);
    await k.clock.runFor(26_000);
    await expect(k.getByRole("button", { name: "Tap to order" })).toBeVisible();
  });

  await test.step("A guest walks away, and the next one starts clean", async () => {
    await k.getByRole("button", { name: "Tap to order" }).click();
    await k.getByRole("button", { name: "Take away" }).click();
    await k.getByRole("button", { name: "Add Paneer butter masala thali" }).click();
    await k.clock.runFor(61_000);
    await expect(dialog(k)).toContainText("Are you still there?");
    await look(k, "kiosk-still-there");
    await dialog(k).getByRole("button", { name: "Go on with my order" }).click();
    await expect(k.getByRole("button", { name: /See your order/ })).toBeVisible();
    await k.clock.runFor(61_000);
    await expect(dialog(k)).toBeVisible();
    await k.clock.runFor(16_000);
    await k.getByRole("button", { name: "Tap to order" }).click();
    await k.getByRole("button", { name: "Eat here" }).click();
    await expect(k.getByRole("heading", { level: 1, name: "Menu" })).toBeVisible();
    await expect(k.getByRole("button", { name: /See your order/ })).toHaveCount(0);
    await k.getByRole("button", { name: "Start again" }).click();
  });

  const cashier = await visit(browser);
  const c = cashier.page;
  await test.step("The guest pays at the counter", async () => {
    await signIn(c, "meera");
    await go(c, "Guest orders");
    await expect(c.getByText(`Order ${number}, eat here`)).toBeVisible();
    await look(c, "guest-orders-kiosk");
    await c.getByRole("button", { name: "Accept" }).click();
    await expect(c.getByRole("button", { name: "Accept" })).toHaveCount(0);
    // The cashier scans the number the guest got on paper. The scanner types it and presses Enter.
    await c.keyboard.type(`${new URL(address).origin}/staff/orders/${number}`);
    await c.keyboard.press("Enter");
    await expect(c.getByRole("heading", { level: 1, name: "Eat here" })).toBeVisible();
    await look(c, "kiosk-bill");
    await c.getByRole("button", { name: "Make the bill" }).click();
    await expect(c.getByText("₹494").first()).toBeVisible();
  });

  await test.step("A barcode adds its dish, also while the cursor is in the search field", async () => {
    await ask(m, "PUT", `dishes/${biryani.id}/availability`, { is_available: true });
    await go(c, "Dine-in Ordering");
    const search = c.getByLabel("Search the menu");
    await search.fill("las");
    await expect(c.getByRole("button", { name: "Add Vegetable biryani" })).toHaveCount(0);
    await search.focus();
    await c.waitForTimeout(100); // the scanner comes a moment after the typing
    await c.keyboard.type("8901234567894");
    await c.keyboard.press("Enter");
    await expect(search).toHaveValue("las");
    await expect(c.getByRole("complementary", { name: "Picked dishes" })).toContainText("Vegetable biryani");
  });

  await test.step("The kitchen calls a table, and the phone on it rings", async () => {
    await ask(m, "POST", "tables", { name: "4", seats: 4, section: "" });
    const { tables } = await ask<{ tables: Named[] }>(m, "GET", "tables");
    const table = tables.find((one) => one.name === "4")!;
    await go(m, "Buzzers");
    await m.getByRole("button", { name: "Add a buzzer" }).click();
    await dialog(m).getByLabel("Table").selectOption({ label: "Table 4" });
    await dialog(m).getByRole("button", { name: "Add" }).click();
    const link = (await dialog(m).getByRole("link", { name: /\/buzzer\// }).getAttribute("href"))!;
    await look(m, "buzzer-code");
    await dialog(m).getByRole("button", { name: "Close" }).click();
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "en-IN" });
    const b = await phone.newPage();
    b.on("pageerror", (error) => errors.push(error.message));
    await b.goto(link);
    await expect(b.getByRole("heading", { name: "Table 4" })).toBeVisible();
    await look(b, "buzzer-quiet");
    await b.getByRole("button", { name: "Tap once, so it can ring" }).click();

    const order = await ask<Named>(m, "POST", "orders", { key: crypto.randomUUID(), kind: "dine_in", table_id: table.id, guests: 2 });
    await ask(m, "POST", `orders/${order.id}/send`, { key: crypto.randomUUID(), items: [{ dish_id: thali.id, quantity: 2 }] });
    const chef = await visit(browser);
    const f = chef.page;
    await signIn(f, "farah");
    const slip = f.getByRole("article", { name: /Table 4/ });
    await slip.getByRole("button", { name: "Start cooking" }).click();
    await slip.getByRole("button", { name: "All ready" }).click();
    await slip.getByRole("button", { name: "Call the table" }).click();
    await expect(slip.getByRole("button", { name: "Ringing. Stop" })).toBeVisible();
    await look(f, "buzzer-kitchen");
    await expect(b.getByRole("heading", { name: "Your food is ready" })).toBeVisible();
    await look(b, "buzzer-rings");
    await b.getByRole("button", { name: "We are coming" }).click();
    await expect(b.getByRole("heading", { name: "Table 4" })).toBeVisible();
    await expect(slip.getByRole("button", { name: "Call the table" })).toBeVisible();
    await ask(m, "POST", "stock/items", { name: "Paneer", unit: "kg", lowest: "2" });
    await go(f, "Kitchen today");
    await expect(f.getByText("2 × Paneer butter masala thali")).toBeVisible();
    await look(f, "kitchen-today");
    expect(chef.problems).toEqual([]);
  });

  await test.step("A new address stops the old one", async () => {
    await o.getByRole("button", { name: "Give it a new address" }).click();
    await expect(o.getByRole("link", { name: /\/kiosk\// })).not.toHaveAttribute("href", address);
    await k.clock.runFor(21_000);
    await expect(k.getByText("This kiosk is switched off or has a new address.")).toBeVisible();
  });
  expect([...errors, ...manager.problems, ...owner.problems, ...cashier.problems]).toEqual([]);
});
