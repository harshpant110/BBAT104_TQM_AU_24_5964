import { type Browser, expect, type Page } from "@playwright/test";

export const PASSWORD = "Tamarind-river-41";
const SIZES = { phone: { width: 390, height: 844 }, tablet: { width: 1180, height: 820 }, desktop: { width: 1280, height: 800 } };

/** Each person in their own browser, as in the restaurant. */
export async function visit(browser: Browser, size: keyof typeof SIZES = "desktop", path = "/staff/") {
  const context = await browser.newContext({ deviceScaleFactor: 2, viewport: SIZES[size] });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => {
    problems.push(error.message);
    console.log(error.stack); // a screen that broke is why the next step fails
  });
  page.on("console", (message) => {
    // A refused form is an expected 4xx; everything else on the console is a fault.
    if (message.type() === "error" && !/status of 4|ERR_INTERNET_DISCONNECTED/.test(message.text())) problems.push(message.text());
  });
  await page.goto(path);
  return { page, problems };
}

export async function signIn(page: Page, username: string, password = PASSWORD) {
  await page.getByLabel("Email or phone number").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** What stands under the name at the top right. */
export async function mine(page: Page, person: string, what: string) {
  await page.getByRole("banner").getByRole("button", { name: person }).click();
  await page.getByRole("menuitem", { name: what }).click();
}

export async function look(page: Page, name: string) {
  await expect(page.getByText("Loading…")).toHaveCount(0);
  await expect(page.locator("h1").first()).toBeAttached(); // every screen has its title once it is loaded
  await page.screenshot({ path: `shots/${name}.png`, fullPage: true });
  const spill = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(spill, `${name} scrolls sideways`).toBeLessThanOrEqual(0);
}

/** To another screen through the menu. On a phone it opens with "More". */
export async function go(page: Page, name: string, title: string | RegExp = name) {
  const more = page.getByRole("button", { name: "More", exact: true });
  await expect(page.getByRole("banner")).toBeVisible();
  const cart = page.getByRole("button", { name: "Back to menu" }); // on a phone the cart lies over the menu
  if (await cart.isVisible()) await cart.click();
  const link = page.getByRole("link", { name, exact: true }).filter({ visible: true }).first();
  if ((await more.isVisible()) && !(await link.isVisible())) await more.click();
  await link.click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
}

/** Where the tab of this page asks the server, see src/tab.ts. */
export const apiOf = async (page: Page) => `/api/t/${await page.evaluate(() => sessionStorage.getItem("tab"))}/`;

/** For filling the menu quickly. Everything a person would do by hand is done by hand at least once below. */
export async function ask<T>(page: Page, method: string, path: string, body?: unknown): Promise<T> {
  return page.evaluate(
    async ([method, path, body]) => {
      const api = `/api/t/${sessionStorage.getItem("tab") ?? localStorage.getItem("tab")}/`; // an installed app keeps it longer
      const { csrf } = await (await fetch(`${api}session`)).json();
      const response = await fetch(`${api}${path}`, {
        method: method as string,
        headers: { "Content-Type": "application/json", "X-CSRFToken": csrf },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(`${path}: ${await response.text()}`);
      return response.json();
    },
    [method, path, body] as const,
  );
}

/** A drawing of a plate from above, so the menu has photos. */
export async function plate(page: Page, food: string, second: string, wide = 900) {
  const data = await page.evaluate(
    ([food, second, wide]) => {
      const canvas = Object.assign(document.createElement("canvas"), { width: wide as number, height: 700 });
      const pen = canvas.getContext("2d")!;
      const disc = (x: number, y: number, r: number, colour: string) => {
        pen.fillStyle = colour;
        pen.beginPath();
        pen.arc(x, y, r, 0, 7);
        pen.fill();
      };
      const x = (wide as number) / 2;
      pen.fillStyle = "#3b2a1e";
      pen.fillRect(0, 0, wide as number, 700);
      disc(x, 350, 300, "#efe6d4");
      disc(x, 350, 240, "#d9ccb2");
      disc(x, 350, 215, food as string);
      for (let i = 0; i < 60; i++)
        disc(x + Math.cos(i * 2.4) * i * 3.2, 350 + Math.sin(i * 2.4) * i * 3.2, 8 + (i % 5) * 4, i % 3 ? (second as string) : "#6f8f3a");
      return canvas.toDataURL("image/jpeg", 0.9).split(",")[1]!;
    },
    [food, second, wide] as const,
  );
  return { name: "plate.jpg", mimeType: "image/jpeg", buffer: Buffer.from(data, "base64") };
}
