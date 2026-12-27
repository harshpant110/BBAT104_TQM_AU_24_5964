import { expect, type Locator, type Page, test } from "@playwright/test";
import { ask, go, look, signIn, visit } from "./people";

const dialog = (page: Page): Locator => page.getByRole("dialog");
const LIVE = { timeout: 2500 };

test("set meals, courses, stations, a floor plan, a waiting list and several bills", async ({ browser }) => {
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram");
  await expect(m.getByRole("heading", { level: 1, name: "Manager workspace" })).toBeVisible();

  await test.step("Courses, and a menu from a file that is looked at first", async () => {
    for (const name of ["Starters", "Mains", "Meals"]) await ask(m, "POST", "menu/categories", { name });
    await go(m, "Menu");
    await m.getByRole("button", { name: "Courses" }).click();
    for (const name of ["Starters", "Mains"]) {
      await dialog(m).getByLabel("Course name").fill(name);
      await dialog(m).getByRole("button", { name: "Add course" }).click();
      await expect(dialog(m).getByText(new RegExp(`^\\d\\. ${name}$`))).toBeVisible();
    }
    await look(m, "menu-courses");
    await m.keyboard.press("Escape");
    await m.getByRole("button", { name: "Import CSV" }).click();
    const file = [
      "Name,Category,Price,Half price,Food type,Code,Course,Station",
      "Paneer tikka,Starters,280,160,Veg,ST1,Starters,Tandoor",
      "Dal makhani,Mains,260,,Veg,MA1,Mains,Curry",
      "Tandoori roti,Mains,30,,Veg,MA2,Mains,Tandoor",
      "Gulab jamun,Desserts,120,,Veg,DE1,,",
      "Mystery stew,Mains,cheap,,Veg,,,",
    ].join("\n");
    await dialog(m)
      .getByLabel("CSV file")
      .setInputFiles({ name: "menu.csv", mimeType: "text/csv", buffer: Buffer.from(file) });
    const plan = dialog(m).getByRole("region", { name: "What will happen" });
    await expect(plan).toContainText("New categories will be created: Desserts");
    await expect(plan).toContainText("New kitchen stations will be created: Tandoor, Curry");
    await expect(plan).toContainText("Line 6 · Mystery stew: “cheap” is not a number");
    await expect(dialog(m).getByRole("button", { name: "Import 4 menu items" })).toBeDisabled();
    await dialog(m)
      .getByLabel(/^Import the 4 good rows/)
      .check();
    await look(m, "menu-file");
    await dialog(m).getByRole("button", { name: "Import 4 menu items" }).click();
    await expect(dialog(m).getByText("Import finished.")).toBeVisible();
    await dialog(m).getByRole("button", { name: "Done" }).click();
  });

  await test.step("A set meal, a dish by weight, and many prices at once", async () => {
    const add = async (name: string, category: string, price: [string, string]) => {
      await m.getByRole("button", { name: "+ Add item" }).click();
      await dialog(m).getByLabel("Name", { exact: true }).fill(name);
      await dialog(m).getByLabel("Category").selectOption(category);
      if (price[0] === "Price per kg") await dialog(m).getByRole("switch", { name: "Sold by weight" }).click();
      await dialog(m).getByLabel(price[0]).fill(price[1]);
      await dialog(m).getByRole("switch", { name: "Vegetarian" }).click();
      await dialog(m).getByRole("button", { name: "Add item" }).click();
      await expect(dialog(m)).toHaveCount(0);
    };
    await add("Veg thali", "Meals", ["Price (excl. tax)", "350"]);
    await add("Kaju katli", "Desserts", ["Price per kg", "900"]);
    await m.getByRole("button", { name: "Combo components for Veg thali" }).click();
    for (const [i, option] of ["Dal makhani (₹260.00)", "Tandoori roti (₹30.00)", "Gulab jamun (₹120.00)"].entries()) {
      await dialog(m).getByRole("button", { name: "Add component" }).click();
      await dialog(m)
        .getByLabel(`Component ${i + 1}`)
        .selectOption(option);
    }
    await dialog(m).getByRole("button", { name: "More" }).nth(1).click();
    await look(m, "menu-set-meal");
    await dialog(m).getByRole("button", { name: "Save combo" }).click();
    await expect(m.getByText("Combo components saved for Veg thali")).toBeVisible();

    await m.getByRole("button", { name: "Change all prices" }).click();
    await dialog(m).getByLabel("Percentage change").fill("10");
    await dialog(m).getByLabel("Which dishes").selectOption("Desserts only");
    await dialog(m).getByRole("button", { name: "Preview" }).click();
    await expect(dialog(m)).toContainText("2 of 2 dishes will change.");
    await look(m, "menu-prices");
    await dialog(m).getByRole("button", { name: "Apply to 2 dishes" }).click();
    await expect(m.getByRole("row", { name: /Gulab jamun/ })).toContainText("₹132.00");
  });

  await test.step("Many tables, and a plan of the floor", async () => {
    await go(m, "Tables");
    await m.getByRole("button", { name: "Add floor" }).click();
    await dialog(m).getByLabel("Name").fill("Hall");
    await dialog(m).getByRole("button", { name: "Add floor" }).click();
    await expect(dialog(m)).toHaveCount(0);
    await m.getByRole("button", { name: "Edit floor plan" }).click();
    await m.getByRole("button", { name: "Create several tables" }).click();
    await dialog(m).getByLabel("Digits (01 = 2)").fill("1");
    await expect(dialog(m).getByText("Preview (6)")).toBeVisible();
    await look(m, "tables-many");
    await dialog(m).getByRole("button", { name: "Create 6 tables" }).click();
    await m.getByRole("button", { name: "Edit several tables" }).click();
    await dialog(m).getByRole("checkbox", { name: /^T6/ }).check();
    await dialog(m).getByLabel("Seats", { exact: true }).fill("8");
    await dialog(m).getByLabel("Shape").selectOption("Rectangle");
    await dialog(m).getByRole("button", { name: "Apply changes" }).click();
    await expect(dialog(m).getByRole("checkbox", { name: "T6 8 seats · Rectangle" })).toBeVisible();
    await m.keyboard.press("Escape");
    await m.getByLabel("New layout name").fill("Every day");
    await m.getByRole("button", { name: "Save layout" }).click();
    await expect(m.getByText("Every day (in use)")).toBeVisible();
    const first = m.getByRole("button", { name: "Edit Table T1" }).locator("xpath=../..");
    const from = (await first.boundingBox())!;
    await m.mouse.move(from.x + 20, from.y + 30);
    await m.mouse.down();
    await m.mouse.move(from.x + 60, from.y + 230, { steps: 5 });
    await m.mouse.up();
    await m.reload(); // it is saved by itself
    await m.getByRole("button", { name: "Edit floor plan" }).click();
    await expect.poll(async () => (await first.boundingBox())!.y).toBeGreaterThan(from.y + 150);
    await look(m, "floor-plan-editor");
    await m.getByRole("button", { name: "Done editing" }).click();
  });

  const waiter = await visit(browser, "phone");
  const w = waiter.page;
  await signIn(w, "ravi");
  const chef = await visit(browser, "tablet");
  const c = chef.page;
  await signIn(c, "farah");
  await expect(c.getByRole("heading", { level: 1, name: /workspace/ })).toBeVisible();
  await go(c, "Kitchen Display");
  const sheet = dialog(w).last();

  await test.step("Tables set by hand, and guests who wait", async () => {
    await m.getByRole("button", { name: /^Table T5/ }).click();
    await m.getByRole("menuitem", { name: "Out of service" }).click();
    await go(w, "Tables");
    await expect(w.getByRole("button", { name: "Table T5, Out of service" })).toBeVisible();
    await w.getByRole("button", { name: /^Table T4/ }).click();
    await w.getByRole("menuitem", { name: "Cleaning" }).click();
    await expect(m.getByRole("button", { name: "Table T4, Cleaning" })).toBeVisible(LIVE);

    await m.getByRole("button", { name: "Add to waitlist" }).click();
    await dialog(m).getByLabel("Name").fill("Sen family");
    await dialog(m).getByLabel("Party size").fill("7");
    await dialog(m).getByLabel("Quoted wait (min)").fill("15");
    await dialog(m).getByLabel("Phone").fill("98765 43210");
    await look(m, "waiting-list");
    await dialog(m).getByRole("button", { name: "Add", exact: true }).click();
    await w.getByRole("button", { name: "Seat", exact: true }).click(LIVE);
    await expect(w.getByRole("menuitem", { name: "Table T5" })).toHaveCount(0);
    await w.getByRole("menuitem", { name: "Table T6" }).click();
    await expect(w.getByText("No one waiting.")).toBeVisible();
    await w.getByRole("button", { name: "Table T6, Occupied" }).click();
    await look(w, "phone-table-menu");
    await w.getByRole("menuitem", { name: "Add another round" }).click();
  });

  await test.step("An order in courses, with a set meal and an allergy", async () => {
    await expect(w.getByRole("button", { name: /^Paneer tikka/ })).toBeVisible();
    await w.getByRole("searchbox", { name: "Search menu" }).fill("ST1");
    await w.getByRole("searchbox", { name: "Search menu" }).press("Enter"); // like a scanner
    await expect(sheet.getByRole("button", { name: "Half ₹160.00" })).toHaveAttribute("aria-pressed", "true");
    await sheet.getByLabel("Seat (optional)").fill("2");
    await sheet.getByLabel("Allergy note (optional)").fill("Peanuts");
    await look(w, "phone-dish-half");
    await sheet.getByRole("button", { name: "Add to cart" }).click();
    await w.getByRole("searchbox", { name: "Search menu" }).fill("");
    await w.getByRole("button", { name: /^Veg thali/ }).click();
    await w.getByRole("button", { name: /^Kaju katli/ }).click();
    await sheet.getByLabel("Gross (grams)").fill("300");
    await sheet.getByLabel("Tare (grams)").fill("50");
    await expect(sheet.getByText("0.250 kg × ₹990.00/kg = ₹247.50")).toBeVisible();
    await sheet.getByRole("button", { name: "Add to cart" }).click();
    await w.getByRole("button", { name: /^View cart/ }).click();
    await expect(w.getByText("ALLERGY, seat 2: Peanuts. Please confirm with the server")).toBeVisible();
    await look(w, "phone-cart-allergy");
    await w.getByRole("button", { name: "Add to order & send to kitchen" }).click();
    await expect(w.getByText(/sent to kitchen · Table T6/)).toBeVisible();
  });

  await test.step("Each station sees its own, and a later course waits", async () => {
    const column = (name: string) => c.getByRole("region", { name, exact: true }).getByRole("article");
    await expect(column("New")).toHaveCount(2, LIVE); // the tandoor, and the things without a station
    await expect(column("Held")).toHaveCount(1);
    await expect(c.getByText("ALLERGY — Seat 2: Peanuts — please confirm with server")).toBeVisible();
    await expect(c.getByRole("article").filter({ hasText: "Dal makhani" })).toContainText("for Veg thali");
    await look(c, "kitchen-stations");
    await column("Held").getByRole("button", { name: "Fire", exact: true }).click();
    await expect(column("Accepted")).toHaveCount(2);
    for (const card of [0, 1]) await expect(column("Accepted").nth(card)).toContainText("Mains");
    await c.getByRole("button", { name: "Curry", exact: true }).click();
    await expect(c.getByRole("article").filter({ hasText: "Paneer tikka" })).toHaveCount(0);
    await expect(c.getByRole("article").filter({ hasText: "Dal makhani" })).toHaveCount(1);
    await c.getByRole("button", { name: "All stations" }).click();
  });

  await test.step("Two bills for one table, and dishes from one to the other", async () => {
    await go(w, "Orders", "Billing");
    await w
      .getByRole("button", { name: /^#\d+-0001/ })
      .first()
      .click();
    await sheet.getByRole("button", { name: "Split bill" }).click();
    await sheet.getByRole("button", { name: /^Move one more Kaju katli/ }).click();
    await look(w, "phone-split");
    await sheet.getByRole("button", { name: "Move 1 to a new bill" }).click();
    await expect(sheet).toContainText("₹247.50");
    await expect(sheet).not.toContainText("Paneer tikka");
    await go(m, "Orders", "Billing");
    await m
      .getByRole("button", { name: /^#\d+-0001/ })
      .first()
      .click();
    await dialog(m).getByRole("button", { name: "Transfer items" }).click();
    await dialog(m).last().getByLabel("Destination bill").selectOption({ index: 1 });
    await dialog(m)
      .last()
      .getByRole("button", { name: /^Move one more Paneer/ })
      .click();
    await look(m, "order-transfer");
    await dialog(m)
      .last()
      .getByRole("button", { name: /^Move 1 to bill #/ })
      .click();
    await expect(sheet).toContainText("Paneer tikka", LIVE);
  });

  await test.step("A waiter moves guests to another table, and two bills become one", async () => {
    await sheet.getByRole("button", { name: "Edit bill" }).click();
    await sheet.getByLabel("Move to another table").selectOption("Table T1");
    await expect(w.getByText("Bill moved. Both tables are updated.")).toBeVisible();
    await w.keyboard.press("Escape");
    await w.keyboard.press("Escape");
    await m.keyboard.press("Escape");
    await go(m, "Tables");
    await m.getByRole("button", { name: "Table T6, Occupied" }).click();
    await m.getByRole("menuitem", { name: "Merge another table’s bill here" }).click();
    await look(m, "tables-merge");
    await dialog(m)
      .getByRole("button", { name: /^Table T1 ₹/ })
      .click();
    await expect(m.getByText(/^Merged into Table T6/)).toBeVisible();
    await expect(m.getByRole("button", { name: "Table T1, Available" })).toBeVisible();
    await expect(w.getByRole("tab", { name: "Unpaid Bills 1" })).toBeVisible(LIVE);
  });

  await test.step("A takeaway for later", async () => {
    await go(w, "Point of Sale", "Choose order type");
    await w.getByRole("button", { name: /^Takeaway/ }).click();
    await w.getByRole("button", { name: /^Gulab jamun/ }).click();
    await w.getByRole("button", { name: /^View cart/ }).click();
    await w.getByLabel("Customer name").fill("Omar");
    await w.getByRole("switch", { name: "Schedule for later" }).click();
    const later = new Date(Date.now() + (3 + 5.5) * 3600_000).toISOString().slice(0, 16);
    await w.locator("input[type=datetime-local]").fill(later);
    await look(w, "phone-planned");
    await w.getByRole("button", { name: /^(Send to kitchen|Schedule)/ }).click();
    await expect(w.getByText(/^Order #\d+-0003/).first()).toBeVisible();
    await expect(c.getByText("Gulab jamun")).toHaveCount(1); // only the one in the set meal: this one comes in three hours
  });

  await test.step("The new screens fit a phone", async () => {
    await m.setViewportSize({ width: 390, height: 844 });
    for (const path of ["tables", "tables/live", "tables/cards", "tables/nfc", "menu", "orders", "orders?tab=unpaid", "kds"]) {
      await m.goto(`/staff/${path}`);
      await look(m, `phone-new-${path.replaceAll(/\W/g, "-")}`);
    }
  });

  expect([...manager.problems, ...waiter.problems, ...chef.problems]).toEqual([]);
});
