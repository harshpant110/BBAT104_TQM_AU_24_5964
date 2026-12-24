import { expect, type Locator, type Page, test } from "@playwright/test";
import { ask, go, look, signIn, visit } from "./people";

const dialog = (page: Page): Locator => page.getByRole("dialog");
const tab = (page: Page, name: string): Locator => page.getByRole("navigation", { name: "Buying" }).getByRole("link", { name, exact: true });
const row = (page: Page | Locator, name: string): Locator => page.getByRole("listitem", { name, exact: true });

/** Picks an item from the search box, as staff do with the keyboard. */
async function pick(where: Page | Locator, label: string, name: string) {
  await where.getByLabel(label, { exact: true }).fill(name.slice(0, 5));
  await where.getByLabel(label, { exact: true }).press("Enter");
  await expect(row(where, name)).toBeVisible();
}

test("goods are bought, cooked, sold, thrown away and counted", async ({ browser }) => {
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram");
  await expect(m.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  type Named = { id: number; name: string };
  const { categories } = await ask<{ categories: Named[] }>(m, "POST", "menu/categories", { name: "Mains" });
  const add = (name: string, price: number) => ask<Named>(m, "POST", "menu/dishes", { category_id: categories[0]!.id, name, price, food_type: "veg" });
  const [paneer, water] = [await add("Butter paneer", 32000), await add("Bottled water", 4000)];

  await test.step("Places, a supplier and the items", async () => {
    await go(m, "Stock");
    await expect(m.getByText("Nothing is in stock yet.")).toBeVisible();
    await m.getByRole("link", { name: "Places and rules" }).click();
    for (const [i, name] of ["Cold room", "Dry store"].entries()) {
      await m.getByRole("button", { name: "Add a place" }).click();
      await m.getByLabel(`Name of place ${i + 1}`).fill(name);
    }
    await m.getByRole("region", { name: "Places" }).getByRole("button", { name: "Save" }).click();
    await expect(m.getByRole("region", { name: "Places" }).getByRole("button", { name: "Save" })).toHaveCount(0);
    const file = [
      "Name,Unit,Group,Lowest amount,Fill up to,Packs,Opening amount,Cost of one",
      "Tomato,kg,Vegetables,4,20,,,",
      "Butter,kg,Dairy,1,5,block = 0.5,,",
      "Bottled water 1 l,piece,Drinks,12,48,case = 12,24,14",
      "Mystery,stone,,,,,,",
    ].join("\n");
    await m.getByLabel("File", { exact: true }).setInputFiles({ name: "items.csv", mimeType: "text/csv", buffer: Buffer.from(file) });
    await expect(m.getByText("3 new, 0 changed, 0 as they are, 1 with a problem")).toBeVisible();
    await look(m, "stock-setup");
    await m.getByLabel("Leave out the lines with a problem").check();
    await m.getByRole("button", { name: "Save the items" }).click();
    await expect(m.getByText("Done: 3 new, 0 changed.")).toBeVisible();

    await go(m, "Buying", "What to buy");
    await tab(m, "Suppliers").click();
    await m.getByRole("button", { name: "Add a supplier" }).click();
    await dialog(m).getByLabel("Name", { exact: true }).fill("Green Valley Farms");
    await dialog(m).getByLabel(/^Phone/).fill("98200 11111");
    await dialog(m).getByRole("button", { name: "Save" }).click();
    await expect(m.getByText("Green Valley Farms")).toBeVisible();

    await go(m, "Stock");
    await m.getByRole("link", { name: "Add an item" }).click();
    await m.getByLabel("Name", { exact: true }).fill("Paneer");
    await m.getByLabel("Group (optional)").fill("Dairy");
    await m.getByRole("button", { name: "Add a pack" }).click();
    await m.getByLabel("Name of pack 1").fill("slab");
    await m.getByLabel("Size of pack 1").fill("2.5");
    await m.getByLabel("Lowest amount, kg").fill("2");
    await m.getByLabel("Fill up to, kg").fill("10");
    await m.getByLabel("Usual place").selectOption("Cold room");
    await m.getByLabel("Usual supplier").selectOption("Green Valley Farms");
    await m.getByLabel("Waste to look at above, kg").fill("1");
    await look(m, "stock-item-new");
    await m.getByRole("button", { name: "Save" }).click();
    await expect(m.getByRole("heading", { level: 1, name: "Paneer" })).toBeVisible();

    await go(m, "Stock");
    await m.getByRole("link", { name: "Add an item" }).click();
    await m.getByLabel("Name", { exact: true }).fill("Makhani gravy");
    await m.getByLabel("Made here").check();
    await m.getByLabel("Keeps for how many days").fill("3");
    await m.getByRole("button", { name: "Save" }).click();
    await expect(m.getByRole("heading", { level: 1, name: "Makhani gravy" })).toBeVisible();
  });

  await test.step("Recipes for the gravy, the dish and the bottle", async () => {
    await go(m, "Recipes");
    await m.getByRole("group", { name: "Recipes of" }).getByRole("button", { name: /^Made here/ }).click();
    await m.getByRole("link", { name: "Makhani gravy" }).click();
    const change = m.getByRole("button", { name: "Change" });
    if (await change.isVisible()) await change.click();
    await m.getByLabel("How much this makes, kg").fill("5");
    await pick(m, "Add an ingredient", "Tomato");
    await row(m, "Tomato").getByLabel("Amount").fill("6");
    await pick(m, "Add an ingredient", "Butter");
    await row(m, "Butter").getByLabel("Amount").fill("500");
    await row(m, "Butter").getByLabel("Unit").selectOption("g");
    await m.getByLabel("How it is made (optional)").fill("Simmer for an hour, then sieve.");
    await look(m, "recipe-edit");
    await m.getByRole("button", { name: "Save" }).click();
    await expect(m.getByText("Simmer for an hour, then sieve.")).toBeVisible();

    await go(m, "Recipes");
    await m.getByRole("link", { name: "Butter paneer" }).click();
    await m.getByRole("button", { name: "By recipe" }).click();
    await pick(m, "Add an ingredient", "Paneer");
    await row(m, "Paneer").getByLabel("Amount").fill("150");
    await row(m, "Paneer").getByLabel("Unit").selectOption("g");
    await pick(m, "Add an ingredient", "Makhani gravy");
    await row(m, "Makhani gravy").getByLabel("Amount").fill("200");
    await row(m, "Makhani gravy").getByLabel("Unit").selectOption("g");
    await m.getByRole("button", { name: "Save" }).click();
    await expect(m.getByRole("button", { name: "Change" })).toBeVisible();

    await go(m, "Recipes");
    await m.getByRole("link", { name: "Bottled water", exact: true }).click();
    await m.getByRole("button", { name: "One stock item" }).click();
    await pick(m, "Which item", "Bottled water 1 l");
    await row(m, "Bottled water 1 l").getByLabel("Amount").fill("1");
    await m.getByRole("button", { name: "Save" }).click();
    await expect(m.getByRole("button", { name: "Change" })).toBeVisible();
    await go(m, "Recipes");
    await look(m, "recipes");
  });

  const chef = await visit(browser, "phone");
  const c = chef.page;
  await signIn(c, "farah");
  await expect(c.getByRole("heading", { name: "Kitchen", level: 1 })).toBeAttached();

  await test.step("The kitchen asks for goods on a phone, and the Manager orders them", async () => {
    await c.goto("/staff/wanted");
    await c.getByRole("button", { name: "Ask for goods" }).click();
    for (const [name, much] of [["Paneer", "4"], ["Tomato", "30"], ["Butter", "2"]] as const) {
      await pick(dialog(c), "Add an item", name);
      await row(c, name).getByLabel("Amount").fill(much);
    }
    await row(c, "Paneer").getByLabel("Unit").selectOption("slab");
    await dialog(c).getByLabel("It is urgent").check();
    await look(c, "phone-wanted-new");
    await dialog(c).getByRole("button", { name: "Send it to the Manager" }).click();
    await expect(c.getByText("Waiting", { exact: true })).toBeVisible();

    await go(m, "Requests for goods");
    await m.getByRole("button", { name: "Approve" }).click();
    await m.getByRole("link", { name: "Order it" }).click();
    await m.getByLabel("Supplier", { exact: true }).selectOption("Green Valley Farms");
    await expect(row(m, "Paneer").getByLabel("Unit")).toHaveValue("slab");
    await row(m, "Paneer").getByLabel(/Price/).fill("900");
    await row(m, "Tomato").getByLabel(/Price/).fill("40");
    await row(m, "Butter").getByLabel(/Price/).fill("520");
    await look(m, "order-new");
    await m.getByRole("button", { name: "Save as a draft" }).click();
    await expect(m.getByRole("heading", { level: 1, name: "Order 1 to Green Valley Farms" })).toBeVisible();
    await m.getByRole("button", { name: "Mark as sent" }).click();
    await look(m, "order");
  });

  await test.step("Goods come in with a use-by date and their invoice", async () => {
    await m.getByRole("link", { name: "Goods came in" }).click();
    await row(m, "Tomato").getByLabel("Amount").fill("25");
    const soon = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await row(m, "Paneer").getByLabel("Use by").fill(soon);
    await row(m, "Paneer").getByLabel("Batch number").fill("GV-88");
    await m.getByLabel("The invoice came with it").check();
    await m.getByLabel("Invoice number").fill("INV-901");
    await m.getByLabel("GST in it").fill("120");
    await look(m, "delivery-new");
    await m.getByRole("button", { name: "Take it into stock" }).click();
    await expect(m.getByRole("heading", { level: 1, name: "Delivery 1" })).toBeVisible();
    await look(m, "delivery");
    await go(m, "Buying", "What to buy");
    await tab(m, "Orders").click();
    await expect(m.getByRole("table")).toContainText("Partly");
    await tab(m, "Invoices").click();
    await m.getByRole("link", { name: "INV-901" }).click();
    await m.getByRole("button", { name: "Write down a payment" }).click();
    await dialog(m).getByLabel("Amount").fill("2000");
    await dialog(m).getByRole("button", { name: "Save the payment" }).click();
    await expect(m.getByText("Partly paid")).toBeVisible();
    await look(m, "invoice");
  });

  await test.step("The kitchen makes a batch of gravy", async () => {
    await c.goto("/staff/stock-log");
    await c.getByRole("link", { name: "Production", exact: true }).click();
    await pick(c, "Add a product", "Makhani gravy");
    await row(c, "Makhani gravy").getByLabel("Planned").fill("10");
    await c.getByRole("button", { name: "Fill in the recipe" }).click();
    await expect(row(c, "Tomato").getByLabel("Amount")).toHaveValue("12");
    await row(c, "Makhani gravy").getByLabel("Good").fill("9.5");
    await look(c, "phone-production-new");
    await c.getByRole("button", { name: "Post it" }).click();
    await expect(c.getByRole("heading", { level: 1, name: /^Production 1/ })).toBeVisible();
    await look(c, "phone-production");
  });

  await test.step("A sale takes its recipe out of the stock, once", async () => {
    const { page: k } = await visit(browser);
    await signIn(k, "meera");
    await expect(k.getByRole("navigation", { name: "Main" })).toBeVisible();
    const { bill } = await ask<{ bill: { id: number } }>(k, "POST", "quick-orders", { key: crypto.randomUUID(), kind: "takeaway", guest_name: "Lata", items: [{ dish_id: paneer.id, quantity: 2 }, { dish_id: water.id, quantity: 3 }], method: "upi", total: 79800 });
    await go(m, "Stock");
    await expect(m.getByRole("row", { name: /Paneer/ })).toContainText("9.7 kg");
    await expect(m.getByRole("row", { name: /Makhani gravy/ })).toContainText("9.1 kg");
    await expect(m.getByRole("row", { name: /Bottled water/ })).toContainText("21 piece");
    await look(m, "stock");
    await ask(m, "POST", `bills/${bill.id}/refunds`, { key: crypto.randomUUID(), method: "upi", amount: 4200, lowers_bill: true, reason: "One bottle was not opened" });
    await m.goto(`/staff/bills/${bill.id}`);
    await m.getByRole("button", { name: "Goods came back" }).click();
    await dialog(m).getByLabel("What", { exact: true }).selectOption({ label: "Bottled water, 3 sold" });
    await dialog(m).getByLabel("Why", { exact: true }).fill("Closed bottle");
    await look(m, "came-back");
    await dialog(m).getByRole("button", { name: "Take it into stock" }).click();
    await expect(dialog(m)).toHaveCount(0);
    await go(m, "Stock");
    await expect(m.getByRole("row", { name: /Bottled water/ })).toContainText("22 piece");
  });

  await test.step("Waste above the limit waits for the Manager, who looks at it", async () => {
    await c.goto("/staff/stock-log");
    await c.getByRole("link", { name: "Waste", exact: true }).click();
    await c.getByLabel("Why").selectOption({ index: 1 });
    await pick(c, "Add an item", "Paneer");
    await row(c, "Paneer").getByLabel("Amount").fill("1.2");
    await look(c, "phone-waste-new");
    await c.getByRole("button", { name: "Post it" }).click();
    await expect(c.getByRole("heading", { level: 1, name: /^Waste \d/ })).toBeVisible();
    await go(m, "Waste and production");
    await look(m, "stock-log");
    await m.getByRole("link", { name: /Waste \d/ }).click();
    await m.getByRole("button", { name: "This is fine" }).click();
    await expect(m.getByText(/Vikram Shah/).first()).toBeVisible();
    await look(m, "waste");
  });

  await test.step("The Manager counts the dry goods, and the stock follows", async () => {
    await go(m, "Waste and production");
    await m.getByRole("link", { name: "Count", exact: true }).click();
    await pick(m, "Add an item", "Bottled water 1 l");
    await row(m, "Bottled water 1 l").getByLabel(/Amount|Counted/).fill("20");
    await look(m, "count-new");
    await m.getByRole("button", { name: "Post it" }).click();
    await expect(m.getByRole("heading", { level: 1, name: /^Count \d/ })).toBeVisible();
    await go(m, "Stock");
    await expect(m.getByRole("row", { name: /Bottled water/ })).toContainText("20 piece");
    await m.getByRole("link", { name: "Bottled water 1 l" }).click();
    await look(m, "stock-item");
    await go(m, "Stock");
    await m.getByRole("link", { name: "All moves" }).click();
    await look(m, "stock-moves");
    await go(m, "Stock");
    await m.getByRole("link", { name: /to use soon/ }).click();
    await expect(m.getByRole("row", { name: /GV-88/ })).toBeVisible();
    await look(m, "stock-expiring");
  });

  await test.step("What to buy, the offers and the prices", async () => {
    await go(m, "Buying", "What to buy");
    await look(m, "shopping");
    await tab(m, "Offers").click();
    await look(m, "offers");
    await tab(m, "Price check").click();
    await look(m, "price-check");
  });

  const owner = await visit(browser);
  await test.step("The reports of the stock, and what the Owner sees of them", async () => {
    await go(m, "Stock reports");
    const which = m.getByRole("group", { name: "Which report" });
    for (const [part, says] of [["Stock", "Paneer"], ["Waste", "Spoiled"], ["Food cost", "Butter paneer"], ["Production", "Makhani gravy"]] as const) {
      await which.getByRole("button", { name: part, exact: true }).click();
      await expect(m.getByRole("main").getByText(says).first()).toBeVisible();
      await look(m, `stock-report-${part.split(" ")[0]!.toLowerCase()}`);
    }
    await c.goto("/staff/kitchen-report");
    await expect(c.getByRole("row", { name: /Butter paneer/ })).toContainText("2");
    await look(c, "phone-kitchen-report");
    await go(m, "Kitchen report");
    await look(m, "kitchen-report");
    await m.getByRole("button", { name: "What to prepare" }).click();
    await expect(m.getByText("There is no same weekday in the last 4 weeks to go by yet.")).toBeVisible();
    const o = owner.page;
    await signIn(o, "asha");
    await go(o, "Stock reports");
    await o.getByRole("button", { name: "Food cost" }).click();
    await expect(o.getByText("Butter paneer")).toBeVisible();
    await look(o, "stock-report-owner");
  });

  await test.step("A sweet made here gets a new price next to what the batch cost", async () => {
    const jamun = await add("Gulab jamun", 9000);
    const made = await ask<Named>(m, "POST", "stock/items", { name: "Gulab jamun", unit: "piece", is_made: true });
    const { items } = await ask<{ items: Named[] }>(m, "GET", "stock/items");
    const butter = items.find((item) => item.name === "Butter")!;
    await ask(m, "PUT", `stock/recipes/dish/${jamun.id}`, { way: "item", lines: [{ item_id: made.id, amount: "2" }] });
    const batch = await ask<Named>(m, "POST", "stock/entries", { key: crypto.randomUUID(), kind: "production", post: true, lines: [{ item_id: butter.id, amount: "0.2" }, { item_id: made.id, amount: "20", is_made: true }] });
    await m.goto(`/staff/stock-log/${batch.id}`);
    await expect(m.getByText(/Gulab jamun is on the menu for ₹90. One portion of this batch cost ₹/)).toBeVisible();
    await m.getByLabel("New price of Gulab jamun").fill("110");
    await look(m, "production-price");
    await m.getByRole("button", { name: "Save the price" }).click();
    await expect(m.getByText(/Gulab jamun is on the menu for ₹110/)).toBeVisible();
  });

  expect([...manager.problems, ...chef.problems, ...owner.problems]).toEqual([]);
});
