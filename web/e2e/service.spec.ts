import { expect, type Locator, type Page, test } from "@playwright/test";
import { ask, go, look, mine, plate, signIn, visit } from "./people";

const dialog = (page: Page): Locator => page.getByRole("dialog");
const LIVE = { timeout: 2500 }; // everyone sees a change within about two seconds (ALL-012)

test("a full service: menu, order, kitchen, bill, till and the end of the day", async ({ browser }) => {
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram");
  await expect(m.getByRole("heading", { level: 1, name: "Manager workspace" })).toBeVisible();

  await test.step("The Manager makes the menu", async () => {
    await go(m, "Menu");
    await m.getByRole("button", { name: "Add category" }).click();
    await dialog(m).getByLabel("Name").fill("Starters");
    await dialog(m).getByRole("button", { name: "Add" }).last().click();
    await expect(dialog(m)).toHaveCount(0);
    await m.getByRole("button", { name: "+ Add item" }).click();
    const item = dialog(m);
    await item.getByLabel("Name", { exact: true }).fill("Paneer tikka");
    await item.getByLabel("Description").fill("Cottage cheese from the clay oven, with mint chutney");
    await item.getByLabel("Category").selectOption("Starters");
    await item.getByLabel("Price (excl. tax)").fill("280");
    await item.locator("input[type=file]").setInputFiles(await plate(m, "#d9742b", "#f3d9b1", 1400));
    await item.getByRole("switch", { name: "Vegetarian" }).click();
    await item.getByRole("button", { name: "+ Size" }).click();
    await item.getByLabel("Group name").fill("Portion");
    await item.getByLabel("Option", { exact: true }).nth(0).fill("Half");
    await item.getByLabel("Pre-selected").nth(0).uncheck();
    await item.getByLabel("Option", { exact: true }).nth(1).fill("Full");
    await item.getByLabel("Extra price").nth(1).fill("180.50");
    await look(m, "menu-dish");
    await item.getByRole("button", { name: "Add item" }).click();
    await expect(dialog(m)).toHaveCount(0);
    await expect(m.getByRole("row", { name: /Paneer tikka/ })).toContainText("₹280.00");

    const { categories } = await ask<{ categories: { id: number; name: string }[] }>(m, "PUT", "menu/order", { ids: [1] });
    const rest: [string, [string, number, string, string, string, string][]][] = [
      [
        "Starters",
        [
          ["Chicken 65", 320, "non_veg", "Fried with curry leaves", "#a8321f", "#e9b949"],
          ["Hara bhara kebab", 240, "veg", "Spinach and peas", "#4c7a34", "#83a95c"],
        ],
      ],
      [
        "Main courses",
        [
          ["Dal makhani", 260, "veg", "Black lentils, cooked overnight", "#6b3a24", "#e8c9a0"],
          ["Butter chicken", 380, "non_veg", "Tomato, butter and fenugreek", "#d1622b", "#f1b36a"],
          ["Egg curry", 250, "egg", "Kerala style, with coconut", "#c98a2b", "#fff6e0"],
        ],
      ],
      [
        "Breads and rice",
        [
          ["Tandoori roti", 30, "veg", "", "#c9a26a", "#8a5a33"],
          ["Jeera rice", 160, "veg", "", "#f4ecd8", "#a88752"],
        ],
      ],
      [
        "Drinks",
        [
          ["Masala chaas", 70, "veg", "Spiced buttermilk", "#f2efe4", "#b9cf9a"],
          ["Fresh lime soda", 90, "veg", "", "#dfe8a8", "#9ec04a"],
        ],
      ],
    ];
    for (const [name, dishes] of rest) {
      const old = categories.find((one) => one.name === name);
      const all = old ? null : await ask<{ categories: { id: number; name: string }[] }>(m, "POST", "menu/categories", { name });
      const category = old ?? all!.categories.find((one) => one.name === name)!;
      for (const [dish, price, food_type, description] of dishes)
        await ask(m, "POST", "menu/dishes", { category_id: category.id, name: dish, price: price * 100, food_type, description });
    }
    // Photos: one by one, and many at once by the names of their files
    const plates = rest.flatMap(([, dishes]) => dishes.map((dish) => [dish[0], dish[4], dish[5]] as const));
    await m.reload();
    for (const [name, food, second] of plates.slice(0, 2)) {
      await m.getByRole("button", { name: `Edit item ${name}` }).click();
      await item.locator("input[type=file]").setInputFiles(await plate(m, food, second));
      await item.getByRole("button", { name: "Save" }).last().click();
      await expect(dialog(m)).toHaveCount(0);
    }
    await m.goto("/staff/menu/photos");
    await m
      .getByLabel("Choose photos")
      .setInputFiles(await Promise.all(plates.slice(2, 5).map(async ([name, food, second]) => ({ ...(await plate(m, food, second)), name: `${name} 1.png` }))));
    await look(m, "menu-photos");
    await m.getByRole("button", { name: "Save 3 photos" }).click();
    await expect(m.getByText("Photos saved: 3")).toBeVisible();
    await go(m, "Menu");
    await expect(m.getByRole("table").locator("img")).toHaveCount(6);
    // The categories are sorted by hand
    await m.getByRole("button", { name: "Change category order" }).click();
    await dialog(m).getByRole("button", { name: "Move Drinks up" }).click();
    await dialog(m).getByRole("button", { name: "Save order" }).click();
    await expect(dialog(m)).toHaveCount(0);
    await expect(m.getByRole("button", { name: /^(Starters|Main courses|Breads and rice|Drinks)$/ })).toHaveText([
      /Starters/,
      /Main courses/,
      /Drinks/,
      /Breads and rice/,
    ]);
    await look(m, "menu");
  });

  await test.step("The Manager sets up tables", async () => {
    await go(m, "Tables");
    await m.getByRole("button", { name: "Add floor" }).click();
    await dialog(m).getByLabel("Name").fill("Hall");
    await dialog(m).getByRole("button", { name: "Add floor" }).click();
    await m.getByRole("button", { name: "Edit floor plan" }).click();
    await m.getByRole("button", { name: "Add table", exact: true }).click();
    await dialog(m).getByLabel("Number").fill("1");
    await dialog(m).getByRole("button", { name: "Add table" }).click();
    await expect(dialog(m)).toHaveCount(0);
    await ask(m, "POST", "floors", { name: "Garden" });
    for (const [name, seats, section] of [
      ["2", 4, "Hall"],
      ["3", 2, "Hall"],
      ["4", 6, "Hall"],
      ["G1", 4, "Garden"],
      ["G2", 8, "Garden"],
    ])
      await ask(m, "POST", "tables", { name, seats, section });
    await m.reload();
    await m.getByRole("button", { name: "Table 4, Available" }).click();
    await m.getByRole("menuitem", { name: "Out of service" }).click();
    await expect(m.getByRole("button", { name: "Table 4, Out of service" })).toBeVisible();
    await look(m, "tables-setup");
    await go(m, "Home", "Manager workspace");
    const assignments = m.getByRole("region", { name: "Table assignments" });
    for (const table of ["1", "2", "3"]) {
      await assignments.getByLabel(`Table ${table} · Hall`).selectOption("Ravi Kumar");
      await expect(assignments.getByLabel(`Table ${table} · Hall`)).toHaveValue(/\d/);
    }
    await expect(assignments).toContainText("3 without a waiter");
    await expect(m.getByRole("alert")).toHaveCount(0); // no part of the workspace fails
    await look(m, "workspace-manager");
    await m.goto("/staff/me");
    await m.getByRole("region", { name: "PIN" }).getByLabel("Your password").fill("Tamarind-river-41");
    await m.getByLabel("New PIN").fill("4826");
    await m.getByRole("button", { name: "Save PIN" }).click();
    await expect(m.getByText("You have a PIN")).toBeVisible();
    await look(m, "account-manager");
  });

  const owner = await visit(browser);
  const o = owner.page;
  await test.step("The Owner sets the limits", async () => {
    await signIn(o, "asha");
    await go(o, "Settings");
    await o.getByRole("link", { name: "People" }).click();
    await o.getByRole("button", { name: "Discount limit for Meera Iyer" }).click();
    await dialog(o).getByLabel("Up to (%)").fill("10");
    await dialog(o).getByRole("button", { name: "Save" }).click();
    await expect(dialog(o)).toHaveCount(0);
    await o.getByRole("link", { name: "Finance" }).click();
    await o.getByRole("link", { name: "Limits and cash rules" }).click();
    await o.getByLabel("Refunds without approval, up to").fill("100");
    await o.getByLabel("UPI id").fill("neemandclay@okbank");
    await o.getByRole("button", { name: "Save" }).click();
    await expect(o.getByText("Saved", { exact: true })).toBeVisible();
    await look(o, "money-rules");
    await o.getByRole("link", { name: "Tax & GST" }).click();
    await expect(o.getByLabel("GSTIN", { exact: true })).toHaveValue("27AAPFU0939F1ZV");
    await o.getByRole("link", { name: "Restaurant", exact: true }).click();
    await o.getByLabel("Service charge (%)").fill("5");
    await o.getByRole("button", { name: "Save branch" }).click();
    await expect(o.getByText("Saved", { exact: true })).toBeVisible();
  });

  const waiter = await visit(browser, "phone");
  const w = waiter.page;
  const chef = await visit(browser, "tablet");
  const c = chef.page;
  const column = (name: string) => c.getByRole("region", { name, exact: true });
  await signIn(c, "farah");
  await go(c, "Kitchen Display");
  await expect(c.getByText("No tickets")).toHaveCount(4);

  await test.step("A waiter takes an order on a phone", async () => {
    await signIn(w, "ravi");
    await expect(w.getByRole("heading", { level: 1, name: "Waiter workspace" })).toBeVisible();
    await expect(w.getByRole("region", { name: "Tables" })).toContainText("Table 3"); // assigned to him
    await look(w, "phone-workspace");
    await go(w, "Dine-in Ordering");
    await w.getByRole("button", { name: "Hall" }).click();
    await look(w, "phone-dine-in");
    await w.getByRole("button", { name: /^T2/ }).click();
    await expect(w.getByRole("button", { name: /^Dal makhani/ })).toBeVisible();
    await look(w, "phone-pick-dishes");

    // Search, a dish with a question, and more of the same
    await w.getByLabel("Search menu").fill("tikka");
    await expect(w.getByRole("button", { name: /^Dal makhani/ })).toHaveCount(0);
    await w.getByRole("button", { name: /^Paneer tikka/ }).click();
    await dialog(w).getByRole("button", { name: "Add to cart" }).click();
    await expect(dialog(w).getByRole("alert")).toContainText("Portion");
    await dialog(w).getByRole("button", { name: /^Full/ }).click();
    await look(w, "phone-dish-options");
    await dialog(w).getByRole("button", { name: "Add to cart" }).click();
    await w.getByLabel("Search menu").fill("");
    for (let i = 0; i < 3; i++) await w.getByRole("button", { name: /^Tandoori roti/ }).click();
    await w.getByRole("button", { name: /^Dal makhani/ }).click();

    // What is picked survives a reload, and a broken connection never sends it twice
    await w.goto("/staff/dine-in?table=2");
    await w.getByRole("button", { name: /^View cart · 5 items/ }).click();
    await expect(w.getByText("₹892.00")).toBeVisible(); // 810.50, 5% GST and 5% service charge, rounded to a rupee
    await look(w, "phone-check-and-send");
    await w.context().setOffline(true);
    await w.getByRole("button", { name: "Send to kitchen" }).click();
    await expect(w.getByText("the kitchen never gets it twice")).toBeVisible();
    await look(w, "phone-no-connection");
    await w.context().setOffline(false);
    await w.getByRole("button", { name: "Send to kitchen" }).click();
    await expect(w.getByRole("status").getByText("sent to kitchen")).toBeVisible();
    await expect(w.getByRole("main")).toContainText("Amount due₹892.00");
    await look(w, "phone-order");
  });

  await test.step("The kitchen gets it at once and cooks it", async () => {
    const first = c.getByRole("article").filter({ hasText: "Dal makhani" });
    const second = c.getByRole("article").filter({ hasText: "Fresh lime soda" });
    await expect(column("New").getByRole("article")).toHaveCount(1, LIVE);
    await expect(first).toContainText("Table 2");
    await expect(c.getByText("₹")).toHaveCount(0); // no prices in the kitchen
    await look(c, "kitchen-new");
    await first.getByRole("button", { name: "Accept" }).click();
    await go(w, "Home", "Waiter workspace");
    await expect(w.getByRole("region", { name: "Ready to serve" })).toContainText("Nothing waiting at the pass.");
    await first.getByRole("button", { name: "Start preparing" }).click();
    await expect(column("Preparing").getByRole("article")).toHaveCount(1);
    await first.getByRole("button", { name: "Mark ready" }).click();
    await expect(w.getByRole("region", { name: "Ready to serve" })).toContainText("Table 2", LIVE);
    await look(w, "phone-ready");

    // Something runs out while the waiter is choosing
    await w.goto("/staff/dine-in?table=2");
    await go(m, "Menu");
    await m.getByRole("button", { name: "Pause sales for Butter chicken" }).click();
    await dialog(m).getByRole("button", { name: "Pause sales" }).click();
    await expect(w.getByRole("button", { name: /^Butter chicken/ })).toBeDisabled(LIVE);
    await look(m, "menu-paused");
    await w.getByRole("button", { name: /^Fresh lime soda/ }).click();
    await w.getByRole("button", { name: /^View cart/ }).click();
    await expect(w.getByText("Bill total so far")).toBeVisible();
    await w.getByRole("button", { name: "Add to order & send to kitchen" }).click();
    await expect(second).toBeVisible(LIVE);
    await second.getByRole("button", { name: "Mark priority" }).click();
    await expect(second.getByRole("button", { name: "Unmark priority" })).toBeVisible();
    await look(c, "kitchen-busy");
    await c.route("**/api/t/*/kitchen", async (route) => {
      const response = await route.fetch(); // the same answer, twenty minutes later
      const data = await response.json();
      await route.fulfill({ response, json: { ...data, now: new Date(Date.parse(data.now) + 20 * 60_000).toISOString() } });
    });
    await c.reload();
    await expect(second).toContainText("20m");
    await look(c, "kitchen-late");
    await c.unroute("**/api/t/*/kitchen");
    await c.reload();
    await first.getByRole("button", { name: "Mark served" }).click();
    await expect(first).toHaveCount(0);

    // A waiter cannot cancel what is cooked; a Manager has to agree
    await second.getByRole("button", { name: "Accept" }).click();
    await second.getByRole("button", { name: "Start preparing" }).click();
    await go(w, "Orders", "Billing");
    await look(w, "phone-orders");
    await w
      .getByRole("button", { name: /^#\d+-0001/ })
      .first()
      .click();
    await look(w, "phone-order-details");
    await dialog(w).getByRole("button", { name: "Edit bill" }).click();
    await expect(dialog(w).last().getByRole("button", { name: "Remove Fresh lime soda" })).toBeDisabled();
    await w.keyboard.press("Escape");
    await go(m, "Orders", "Billing");
    await m
      .getByRole("button", { name: /^#\d+-0001/ })
      .first()
      .click();
    await look(m, "order-manager");
    await dialog(m).getByRole("button", { name: "Edit bill" }).click();
    await dialog(m).last().getByRole("button", { name: "Remove Fresh lime soda" }).click();
    await dialog(m)
      .last()
      .getByLabel(/^Remove 1× Fresh lime soda/)
      .fill("Guest changed their mind");
    await dialog(m).last().getByRole("button", { name: "Remove item" }).click();
    await expect(dialog(m).last()).toContainText("₹892.00");
    await expect(second).toHaveCount(0, LIVE);
    await expect(dialog(w).last()).toContainText("₹892.00", LIVE);
    await dialog(w).last().getByRole("button", { name: "Send Bill to Cashier" }).click();
    await dialog(w).last().getByRole("button", { name: "Confirm & send" }).click();
    await expect(dialog(w).last()).toContainText("Sent to Cashier");
    await w.keyboard.press("Escape");
    await m.keyboard.press("Escape");
    await m.keyboard.press("Escape");
  });

  const cashier = await visit(browser);
  const k = cashier.page;
  const sheet = dialog(k).last();
  const settle = async (number: string) => {
    await go(k, "Orders", "Billing");
    await k
      .getByRole("row", { name: new RegExp(`^#\\d+-${number}`) })
      .getByRole("button", { name: "Collect Payment" })
      .click();
    await expect(sheet.getByText("Total due")).toBeVisible();
  };
  await test.step("The cashier bills the table", async () => {
    await signIn(k, "meera");
    await expect(k.getByRole("heading", { level: 1, name: "Cashier workspace" })).toBeVisible();
    await expect(k.getByRole("region", { name: "Bills waiters sent to the till" })).toContainText("Asked by Ravi Kumar");
    await expect(k.getByRole("region", { name: "Approval limits" })).toContainText("10%");
    await look(k, "workspace-cashier");
    await settle("0001");
    await expect(sheet).toContainText("₹892.00");

    // No cash without an open till
    await sheet.getByRole("button", { name: /^Complete payment/ }).click();
    await expect(sheet.getByRole("alert")).toContainText("Open your till");
    await k.keyboard.press("Escape");
    await go(k, "Home", "Cashier workspace");
    await k.getByLabel("Opening float").fill("2,000");
    await k.getByRole("button", { name: "Open my shift" }).click();
    await expect(k.getByRole("region", { name: "My till shift" })).toContainText("₹2,000");
    await look(k, "till-open");

    // A discount within the limit counts at once, one above it only with approval
    await settle("0001");
    await sheet.getByRole("button", { name: /^More options/ }).click();
    await sheet.getByText("Discount on an item").click();
    await sheet.getByLabel("Discount on Dal makhani").fill("10%");
    await sheet.getByLabel(/^(Discount reason|Reason for discount)$/).fill("Waited too long");
    await expect(sheet).toContainText("−₹26.00");
    await sheet.getByRole("group", { name: "Discount presets" }).getByRole("button", { name: "20%" }).click();
    await expect(sheet).toContainText("−₹182.90"); // 20% of what is left of it
    await expect(sheet.getByRole("group", { name: "Approval needed" })).toBeVisible();
    await look(k, "bill-discount");
    await sheet.getByRole("button", { name: "Send to a manager instead" }).click();
    const request = m.getByRole("region", { name: "Requests to approve" });
    await go(m, "Home", "Manager workspace");
    await expect(request).toContainText("Meera Iyer", LIVE);
    await look(m, "approvals");
    await request.getByRole("button", { name: /^Approve: 20% off/ }).click();
    await expect(sheet.getByText("Approved by Vikram Shah.")).toBeVisible({ timeout: 6000 });
    // 810.50 − 26 = 784.50, − 156.90 = 627.60; GST 31.38; service charge 31.38; together 690.36
    await expect(sheet).toContainText("₹690.00");
    await sheet.getByRole("checkbox", { name: "Service charge" }).uncheck(); // guests may refuse it
    await expect(sheet).toContainText("₹659.00");
    await sheet.getByRole("checkbox", { name: "Service charge" }).check();
    await expect(sheet).toContainText("₹690.00");
    await look(k, "bill-draft");
  });

  await test.step("The guests pay in two ways", async () => {
    await sheet.getByLabel("Amount received (cash)").fill("300");
    await look(k, "bill-cash");
    await sheet.getByRole("button", { name: "Record partial payment · ₹300.00" }).dblclick(); // an impatient double click
    await expect(k.getByText("Part payment of ₹300.00 recorded. ₹390.00 is still due.")).toBeVisible();
    await expect(sheet.getByText("Payments so far")).toBeVisible();
    await sheet.getByRole("button", { name: "UPI", exact: true }).click();
    await expect(sheet.getByRole("img", { name: /^UPI code for/ })).toBeVisible();
    await sheet.getByRole("button", { name: /^More options/ }).click();
    await sheet.getByLabel(/^Tip/).fill("20");
    await look(k, "bill-upi");
    await sheet.getByRole("button", { name: "Complete payment · ₹410.00" }).click();
    await expect(sheet.getByText("Payment status: PAID")).toBeVisible();
    await look(k, "bill-paid");
    const printed = await sheet.getByRole("link", { name: "Print bill" }).getAttribute("href");
    expect((await k.request.get(printed!)).headers()["content-type"]).toBe("application/pdf");
    await sheet.getByRole("button", { name: "Done", exact: true }).click();
  });

  await test.step("A refund above the limit, approved on the spot with a PIN", async () => {
    await k.getByRole("tab", { name: "Order History" }).click();
    const row = k.getByRole("row", { name: /^#\d+-0001 .*Paid/ });
    await look(k, "bills");
    const href = await row.getByRole("link", { name: /PDF/ }).getAttribute("href");
    expect((await k.request.get(href!)).headers()["content-type"]).toBe("application/pdf");
    await row.getByRole("button", { name: /^#\d+-0001/ }).click();
    await sheet.getByRole("button", { name: "Refund", exact: true }).click();
    await sheet.getByLabel(/^Amount/).fill("150");
    await sheet.getByRole("button", { name: "Cash", exact: true }).click();
    await sheet.getByLabel("Reason").fill("Dal was cold");
    await sheet.getByLabel("Approved by").selectOption("Vikram Shah");
    await sheet.getByLabel("Approver's PIN").fill("0000");
    await sheet.getByRole("button", { name: "Issue refund" }).click();
    await expect(sheet.getByRole("alert")).toHaveText("That is not right.");
    await sheet.getByLabel("Approver's PIN").fill("4826");
    await look(k, "refund-with-pin");
    await sheet.getByRole("button", { name: "Issue refund" }).click();
    await expect(k.getByText(/^Refunded ₹150\.00 on order #/)).toBeVisible();
    await k.keyboard.press("Escape");
    await expect(dialog(k)).toHaveCount(0);
  });

  await test.step("A takeaway that is cancelled", async () => {
    await go(k, "Point of Sale", "Choose order type");
    await k.getByRole("button", { name: /^Takeaway/ }).click();
    await k.getByRole("button", { name: /^Jeera rice/ }).click();
    await k.getByRole("button", { name: /^Egg curry/ }).click();
    await k.getByLabel("Customer name").fill("Omar");
    await expect(k.getByText("Estimated total")).toBeVisible();
    await look(k, "till-cart");
    await k.getByRole("button", { name: "Send to kitchen" }).click();
    await expect(k.getByText(/^Order #\d+-0002 sent to kitchen/).first()).toBeVisible();
    const ticket = c.getByRole("article", { name: /-0002/ });
    await expect(ticket).toContainText("Egg curry", LIVE);
    await go(k, "Orders", "Billing");
    await k
      .getByRole("button", { name: /^#\d+-0002/ })
      .first()
      .click();
    await sheet.getByRole("button", { name: "Ask a manager to cancel" }).click();
    await sheet.getByRole("button", { name: "Wrong order" }).click();
    await sheet.getByRole("button", { name: "Cancel order", exact: true }).click();
    await expect(sheet.getByText("Waiting for a manager to decide.")).toBeVisible();
    await go(m, "Home", "Manager workspace");
    await look(m, "workspace-manager");
    await m
      .getByRole("region", { name: "Requests to approve" })
      .getByRole("button", { name: /^Approve: / })
      .click();
    await expect(sheet.getByText("Cancelled: Wrong order")).toBeVisible({ timeout: 6000 });
    await expect(sheet).toContainText("₹451.00"); // what it would have come to can still be read
    await expect(ticket).toHaveCount(0, LIVE);
    await k.keyboard.press("Escape");
  });

  await test.step("Dine-in Ordering: a whole order on one screen, then paid by UPI", async () => {
    await go(k, "Dine-in Ordering");
    await k.getByRole("button", { name: /^G2/ }).click();
    await k.getByRole("button", { name: /^Dal makhani/ }).click();
    await k.getByRole("button", { name: /^Tandoori roti/ }).click();
    await look(k, "quick-order");
    await k.getByRole("button", { name: "Send to kitchen" }).click();
    await expect(k.getByText("₹319.00")).toBeVisible(); // 260 + 30, 5% GST, 5% service charge
    await expect(k.getByText("UPI and card payments are not set up yet")).toBeVisible();
    await look(k, "quick-pay");
    await k.getByRole("link", { name: "Open this bill in the POS" }).click();
    await k.getByRole("button", { name: /^View bill #\d+-0003/ }).click();
    await k.getByRole("button", { name: "UPI", exact: true }).click();
    await k.getByRole("button", { name: "Complete payment · ₹319.00" }).click();
    await expect(k.getByText(/^Order #\d+-0003 paid/).first()).toBeVisible();
    const ticket = c.getByRole("article", { name: /-0003/ });
    for (const move of ["Accept", "Start preparing", "Mark ready", "Mark served"]) await ticket.getByRole("button", { name: move, exact: true }).click();
    await expect(ticket).toHaveCount(0);
    await go(k, "Orders", "Billing");
    await k.getByRole("tab", { name: "Order History" }).click();
    await expect(k.getByRole("row", { name: /^#\d+-0003 .*Paid/ })).toContainText("₹319.00");
  });

  await test.step("The till is counted, sent back once and approved", async () => {
    await go(k, "Home", "Cashier workspace");
    const till = k.getByRole("region", { name: "My till shift" });
    await till.getByLabel("Cash counted in the drawer").fill("2,100");
    await till.getByLabel("Note (optional)").fill("Counted twice");
    await look(k, "till");
    await till.getByRole("button", { name: "Count and close my shift" }).click();
    await expect(till).toContainText("Waiting for approval");
    await expect(till).toContainText("Short-₹50.00");
    const counts = m.getByRole("region", { name: "Till counts to approve" });
    await counts.getByRole("button", { name: "Review" }).click();
    await counts.getByLabel(/^Reason/).fill("There is a note under the tray");
    await look(m, "tills-check");
    await counts.getByRole("button", { name: "Reject" }).click();
    await expect(till).toContainText("There is a note under the tray", { timeout: 6000 });
    await till.getByLabel("Cash counted in the drawer").fill("2150");
    await till.getByLabel("What did you correct?").fill("The note was found");
    await till.getByRole("button", { name: "Submit the recount" }).click();
    await expect(counts).toContainText("Recount 2", { timeout: 6000 });
    const review = counts.getByRole("button", { name: "Review" });
    if (await review.isVisible()) await review.click();
    await counts.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(counts).toContainText("No till counts are waiting for approval.");
    await expect(till.getByRole("button", { name: "Open my shift" })).toBeVisible({ timeout: 6000 });
  });

  await test.step("The Manager looks at the day and closes it", async () => {
    await go(m, "Dashboard", /Vikram/);
    await expect(m.getByRole("link", { name: /^Today's Revenue ₹859\.00/ })).toBeVisible(); // 690 + 319 less a refund of 150
    await look(m, "today-manager");
    await go(m, "Accounting");
    await m.getByRole("tab", { name: "Cash Close" }).click();
    await m.getByLabel("Opening float").fill("2000");
    await m.getByLabel("Counted cash").fill("2150");
    await expect(m.getByText("Balanced")).toBeVisible();
    await look(m, "day");
    await m.getByRole("button", { name: "Close day" }).click();
    await expect(m.getByText(/^Day .* closed\.$/)).toBeVisible();
    await expect(m.getByText(/counted ₹2,150\.00 · variance ₹0\.00/)).toBeVisible();
  });

  await test.step("The Owner sees the money and cannot touch it", async () => {
    await go(o, "Home", "Owner workspace");
    await expect(o.getByRole("link", { name: "Revenue today ₹859.00" })).toBeVisible();
    await look(o, "workspace-owner");
    await go(o, "Reports");
    await expect(o.getByText("₹859.00").first()).toBeVisible(); // one figure everywhere
    await look(o, "reports-overview");
    for (const part of ["Sales", "Payments", "Orders", "GST"]) {
      await o.getByRole("tab", { name: part }).click();
      await expect(o.getByRole("table").last()).toBeVisible();
      await look(o, `reports-${part.toLowerCase()}`);
    }
    await o.getByRole("tab", { name: "Payments" }).click();
    await o.getByRole("button", { name: /^Open bill .*00001/ }).click();
    const bill = dialog(o);
    await expect(bill).toContainText("Refunded: ₹150.00 Cash (Dal was cold)");
    await expect(bill.getByRole("button")).toHaveCount(1); // only "Close"
    await look(o, "bill-owner");
    await o.keyboard.press("Escape");

    // Emergency access adds screens at once and takes them away again
    const kitchen = o.getByRole("link", { name: "Kitchen Display", exact: true });
    await expect(kitchen).toHaveCount(0);
    await mine(o, "Asha", "Emergency access");
    await dialog(o).getByLabel("Use the kitchen screen").check();
    await dialog(o).getByLabel("Reason (required)").fill("The chef is ill");
    await look(o, "emergency");
    await dialog(o).getByRole("button", { name: "Start emergency access" }).click();
    await go(o, "Kitchen Display");
    await expect(o.getByRole("region", { name: "New" })).toContainText("No tickets");
    await o.getByRole("button", { name: /^End/ }).first().click();
    await expect(kitchen).toHaveCount(0);
  });

  await test.step("Every page a role sees has its own address and opens by itself, in a second tab and after Back", async () => {
    const pages: [Page, string][] = [
      // what docs/design/roles-and-permissions.md promises each role
      [
        o,
        "Home, Dashboard, Tables, Reservation calendar, Allergen management, Menu, Recipes, Team, Accounting, Reports, Attendance, Restaurant website, Settings",
      ],
      [
        m,
        "Home, Dashboard, Point of Sale, Dine-in Ordering, Orders, Tables, Reservations, Reservation calendar, Allergen management, Menu, Kitchen Display, Customers, Inventory, Recipes, Team, Accounting, Reports, Marketing, Operations, Attendance, Restaurant website",
      ],
      [k, "Home, Point of Sale, Dine-in Ordering, Orders, Tables, Reservation calendar, Menu, Customers, Accounting, Attendance"],
      [w, "Home, Point of Sale, Dine-in Ordering, Orders, Tables, Reservation calendar, Menu, Attendance"],
      [c, "Home, Reservation calendar, Allergen management, Kitchen Display, Recipes, Attendance"],
    ];
    await Promise.all(
      pages.map(async ([page, wanted]) => {
        // Opened out of the first one, so it goes on as the same person. The walkthrough "tabs" shows one that somebody opens anew.
        const [tab] = await Promise.all([page.context().waitForEvent("page"), page.evaluate(() => void window.open("/staff/workspace"))]);
        await tab.setViewportSize({ width: 1280, height: 800 });
        const links = tab.locator("aside nav a");
        await expect(links.first()).toBeVisible();
        expect((await links.evaluateAll((all) => all.map((one) => one.getAttribute("aria-label") ?? (one as HTMLElement).innerText.trim()))).join(", ")).toBe(
          wanted,
        ); // only icons while it is folded
        const paths = await links.evaluateAll((all) => all.map((one) => (one as HTMLAnchorElement).pathname.replace("/staff/", "")));
        expect(new Set(paths).size).toBe(paths.length);
        const titles: string[] = [];
        for (const [i, path] of paths.entries()) {
          await links.nth(i).click();
          await expect(tab).toHaveURL(new RegExp(`/staff/${path}$`));
          await tab.reload(); // the address alone is enough
          await expect(tab).toHaveURL(new RegExp(`/staff/${path}$`));
          await expect(tab.locator("h1").first()).toBeVisible();
          titles.push(await tab.locator("h1").first().innerText());
        }
        expect(new Set(titles).size, titles.join()).toBe(titles.length);
        if (paths.length > 1) {
          await tab.goBack();
          await expect(tab).toHaveURL(new RegExp(`/staff/${paths.at(-2)}$`));
          await tab.goForward();
          await expect(tab).toHaveURL(new RegExp(`/staff/${paths.at(-1)}$`));
        }
        for (const path of ["dashboard", "settings", "team", "inventory", "accounting", "marketing", "kds"].filter((one) => !paths.includes(one))) {
          await tab.goto(`/staff/${path}`);
          await expect(tab, path).toHaveURL(/\/staff\/workspace$/);
        }
        await tab.close();
      }),
    );
  });

  await test.step("A guest reads the menu, and everyone’s screens fit a phone", async () => {
    const guest = await visit(browser, "phone", "/menu");
    await expect(guest.page.getByText("Paneer tikka").first()).toBeVisible();
    await expect(guest.page.getByText("Ravi")).toHaveCount(0);
    await look(guest.page, "phone-public-menu");
    const phones: [Page, string, string[]][] = [
      [
        m,
        "manager",
        [
          "",
          "dashboard",
          "pos",
          "dine-in",
          "orders?tab=history",
          "tables",
          "tables/live",
          "reservations",
          "reservations/calendar",
          "kds",
          "menu",
          "customers",
          "inventory",
          "recipes",
          "team",
          "accounting",
          "reports",
          "marketing",
          "operations",
        ],
      ],
      [k, "cashier", ["", "pos", "orders", "attendance"]],
      [c, "chef", ["", "kds", "allergens", "recipes"]],
      [o, "owner", ["", "dashboard", "reports", "settings", "settings/finance", "settings/roles", "website"]],
    ];
    await Promise.all(
      phones.map(async ([page, who, paths]) => {
        await page.setViewportSize({ width: 390, height: 844 });
        for (const path of paths) {
          await page.goto(`/staff/${path}`);
          await look(page, `phone-${who}-${path.replaceAll(/\W/g, "-")}`);
        }
      }),
    );
    // The light theme, on the screens with the most colours
    await m.setViewportSize({ width: 1280, height: 800 });
    await ask(m, "PUT", "me/theme", { theme: "default-light", theme_mode: "" });
    for (const path of ["tables/live", "orders", "reports", "menu", "kds"]) {
      await m.goto(`/staff/${path}`);
      await look(m, `light-${path.replaceAll("/", "-")}`);
    }
    expect(guest.problems).toEqual([]);
  });

  expect([...manager.problems, ...owner.problems, ...waiter.problems, ...chef.problems, ...cashier.problems]).toEqual([]);
});
