import { expect, type Locator, type Page, test } from "@playwright/test";
import { ask, go, look, plate, signIn, visit } from "./people";

const dialog = (page: Page): Locator => page.getByRole("dialog");
const LIVE = { timeout: 2500 }; // everyone sees a change within about two seconds (ALL-012)

test("a full service: menu, order, kitchen, bill, till and the end of the day", async ({ browser }) => {
  test.setTimeout(180_000);
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram");
  await expect(m.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();

  await test.step("The Manager makes the menu", async () => {
    await go(m, "Menu");
    await m.getByRole("button", { name: "Add a category" }).click();
    await m.getByLabel("Name").fill("Starters");
    await dialog(m).getByRole("button", { name: "Add" }).click();
    await m.getByRole("link", { name: "Add a dish" }).click();
    await m.getByLabel("Name").fill("Paneer tikka");
    await m.getByLabel("Description").fill("Cottage cheese from the clay oven, with mint chutney");
    await m.getByLabel("Price in rupees").fill("280");
    await m.getByLabel("Choose a photo").setInputFiles(await plate(m, "#d9742b", "#f3d9b1", 1400));
    await m.getByRole("button", { name: "Add a question" }).click();
    await m.getByLabel("Question", { exact: true }).fill("Portion");
    await m.getByLabel("At least").fill("1");
    await m.getByLabel("Answer 1", { exact: true }).fill("Half");
    await m.getByLabel("Answer 2", { exact: true }).fill("Full");
    await m.getByLabel("Extra price for answer 2").fill("180.50");
    await look(m, "menu-dish");
    await m.getByRole("button", { name: "Add to the menu" }).click();
    await expect(m.getByRole("link", { name: "Paneer tikka" })).toContainText("₹280");

    const { categories } = await ask<{ categories: { id: number; name: string }[] }>(m, "PUT", "menu/order", { ids: [1] });
    const rest: [string, [string, number, string, string, string, string][]][] = [
      ["Starters", [["Chicken 65", 320, "non_veg", "Fried with curry leaves", "#a8321f", "#e9b949"], ["Hara bhara kebab", 240, "veg", "Spinach and peas", "#4c7a34", "#83a95c"]]],
      ["Main courses", [["Dal makhani", 260, "veg", "Black lentils, cooked overnight", "#6b3a24", "#e8c9a0"], ["Butter chicken", 380, "non_veg", "Tomato, butter and fenugreek", "#d1622b", "#f1b36a"], ["Egg curry", 250, "egg", "Kerala style, with coconut", "#c98a2b", "#fff6e0"]]],
      ["Breads and rice", [["Tandoori roti", 30, "veg", "", "#c9a26a", "#8a5a33"], ["Jeera rice", 160, "veg", "", "#f4ecd8", "#a88752"]]],
      ["Drinks", [["Masala chaas", 70, "veg", "Spiced buttermilk", "#f2efe4", "#b9cf9a"], ["Fresh lime soda", 90, "veg", "", "#dfe8a8", "#9ec04a"]]],
    ];
    for (const [name, dishes] of rest) {
      const old = categories.find((one) => one.name === name);
      const all = old ? null : await ask<{ categories: { id: number; name: string }[] }>(m, "POST", "menu/categories", { name });
      const category = old ?? all!.categories.find((one) => one.name === name)!;
      for (const [dish, price, food_type, description] of dishes) await ask(m, "POST", "menu/dishes", { category_id: category.id, name: dish, price: price * 100, food_type, description });
    }
    // Photos: one by one, and many at once by the names of their files. Then sorting, by hand.
    const plates = rest.flatMap(([, dishes]) => dishes.map((dish) => [dish[0], dish[4], dish[5]] as const));
    for (const [name, food, second] of plates.slice(0, 2)) {
      await m.goto("/staff/menu");
      await m.getByRole("link", { name }).click();
      await m.getByLabel("Choose a photo").setInputFiles(await plate(m, food, second));
      await m.getByRole("button", { name: "Save" }).click();
      await expect(m.getByRole("heading", { name: "Menu" })).toBeVisible();
    }
    await m.getByRole("link", { name: "Many photos" }).click();
    await m.getByLabel("Choose photos").setInputFiles(await Promise.all(plates.slice(2, 5).map(async ([name, food, second]) => ({ ...(await plate(m, food, second)), name: `${name} 1.png` }))));
    await look(m, "menu-photos");
    await m.getByRole("button", { name: "Save 3 photos" }).click();
    await expect(m.getByText("Photos saved: 3")).toBeVisible();
    await m.getByRole("link", { name: "Back to the menu" }).click();
    await m.getByRole("button", { name: "Move Hara bhara kebab up" }).click();
    await expect(m.getByRole("region", { name: "Starters" }).getByRole("listitem").nth(1)).toContainText("Hara bhara kebab");
    await expect(m.locator("main img")).toHaveCount(6);
    await look(m, "menu");
    await go(m, "QR codes");
    await look(m, "menu-qr");
  });

  await test.step("The Manager sets up tables and service", async () => {
    await go(m, "Tables");
    await m.getByRole("link", { name: "Set up tables" }).click();
    await m.getByRole("button", { name: "Add a table" }).click();
    await m.getByLabel("Name or number").fill("1");
    await m.getByLabel("Section").fill("Hall");
    await dialog(m).getByRole("button", { name: "Add" }).click();
    await expect(m.getByText("Table 1")).toBeVisible();
    for (const [name, seats, section] of [["2", 4, "Hall"], ["3", 2, "Hall"], ["4", 6, "Hall"], ["G1", 4, "Garden"], ["G2", 8, "Garden"]]) await ask(m, "POST", "tables", { name, seats, section });
    for (const table of ["1", "2", "3"]) await m.getByRole("checkbox", { name: `Table ${table}` }).check();
    await m.getByLabel("Who looks after").selectOption("Ravi Kumar");
    await m.getByRole("button", { name: "Assign 3 tables" }).click();
    await expect(m.getByText("4 seats, Hall, Ravi Kumar")).toHaveCount(2);
    await look(m, "tables-setup");
    await go(m, "Tables");
    await m.getByRole("button", { name: /^4/ }).click();
    await dialog(m).getByRole("button", { name: "Block" }).click();
    await m.getByLabel("Reason").fill("Broken chair");
    await m.getByRole("button", { name: "Block the table" }).click();
    await expect(m.getByText("Blocked: Broken chair")).toBeVisible();
    await go(m, "Service");
    await m.getByLabel("Service charge, in percent").fill("5");
    await m.getByRole("button", { name: "Save" }).click();
    await expect(m.getByText("Saved")).toBeVisible();
    await look(m, "service-settings");
    await m.getByRole("link", { name: "Vikram Shah" }).click();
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
    await go(o, "Money rules");
    await o.getByRole("button", { name: "Change the limit of Meera Iyer" }).click();
    await o.getByLabel("Up to this percent").fill("10");
    await dialog(o).getByRole("button", { name: "Save" }).click();
    await expect(o.getByText("Up to 10%")).toBeVisible();
    await o.getByLabel("Refund limit").fill("100");
    await o.getByRole("region", { name: "Limits for everyone" }).getByRole("button", { name: "Save", exact: true }).click();
    await expect(o.getByText("Saved")).toBeVisible();
    await look(o, "money-rules");
  });

  const waiter = await visit(browser, "phone");
  const w = waiter.page;
  const chef = await visit(browser, "tablet");
  const c = chef.page;
  await signIn(c, "farah");
  await expect(c.getByText("No new tickets.")).toBeVisible();

  await test.step("A waiter takes an order on a phone", async () => {
    await signIn(w, "ravi");
    await expect(w.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    await w.goto("/staff/tables");
    await expect(w.getByRole("button", { name: "My tables 3" })).toBeVisible();
    await look(w, "phone-tables");
    await w.getByRole("button", { name: "All tables 6" }).click();
    await w.getByRole("button", { name: /^G1/ }).click();
    await dialog(w).getByRole("button", { name: "Close" }).click();
    await w.getByRole("button", { name: /^2/ }).click();
    await w.getByRole("button", { name: "One more, guests" }).click();
    await look(w, "phone-seat-guests");
    await w.getByRole("button", { name: "Seat guests and order" }).click();
    await expect(w.getByRole("heading", { name: "Add to Table 2" })).toBeVisible();
    await expect(w.locator("main img").first()).toBeVisible();
    await look(w, "phone-pick-dishes");

    // Search, a dish with a question, a note, and more of the same
    await w.getByLabel("Search the menu").fill("tikka");
    await w.getByRole("button", { name: "Add Paneer tikka" }).click();
    await expect(dialog(w).getByRole("button", { name: "Choose Portion" })).toBeDisabled();
    await w.getByLabel("Full").check();
    await w.getByLabel("Note for the kitchen").fill("No onion, please");
    await look(w, "phone-dish-options");
    await w.getByRole("button", { name: "Add, ₹460.50" }).click();
    await w.getByLabel("Search the menu").fill("");
    await w.getByRole("button", { name: "Breads and rice" }).click();
    await expect(w.getByRole("button", { name: "Breads and rice" })).toHaveAttribute("aria-current", "true");
    for (let i = 0; i < 3; i++) await w.getByRole("button", { name: "Add Tandoori roti" }).click();
    await w.getByRole("button", { name: "Add Dal makhani" }).click();

    // What is picked survives a reload, and a broken connection never sends it twice
    await w.reload();
    await w.getByRole("button", { name: "5 dishes, ₹810.50" }).click();
    await look(w, "phone-check-and-send");
    await w.context().setOffline(true);
    await w.getByRole("button", { name: "Send 5 to the kitchen" }).click();
    await expect(dialog(w).getByText("the kitchen never gets it twice")).toBeVisible();
    await expect(w.getByText("No connection. What you see may be old")).toBeVisible();
    await look(w, "phone-no-connection");
    await w.context().setOffline(false);
    await w.getByRole("button", { name: "Send 5 to the kitchen" }).click();
    await expect(w.getByRole("heading", { name: "KOT 1" })).toBeVisible();
    await look(w, "phone-order");
  });

  await test.step("The kitchen gets it at once and cooks it", async () => {
    const ticket = c.getByRole("article", { name: "KOT 1, Table 2" });
    await expect(ticket).toBeVisible(LIVE);
    await expect(ticket).toContainText("No onion, please");
    await expect(c.getByText("₹")).toHaveCount(0); // no prices in the kitchen
    await look(c, "kitchen-new");
    await ticket.getByRole("button", { name: "Accept" }).click();
    await expect(w.getByText("Accepted")).toHaveCount(3, LIVE);
    await ticket.getByRole("button", { name: "Start cooking" }).click();
    await expect(w.getByText("Cooking")).toHaveCount(3, LIVE);
    await ticket.getByRole("button", { name: /3 × Tandoori roti/ }).click();
    await expect(w.getByRole("status").getByText("Table 2: 3 × Tandoori roti")).toBeVisible(LIVE);
    await w.getByRole("button", { name: "Tandoori roti served" }).click();
    await expect(w.getByRole("status").getByText("Table 2")).toHaveCount(0);

    // Something runs out while the waiter is choosing
    await w.getByRole("button", { name: "Add dishes" }).click();
    await go(c, "Sold out");
    await c.getByRole("button", { name: "Butter chicken: mark sold out" }).click();
    await dialog(c).getByRole("button", { name: "Until someone changes it" }).click();
    await expect(c.getByText("1 dish is sold out")).toBeVisible();
    await expect(w.getByRole("listitem").filter({ hasText: "Butter chicken" }).getByText("Sold out")).toBeVisible(LIVE);
    await look(c, "sold-out");
    await w.getByRole("button", { name: "Add Fresh lime soda" }).click();
    await w.getByRole("button", { name: /^1 dish/ }).click();
    await w.getByRole("checkbox", { name: "Priority" }).check();
    await w.getByRole("button", { name: "Send 1 to the kitchen" }).click();
    await go(c, "Kitchen");
    await expect(c.getByRole("article", { name: "KOT 2, Table 2" })).toContainText("Priority");
    await look(c, "kitchen-busy");
    await c.route("**/api/kitchen", async (route) => {
      const response = await route.fetch(); // the same answer, twenty minutes later
      const data = await response.json();
      await route.fulfill({ response, json: { ...data, now: new Date(Date.parse(data.now) + 20 * 60_000).toISOString() } });
    });
    await c.reload();
    await expect(c.getByText("2 late (over 15 min)")).toBeVisible();
    await look(c, "kitchen-late");
    await c.unroute("**/api/kitchen");
    await c.reload();
    await c.getByRole("article", { name: "KOT 2, Table 2" }).getByRole("button", { name: "Start cooking" }).click();
    for (const number of [1, 2]) await c.getByRole("article", { name: `KOT ${number}, Table 2` }).getByRole("button", { name: "All ready" }).click();
    await expect(c.getByRole("region", { name: "Ready" }).getByRole("article")).toHaveCount(2);

    // A waiter cannot cancel what is cooked; a Manager has to agree
    await w.getByRole("button", { name: "Change the order" }).click();
    await w.getByRole("button", { name: "Cancel dishes" }).click();
    await w.getByRole("button", { name: "One more, Fresh lime soda to cancel" }).click();
    await w.getByLabel("Reason").fill("Guest changed their mind");
    await w.getByRole("button", { name: "Ask to cancel" }).click();
    await expect(m.getByRole("status").getByText("Cancel 1 × Fresh lime soda")).toBeVisible(LIVE);
    await m.getByRole("status").getByText("Cancel 1 × Fresh lime soda").click();
    await look(m, "approvals");
    await m.getByRole("button", { name: /^Approve: Cancel 1/ }).click();
    await expect(w.getByRole("status").getByText("Approved: Cancel 1")).toBeVisible(LIVE);
    await w.getByRole("button", { name: "All 2 served" }).click();
    await w.getByRole("button", { name: "Ask for the bill" }).click();
    await expect(w.getByText("Waiting for the bill")).toBeVisible();
  });

  const cashier = await visit(browser);
  const k = cashier.page;
  await test.step("The cashier bills the table", async () => {
    await signIn(k, "meera");
    await expect(k.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    await expect(k.getByRole("button", { name: "Make the bill of Table 2" })).toBeVisible();
    await look(k, "today-cashier");
    await go(k, "Billing");
    await look(k, "billing");
    await k.locator("main").getByRole("link", { name: /Table 2/ }).click();
    await k.getByRole("button", { name: "Make the bill" }).click();
    await expect(k.getByRole("button", { name: "Issue the bill, ₹851" })).toBeVisible(); // 810.50 + 5% GST = 851.03
    await k.getByText("Guest’s name, phone or firm on the bill").click();
    await k.getByLabel("Name", { exact: true }).fill("Nila Bose");
    await k.getByLabel("Phone").fill("98765 43210");
    await k.getByRole("button", { name: "Put on the bill" }).click();
    await expect(k.getByLabel("Bill", { exact: true }).getByText("Nila Bose")).toBeVisible();

    // Within the limit at once, above it only with approval
    await k.getByRole("button", { name: "Discount on Dal makhani" }).click();
    await k.getByLabel("Percentage off").fill("10");
    await k.getByLabel("Reason").fill("Waited too long");
    await k.getByRole("button", { name: "Give the discount" }).click();
    await expect(k.getByText("₹26 off Dal makhani (10%)")).toBeVisible();
    await k.getByRole("button", { name: "Discount on the bill" }).click();
    await k.getByLabel("Percentage off").fill("20");
    await k.getByLabel("Reason").fill("Birthday");
    await look(k, "bill-discount");
    await k.getByRole("button", { name: "Give the discount" }).click();
    await expect(k.getByText("Waiting for a Manager")).toBeVisible();
    await expect(k.getByRole("button", { name: /^Issue the bill/ })).toBeDisabled();
    await m.getByRole("button", { name: /^Approve: 20% off/ }).click();
    await expect(k.getByText("(20%)")).toBeVisible(LIVE);
    await k.getByLabel("The guests agreed to a service charge of 5%").click();
    await expect(k.getByText("Service charge 5%, voluntary")).toBeVisible();
    await look(k, "bill-draft");
    // 810.50 − 26 = 784.50, − 156.90 = 627.60; GST 31.38; service 31.38; together 690.36
    await k.getByRole("button", { name: "Issue the bill, ₹690" }).click();
    await expect(k.getByRole("heading", { name: /^NC-\d\d-\d\d\/00001$/ })).toBeVisible();
    await look(k, "bill-issued");
  });

  await test.step("The guests pay in two ways", async () => {
    await k.getByRole("button", { name: "Cash", exact: true }).click();
    await k.getByRole("textbox", { name: "Amount" }).fill("300");
    await k.getByRole("button", { name: "Record ₹300 by Cash" }).click();
    await k.getByRole("link", { name: "Open your till" }).click(); // no cash without an open till
    await k.getByLabel("Cash in the drawer now").fill("2,000");
    await k.getByRole("button", { name: "Open my till" }).click();
    await expect(k.getByText("₹2,000").first()).toBeVisible();
    await go(k, "Billing");
    await expect(k.getByText("₹690 to pay")).toBeVisible();
    await look(k, "billing-to-pay");
    await k.locator("main").getByRole("link", { name: /Table 2/ }).click();
    await k.getByRole("button", { name: "Cash", exact: true }).click();
    await k.getByRole("textbox", { name: "Amount" }).fill("300");
    await k.getByLabel("Cash given").fill("500");
    await expect(k.getByText("Give back ₹200")).toBeVisible();
    await look(k, "bill-cash");
    await k.getByRole("button", { name: "Record ₹300 by Cash" }).dblclick(); // an impatient double click
    await expect(k.getByRole("heading", { name: "Take the rest, ₹390" })).toBeVisible();
    await k.getByRole("button", { name: "UPI", exact: true }).click();
    await k.getByLabel("Tip").fill("20");
    await k.getByLabel("Reference").fill("UPI 4471 0093");
    await k.getByRole("button", { name: "Record ₹410 by UPI" }).click();
    await expect(k.getByText("Paid", { exact: true })).toBeVisible();
    await expect(k.getByRole("region", { name: "Payments" }).getByRole("listitem")).toHaveCount(2);
    await look(k, "bill-paid");
    await expect(w.getByText("Completed")).toBeVisible(LIVE);
    await w.getByRole("link", { name: "Tables" }).click();
    await expect(w.getByRole("button", { name: /^2.*Free/ })).toBeVisible();
    await w.getByRole("link", { name: "Today" }).click();
    await expect(w.getByRole("region", { name: "My day" })).toContainText("Paid1");
    await look(w, "today-waiter");
  });

  await test.step("A refund above the limit, approved on the spot with a PIN", async () => {
    await k.getByRole("button", { name: "Give money back" }).click();
    await dialog(k).getByLabel("Amount").fill("150");
    await k.getByLabel("Reason").fill("Dal was cold");
    await k.getByText("A Manager is here to approve").click();
    await k.getByLabel("Who").selectOption("Vikram Shah");
    await k.getByLabel("Their PIN").fill("0000");
    await dialog(k).getByRole("button", { name: "Give money back" }).click();
    await expect(dialog(k).getByRole("alert")).toHaveText("That is not right.");
    await k.getByLabel("Their PIN").fill("4826");
    await look(k, "refund-with-pin");
    await dialog(k).getByRole("button", { name: "Give money back" }).click();
    await expect(k.getByText(/^Credit note NCCN/)).toBeVisible();
    await expect(k.getByRole("region", { name: "Refunds" })).toContainText("approved by Vikram Shah");
    for (const [link, name] of [["Print the bill", "invoice"], ["Credit note", "credit-note"]] as const) {
      const href = await k.getByRole("link", { name: link }).getAttribute("href");
      const pdf = await k.request.get(href!);
      expect(pdf.headers()["content-type"], name).toBe("application/pdf");
    }
  });

  await test.step("A takeaway, and a bill that is cancelled", async () => {
    await go(k, "Tables");
    await k.getByRole("button", { name: "New takeaway" }).click();
    await k.getByLabel("Guest’s name").fill("Omar");
    await k.getByRole("button", { name: "Choose dishes" }).click();
    await k.getByRole("button", { name: "Add Jeera rice" }).click();
    await k.getByRole("button", { name: "Add Egg curry" }).click();
    await look(k, "pick-dishes");
    await k.getByRole("button", { name: "Send 2 to the kitchen" }).click();
    await expect(k.getByRole("heading", { name: "Takeaway Omar" })).toBeVisible();
    await expect(k.getByRole("heading", { name: "KOT 3" })).toBeVisible();
    await go(k, "Billing");
    await k.locator("main").getByRole("link", { name: /Omar/ }).click();
    await k.getByRole("button", { name: "Make the bill" }).click();
    await k.getByRole("button", { name: /^Issue the bill/ }).click();
    await k.getByRole("button", { name: "Cancel this bill" }).click();
    await k.getByLabel("Reason").fill("Wrong dish");
    await k.getByRole("button", { name: "Ask to cancel" }).click();
    await expect(k.getByText("Waiting for a Manager")).toBeVisible();
    await m.getByRole("button", { name: /^Approve: Cancel Bill/ }).click();
    await expect(k.getByText("Cancelled: Wrong dish")).toBeVisible(LIVE);
    await expect(k.getByText("Omar")).toHaveCount(1);
    await go(m, "Orders");
    await m.getByRole("link", { name: /Omar/ }).click();
    await look(m, "order-manager");
    await m.getByRole("button", { name: "Change the order" }).click();
    await m.getByRole("button", { name: "Cancel order" }).click();
    await m.getByLabel("Reason").fill("Guest left");
    await m.getByRole("button", { name: "Cancel the order" }).click();
    await expect(m.getByText("Cancelled: Guest left")).toBeVisible();
    await expect(c.getByRole("article", { name: /Omar|Takeaway/ })).toHaveCount(0, LIVE);
  });

  await test.step("Dine-in Ordering: a whole order on one screen, paid by UPI", async () => {
    await go(k, "Dine-in Ordering");
    await k.getByLabel("Where").selectOption({ label: "Table G2, 8 seats, Garden" });
    await k.getByRole("button", { name: "Add Dal makhani" }).click();
    await k.getByRole("button", { name: "Add Tandoori roti" }).click();
    await look(k, "quick-order");
    await k.getByRole("button", { name: "Take the payment" }).click();
    await expect(dialog(k).getByRole("button", { name: "Cash" })).toHaveCount(0);
    await expect(dialog(k)).toContainText("₹305"); // 260 + 30, 5% GST, rounded to a rupee
    await look(k, "quick-pay");
    await k.getByRole("button", { name: "₹305 received by UPI" }).click();
    await expect(k.getByRole("heading", { name: "Paid, ₹305" })).toBeVisible();
    await k.getByRole("link", { name: "Open the order" }).click();
    await expect(k.locator("header").getByText("Paid")).toBeVisible();
    const id = Number(new URL(k.url()).pathname.split("/").at(-1));
    const { tickets } = await ask<{ tickets: { id: number }[] }>(k, "POST", `orders/${id}/serve`, {});
    await ask(c, "POST", `kitchen/tickets/${tickets[0]!.id}/move`, { to: "ready" });
    await k.getByRole("button", { name: /^All 2 served/ }).click();
    await expect(k.getByText("Completed")).toBeVisible();
  });

  await test.step("The till is counted, sent back once and approved", async () => {
    await go(k, "My till");
    await look(k, "till");
    await k.getByRole("button", { name: "Count and close" }).click();
    await k.getByLabel("Cash you counted").fill("2,100");
    await expect(k.getByText("₹50 is missing.")).toBeVisible();
    await k.getByRole("button", { name: "Send to the Manager" }).click();
    await expect(k.getByText("Waiting for approval")).toBeVisible();
    await go(m, "Tills");
    await m.getByLabel("What you found out").fill("There is a note under the tray");
    await look(m, "tills-check");
    await m.getByRole("button", { name: "Send back to count again" }).click();
    await expect(k.getByRole("alert")).toContainText("There is a note under the tray", LIVE);
    await k.getByRole("button", { name: "Count and close" }).click();
    await k.getByLabel("Cash you counted").fill("2150");
    await expect(k.getByText("It matches.")).toBeVisible();
    await k.getByRole("button", { name: "Send to the Manager" }).click();
    await m.getByRole("button", { name: "Approve and close" }).click();
    await expect(m.getByText("No till is open.")).toBeVisible();
    await expect(k.getByLabel("Cash in the drawer now")).toBeVisible(LIVE);
  });

  await test.step("The Manager looks at the day and closes it", async () => {
    await go(m, "Today");
    await expect(m.getByRole("region", { name: "Revenue", exact: true })).toContainText("₹");
    await look(m, "today-manager");
    await go(m, "Days");
    await look(m, "days");
    await m.getByRole("link", { name: "Today" }).last().click();
    await m.getByRole("button", { name: "Close the day" }).click();
    await expect(m.getByText("Closed by Vikram Shah")).toBeVisible();
    await look(m, "day-closed");
    await expect(k.getByText("The Manager has closed today")).toBeVisible(LIVE);
    await m.getByRole("button", { name: "Ask to open this day again" }).click();
    await m.getByLabel("Reason").fill("One bill is missing");
    await m.getByRole("button", { name: "Ask the Owner" }).click();
  });

  await test.step("The Owner sees the money, never the guests", async () => {
    await expect(o.getByRole("status").getByText("Reopen")).toBeVisible(LIVE);
    await go(o, "Reports");
    const revenue = o.getByRole("region", { name: "Revenue", exact: true });
    // 627.60 sold, less a refund of 150 of which part was GST and service charge
    const shown = await revenue.locator("p").first().innerText();
    await look(o, "reports-sales");
    const reports = o.getByRole("navigation", { name: "Reports" });
    for (const part of ["GST in total", "Discounts", "Refunds and cancelled bills", "Waiters"]) {
      await reports.getByRole("button", { name: part, exact: true }).click();
      await expect(o.getByRole("heading", { name: part, exact: true })).toBeVisible();
      await expect(o.getByRole("table").first()).toBeVisible();
      await look(o, `reports-${part.split(" ")[0]!.toLowerCase()}`);
    }
    await o.getByRole("button", { name: "Last 12 months" }).click();
    await reports.getByRole("button", { name: "Overview" }).click();
    await expect(o.getByRole("table").last()).toContainText("Month");
    await expect(revenue.locator("p").first()).toHaveText(shown);
    await look(o, "reports-months");
    await go(o, "Bills");
    await o.getByRole("link", { name: /00001/ }).first().click(); // the second one is its PDF
    await expect(o.getByRole("heading", { name: /00001/ })).toBeVisible();
    await expect(o.getByText("Nila")).toHaveCount(0);
    await expect(o.getByRole("button", { name: /Give money back|Cancel this bill/ })).toHaveCount(0);
    await look(o, "bill-owner");
    await go(o, "Approvals");
    await o.getByRole("button", { name: /^Approve: Reopen/ }).click();
    await expect(o.getByText("Nothing is waiting for you.")).toBeVisible();
    await go(o, "Today");
    await expect(o.getByRole("region", { name: "Revenue", exact: true })).toContainText(shown); // one figure everywhere
    await look(o, "today-owner");

    // Emergency access adds screens at once and takes them away again
    await expect(o.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Kitchen" })).toHaveCount(0);
    await go(o, "Emergency access");
    await o.getByLabel("Use the kitchen screen").check();
    await o.getByLabel("Reason").fill("The chef is ill");
    await look(o, "emergency");
    await o.getByRole("button", { name: "Start emergency access" }).click();
    await go(o, "Kitchen");
    await expect(o.getByText("No new tickets.")).toBeVisible();
    await go(o, "Emergency access");
    await o.getByRole("button", { name: "End it now" }).click();
    await expect(o.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Kitchen" })).toHaveCount(0);
  });

  await test.step("A guest reads the menu, and everyone’s screens fit a phone", async () => {
    const guest = await visit(browser, "phone");
    await guest.page.goto("/menu");
    await expect(guest.page.getByText("Paneer tikka")).toBeVisible();
    await expect(guest.page.getByText("Ravi")).toHaveCount(0);
    await look(guest.page, "phone-public-menu");
    const phones: [Page, string, string[]][] = [
      [m, "manager", ["today", "tables", "tables/setup", "orders", "orders/1", "approvals", "tills", "days", "menu", "menu/dish/1", "service", "bills", "bills/1", "sold-out", "qr"]],
      [k, "cashier", ["billing", "till", "requests", "quick"]],
      [c, "chef", ["kitchen", "sold-out"]],
      [o, "owner", ["reports", "money-rules", "emergency", "restaurant"]],
    ];
    await Promise.all(
      phones.map(async ([page, who, paths]) => {
        await page.setViewportSize({ width: 390, height: 844 });
        for (const path of paths) {
          await page.goto(`/staff/${path}`);
          await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
          await look(page, `phone-${who}-${path.replaceAll("/", "-")}`);
        }
      }),
    );
    // The light theme, on the screens with the most colours
    await m.setViewportSize({ width: 1280, height: 800 });
    await m.evaluate(() => localStorage.setItem("theme", "light"));
    for (const path of ["tables", "orders/1", "reports", "menu"]) {
      await m.goto(`/staff/${path}`);
      await look(m, `light-${path.replaceAll("/", "-")}`);
    }
    expect(guest.problems).toEqual([]);
  });

  expect([...manager.problems, ...owner.problems, ...waiter.problems, ...chef.problems, ...cashier.problems]).toEqual([]);
});
