import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { ask, look, mine, PASSWORD, signIn, visit } from "./people";

/** The menu of each role, line by line as in the reference. */
const MENU: Record<string, string[]> = {
  asha: [
    "Home",
    "Dashboard",
    "Tables",
    "Reservation calendar",
    "Allergen management",
    "Menu",
    "Recipes",
    "Team",
    "Accounting",
    "Reports",
    "Attendance",
    "Restaurant website",
    "Settings",
  ],
  vikram: [
    "Home",
    "Dashboard",
    "Point of Sale",
    "Dine-in Ordering",
    "Orders",
    "Tables",
    "Reservations",
    "Reservation calendar",
    "Allergen management",
    "Menu",
    "Kitchen Display",
    "Customers",
    "Inventory",
    "Recipes",
    "Team",
    "Accounting",
    "Reports",
    "Marketing",
    "Operations",
    "Attendance",
    "Restaurant website",
  ],
  meera: ["Home", "Point of Sale", "Dine-in Ordering", "Orders", "Tables", "Reservation calendar", "Menu", "Customers", "Accounting", "Attendance"],
  ravi: ["Home", "Point of Sale", "Dine-in Ordering", "Orders", "Tables", "Reservation calendar", "Menu", "Attendance"],
  farah: ["Home", "Reservation calendar", "Allergen management", "Kitchen Display", "Recipes", "Attendance"],
  kiran: ["Home", "Reservation calendar", "Kitchen Display", "Recipes", "Attendance"],
};
/** Pages that no line of the menu leads to. */
const MORE: Record<string, string[]> = {
  vikram: [
    "tables/live",
    "tables/cards",
    "tables/nfc",
    "customers/dues",
    "customers/ratings",
    "customers/complaints",
    "menu/photos",
    ...[
      "areas",
      "stock-take",
      "shopping-list",
      "journal",
      "stock-report",
      "recipes",
      "yield-analysis",
      "suppliers",
      "purchase-orders",
      "procurement",
      "purchase-returns",
      "transfers",
      "waste",
    ].map((path) => `inventory/${path}`),
  ].map((path) => `/staff/${path}`),
  asha: [
    "",
    "/customer-experience",
    "/staff",
    "/roles",
    "/devices",
    "/printing",
    "/customer-screen",
    "/buzzers",
    "/payment-gateways",
    "/tax",
    "/finance",
    "/security",
    "/advanced",
    "/audit-log",
    "/backup",
    "/integrations",
    "/api-keys",
    "/webhooks",
  ].map((path) => `/staff/settings${path}`),
};
type Named = { id: number; name: string };
/** The language of a page by its own name, as a guest looks for it. */
async function speak(page: Page, name: string) {
  const box = page
    .getByRole("combobox", { name: /Language$/ })
    .filter({ visible: true })
    .first();
  const menu = page.locator("header button[aria-expanded=false]"); // on a phone the choice is behind it
  await expect(box.or(menu).first()).toBeVisible();
  if (!(await box.isVisible())) await menu.click();
  await box.selectOption({ label: name });
}
const words = (code: string): Record<string, string> => JSON.parse(readFileSync(`src/site/words/${code}.json`, "utf8"));
const OTHERS = {
  hi: "हिन्दी",
  mr: "मराठी",
  bn: "বাংলা",
  te: "తెలుగు",
  ta: "தமிழ்",
  ur: "اردو",
  ar: "العربية",
  zh: "中文（简体）",
  id: "Bahasa Indonesia",
  ja: "日本語",
  ko: "한국어",
  vi: "Tiếng Việt",
  tr: "Türkçe",
  ru: "Русский",
  de: "Deutsch",
  fr: "Français",
  es: "Español",
  it: "Italiano",
  pt: "Português (Brasil)",
};

