import { type Browser, expect, type Page, test } from "@playwright/test";
import { ask, go, look, plate, signIn, visit } from "./people";

type Saved = { categories: { id: number; name: string }[] };
const dialog = (page: Page) => page.getByRole("dialog");
const LIVE = { timeout: 8000 }; // a guest's page asks every few seconds

/** A guest with their own phone, signed out like every new visitor. */
async function guest(browser: Browser, path = "/", size: "phone" | "desktop" = "phone") {
  const visitor = await visit(browser, size, path);
  await expect(visitor.page.getByText("Loading…")).toHaveCount(0);
  return visitor;
}

test("guests: website, booking, takeaway, and ordering and paying at the table", async ({ browser }) => {
  test.setTimeout(150_000);
  const manager = await visit(browser);
  const m = manager.page;
  const owner = await visit(browser);
  const o = owner.page;
  const waiter = await visit(browser, "phone");
  const w = waiter.page;
  const chef = await visit(browser, "tablet");
  const c = chef.page;
  const cashier = await visit(browser);
  const k = cashier.page;
  await Promise.all([signIn(m, "vikram"), signIn(o, "asha"), signIn(w, "ravi"), signIn(c, "farah"), signIn(k, "meera")]);
  await expect(m.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();

  await test.step("A menu with everything a guest asks about", async () => {
    const menu: Record<string, [string, number, string, string, string, string, object?][]> = {
      Starters: [
        ["Paneer tikka", 280, "veg", "Cottage cheese from the clay oven, with mint chutney", "#d9742b", "#f3d9b1", { spice: 2, option_groups: [{ name: "Portion", pick_min: 1, pick_max: 1, options: [{ name: "Half", price: 0 }, { name: "Full", price: 18000 }] }] }],
        ["Chicken 65", 320, "non_veg", "Fried with curry leaves", "#a8321f", "#e9b949", { spice: 3 }],
      ],
      "Main courses": [
        ["Dal makhani", 260, "veg", "Black lentils, cooked overnight", "#6b3a24", "#e8c9a0"],
        ["Butter chicken", 380, "non_veg", "Tomato, butter and fenugreek", "#d1622b", "#f1b36a", { spice: 1 }],
        ["Jackfruit curry", 290, "veg", "Slow cooked in coconut milk", "#9c6b2f", "#d8b56a", { is_vegan: true }],
      ],
      Drinks: [["Fresh lime soda", 90, "veg", "", "#dfe8a8", "#9ec04a", { is_vegan: true }]],
    };
    for (const [name, dishes] of Object.entries(menu)) {
      const { categories } = await ask<Saved>(m, "POST", "menu/categories", { name });
      const category_id = categories.find((one) => one.name === name)!.id;
      for (const [dish, price, food_type, description, , , more] of dishes) await ask(m, "POST", "menu/dishes", { category_id, name: dish, price: price * 100, food_type, description, ...more });
    }
    await go(m, "Menu");
    for (const [name, , , , food, second] of Object.values(menu).flat().slice(0, 4)) {
      await m.goto("/staff/menu");
      await m.getByRole("link", { name }).click();
      await m.getByLabel("Choose a photo").setInputFiles(await plate(m, food, second));
      await m.getByRole("button", { name: "Save" }).click();
      await expect(m.getByRole("heading", { name: "Menu" })).toBeVisible();
    }
    for (const [name, seats] of [["1", 4], ["2", 4], ["3", 2]]) await ask(m, "POST", "tables", { name, seats, section: "Hall" });
    const { waiters } = await ask<{ waiters: { id: number; name: string }[] }>(m, "GET", "waiters");
    await ask(m, "POST", "tables/assign", { table_ids: [1, 2, 3], waiter_id: waiters.find((one) => one.name === "Ravi Kumar")!.id });

    await go(c, "Allergens");
    await expect(c.getByText("A Manager chooses it.")).toBeVisible();
    await go(m, "Allergens");
    await m.getByRole("button", { name: "Choose the allergens" }).click();
    await dialog(m).getByLabel("Lupin").uncheck();
    await dialog(m).getByLabel("Another one (optional)").fill("Kiwi");
    await dialog(m).getByRole("button", { name: "Add" }).click();
    await dialog(m).getByLabel("Where does this list come from?").fill("Food labelling rules of FSSAI");
    await look(m, "allergens-list");
    await dialog(m).getByRole("button", { name: "Save" }).click();
    await c.getByRole("button", { name: /Paneer tikka/ }).click();
    await dialog(c).getByRole("button", { name: "Say what is in it" }).click();
    await dialog(c).getByRole("combobox", { name: "Milk" }).selectOption("Contains");
    await dialog(c).getByRole("combobox", { name: "Mustard" }).selectOption("May contain");
    await dialog(c).getByRole("combobox", { name: "Gluten" }).selectOption("Does not contain");
    await dialog(c).getByLabel("Where can it be read? (optional)").fill("Label of lot 44");
    await look(c, "allergens-form");
    await dialog(c).getByRole("button", { name: "Save" }).click();
    await expect(dialog(c).getByText("To confirm")).toBeVisible();
    await dialog(c).getByRole("button", { name: "Close" }).click();
    await m.getByRole("button", { name: /Paneer tikka/ }).click();
    await dialog(m).getByLabel(/^I looked at where this comes from/).check();
    await look(m, "allergens-confirm");
    await dialog(m).getByRole("button", { name: "Confirm" }).click();
    await expect(dialog(m).getByText("Confirmed", { exact: true })).toBeVisible();
    await dialog(m).getByRole("button", { name: "Close" }).click();
    await expect(c.getByRole("button", { name: /Paneer tikka/ })).toContainText("Contains Milk");
    await look(c, "allergens");
  });

  await test.step("The Manager writes the website", async () => {
    await go(m, "Website");
    await m.getByLabel("One line about you").fill("Slow food from a clay oven, by the lake.");
    await m.getByLabel("Your story").fill("Asha Rao opened Neem & Clay in 2019 with one oven and four tables.\n\nThe oven is still the first thing we light every morning.");
    await m.getByLabel("How to find you").fill("Opposite the boat club. Parking behind the building.");
    await m.getByRole("button", { name: "Add a link" }).click();
    await m.getByLabel("Name of link 1").fill("Instagram");
    await m.getByLabel("Address of link 1").fill("instagram.com/neem");
    await m.getByRole("button", { name: "Save" }).click();
    await expect(m.getByRole("alert")).toBeVisible();
    await m.getByLabel("Address of link 1").fill("https://example.com/neem");
    await m.getByRole("button", { name: "Save" }).click();
    await expect(m.getByText("Saved", { exact: true })).toBeVisible();
    await look(m, "website-words");
    await m.getByRole("button", { name: "Opening hours" }).click();
    await m.getByRole("button", { name: "Add closed days" }).click();
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    await dialog(m).getByLabel("First day").fill(day(20));
    await dialog(m).getByLabel("Last day").fill(day(22));
    await dialog(m).getByLabel("What guests read").fill("New kitchen floor.");
    await dialog(m).getByRole("button", { name: "Save" }).click();
    await expect(m.getByText("New kitchen floor.")).toBeVisible();
    await look(m, "website-hours");
    await m.getByRole("button", { name: "Photos" }).click();
    await m.getByRole("region", { name: "First photo" }).getByLabel("Choose a picture").setInputFiles(await plate(m, "#c96f2e", "#f0c27b", 1400));
    await expect(m.getByRole("region", { name: "First photo" }).locator("img")).toBeVisible();
    await m.getByRole("region", { name: "Food" }).getByLabel("Add photos").setInputFiles([await plate(m, "#6b3a24", "#e8c9a0"), await plate(m, "#4c7a34", "#83a95c")]);
    await expect(m.getByRole("region", { name: "Food" }).locator("img")).toHaveCount(2);
    await look(m, "website-photos");
  });

  await test.step("The Owner decides what guests can do", async () => {
    await go(o, "Online ordering");
    await o.getByLabel("Guests can order and pay on their phone at the table").check();
    await o.getByLabel("A waiter accepts the first order of each table").check();
    await o.getByLabel("Guests can order takeaway on the website").check();
    await o.getByLabel("Someone here accepts each takeaway order first").check();
    await o.getByLabel("Guests can book a table").check();
    await o.getByRole("button", { name: "Save" }).click();
    await expect(o.getByText("Saved", { exact: true })).toBeVisible();
    await look(o, "guest-rules");
    await go(o, "Payment provider");
    await o.getByRole("region", { name: /Practice/ }).getByRole("button", { name: "Use it with test payments" }).click();
    await expect(o.getByText("Test payments", { exact: true })).toBeVisible();
    await look(o, "payment-provider");
  });

  const anna = await guest(browser);
  const a = anna.page;
  await test.step("A guest looks around and books a table", async () => {
    await expect(a.getByRole("heading", { name: "Neem & Clay" })).toBeVisible();
    await expect(a.getByText("Open now")).toBeVisible();
    await look(a, "site-phone-home");
    await a.getByRole("button", { name: "Pages" }).click();
    await expect(a.getByRole("link", { name: "Sign in" })).toBeVisible();
    await expect(a.getByRole("link", { name: "Staff login" })).toBeVisible();
    await a.screenshot({ path: "shots/site-phone-pages.png" });
    await a.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Book a table" }).click();
    await a.getByRole("button", { name: "One more, Guests" }).click();
    await a.getByRole("group", { name: "The next days" }).getByRole("button").nth(1).click();
    await a.getByRole("radio", { name: /8:00 pm/i }).check({ force: true });
    await a.getByLabel("Your name").fill("Anna Thomas");
    await a.getByLabel("Phone number").fill("12");
    await a.getByRole("button", { name: /^Book for 3 guests/ }).click();
    await expect(a.getByRole("alert")).toBeVisible();
    await look(a, "site-phone-book");
    await a.getByLabel("Phone number").fill("98765 43210");
    await a.getByLabel("Anything we should know").fill("High chair please");
    await a.getByRole("button", { name: /^Book for 3 guests/ }).click();
    await expect(a.getByRole("heading", { name: "Your table is booked" })).toBeVisible();
    await look(a, "site-phone-booking");

    await go(m, "Bookings");
    await m.getByLabel("Name, phone or table").fill("Anna");
    await m.getByRole("button", { name: /Anna Thomas/ }).click();
    await expect(dialog(m)).toContainText("High chair please");
    await look(m, "booking-dialog");
    await dialog(m).getByRole("button", { name: "Change" }).click();
    await dialog(m).getByLabel("Guests").fill("4");
    await look(m, "booking-form");
    await dialog(m).getByRole("button", { name: "Save" }).click();
    await expect(m.getByRole("button", { name: /Anna Thomas/ })).toContainText("4 guests");
    await look(m, "bookings");
    await m.getByLabel("Name, phone or table").fill("");
    await m.getByRole("button", { name: "Month", exact: true }).click();
    const month = m.getByRole("region", { name: "Bookings of the month" });
    await expect(month).toBeVisible();
    if (!(await month.getByRole("button", { name: /: 1 booking, 4 guests/ }).isVisible())) await month.getByRole("button", { name: "The month after" }).click(); // tomorrow may be the 1st
    await look(m, "bookings-month");
    await month.getByRole("button", { name: /: 1 booking, 4 guests/ }).click();
    await expect(m.getByRole("button", { name: /Anna Thomas/ })).toBeVisible();
    // The Owner sees that there is a booking, and never whose it is.
    await expect(o.getByRole("navigation", { name: "Main" })).not.toContainText("Bookings");
  });

  await test.step("The same guest orders takeaway and pays on the phone", async () => {
    await a.getByRole("button", { name: "Pages" }).click();
    await a.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Menu", exact: true }).click();
    await look(a, "site-phone-menu");
    await a.getByRole("button", { name: "Add Paneer tikka" }).click();
    await expect(dialog(a)).toContainText("Milk");
    await dialog(a).getByLabel("Full").check();
    await a.screenshot({ path: "shots/site-phone-dish.png" });
    await dialog(a).getByRole("button", { name: "Add, ₹460" }).click();
    await a.getByRole("button", { name: "Add Fresh lime soda" }).click();
    await a.getByRole("button", { name: /2 dishes, ₹550/ }).click();
    await a.getByRole("link", { name: "Go on with takeaway" }).click();
    await a.getByLabel("Your name").fill("Anna");
    await a.getByLabel("Phone number").fill("98765 43210");
    await look(a, "site-phone-takeaway");
    await a.getByRole("button", { name: "Order for ₹578" }).click();
    await expect(a.getByRole("heading", { name: "Waiting for the restaurant to accept" })).toBeVisible();

    await go(k, "Guest orders");
    await expect(k.getByRole("listitem").filter({ hasText: "Paneer tikka" }).first()).toContainText("Accept or decline");
    await look(k, "guest-orders");
    await k.getByRole("button", { name: "Accept" }).click();
    await expect(a.getByRole("heading", { name: "Pay now, then the kitchen starts" })).toBeVisible(LIVE);
    await look(a, "site-phone-pay");
    await a.getByRole("button", { name: "Pay by UPI" }).click();
    await expect(a.getByRole("heading", { name: "Practice payment" })).toBeVisible();
    await a.getByRole("button", { name: "The payment fails" }).click();
    await expect(a.getByText("The last payment did not go through")).toBeVisible();
    await expect(c.getByRole("button", { name: "Accept" })).toHaveCount(0);
    await a.getByRole("button", { name: "Pay by UPI" }).click();
    await expect(a.getByRole("heading", { name: "Practice payment" })).toBeVisible();
    await look(a, "site-phone-practice");
    await a.getByRole("button", { name: "The payment works" }).click();
    await expect(a.getByRole("heading", { name: "The kitchen has your order" })).toBeVisible();

    await go(c, "Kitchen");
    await c.getByRole("button", { name: "Start cooking" }).click();
    await expect(a.getByRole("heading", { name: "Your food is being cooked" })).toBeVisible(LIVE);
    await look(a, "site-phone-order");
    await c.getByRole("button", { name: "All ready" }).click();
    await expect(a.getByRole("heading", { name: "Ready. Come and collect it" })).toBeVisible(LIVE);
    await k.getByRole("button", { name: "Handed over" }).click();
    await expect(a.getByRole("heading", { name: "Collected. Enjoy your meal" })).toBeVisible(LIVE);
    await a.getByRole("radio", { name: "5 stars" }).check({ force: true });
    await a.getByLabel("Tell us more").fill("The best paneer in Pune");
    await a.getByRole("button", { name: "Send" }).click();
    await expect(a.getByText("You gave 5 of 5")).toBeVisible();
    await look(a, "site-phone-order-done");
    await go(k, "Online payments");
    await expect(k.getByRole("listitem").filter({ hasText: "₹578Paid" })).toBeVisible();
    await look(k, "online-payments");
  });

  await test.step("Friends order and pay at the table", async () => {
    await go(m, "QR codes");
    await look(m, "table-cards");
    const link = (await ask<{ tables: { name: string; link: string }[] }>(m, "GET", "table-cards")).tables.find((one) => one.name === "2")!.link;
    const ben = await guest(browser);
    const b = ben.page;
    // A browser that reads codes, with a picture in place of the camera. The first code is not one of a table.
    await b.addInitScript((link) => {
      const codes = ["https://example.com/menu", link];
      const reads = class { detect = async () => [{ rawValue: codes.length > 1 ? codes.shift() : codes[0] }]; };
      Object.assign(window, { BarcodeDetector: reads });
      const picture = document.createElement("canvas");
      setInterval(() => picture.getContext("2d")!.fillRect(0, 0, 9, 9), 50); // a camera never stands still
      Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: async () => picture.captureStream() } });
    }, link);
    await b.reload();
    await b.getByRole("link", { name: "Scan the code" }).click();
    await look(b, "site-phone-scan");
    await b.getByRole("button", { name: "Open the camera" }).click();
    await expect(b.getByText("Your waiter opens the table for you")).toBeVisible();
    await look(b, "site-phone-table-closed");
    await w.goto("/staff/tables");
    await w.getByRole("button", { name: /^2/ }).click();
    await w.getByRole("button", { name: "Seat guests and order" }).click();
    await w.goBack();
    await b.getByLabel("Your first name").fill("Ben", LIVE);
    await look(b, "site-phone-join");
    await b.getByRole("button", { name: "Join the table" }).click();
    await expect(b.getByRole("heading", { name: "Menu" })).toBeVisible();
    await b.getByRole("button", { name: "Add Butter chicken" }).click();
    await b.getByRole("button", { name: "Add Dal makhani" }).click();
    await b.getByRole("button", { name: /2 dishes/ }).click();
    await expect(dialog(b)).toContainText("₹672");
    await b.screenshot({ path: "shots/site-phone-basket.png" });
    await dialog(b).getByRole("button", { name: "Send 2 dishes to the kitchen" }).click();
    await expect(b.getByRole("heading", { name: "Your waiter checks your order first" })).toBeVisible();


    await w.goto("/staff/orders");
    await w.getByRole("link", { name: /^Table 2/ }).click();
    await expect(w.getByRole("heading", { name: "New from the guests" })).toBeVisible();
    await look(w, "phone-order-guests");
    await w.getByRole("button", { name: "Change the order" }).click();
    await w.getByRole("button", { name: "Guests’ phones" }).click();
    await expect(dialog(w)).toContainText("Ben");
    const code = await dialog(w).locator("strong").innerText();
    await w.screenshot({ path: "shots/phone-guests-phones.png" });
    await dialog(w).getByRole("button", { name: "Close" }).click();
    await w.getByRole("button", { name: "Accept" }).click();
    await expect(b.getByRole("heading", { name: "The kitchen has your order" })).toBeVisible(LIVE);

    // A friend types the code of the table; a wrong one is refused.
    const chitra = await guest(browser, new URL(link).pathname);
    const h = chitra.page;
    await h.getByLabel("Your first name").fill("Chitra");
    await h.getByLabel("Code of the table").fill("ZZZZZZ");
    await h.getByRole("button", { name: "Join the table" }).click();
    await expect(h.getByRole("alert")).toBeVisible();
    await look(h, "site-phone-join-code");
    await h.getByLabel("Code of the table").fill(code.toLowerCase());
    await h.getByRole("button", { name: "Join the table" }).click();
    await h.getByRole("button", { name: "Add Fresh lime soda" }).click();
    await h.getByRole("button", { name: /1 dish/ }).click();
    await dialog(h).getByRole("button", { name: "Send 1 dish to the kitchen" }).click();
    await expect(h.getByText("Joined: Ben, Chitra")).toBeVisible();
    await expect(b.getByText("Fresh lime soda")).toBeVisible(LIVE);

    await b.getByRole("button", { name: "Call the waiter" }).click();
    await expect(w.getByText("The guests ask for a waiter")).toBeVisible(LIVE);
    await look(w, "phone-order-called");
    await w.getByRole("button", { name: "I am on my way" }).click();
    await expect(w.getByText("The guests ask for a waiter")).toHaveCount(0);

    await b.getByRole("button", { name: "Ask for the bill" }).click();
    await expect(b.getByRole("button", { name: "The bill is coming" })).toBeVisible();
    await look(b, "site-phone-table-order");
    await go(k, "Billing");
    await k.getByRole("link", { name: /^Table 2 #/ }).click();
    await k.getByRole("button", { name: "Make the bill" }).click();
    await k.getByRole("button", { name: /^Issue/ }).click();
    await k.getByRole("button", { name: "Show it on a phone" }).click();
    await expect(dialog(k).getByAltText("Code to scan for this bill")).toBeVisible();
    await k.screenshot({ path: "shots/bill-on-phone.png" });
    await dialog(k).getByRole("button", { name: "Close" }).click();
    await b.getByRole("button", { name: "Pay by card" }).click(LIVE);
    await expect(k.getByText("The guest has a payment page open")).toBeVisible();
    await b.getByRole("button", { name: "The payment works" }).click();
    await expect(k.getByText("Paid", { exact: true }).first()).toBeVisible(LIVE);
    await look(k, "bill-paid-online");
    expect([...ben.problems, ...chitra.problems]).toEqual([]);
  });

  await test.step("An account, a complaint, and both themes on a computer", async () => {
    await a.goto("/account");
    await a.getByRole("button", { name: "New here" }).click();
    await a.getByLabel("Your name").fill("Anna Thomas");
    await a.getByLabel("Phone number").fill("98765 43210");
    await a.getByLabel("Email").fill("anna@example.com");
    await a.getByLabel("Password").fill("mango-boat-lantern");
    await a.getByRole("button", { name: "Make the account" }).click();
    await expect(a.getByRole("alert")).toBeVisible();
    await look(a, "site-phone-sign-up");
    await a.getByLabel("I agree to the").check();
    await a.getByRole("button", { name: "Make the account" }).click();
    await expect(a.getByRole("heading", { name: "Hello Anna Thomas" })).toBeVisible();
    await expect(a.getByRole("link", { name: /Collected/ })).toBeVisible();
    await look(a, "site-phone-account");
    await a.getByRole("link", { name: /Collected/ }).click();
    await a.getByRole("link", { name: "Something went wrong?" }).first().click();
    await a.getByLabel("What is it about?").selectOption("bill");
    await a.getByLabel("What happened?").fill("The PDF does not open on my old phone.");
    await look(a, "site-phone-issue");
    await a.getByRole("button", { name: "Send" }).click();
    await expect(a.getByText("Thank you for telling us")).toBeVisible();
    await go(m, "Feedback");
    await look(m, "feedback");
    await m.getByRole("button", { name: "Solved" }).last().click();
    await dialog(m).getByLabel("Answer").fill("We sent it by email instead.");
    await dialog(m).getByRole("button", { name: "Solved" }).click();
    await expect(m.getByText("No open complaints.")).toBeVisible();
    await m.getByRole("button", { name: "Ratings" }).click();
    await expect(m.getByText("The best paneer in Pune")).toBeVisible();
    await look(m, "ratings");

    const desk = await guest(browser, "/", "desktop");
    const d = desk.page;
    await look(d, "site-home");
    for (const path of ["menu", "book", "about", "contact", "terms", "account", "takeaway", "no-such-page"]) {
      await d.goto(`/${path}`);
      await look(d, `site-${path}`);
    }
    await d.goto("/");
    await d.getByRole("button", { name: "Light colours" }).click();
    for (const path of ["", "menu", "book"]) {
      await d.goto(`/${path}`);
      await look(d, `site-light-${path || "home"}`);
    }
    // The staff side keeps its own colours.
    await d.goto("/staff/");
    await expect(d.locator("html")).not.toHaveAttribute("data-theme", "light");
    expect(desk.problems).toEqual([]);
  });

  await test.step("The new staff screens on a phone", async () => {
    await m.setViewportSize({ width: 390, height: 844 });
    for (const path of ["today", "bookings", "guest-orders", "website", "feedback", "online-payments", "qr", "menu/dish/1"]) {
      await m.goto(`/staff/${path}`);
      await expect(m.getByRole("heading", { level: 1 })).toBeVisible();
      await look(m, `phone-manager-${path.replaceAll("/", "-")}`);
    }
  });

  expect([...manager.problems, ...owner.problems, ...waiter.problems, ...chef.problems, ...cashier.problems, ...anna.problems]).toEqual([]);
});
