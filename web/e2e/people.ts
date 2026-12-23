import { type Browser, expect, type Page } from "@playwright/test";

export const PASSWORD = "Tamarind-river-41";
const SIZES = { phone: { width: 390, height: 844 }, tablet: { width: 1180, height: 820 }, desktop: { width: 1280, height: 800 } };

/** Each person in their own browser, as in the restaurant. */
export async function visit(browser: Browser, size: keyof typeof SIZES = "desktop") {
  const context = await browser.newContext({ deviceScaleFactor: 2, viewport: SIZES[size] });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    // A refused form is an expected 4xx; everything else on the console is a fault.
    if (message.type() === "error" && !/status of 4|ERR_INTERNET_DISCONNECTED/.test(message.text())) problems.push(message.text());
  });
  await page.goto("/staff/");
  return { page, problems };
}

export async function signIn(page: Page, username: string, password = PASSWORD) {
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

export async function look(page: Page, name: string) {
  await expect(page.getByText("Loading…")).toHaveCount(0);
  await expect(page.locator("h1").first()).toBeAttached(); // every screen has its title once it is loaded
  await page.screenshot({ path: `shots/${name}.png`, fullPage: true });
  const spill = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(spill, `${name} scrolls sideways`).toBeLessThanOrEqual(0);
}