test("languages: guests read everything in theirs", async ({ browser, baseURL }) => {
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram");
  await expect(m.getByRole("heading", { level: 1, name: "Manager workspace" })).toBeVisible();
  await ask(m, "PUT", "opening/week", { opening_hours: Array(7).fill([["00:00", "23:59"]]) });
  await ask(m, "POST", "tables", { name: "4", seats: 4, section: "" });
  const menu = await ask<{ categories: Named[] }>(m, "POST", "menu/categories", { name: "Mains" });
  const dish = {
    category_id: menu.categories[0]!.id,
    name: "Paneer thali",
    price: 34000,
    food_type: "veg",
    description: "With dal, two rotis, rice and pickle.",
  };
  const thali = await ask<Named>(m, "POST", "menu/dishes", dish);
  const owner = await visit(browser);
  const o = owner.page;
  await signIn(o, "asha");
  await expect(o.getByRole("heading", { level: 1, name: "Owner workspace" })).toBeVisible();
  await ask(o, "PUT", "guest-rules", {
    ...(await ask<object>(o, "GET", "guest-rules")),
    online_bookings: true,
    online_takeaway: true,
    takeaway_waits: true,
    smallest_takeaway: 0,
  });

  const guest = await visit(browser, "phone", "/our-menu");
  const g = guest.page;
  const hi = words("hi");
  await test.step("Hindi, also what the server says", async () => {
    await speak(g, "हिन्दी");
    await expect(g.getByRole("heading", { level: 1, name: hi.Menu, exact: true })).toBeVisible();
    await look(g, "hindi-menu");
    await g.goto("/takeaway"); // a new page keeps the language
    await expect(g.locator("html")).toHaveAttribute("lang", "hi");
    await g.getByRole("button", { name: hi["Add {dish}"]!.replace("{dish}", "Paneer thali") }).click();
    await look(g, "hindi-takeaway");
    await g.getByRole("button", { name: hi["Review order"] }).click();
    await g.getByLabel(hi.Name!, { exact: true }).fill("Nila Bose");
    await g.getByLabel(hi["Phone number"]!, { exact: true }).fill("12");
    await expect(g.getByText(hi["Please enter a valid phone number."]!)).toBeVisible();
    const order = g.getByRole("button", { name: hi["Place order"], exact: true });
    await expect(order).toBeDisabled();
    await g.getByLabel(hi["Phone number"]!, { exact: true }).fill("98765 43210");
    await ask(m, "PUT", `menu/dishes/${thali.id}`, { ...dish, price: 36000 });
    await order.click();
    await expect(g.getByText(hi["A price changed. The total is now {amount}. Check it and order again."]!.replace("{amount}", "₹378"))).toBeVisible(); // 360 and 5% GST
    await expect(g.getByRole("definition").filter({ hasText: "₹378" })).toBeVisible(); // the page knows the new price at once
    await look(g, "hindi-price-changed");
    await order.click();
    await expect(g.getByText(hi["Waiting for the restaurant to confirm"]!)).toBeVisible();
    await look(g, "hindi-order");
  });

  await test.step("Every language fits on a phone, on every page, and Arabic and Urdu run from right to left", async () => {
    for (const [code, name] of Object.entries(OTHERS)) {
      await g.goto("/our-menu");
      await speak(g, name);
      await expect(g.getByRole("heading", { level: 1, name: words(code).Menu, exact: true })).toBeVisible();
      await expect(g.locator("html")).toHaveAttribute("dir", ["ar", "ur"].includes(code) ? "rtl" : "ltr");
      await expect(g.getByText("₹360").first()).toBeVisible();
      for (const path of ["/", "/book", "/takeaway", "/order-online", "/account/login", "/contact", "/terms"]) {
        await g.goto(path);
        await expect(g.getByText(words(code)["Loading…"]!)).toHaveCount(0);
        await look(g, `words-${code}${path.replace("/", "-")}`);
      }
    }
    await g.goto("/our-menu");
    await speak(g, "العربية");
    await expect(g.getByText("₹360")).toBeVisible();
    await look(g, "arabic-menu");
    const desk = await visit(browser, "desktop", "/");
    await speak(desk.page, "العربية");
    await expect(desk.page.locator("html")).toHaveAttribute("dir", "rtl");
    await look(desk.page, "arabic-home");
    expect(desk.problems).toEqual([]);
    await desk.page.context().close();
  });

  await test.step("A phone that speaks Tamil starts in Tamil, and one that speaks something else in English", async () => {
    for (const [locale, title] of [
      ["ta-IN", words("ta").Menu!],
      ["sv-SE", "Menu"],
    ] as const) {
      const context = await browser.newContext({ baseURL, locale });
      const page = await context.newPage();
      await page.goto("/our-menu");
      await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
      await context.close();
    }
  });

  await test.step("The kiosk forgets the language of each guest", async () => {
    await o.goto("/staff/settings/customer-experience");
    await o.getByRole("button", { name: "Enable kiosk" }).click();
    await o.getByRole("switch", { name: "Offer “Eat here”" }).click();
    await expect(o.getByRole("switch", { name: "Offer “Eat here”" })).not.toBeChecked();
    const address = await o.getByLabel("Kiosk address (open this on the kiosk)").inputValue();
    const stand = await visit(browser, "tablet", address);
    const k = stand.page,
      te = words("te");
    await expect(k.getByRole("button", { name: "Touch the screen to start" })).toBeVisible();
    await k.getByRole("button", { name: "Touch the screen to start" }).click();
    await k.getByRole("button", { name: /Language/ }).click();
    await look(k, "kiosk-languages");
    await k.getByRole("button", { name: "తెలుగు", exact: true }).click();
    await k.getByRole("button", { name: te["Add {dish}"]!.replace("{dish}", "Paneer thali") }).click();
    await look(k, "kiosk-telugu-menu");
    await k.getByRole("banner").getByRole("button", { name: te.Cancel, exact: true }).click();
    await k.getByRole("dialog").getByRole("button", { name: te.Cancel, exact: true }).click();
    await expect(k.getByRole("button", { name: "Touch the screen to start" })).toBeVisible();
    expect(stand.problems).toEqual([]);
  });
  expect(guest.problems).toEqual([]);
});

