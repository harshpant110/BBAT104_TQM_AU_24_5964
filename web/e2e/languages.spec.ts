import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { ask, go, look, PASSWORD, signIn, visit } from "./people";

type Named = { id: number; name: string };
/** The language of a page by its own name, as a guest looks for it. */
const speak = (page: Page, name: string) => page.getByRole("combobox", { name: /Language$/ }).selectOption({ label: name });
const words = (code: string): Record<string, string> => JSON.parse(readFileSync(`src/site/words/${code}.json`, "utf8"));
const OTHERS = { hi: "हिन्दी", mr: "मराठी", bn: "বাংলা", te: "తెలుగు", ta: "தமிழ்", ur: "اردو", ar: "العربية", zh: "中文", id: "Bahasa Indonesia", ja: "日本語", ko: "한국어", vi: "Tiếng Việt", tr: "Türkçe", ru: "Русский", de: "Deutsch", fr: "Français", es: "Español", it: "Italiano", pt: "Português" };

test("languages: guests read everything in theirs", async ({ browser, baseURL }) => {
  test.setTimeout(150_000);
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram");
  await expect(m.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  await ask(m, "PUT", "opening/week", { opening_hours: Array(7).fill([["00:00", "23:59"]]) });
  await ask(m, "POST", "tables", { name: "4", seats: 4, section: "" });
  const menu = await ask<{ categories: Named[] }>(m, "POST", "menu/categories", { name: "Mains" });
  const dish = { category_id: menu.categories[0]!.id, name: "Paneer thali", price: 34000, food_type: "veg", description: "With dal, two rotis, rice and pickle." };
  const thali = await ask<Named>(m, "POST", "menu/dishes", dish);
  const owner = await visit(browser);
  const o = owner.page;
  await signIn(o, "asha");
  await expect(o.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  await ask(o, "PUT", "guest-rules", { ...(await ask<object>(o, "GET", "guest-rules")), online_bookings: true, online_takeaway: true, takeaway_waits: true, smallest_takeaway: 0 });

  const guest = await visit(browser, "phone", "/menu");
  const g = guest.page;
  const hi = words("hi");
  await test.step("Hindi, also what the server says", async () => {
    const order = g.getByRole("button", { name: new RegExp(hi["Order for {total}"]!.replace("{total}", ".*")) });
    await speak(g, "हिन्दी");
    await expect(g.getByRole("heading", { level: 1, name: hi["Menu"], exact: true })).toBeVisible();
    await look(g, "hindi-menu");
    await g.getByRole("button", { name: hi["Add {dish}"]!.replace("{dish}", "Paneer thali") }).click();
    await g.goto("/takeaway"); // a new page keeps the language
    await expect(g.locator("html")).toHaveAttribute("lang", "hi");
    await look(g, "hindi-takeaway");
    await g.getByLabel(hi["Your name"]!).fill("Nila Bose");
    await g.getByLabel(hi["Phone number"]!).fill("12");
    await order.click();
    await expect(g.getByText(hi["Enter a phone number, for example +91 98765 43210."]!)).toBeVisible();
    await g.getByLabel(hi["Phone number"]!).fill("98765 43210");
    await ask(m, "PUT", `menu/dishes/${thali.id}`, { ...dish, price: 36000 });
    await order.click();
    await expect(g.getByText(hi["A price changed. The total is now {amount}. Check it and order again."]!.replace("{amount}", "₹378"))).toBeVisible(); // 360 and 5% GST
    await expect(g.getByRole("definition").filter({ hasText: "₹378" })).toBeVisible(); // the page knows the new price at once
    await look(g, "hindi-price-changed");
    await order.click();
    await expect(g.getByText(hi["Waiting for the restaurant to accept"]!)).toBeVisible();
    await look(g, "hindi-order");
  });

  await test.step("Every language fits on a phone, on every page, and Arabic and Urdu run from right to left", async () => {
    for (const [code, name] of Object.entries(OTHERS)) {
      await g.goto("/menu");
      await speak(g, name);
      await expect(g.getByRole("heading", { level: 1, name: words(code)["Menu"], exact: true })).toBeVisible();
      await expect(g.locator("html")).toHaveAttribute("dir", ["ar", "ur"].includes(code) ? "rtl" : "ltr");
      await expect(g.getByText("₹360").first()).toBeVisible();
      for (const path of ["/", "/book", "/takeaway", "/orders", "/account", "/contact", "/terms"]) {
        await g.goto(path);
        await expect(g.getByText(words(code)["Loading…"]!)).toHaveCount(0);
        await look(g, `words-${code}${path.replace("/", "-")}`);
      }
    }
    await g.goto("/menu");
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
    for (const [locale, title] of [["ta-IN", words("ta")["Menu"]!], ["sv-SE", "Menu"]] as const) {
      const context = await browser.newContext({ baseURL, locale });
      const page = await context.newPage();
      await page.goto("/menu");
      await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
      await context.close();
    }
  });

  await test.step("The kiosk forgets the language of each guest", async () => {
    await go(o, "Kiosk");
    await o.getByLabel("Take away").check();
    await o.getByRole("button", { name: "Save" }).click();
    await expect(o.getByText("Saved", { exact: true })).toBeVisible();
    const address = (await o.getByRole("link", { name: /\/kiosk\// }).getAttribute("href"))!;
    const stand = await visit(browser, "tablet", address);
    const k = stand.page;
    await speak(k, "తెలుగు");
    await look(k, "kiosk-telugu");
    await k.getByRole("button", { name: words("te")["Tap to order"] }).click();
    await k.getByRole("button", { name: words("te")["Add {dish}"]!.replace("{dish}", "Paneer thali") }).click();
    await look(k, "kiosk-telugu-menu");
    await k.getByRole("button", { name: words("te")["Start again"] }).click();
    await expect(k.getByRole("button", { name: "Tap to order" })).toBeVisible();
    expect(stand.problems).toEqual([]);
  });
  expect(guest.problems).toEqual([]);
});

test("languages: each of the staff reads the screens in their own", async ({ browser }) => {
  test.setTimeout(240_000);
  const file: Record<"screens" | "server", Record<string, string>> = JSON.parse(readFileSync("src/words/hi.json", "utf8"));
  const all: Record<string, string> = { ...words("hi"), ...file.screens, ...file.server };
  const hi = (text: string) => all[text] ?? `no words for ${text}`;
  const enter = async (page: Page, username: string) => {
    await page.getByLabel(hi("Username")).fill(username);
    await page.getByLabel(hi("Password"), { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: hi("Sign in"), exact: true }).click();
  };

  const waiter = await visit(browser, "phone");
  const w = waiter.page;
  await test.step("A device is set to Hindi before anybody signs in, and what the server says is Hindi too", async () => {
    await w.getByRole("button", { name: "हिन्दी" }).click();
    await expect(w.getByRole("button", { name: hi("Sign in"), exact: true })).toBeVisible();
    await expect(w.locator("html")).toHaveAttribute("lang", "hi");
    await enter(w, "nobody.here");
    await expect(w.getByText(hi("That username and password do not match."))).toBeVisible();
    await look(w, "staff-hindi-sign-in");
    await enter(w, "ravi");
    await expect(w.getByRole("heading", { level: 1, name: hi("Today"), exact: true })).toBeVisible();
    await w.reload();
    await expect(w.getByRole("heading", { level: 1, name: hi("Today"), exact: true })).toBeVisible();
  });

  await test.step("A person who chose Hindi gets it on every device, and whoever chose English gets English", async () => {
    const meera = await visit(browser);
    const c = meera.page;
    await signIn(c, "meera");
    await c.getByRole("link", { name: /Meera/ }).click();
    await c.getByLabel("Language").selectOption("hi");
    await c.getByRole("button", { name: "Save details" }).click();
    await expect(c.getByRole("button", { name: hi("Save details") })).toBeVisible();
    await look(c, "staff-hindi-account");
    const elsewhere = await visit(browser);
    await signIn(elsewhere.page, "meera");
    await expect(elsewhere.page.locator("html")).toHaveAttribute("lang", "hi");
    await elsewhere.page.getByRole("button", { name: hi("Sign out"), exact: true }).click();
    await elsewhere.page.getByRole("button", { name: "English" }).click();
    await expect(elsewhere.page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    await c.getByLabel(/Language/).selectOption("en");
    await c.getByRole("button", { name: hi("Save details") }).click();
    await expect(c.getByRole("button", { name: "Save details" })).toBeVisible();
    await c.getByRole("button", { name: "Sign out" }).click();
    await c.getByRole("button", { name: "हिन्दी" }).click();
    await enter(c, "meera");
    await expect(c.locator("html")).toHaveAttribute("lang", "en-IN");
    expect([...meera.problems, ...elsewhere.problems]).toEqual([]);
  });

  await test.step("Every screen of every role is in Hindi and fits, on a phone and on a desk", async () => {
    for (const [username, size] of [["ravi", "phone"], ["farah", "tablet"], ["meera", "phone"], ["vikram", "phone"], ["asha", "desktop"]] as const) {
      const visitor = await visit(browser, size);
      const page = visitor.page;
      await signIn(page, username);
      await expect(page.locator("h1").first()).toBeVisible();
      await page.getByRole("link", { name: "Notes", includeHidden: true }).first().waitFor({ state: "attached" });
      await page.locator("nav button[aria-expanded=false]").evaluateAll((buttons: HTMLElement[]) => buttons.forEach((button) => button.click()));
      const paths = await page.locator("#menu a").evaluateAll((links) => [...new Set(links.map((link) => link.getAttribute("href")!))]);
      expect(paths.length).toBeGreaterThan(5);
      paths.push("/staff/offline");
      if (username === "meera") await ask(page, "PUT", "me", { full_name: "Meera Iyer", language: "hi" }); // she had chosen English
      await page.evaluate(() => localStorage.setItem("staff-language", "hi"));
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
