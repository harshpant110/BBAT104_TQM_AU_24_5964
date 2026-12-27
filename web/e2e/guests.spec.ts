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
  await expect(m.getByRole("heading", { level: 1, name: "Manager workspace" })).toBeVisible();

  await test.step("A menu with everything a guest asks about", async () => {
    const menu: Record<string, [string, number, string, string, string, string, object?][]> = {
      Starters: [
        [
          "Paneer tikka",
          280,
          "veg",
          "Cottage cheese from the clay oven, with mint chutney",
          "#d9742b",
          "#f3d9b1",
          {
            spice: 2,
            option_groups: [
              {
                name: "Portion",
                pick_min: 1,
                pick_max: 1,
                options: [
                  { name: "Half", price: 0 },
                  { name: "Full", price: 18000 },
                ],
              },
            ],
          },
        ],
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
      for (const [dish, price, food_type, description, , , more] of dishes)
        await ask(m, "POST", "menu/dishes", { category_id, name: dish, price: price * 100, food_type, description, ...more });
    }
    for (const [name, seats] of [
      ["1", 4],
      ["2", 4],
      ["3", 2],
    ])
      await ask(m, "POST", "tables", { name, seats, section: "Hall" });
    const { waiters } = await ask<{ waiters: { id: number; name: string }[] }>(m, "GET", "waiters");
    await ask(m, "POST", "tables/assign", { table_ids: [1, 2, 3], waiter_id: waiters.find((one) => one.name === "Ravi Kumar")!.id });

    await go(m, "Allergen management");
    await m.getByRole("button", { name: "Load common allergen list (template)" }).click();
    await m.getByLabel("Allergen code").last().press("Tab");
    await m.getByRole("button", { name: "Remove allergen" }).last().click();
    await m.getByRole("button", { name: "Add allergen" }).click();
    await m.getByLabel("Allergen code").last().fill("kiwi");
    await m.getByLabel("Display name").last().fill("Kiwi");
    await m.getByLabel("List source or local requirements").fill("Food labelling rules of FSSAI");
    await look(m, "allergens-list");
    await m.getByRole("button", { name: "Save settings" }).click();
    await go(c, "Allergen management");
    await c.getByRole("button", { name: /^Paneer tikka/ }).click();
    await c.getByLabel("Whole-product and source coverage").fill("The whole dish, with its chutney");
    await c.getByLabel("Source reference").fill("Label of lot 44");
    await c.getByRole("combobox", { name: "Milk" }).selectOption("Contains");
    await c.getByRole("combobox", { name: "Mustard" }).selectOption("May contain");
    await c.getByRole("combobox", { name: /gluten/i }).selectOption("Declared absent");
    await look(c, "allergens-form");
    await c.getByRole("button", { name: "Save declaration revision" }).click();
    await expect(c.getByRole("button", { name: /^Paneer tikka/ })).toContainText("Pending review");
    await expect(c.getByRole("button", { name: "Record review of this version" })).toHaveCount(0); // only a Manager reviews
    await m.getByRole("button", { name: /^Paneer tikka/ }).click();
    await m.getByLabel(/^I inspected the recorded declaration/).check();
    await look(m, "allergens-confirm");
    await m.getByRole("button", { name: "Record review of this version" }).click();
    await expect(m.getByText("Review recorded as REVIEWED — VERIFICATION REQUIRED.")).toBeVisible();
    await c.reload();
    await expect(c.getByRole("button", { name: /^Paneer tikka/ })).toContainText("Contains: Milk");
    await look(c, "allergens");
  });

  await test.step("The Manager writes the website", async () => {
    const part = (name: string) => m.getByRole("region", { name });
    await go(m, "Restaurant website");
    await expect(part("Restaurant identity")).toContainText("Only the Owner can change these details.");
    await part("Story and notes").getByLabel("Tagline").fill("Slow food from a clay oven, by the lake.");
    await part("Story and notes")
      .getByLabel("Our story (About us)")
      .fill("Asha Rao opened Neem & Clay in 2019 with one oven and four tables.\n\nThe oven is still the first thing we light every morning.");
    await part("Story and notes").getByLabel("Takeaway note").fill("Collect at the side door.");
    await part("Story and notes").getByRole("button", { name: "Save story and notes" }).click();
    await expect(m.getByText("Saved", { exact: true })).toBeVisible();
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    await part("Temporary closures").getByLabel("First day").fill(day(20));
    await part("Temporary closures").getByLabel("Last day").fill(day(18));
    await part("Temporary closures").getByLabel("Note for guests").fill("New kitchen floor.");
    await part("Temporary closures").getByRole("button", { name: "Add closure" }).click();
    await expect(m.getByText("The last day must be on or after the first day.")).toBeVisible();
    await part("Temporary closures").getByLabel("Last day").fill(day(22));
    await part("Temporary closures").getByRole("button", { name: "Add closure" }).click();
    await expect(part("Temporary closures").getByRole("listitem")).toContainText("New kitchen floor.");
    for (const [food, second] of [
      ["#6b3a24", "#e8c9a0"],
      ["#4c7a34", "#83a95c"],
    ] as const) {
      const n = await part("Food photographs").locator("img").count();
      await part("Food photographs")
        .getByLabel("Add photo")
        .setInputFiles(await plate(m, food, second));
      await expect(part("Food photographs").locator("img")).toHaveCount(n + 1);
    }
    await look(m, "website-editor");
  });

  await test.step("The Owner decides what guests can do", async () => {
    await go(o, "Restaurant website");
    await o.getByLabel("Upload hero photo").setInputFiles(await plate(o, "#c96f2e", "#f0c27b", 1400));
    await expect(o.getByText("Saved", { exact: true }).first()).toBeVisible();
    await o.getByLabel(/^Directions/).fill("Opposite the boat club. Parking behind the building.");
    await o.getByRole("button", { name: "Save identity" }).click();
    await go(o, "Settings");
    await o.getByRole("link", { name: "Customer experience" }).click();
    for (const name of ["Takeaway orders from the website", "Table booking on the website", "Waiter confirms table QR orders"]) {
      await o.getByRole("switch", { name }).click();
      await expect(o.getByRole("switch", { name })).toBeChecked();
    }
    await expect(o.getByRole("switch", { name: "Auto-confirm online orders" })).not.toBeChecked();
    await o.getByRole("switch", { name: "Auto-confirm table bookings" }).click();
    await expect(o.getByRole("switch", { name: "Auto-confirm table bookings" })).not.toBeChecked();
    await look(o, "guest-rules");
    await o.getByRole("link", { name: "Finance" }).click();
    await o.getByRole("switch", { name: "Accept online payments" }).first().click();
    await expect(o.getByText("On in Test mode: no real money moves")).toBeVisible();
    await look(o, "payment-gateways");
  });

  const anna = await guest(browser);
  const a = anna.page;
  await test.step("A guest looks around and books a table", async () => {
    await expect(a.getByRole("heading", { name: "Neem & Clay" }).first()).toBeVisible();
    await expect(a.getByText("Slow food from a clay oven, by the lake.").first()).toBeVisible();
    await look(a, "site-phone-home");
    await a.getByRole("button", { name: "Open menu" }).click();
    await a.screenshot({ path: "shots/site-phone-pages.png" });
    await a.goto("/book");
    await a.getByLabel("Date", { exact: true }).fill(new Date(Date.now() + 2 * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));
    await a.getByLabel(/^Guests/).selectOption("3");
    await a.getByText("20:00", { exact: true }).click();
    await a.getByLabel("Name", { exact: true }).fill("Anna Thomas");
    await a.getByLabel("Phone number").fill("12");
    await expect(a.getByText("Please enter a valid phone number.")).toBeVisible();
    await expect(a.getByRole("button", { name: "Book this table" })).toBeDisabled();
    await look(a, "site-phone-book");
    await a.getByLabel("Phone number").fill("98765 43210");
    await a.getByLabel("Special requests (optional)").fill("High chair please");
    await a.getByRole("button", { name: "Book this table" }).click();
    await expect(a.getByRole("heading", { name: "Booking request received" })).toBeVisible(); // bookings wait for the staff
    await look(a, "site-phone-booking");
    await a.getByRole("link", { name: "View or cancel this booking" }).click();
    await expect(a.getByText("Waiting for confirmation")).toBeVisible();
  });

  await test.step("The Manager accepts it, and the Owner sees no contact details", async () => {
    await go(m, "Reservations");
    await m.getByRole("button", { name: "Accept reservation for Anna Thomas" }).click();
    await m
      .getByRole("button", { name: /^Anna Thomas/ })
      .first()
      .click();
    await expect(dialog(m)).toContainText("High chair please");
    await dialog(m).getByRole("button", { name: "Change booking" }).click();
    await dialog(m).getByLabel("Guests").fill("4");
    await look(m, "booking-form");
    await dialog(m).getByRole("button", { name: "Save changes" }).click();
    await expect(m.getByText("Booking changed")).toBeVisible();
    await look(m, "bookings");
    await a.reload();
    await expect(a.getByText("Confirmed")).toBeVisible();
    await expect(a.getByText("4 guests")).toBeVisible();
    const inIndia = (days: number, wish: Intl.DateTimeFormatOptions) =>
      new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-GB", { ...wish, timeZone: "Asia/Kolkata" });
    for (const page of [m, o]) {
      await go(page, "Reservation calendar", "Reservation Calendar");
      if (inIndia(2, { month: "short" }) !== inIndia(0, { month: "short" })) await page.getByRole("button", { name: "Next month" }).click();
      await page.getByRole("button", { name: `${inIndia(2, { day: "numeric", month: "short", year: "numeric" })}: 1 reservations` }).click();
    }
    await expect(m.getByText("Anna Thomas").first()).toBeVisible();
    await expect(o.getByText("1 reservations · 4 active guests")).toBeVisible();
    await expect(o.getByText(/^Read-only operational schedule/)).toBeVisible();
    await expect(o.getByText(/98765/)).toHaveCount(0);
    await look(m, "bookings-month");
    await look(o, "bookings-month-owner");
  });

  await test.step("The same guest signs up, orders takeaway and pays on the phone", async () => {
    await a.goto("/our-menu");
    await look(a, "site-phone-menu");
    await a.getByRole("button", { name: "Open menu" }).click();
    await a.locator("#site-menu").getByRole("link", { name: "Order online" }).click();
    await a.getByRole("radio", { name: /^Takeaway/ }).click({ force: true });
    await a.getByRole("link", { name: "Create an account" }).click();
    await a.getByLabel("Full name").fill("Anna Thomas");
    await a.getByLabel("Mobile number").fill("98765 43210");
    await a.getByLabel("Email address").fill("anna@example.com");
    await a.getByLabel("Password", { exact: true }).fill("mango-boat-lantern");
    await a.getByRole("checkbox").last().check();
    await look(a, "site-phone-sign-up");
    await a.getByRole("button", { name: "Create account" }).click();
    await expect(a).not.toHaveURL(/register/);
    await a.goto("/takeaway");
    await a.getByRole("button", { name: "Add Paneer tikka" }).click();
    await expect(dialog(a)).toContainText("Milk");
    await dialog(a).getByRole("radio", { name: /Full/ }).click();
    await a.screenshot({ path: "shots/site-phone-dish.png" });
    await dialog(a)
      .getByRole("button", { name: /^Add to order/ })
      .click();
    await a.getByRole("button", { name: "Add Fresh lime soda" }).click();
    await a.getByRole("button", { name: /Review order/ }).click();
    await expect(a.getByLabel("Name", { exact: true })).toHaveValue("Anna Thomas");
    await expect(a.getByText("₹578.00")).toBeVisible(); // 460 + 90 and 5% GST, rounded
    await look(a, "site-phone-takeaway");
    await a.getByRole("button", { name: "Pay by UPI" }).click();
    await expect(a.getByRole("status").filter({ hasText: "Waiting for the restaurant to confirm" })).toBeVisible();

    await go(c, "Kitchen Display");
    await expect(c.getByRole("heading", { name: /^Incoming - needs a decision/ })).toBeVisible();
    await look(c, "kitchen-incoming");
    await c.getByRole("button", { name: /^Accept order/ }).click();
    await expect(c.getByRole("article")).toHaveCount(0); // it is not paid yet
    await expect(a.getByText("Pay ₹578.00 to send your order to the kitchen")).toBeVisible(LIVE);
    await look(a, "site-phone-pay");
    await a.getByRole("button", { name: "Pay by UPI" }).click();
    await a.getByRole("button", { name: "The payment fails" }).click();
    await expect(a.getByText("The payment did not go through. You have not been charged.")).toBeVisible();
    await expect(c.getByRole("article")).toHaveCount(0);
    await a.getByRole("button", { name: "Pay by UPI" }).click();
    await expect(a.getByRole("heading", { name: "Practice payment" })).toBeVisible();
    await look(a, "site-phone-practice");
    await a.getByRole("button", { name: "The payment works" }).click();
    const stage = a.locator("h1");
    await expect(stage).toHaveText("Confirmed and waiting for the kitchen");
    const ticket = c.getByRole("article").first();
    await ticket.getByRole("button", { name: "Accept", exact: true }).click(LIVE);
    await ticket.getByRole("button", { name: "Start preparing" }).click();
    await expect(stage).toHaveText("Being prepared", LIVE);
    await look(a, "site-phone-order");
    await ticket.getByRole("button", { name: "Mark ready" }).click();
    await expect(stage).toHaveText("Ready for pickup", LIVE);
    await ticket.getByRole("button", { name: "Mark served" }).click();
    await expect(stage).toHaveText("Collected. Enjoy your meal!", LIVE);
    await a.getByRole("radio", { name: "5 stars" }).click();
    await a.getByLabel("Comment (optional)").fill("The best paneer in Pune");
    await a.getByRole("button", { name: "Send rating" }).click();
    await expect(a.getByText("Thank you for your feedback.")).toBeVisible();
    await look(a, "site-phone-order-done");
  });

  await test.step("Friends order and pay at the table", async () => {
    await go(m, "Tables");
    await m.goto("/staff/tables/cards");
    await look(m, "table-cards");
    const link = (await ask<{ tables: { name: string; link: string }[] }>(m, "GET", "table-cards")).tables.find((one) => one.name === "2")!.link;
    const ben = await guest(browser, new URL(link).pathname);
    const b = ben.page;
    await b.getByLabel("What's your name?").fill("Ben");
    await look(b, "site-phone-table-name");
    await b.getByRole("button", { name: "Continue to menu" }).click();
    await b.getByRole("button", { name: "Start ordering" }).click();
    await expect(b.getByRole("alert")).toBeVisible(); // nobody opened the table yet
    await look(b, "site-phone-table-closed");
    await w.goto("/staff/tables");
    await w.getByRole("button", { name: "Open table" }).nth(1).click();
    await look(w, "phone-table-open");
    const code = /[A-Z0-9]{6}/.exec(
      await dialog(w)
        .getByText(/^Fallback if a phone cannot scan/)
        .innerText(),
    )![0];
    await w.getByRole("button", { name: "Done" }).click();
    await b.getByRole("button", { name: "Start ordering" }).click();
    await b.getByRole("button", { name: "Add Butter chicken" }).click();
    await b.getByRole("button", { name: "Add Dal makhani" }).click();
    await b.getByText("Pay at the register").click();
    await b.getByText("Bill details").click();
    await look(b, "site-phone-basket");
    await b.getByRole("button", { name: "Place order — 2 items · ₹672.00" }).click();
    await expect(b.getByRole("heading", { name: "Thank you, Ben!" })).toBeVisible();
    await b.getByRole("button", { name: "Order more" }).click();
    await expect(b.getByText(/waiting for the restaurant to confirm/)).toBeVisible();

    await go(w, "Orders", "Billing");
    await w.getByRole("button", { name: "Review" }).click();
    await expect(dialog(w)).toContainText("Awaiting acceptance");
    await expect(dialog(w)).toContainText("Ben");
    await look(w, "phone-order-guests");
    await dialog(w).getByRole("button", { name: "Accept order" }).click();
    await expect(b.getByText(/The kitchen has your order\./)).toBeVisible(LIVE);
    await w.keyboard.press("Escape");

    // A friend types the code of the table; a wrong one is refused.
    const chitra = await guest(browser, new URL(link).pathname);
    const h = chitra.page;
    await h.getByLabel("What's your name?").fill("Chitra");
    await h.getByRole("button", { name: "Continue to menu" }).click();
    await h.getByRole("button", { name: "Start ordering" }).click();
    await expect(h.getByRole("alert")).toBeVisible(); // only the first phone gets in without the code
    await h.getByRole("textbox", { name: "Table code" }).fill("ZZZZZZ");
    await h.getByRole("button", { name: "Join table" }).click();
    await expect(h.getByRole("alert")).toBeVisible();
    await look(h, "site-phone-join-code");
    await h.getByRole("textbox", { name: "Table code" }).fill(code.toLowerCase());
    await h.getByRole("button", { name: "Join table" }).click();
    await h.getByRole("button", { name: "Add Fresh lime soda" }).click();
    await h.getByRole("button", { name: /^Place order — 1 item/ }).click();
    await expect(h.getByRole("heading", { name: "Thank you, Chitra!" })).toBeVisible();
    await expect(b.getByText("1 × Fresh lime soda")).toBeVisible(LIVE);

    await b.getByRole("button", { name: "Call waiter" }).click();
    await go(w, "Home", "Waiter workspace");
    const calls = w.getByRole("region", { name: "Guest calls" });
    await expect(calls).toContainText("Table 2");
    await look(w, "phone-guest-calls");
    await calls.getByRole("button", { name: "Done" }).click();
    await expect(calls).toContainText("No guest is calling.");
    await expect(b.getByRole("button", { name: "Call waiter" })).toBeVisible(LIVE);
    await b.getByRole("button", { name: "Request bill" }).click();
    await expect(b.getByRole("button", { name: "Bill requested" })).toBeVisible();
    await look(b, "site-phone-table-order");

    await go(k, "Orders", "Billing");
    await k.getByRole("tab", { name: /^Unpaid Bills/ }).click();
    await k.getByRole("button", { name: "Take and settle" }).click();
    const sheet = k.getByRole("dialog", { name: /^Record a payment/ });
    await sheet
      .getByRole("region", { name: /^Pay online with/ })
      .getByRole("button", { name: "Card", exact: true })
      .click();
    await expect(sheet.getByAltText("QR code of the payment page")).toBeVisible();
    await k.screenshot({ path: "shots/bill-online.png" });
    await b.goto((await sheet.getByRole("link", { name: "Open", exact: true }).getAttribute("href"))!);
    await b.getByRole("button", { name: "The payment works" }).click();
    await expect(sheet.getByText(/was already paid$/)).toBeVisible(LIVE);
    await k.screenshot({ path: "shots/bill-paid-online.png" });
    await b.goto(new URL(link).pathname);
    await expect(b.getByText(/^Paid\./)).toBeVisible();
    expect([...ben.problems, ...chitra.problems]).toEqual([]);
  });

  await test.step("A guest with an account scans the code and pays before the kitchen starts", async () => {
    await w.goto("/staff/tables");
    await w.getByRole("button", { name: "Open table" }).last().click();
    await dialog(w).getByRole("button", { name: "Done" }).click();
    const link = (await ask<{ tables: { name: string; link: string }[] }>(m, "GET", "table-cards")).tables.find((one) => one.name === "3")!.link;
    // A browser that reads codes, with a picture in place of the camera. The first code is not one of a table.
    await a.addInitScript((link) => {
      const codes = ["https://example.com/menu", link];
      const reads = class {
        detect = async () => [{ rawValue: codes.length > 1 ? codes.shift() : codes[0] }];
      };
      Object.assign(window, { BarcodeDetector: reads });
      const picture = document.createElement("canvas");
      setInterval(() => picture.getContext("2d")!.fillRect(0, 0, 9, 9), 50); // a camera never stands still
      Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: async () => picture.captureStream() } });
    }, link);
    await a.goto("/order-online?type=dine-in");
    await look(a, "site-phone-order-online");
    await a.getByRole("button", { name: "Scan table code" }).click();
    await a.getByRole("button", { name: "Start ordering" }).click();
    await a.getByRole("button", { name: "Add Jackfruit curry" }).click();
    await a.getByText("Pay by UPI").click();
    await a.getByRole("button", { name: /^Place order — 1 item/ }).click();
    await a.getByRole("button", { name: "Order more" }).click();
    await expect(a.getByText(/waiting for the restaurant to confirm/)).toBeVisible();
    await go(w, "Orders", "Billing");
    await w.getByRole("button", { name: "Review" }).click();
    await dialog(w).getByRole("button", { name: "Accept order" }).click();
    await expect(a.getByText(/^Waiting for your payment\./)).toBeVisible(LIVE);
    await a.getByRole("button", { name: "Pay by UPI" }).click();
    await a.getByRole("button", { name: "The payment works" }).click();
    await expect(a.getByText(/^Paid\./)).toBeVisible();
    await expect(a.getByText("1 × Jackfruit curry")).toBeVisible();
    await w.keyboard.press("Escape");
  });

  await test.step("A complaint is answered, and both themes on a computer", async () => {
    await a.goto("/issue?order=1");
    await a.getByLabel("What is it about?").selectOption("bill");
    await a.getByLabel("What happened?").fill("The PDF does not open on my old phone.");
    await look(a, "site-phone-issue");
    await a.getByRole("button", { name: "Send" }).click();
    await expect(a.getByText(/^Thank you for telling us/)).toBeVisible();
    await m.goto("/staff/customers/ratings");
    await expect(m.getByText("The best paneer in Pune")).toBeVisible();
    await look(m, "ratings");
    await m.getByRole("link", { name: "1 open complaint" }).click();
    await m.getByRole("listitem").filter({ hasText: "The PDF does not open" }).getByRole("button", { name: "Solved" }).click();
    await dialog(m).getByLabel("Answer").fill("We sent it by email instead.");
    await look(m, "complaints");
    await dialog(m).getByRole("button", { name: "Solved" }).click();
    await expect(m.getByText("No open complaints.")).toBeVisible();
    await a.reload();
    await expect(a.getByText("Our answer: We sent it by email instead.")).toBeVisible();

    const desk = await guest(browser, "/", "desktop");
    const d = desk.page;
    await look(d, "site-home");
    for (const path of ["our-menu", "book", "about", "contact", "terms", "account/login", "order-online", "takeaway", "no-such-page"]) {
      await d.goto(`/${path}`);
      await look(d, `site-${path.replace("/", "-")}`);
    }
    await d.goto("/");
    await d.getByRole("button", { name: "Dark theme" }).click();
    for (const path of ["", "our-menu", "book"]) {
      await d.goto(`/${path}`);
      await expect(d.getByRole("button", { name: "Dark theme" })).toHaveAttribute("aria-pressed", "false");
      await look(d, `site-light-${path || "home"}`);
    }
    expect(desk.problems).toEqual([]);
  });

  await test.step("The staff screens for guests on a phone", async () => {
    await m.setViewportSize({ width: 390, height: 844 });
    for (const path of [
      "workspace",
      "reservations",
      "reservations/calendar",
      "orders",
      "tables/live",
      "tables/cards",
      "website",
      "customers/ratings",
      "allergens",
    ]) {
      await m.goto(`/staff/${path}`);
      await expect(m.getByRole("heading", { level: 1 })).toBeVisible();
      await look(m, `phone-manager-${path.replaceAll("/", "-")}`);
    }
  });

  expect([...manager.problems, ...owner.problems, ...waiter.problems, ...chef.problems, ...cashier.problems, ...anna.problems]).toEqual([]);
});