test("languages: each of the staff reads the screens in their own", async ({ browser }) => {
  test.setTimeout(360_000);
  const file: Record<"screens" | "server", Record<string, string>> = JSON.parse(readFileSync("src/words/hi.json", "utf8"));
  const all: Record<string, string> = { ...words("hi"), ...file.screens, ...file.server };
  const hi = (text: string) => all[text] ?? `no words for ${text}`;
  const language = (page: Page) => page.getByRole("combobox", { name: /Language$/ });
  const enter = async (page: Page, username: string) => {
    await page.getByLabel(hi("Email or phone number")).fill(username);
    await page.getByLabel(hi("Password"), { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: hi("Sign in"), exact: true }).click();
  };

  const waiter = await visit(browser, "phone");
  const w = waiter.page;
  await test.step("A device is set to Hindi before anybody signs in, and what the server says is Hindi too", async () => {
    await language(w).selectOption("hi");
    await expect(w.getByRole("button", { name: hi("Sign in"), exact: true })).toBeVisible();
    await expect(w.locator("html")).toHaveAttribute("lang", "hi");
    await enter(w, "nobody.here");
    await expect(w.getByText(hi("That username and password do not match."))).toBeVisible();
    await look(w, "staff-hindi-sign-in");
    await enter(w, "ravi");
    await expect(w.getByRole("heading", { level: 1, name: hi("Waiter workspace"), exact: true })).toBeVisible();
    await w.reload();
    await expect(w.getByRole("heading", { level: 1, name: hi("Waiter workspace"), exact: true })).toBeVisible();
  });

  await test.step("A person who chose Hindi gets it on every device, and whoever chose English gets English", async () => {
    const meera = await visit(browser);
    const c = meera.page;
    await signIn(c, "meera");
    await expect(c.getByRole("heading", { level: 1, name: "Cashier workspace" })).toBeVisible();
    await language(c).selectOption("hi");
    await expect(c.getByRole("heading", { level: 1, name: hi("Cashier workspace") })).toBeVisible();
    await look(c, "staff-hindi-cashier");
    const elsewhere = await visit(browser);
    const e = elsewhere.page;
    await signIn(e, "meera");
    await expect(e.locator("html")).toHaveAttribute("lang", "hi");
    await mine(e, "Meera Iyer", hi("Sign out"));
    await expect(e.getByRole("button", { name: hi("Sign in"), exact: true })).toBeVisible();
    await language(e).selectOption("en");
    await expect(e.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    await language(c).selectOption("en");
    await expect(c.getByRole("heading", { level: 1, name: "Cashier workspace" })).toBeVisible();
    await mine(c, "Meera Iyer", "Sign out");
    await expect(c.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    await language(c).selectOption("hi");
    await enter(c, "meera");
    await expect(c.locator("html")).toHaveAttribute("lang", "en-IN");
    expect([...meera.problems, ...elsewhere.problems]).toEqual([]);
  });

  await test.step("Every screen of every role is in Hindi and fits, on a phone and on a desk", async () => {
    const asha = await visit(browser);
    await signIn(asha.page, "asha");
    await expect(asha.page.getByRole("heading", { level: 1, name: "Owner workspace" })).toBeVisible();
    await ask(asha.page, "POST", "team", {
      full_name: "Kiran Das",
      username: "kiran",
      role: "kitchen",
      password: PASSWORD,
      phone: "",
      email: "",
      language: "",
    });
    await asha.page.context().close();
    for (const [username, size] of [
      ["ravi", "phone"],
      ["kiran", "tablet"],
      ["farah", "tablet"],
      ["meera", "phone"],
      ["vikram", "phone"],
      ["asha", "desktop"],
    ] as const) {
      const visitor = await visit(browser, size);
      const page = visitor.page;
      await signIn(page, username);
      await expect(page.locator("h1").first()).toBeVisible();
      const wide = page.viewportSize()!;
      await page.setViewportSize({ width: 1280, height: 800 }); // the whole menu stands at the side
      await expect(page.locator("aside nav a").first()).toBeVisible();
      const paths = await page.locator("aside nav a").evaluateAll((links) => [...new Set(links.map((link) => link.getAttribute("href")!))]);
      const names = page
        .locator("aside nav a")
        .evaluateAll((links) => links.map((link) => (link as HTMLElement).title || [...link.childNodes].find((part) => part.nodeType === 3)?.textContent));
      expect([MENU[username], MENU[username]!.map(hi)]).toContainEqual(await names); // who signed in on the Hindi device before still has it
      await page.setViewportSize(wide);
      paths.push("/staff/offline", "/staff/me", ...(MORE[username] ?? []));
      if (username === "meera") await ask(page, "PUT", "me", { full_name: "Meera Iyer", language: "hi" }); // she had chosen English
      await page.evaluate(() => sessionStorage.setItem("staff-language", "hi"));
      for (const path of paths) {
        await page.goto(path);
        await expect(page.locator("h1").first()).toHaveText(/[\u0900-\u097f]/);
        await look(page, `staff-hindi-${username}-${size}${path.replace("/staff", "").replaceAll("/", "-")}`);
      }
      expect(visitor.problems).toEqual([]);
      await page.context().close();
    }
  });
  expect(waiter.problems).toEqual([]);
});
