import { createHmac } from "node:crypto";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { ask, go, look, signIn, visit } from "./people";

const dialog = (page: Page): Locator => page.getByRole("dialog").last();
const always = Array(7).fill([["00:00", "23:59"]]);

test("connections: other software orders, a delivery app sends orders, and systems are told", async ({ browser, request }) => {
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram");
  await go(m, "Menu");
  await ask(m, "PUT", "opening/week", { opening_hours: always });
  const { categories } = await ask<{ categories: { id: number }[] }>(m, "POST", "menu/categories", { name: "Mains" });
  const dal = await ask<{ id: number }>(m, "POST", "menu/dishes", { category_id: categories[0]!.id, name: "Dal makhani", price: 24000, food_type: "veg", code: "D1" });
  const owner = await visit(browser);
  const o = owner.page;
  await signIn(o, "asha");
  await go(o, "Connections");
  const secret = async () => {
    const text = await dialog(o).locator("code").innerText();
    await dialog(o).getByRole("button", { name: "I have it" }).click();
    return text;
  };

  await test.step("The Owner makes a key, and a program orders with it", async () => {
    await o.getByRole("button", { name: "Make a key" }).click();
    await dialog(o).getByRole("textbox", { name: "Name" }).fill("Phone robot");
    await dialog(o).getByLabel("Read the menu").check();
    await dialog(o).getByLabel("Make orders").check();
    await look(o, "connections-key");
    await dialog(o).getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog(o).getByRole("heading", { name: "Copy this now" })).toBeVisible();
    const headers = { Authorization: `Bearer ${await secret()}` };
    const menu = await (await request.get("/api/connect/menu", { headers })).json();
    expect(menu.categories[0].dishes[0]).toMatchObject({ id: dal.id, code: "D1", price: 24000 });
    const made = await request.post("/api/connect/orders", { headers, data: { number: "R-1", items: [{ code: "D1", quantity: 2 }], name: "Nila" } });
    expect(await made.json()).toMatchObject({ total: 48000, came_from: "Phone robot" });
    expect((await request.get("/api/connect/orders", { headers })).status()).toBe(403);
  });

  let app = { link: "", secret: "" };
  await test.step("The Owner adds a delivery app", async () => {
    await o.getByRole("button", { name: "Add a delivery app" }).click();
    await dialog(o).getByRole("textbox", { name: "Name" }).fill("Zomato");
    await look(o, "connections-app");
    await dialog(o).getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog(o).getByRole("heading", { name: "Copy this now" })).toBeVisible();
    app = { secret: await secret(), link: await o.locator("code", { hasText: "/api/orders-from/" }).innerText() };
  });
  const brings = (order: object) => {
    const [data, at] = [JSON.stringify(order), String(Math.floor(Date.now() / 1000))];
    const proof = createHmac("sha256", Buffer.from(app.secret.replace("whsec_", ""), "base64")).update(`m1.${at}.${data}`).digest("base64");
    return request.post(new URL(app.link).pathname, { data, headers: { "content-type": "application/json", "webhook-id": "m1", "webhook-timestamp": at, "webhook-signature": `v1,${proof}` } });
  };

  await test.step("Its orders wait for staff, and one with an unknown dish is not taken", async () => {
    expect((await brings({ number: "Z-7", items: [{ code: "D1" }, { code: "D9" }] })).status()).toBe(422);
    expect((await brings({ number: "Z-8", items: [{ code: "D1", quantity: 2 }], name: "Farhan" })).status()).toBe(200);
    await go(m, "Guest orders");
    await expect(m.getByText("Zomato Z-7 was not taken")).toBeVisible();
    await expect(m.getByRole("link", { name: "Zomato Z-8", exact: true })).toBeVisible();
    await look(m, "guest-orders-apps");
    await m.getByRole("button", { name: "Done" }).click();
    await expect(m.getByText("Zomato Z-7 was not taken")).toHaveCount(0);
    const card = m.getByRole("listitem").filter({ has: m.getByRole("link", { name: "Zomato Z-8", exact: true }) });
    await card.getByRole("button", { name: "Accept" }).click();
    await expect(card.getByRole("button", { name: "Accept" })).toHaveCount(0);
  });

  const cashier = await visit(browser);
  await test.step("Its bill holds no GST, because the app pays it", async () => {
    const c = cashier.page;
    await signIn(c, "meera");
    await go(c, "Guest orders");
    await c.getByRole("listitem").filter({ has: c.getByRole("link", { name: "Zomato Z-8", exact: true }) }).getByRole("link", { name: "Bill and payment" }).click();
    await expect(c.getByRole("heading", { level: 1 })).toContainText("Zomato Z-8");
    await expect(c.getByText("CGST")).toHaveCount(0);
    await look(c, "bill-app");
  });

  await test.step("An address that does not answer shows what went wrong", async () => {
    await o.getByRole("button", { name: "Add an address" }).click();
    await dialog(o).getByRole("textbox", { name: "Name" }).fill("Accounts");
    await dialog(o).getByLabel("Address").fill("https://192.168.1.10/orders");
    await dialog(o).getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog(o).getByText("inside your own network. Messages")).toBeVisible();
    await dialog(o).getByLabel("Address").fill("https://accounts.invalid/orders");
    await dialog(o).getByRole("button", { name: "Add", exact: true }).click();
    await secret();
    await o.getByRole("button", { name: "Messages to Accounts" }).click();
    await dialog(o).getByRole("button", { name: "Send a test" }).click();
    await expect(dialog(o).getByText("No such address was found")).toBeVisible();
    await look(o, "connections-messages");
    await dialog(o).getByRole("button", { name: "Close" }).click();
    await look(o, "connections");
  });

  for (const one of [manager, owner, cashier]) expect(one.problems).toEqual([]);
});
