import { expect, type Locator, type Page, test } from "@playwright/test";
import { ask, go, look, signIn, visit } from "./people";

const dialog = (page: Page): Locator => page.getByRole("dialog").last();
const part = (page: Page, name: string): Promise<void> =>
  page.getByRole("navigation", { name: "Inventory sections" }).getByRole("link", { name, exact: true }).click();

/** Picks something from a search box, as staff do with the keyboard. */
async function find(box: Locator, name: string) {
  await box.fill(name.slice(0, 4));
  await expect(box.page().getByRole("option", { name: new RegExp(`^${name}`) })).toBeVisible();
  await box.press("Enter");
  await expect(box).toHaveValue(name);
}

test("goods are bought, cooked, sold, thrown away and counted", async ({ browser }) => {
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram");
  await expect(m.getByRole("heading", { level: 1, name: "Manager workspace" })).toBeVisible();
  type Named = { id: number; name: string };
  const { categories } = await ask<{ categories: Named[] }>(m, "POST", "menu/categories", { name: "Mains" });
  const add = (name: string, price: number) => ask<Named>(m, "POST", "menu/dishes", { category_id: categories[0]!.id, name, price, food_type: "veg" });
  const [paneer, water] = [await add("Butter paneer", 32000), await add("Bottled water", 4000)];
  const stockRow = (name: string) => m.getByRole("row", { name: new RegExp(`^${name}`) });

  await test.step("Items from a file and by hand, places and a supplier", async () => {
    await go(m, "Inventory");
    await expect(m.getByText("No stock items yet")).toBeVisible();
    await m.getByRole("button", { name: "Advanced inventory tools" }).click();
    await look(m, "stock-empty");
    await m.getByRole("button", { name: "Import CSV" }).click();
    const file = [
      "Name,Unit,Group,Lowest amount,Fill up to,Packs,Opening amount,Cost of one",
      "Tomato,kg,Vegetables,4,20,,,",
      "Butter,kg,Dairy,1,5,block = 0.5,,",
      "Bottled water 1 l,piece,Drinks,12,48,case = 12,24,14",
      "Mystery,stone,,,,,,",
    ].join("\n");
    await dialog(m)
      .getByLabel("CSV file")
      .setInputFiles({ name: "items.csv", mimeType: "text/csv", buffer: Buffer.from(file) });
    await expect(dialog(m)).toContainText("Line 5 · Mystery: “stone” is not a unit");
    await dialog(m)
      .getByLabel(/^Import the 3 good rows/)
      .check();
    await look(m, "stock-file");
    await dialog(m).getByRole("button", { name: "Import 3 ingredients" }).click();
    await expect(dialog(m).getByText("Import finished.")).toBeVisible();
    await dialog(m).getByRole("button", { name: "Done" }).click();
    await expect(stockRow("Bottled water 1 l")).toContainText("24");

    await m.getByRole("link", { name: "Areas" }).click();
    for (const name of ["Cold room", "Dry store"]) {
      await m.getByLabel("New place").fill(name);
      await m.getByRole("button", { name: "Add place" }).click();
      await expect(m.getByRole("columnheader", { name })).toBeVisible();
    }
    await look(m, "stock-areas");
    await part(m, "Suppliers");
    await m.getByRole("button", { name: /^(Add|New) supplier$/ }).click();
    await dialog(m).getByLabel("Business name").fill("Green Valley Farms");
    await dialog(m).getByLabel("Phone").fill("98200 11111");
    await dialog(m).getByRole("button", { name: "Add supplier" }).click();
    await expect(m.getByRole("button", { name: /^Green Valley Farms/ })).toBeVisible();

    await go(m, "Inventory");
    await m.getByRole("button", { name: "New stock item" }).click();
    await dialog(m).getByLabel("Name", { exact: true }).fill("Paneer");
    await dialog(m).getByLabel("Minimum stock").fill("2");
    await dialog(m).getByLabel("Category").fill("Dairy");
    await dialog(m).getByLabel("Order up to (par)").fill("10");
    await dialog(m).getByLabel("Storage location").fill("Cold room");
    await dialog(m).getByLabel("Waste needs approval above").fill("1");
    await look(m, "stock-item-new");
    await dialog(m).getByRole("button", { name: "Add item" }).click();
    await expect(stockRow("Paneer")).toContainText("Cold room");
    await m.getByRole("button", { name: "New stock item" }).click();
    await dialog(m).getByLabel("Type").selectOption("Finished product made in the kitchen");
    await dialog(m).getByLabel("Name", { exact: true }).fill("Makhani gravy");
    await dialog(m).getByRole("button", { name: "Add item" }).click();
    await expect(stockRow("Makhani gravy")).toContainText("Out of Stock");
  });

  await test.step("Recipes for the gravy, the dish and the bottle", async () => {
    await m.getByRole("button", { name: "Advanced inventory tools" }).click();
    await m.getByRole("link", { name: "Production BOMs" }).click();
    await m.getByRole("button", { name: "New recipe" }).click();
    const recipe = dialog(m);
    await find(recipe.getByLabel("Finished product"), "Makhani gravy");
    await recipe.getByLabel("Recipe name").fill("Makhani gravy");
    await recipe.getByLabel("Base output (kg)").fill("5");
    await find(recipe.getByRole("combobox", { name: "Ingredient" }), "Tomato");
    await recipe.getByLabel("Quantity").fill("6");
    await recipe.getByRole("button", { name: "+ Add ingredient" }).click();
    await find(recipe.getByRole("combobox", { name: "Ingredient" }).nth(1), "Butter");
    await recipe.getByLabel("Quantity").nth(1).fill("500");
    await recipe.getByLabel("Unit").nth(1).selectOption("g");
    await recipe.getByLabel("Notes (optional)").fill("Simmer for an hour, then sieve.");
    await look(m, "recipe-batch");
    await recipe.getByRole("button", { name: "Save recipe" }).click();
    await expect(m.getByText("Simmer for an hour, then sieve.")).toBeVisible();

    await go(m, "Recipes", "Dish recipes");
    await m.getByRole("button", { name: /^Butter paneer/ }).click();
    await dialog(m).getByRole("button", { name: "Edit recipe" }).click();
    for (const [i, [name, much]] of (
      [
        ["Paneer (kg)", "0.15"],
        ["Makhani gravy (kg)", "0.2"],
      ] as const
    ).entries()) {
      if (i) await dialog(m).getByRole("button", { name: "Add ingredient" }).click();
      await dialog(m).getByRole("combobox", { name: "Ingredient" }).nth(i).selectOption(name);
      await dialog(m).getByLabel("Quantity").nth(i).fill(much);
    }
    await look(m, "recipe-edit");
    await dialog(m).getByRole("button", { name: "Save recipe" }).click();
    await expect(m.getByText("Recipe updated")).toBeVisible();
    await expect(dialog(m).getByRole("row", { name: /^Paneer 0.15 kg/ })).toContainText("Insufficient stock");
    await m.keyboard.press("Escape");
    await look(m, "recipes");

    await go(m, "Menu");
    await m.getByRole("button", { name: "Edit item Bottled water" }).click();
    await dialog(m).getByText("Stock item", { exact: true }).click();
    await dialog(m).getByLabel("Stock item to deduct").selectOption({ label: "Bottled water 1 l (piece) — Current Stock: 24" });
    await dialog(m).getByRole("button", { name: "Save changes" }).click();
    await expect(m.getByRole("dialog")).toHaveCount(0);
  });

  const lines = [
    ["Paneer (kg)", "10", "360"],
    ["Tomato (kg)", "30", "40"],
    ["Butter (kg)", "2", "520"],
  ] as const;
  await test.step("A request, an order, and the goods come in with their invoice", async () => {
    await go(m, "Inventory");
    await m.getByRole("button", { name: "Advanced inventory tools" }).click();
    await m.getByRole("link", { name: "Procurement" }).click();
    await m.getByRole("button", { name: "New request" }).click();
    for (const [i, [name, much]] of lines.entries()) {
      if (i) await dialog(m).getByRole("button", { name: "Add item" }).click();
      await dialog(m).getByRole("combobox", { name: "Ingredient" }).nth(i).selectOption(name);
      await dialog(m).getByLabel("Qty").nth(i).fill(much);
    }
    await dialog(m).getByRole("button", { name: "Create request" }).click();
    await m
      .getByRole("row", { name: /^PR-0001/ })
      .getByRole("button", { name: "More options" })
      .click();
    await m.getByRole("menuitem", { name: "Move to Approved" }).click();
    await expect(m.getByRole("row", { name: /^PR-0001/ })).toContainText("Approved");

    await part(m, "Purchase Orders");
    await m.getByRole("button", { name: "New purchase order" }).click();
    await dialog(m).getByLabel("Supplier").selectOption("Green Valley Farms");
    for (const [i, [name, much, cost]] of lines.entries()) {
      if (i) await dialog(m).getByRole("button", { name: "Add item" }).click();
      await dialog(m).getByRole("combobox", { name: "Ingredient" }).nth(i).selectOption(name);
      await dialog(m).getByLabel("Qty").nth(i).fill(much);
      await dialog(m).getByLabel("Cost/unit").nth(i).fill(cost);
    }
    await expect(dialog(m).getByText("₹5,840.00")).toBeVisible();
    await look(m, "order-new");
    await dialog(m).getByRole("button", { name: "Create purchase order" }).click();
    await m.getByRole("link", { name: "PO-0001" }).click();
    await m.getByRole("button", { name: "Mark as sent" }).click();
    await m.getByRole("button", { name: "Receive items" }).click();
    const soon = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    await dialog(m).getByRole("group", { name: "Paneer" }).getByLabel("Expiry (optional)").fill(soon);
    await dialog(m).getByRole("group", { name: "Tomato" }).getByLabel("Qty received").fill("25");
    await look(m, "delivery-new");
    await dialog(m).getByRole("button", { name: "Record goods receipt" }).click();
    await expect(m.getByText("Partially received")).toBeVisible();
    await expect(m.getByText("GRN-0001")).toBeVisible();
    await look(m, "order");

    await m.getByRole("link", { name: "Purchase orders" }).click();
    await part(m, "Procurement");
    await m.getByRole("button", { name: "New invoice" }).click();
    await dialog(m)
      .getByRole("textbox", { name: /^Paste invoice text/ })
      .fill("Invoice No: INV-901\nDate: 24/12/2026\nGrand Total: Rs 5,760.00");
    await dialog(m).getByRole("button", { name: "Read invoice" }).click();
    await expect(dialog(m).getByLabel("Invoice number")).toHaveValue("INV-901");
    await expect(dialog(m).getByLabel("Total amount")).toHaveValue("5760");
    await dialog(m).getByLabel("Supplier").selectOption("Green Valley Farms");
    await look(m, "invoice-new");
    await dialog(m).getByRole("button", { name: "Add invoice" }).click();
    const invoice = m.getByRole("row", { name: /^INV-901/ });
    await invoice.getByRole("button", { name: "Record payment" }).click();
    await dialog(m).getByLabel("Amount").fill("2000");
    await dialog(m).getByRole("button", { name: "Record payment" }).click();
    await expect(invoice).toContainText("Partially paid");
    await look(m, "procurement");
  });

  const chef = await visit(browser, "phone");
  const c = chef.page;
  await signIn(c, "farah");
  await expect(c.getByRole("heading", { level: 1, name: "Kitchen workspace" })).toBeVisible();

  await test.step("The kitchen makes a batch of gravy", async () => {
    await c.getByRole("link", { name: "Log waste" }).click();
    await part(c, "Stock journal");
    await c.getByRole("tab", { name: "New entry" }).click();
    await c.getByRole("button", { name: /^Production or preparation/ }).click();
    await find(c.getByRole("combobox", { name: "Finished product" }), "Makhani gravy");
    await c.getByLabel("Good quantity produced").fill("10");
    await c.getByRole("combobox", { name: "Recipe" }).click();
    await c.getByRole("option", { name: /^Makhani gravy/ }).click();
    await c.getByRole("button", { name: "Fill from recipe" }).click();
    await expect(c.getByLabel("Quantity consumed").first()).toHaveValue("12");
    await c.getByLabel("Good quantity produced").fill("9.5");
    await look(c, "phone-voucher");
    await c.getByRole("button", { name: "Review voucher" }).click();
    await expect(c.getByRole("row", { name: /^Butter/ })).toContainText("1 kg"); // what the recipe expects, next to the 1,000 g that were used
    await expect(c.getByRole("row", { name: /^Makhani gravy/ })).toContainText("yield 95% of plan 10");
    await look(c, "phone-voucher-check");
    await c.getByRole("button", { name: "Post voucher & update stock" }).click();
    await expect(c.getByText(/^PR-\d+-001 posted\. Stock is updated\.$/)).toBeVisible();
    await look(c, "phone-journal");
  });

  await test.step("A sale takes its recipe out of the stock", async () => {
    const { page: k } = await visit(browser);
    await signIn(k, "meera");
    await expect(k.getByRole("heading", { level: 1, name: "Cashier workspace" })).toBeVisible();
    await ask(k, "POST", "quick-orders", {
      key: crypto.randomUUID(),
      kind: "takeaway",
      guest_name: "Lata",
      items: [
        { dish_id: paneer.id, quantity: 2 },
        { dish_id: water.id, quantity: 3 },
      ],
      method: "upi",
      total: 79800,
    });
    await go(m, "Inventory");
    await expect(stockRow("Paneer")).toContainText("9.7");
    await expect(stockRow("Makhani gravy")).toContainText("9.1");
    await expect(stockRow("Bottled water 1 l")).toContainText("21");
    await expect(stockRow("Butter")).toContainText("Low Stock");
    await look(m, "stock");
  });

  await test.step("Waste above the limit waits for the Manager", async () => {
    await part(c, "Waste");
    await c.getByRole("button", { name: "Record waste" }).click();
    const item = dialog(c).getByLabel("Item");
    await item.selectOption((await item.getByRole("option", { name: /^Paneer/ }).getAttribute("value"))!);
    await dialog(c).getByLabel("Quantity").fill("1.2");
    await look(c, "phone-waste-new");
    await dialog(c).getByRole("button", { name: "Record waste" }).click();
    await expect(c.getByRole("row", { name: /Paneer/ })).toContainText("Needs review");
    await expect(c.getByRole("button", { name: "Approve" })).toHaveCount(0);
    await m.getByRole("button", { name: "Record wastage" }).click();
    await m.getByRole("button", { name: "Approve" }).click();
    await expect(m.getByRole("row", { name: /Paneer/ })).toContainText("Recorded");
    await look(m, "waste");
  });

  await test.step("The Manager counts the bottles, and every page knows it", async () => {
    await part(m, "Stock take");
    await m.getByLabel("Counted Bottled water 1 l").fill("20");
    await look(m, "count-new");
    await m.getByRole("button", { name: /^Save count/ }).click();
    await expect(m.getByText(/21 → 20 pcs \(-1\)/)).toBeVisible();
    await part(m, "Stock report");
    await expect(m.getByRole("row", { name: /^Paneer/ })).toContainText("8.5");
    await expect(m.getByRole("row", { name: /^Bottled water 1 l/ })).toContainText("20");
    await look(m, "stock-report");
    await part(m, "Shopping list");
    await expect(m.getByRole("region", { name: "Expiring soon" })).toContainText("Paneer");
    await expect(m.getByRole("region", { name: "To buy" })).toContainText("4 kg");
    await look(m, "shopping");
    await part(m, "Yield analysis");
    await expect(m.getByRole("row", { name: /PR-\d+-001/ })).toContainText("95%");
    await look(m, "yield");
    await part(m, "Returns & prices");
    await look(m, "returns");
    await m.getByRole("button", { name: "Price check" }).click();
    await look(m, "price-check");
    await part(m, "Stock journal");
    await expect(m.getByText("Stock take").first()).toBeVisible();
    await look(m, "journal");
  });

  const owner = await visit(browser);
  await test.step("What the Owner reads about it", async () => {
    const o = owner.page;
    await signIn(o, "asha");
    await go(o, "Reports");
    await o.getByRole("tab", { name: "Inventory" }).click();
    await expect(o.getByRole("table").last()).toContainText("Paneer");
    await look(o, "reports-inventory");
  });

  await test.step("The stock pages fit a phone", async () => {
    await m.setViewportSize({ width: 390, height: 844 });
    for (const path of [
      "",
      "/areas",
      "/stock-take",
      "/shopping-list",
      "/journal",
      "/stock-report",
      "/recipes",
      "/yield-analysis",
      "/suppliers",
      "/purchase-orders",
      "/purchase-orders/1",
      "/procurement",
      "/purchase-returns",
      "/transfers",
      "/waste",
    ]) {
      await m.goto(`/staff/inventory${path}`);
      await look(m, `phone-stock${path.replaceAll("/", "-")}`);
    }
  });

  expect([...manager.problems, ...chef.problems, ...owner.problems]).toEqual([]);
});
