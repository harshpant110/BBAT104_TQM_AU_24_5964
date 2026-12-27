import { createHmac } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { ask, go, look, signIn, visit } from "./people";

const dialog = (page: Page) => page.getByRole("dialog").last();
const always = Array(7).fill([["00:00", "23:59"]]);

test("connections: other software orders, a delivery app sends orders, and systems are told", async ({ browser, request }) => {
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram");
  await expect(m.getByRole("heading", { level: 1, name: "Manager workspace" })).toBeVisible();
  await ask(m, "PUT", "opening/week", { opening_hours: always });
  const { categories } = await ask<{ categories: { id: number }[] }>(m, "POST", "menu/categories", { name: "Mains" });
  const dal = await ask<{ id: number }>(m, "POST", "menu/dishes", {
    category_id: categories[0]!.id,
    name: "Dal makhani",
    price: 24000,
    food_type: "veg",
    code: "D1",
  });
  const owner = await visit(browser);
  const o = owner.page;
  await signIn(o, "asha");
  await expect(o.getByRole("heading", { level: 1, name: "Owner workspace" })).toBeVisible();

  await test.step("The Owner makes a key, and a program orders with it", async () => {
    await o.goto("/staff/settings/api-keys");
    const own = o.getByRole("button", { name: /New key/ });
    await own.last().click();
    await dialog(o).getByLabel("Name", { exact: true }).fill("Phone robot");
    await dialog(o).getByRole("button", { name: "Create key" }).click();
    await expect(o.getByText("Select at least one permission this key should have")).toBeVisible();
    await dialog(o).getByLabel("View menu").check();
    await dialog(o).getByLabel("Create orders").check();
    await look(o, "connections-key");
    await dialog(o).getByRole("button", { name: "Create key" }).click();
    await expect(dialog(o).getByRole("heading", { name: "API key created" })).toBeVisible();
    const headers = { Authorization: `Bearer ${await dialog(o).locator("code").innerText()}` };
    await dialog(o).getByRole("button", { name: "Done" }).click();
    await look(o, "connections-keys");
    const menu = await (await request.get("/api/connect/menu", { headers })).json();
    expect(menu.categories[0].dishes[0]).toMatchObject({ id: dal.id, code: "D1", price: 24000 });
    const made = await request.post("/api/connect/orders", { headers, data: { number: "R-1", items: [{ code: "D1", quantity: 2 }], name: "Nila" } });
    expect(await made.json()).toMatchObject({ total: 50400, came_from: "Phone robot" });
    expect((await request.get("/api/connect/orders", { headers })).status()).toBe(403);
    o.on("dialog", (question) => question.accept());
    await o
      .getByRole("row", { name: /Phone robot/ })
      .getByRole("button", { name: "Revoke" })
      .click();
    await expect(o.getByText("Key revoked")).toBeVisible();
    expect((await request.get("/api/connect/menu", { headers })).status()).toBe(401);
  });

  await test.step("A key of a person lets an assistant read and act as that person", async () => {
    await o
      .getByRole("button", { name: /New key/ })
      .first()
      .click();
    await dialog(o).getByLabel("Name", { exact: true }).fill("Claude Desktop");
    await dialog(o).getByRole("button", { name: "Create key" }).click();
    await expect(dialog(o).getByRole("heading", { name: "API key created" })).toBeVisible();
    const headers = { Authorization: `Bearer ${await dialog(o).locator("code").innerText()}` };
    await dialog(o).getByRole("button", { name: "Done" }).click();
    const answer = await (await request.post("/api/mcp", { headers, data: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).json();
    expect(answer.result.tools.length).toBeGreaterThan(5);
    await o.getByRole("link", { name: "API docs" }).click();
    await expect(o.getByRole("heading", { level: 1 })).toBeVisible();
    await look(o, "connections-api-docs");
  });

  // Nothing on the screens offers a delivery app. One that was connected before goes on.
  const { platforms, secret } = await ask<{ secret: string; platforms: { link: string }[] }>(o, "POST", "connections/platforms", { name: "Zomato" });
  const app = { secret, link: platforms[0]!.link };
  const brings = (order: object) => {
    const [data, at] = [JSON.stringify(order), String(Math.floor(Date.now() / 1000))];
    const proof = createHmac("sha256", Buffer.from(app.secret.replace("whsec_", ""), "base64"))
      .update(`m1.${at}.${data}`)
      .digest("base64");
    return request.post(new URL(app.link).pathname, {
      data,
      headers: { "content-type": "application/json", "webhook-id": "m1", "webhook-timestamp": at, "webhook-signature": `v1,${proof}` },
    });
  };

  await test.step("Its orders wait for staff, and one with an unknown dish is not taken", async () => {
    expect((await brings({ number: "Z-7", items: [{ code: "D1" }, { code: "D9" }] })).status()).toBe(422);
    expect((await brings({ number: "Z-8", items: [{ code: "D1", quantity: 2 }], name: "Farhan" })).status()).toBe(200);
    await go(m, "Kitchen Display");
    const waits = m.getByRole("region", { name: "Incoming orders" });
    await expect(waits).toContainText("Dal makhani");
    await look(m, "guest-orders-apps");
    await waits
      .getByRole("button", { name: /^Accept order/ })
      .last()
      .click();
    await expect(m.getByRole("article").filter({ hasText: "2×" }).first()).toBeVisible();
    await o.goto("/staff/settings/integrations");
    await o.getByRole("button", { name: "Activity" }).click();
    await expect(o.getByText(/Z-7: Not on our menu: D9/)).toBeVisible();
    await expect(o.getByText("Connected", { exact: true })).toBeVisible();
    await look(o, "connections");
  });

  const cashier = await visit(browser);
  await test.step("Its bill holds no GST, because the app pays it", async () => {
    const c = cashier.page;
    await signIn(c, "meera");
    await go(c, "Orders", "Billing");
    await c
      .getByRole("row", { name: /Farhan/ })
      .getByRole("button", { name: "Collect Payment" })
      .click();
    const sheet = c.getByRole("dialog", { name: /^Record a payment/ });
    await expect(sheet).toContainText("₹480.00");
    await expect(sheet).not.toContainText("CGST");
    await look(c, "bill-app");
  });

  await test.step("An address that does not answer shows what went wrong", async () => {
    await o.goto("/staff/settings/webhooks");
    await o.getByLabel("Address").fill("https://192.168.1.10/orders");
    await o.getByLabel("Description").fill("Accounts");
    await o.getByRole("button", { name: "order.created" }).click();
    await o.getByRole("button", { name: "Add webhook" }).click();
    await expect(o.getByText(/inside your own network. Messages/).first()).toBeVisible();
    await o.getByLabel("Address").fill("https://accounts.invalid/orders");
    await o.getByRole("button", { name: "Add webhook" }).click();
    await expect(o.getByText("Signing secret: copy it now, it won’t be shown again")).toBeVisible();
    await look(o, "webhooks-secret");
    await o.getByRole("button", { name: "Done" }).click();
    await o.getByRole("button", { name: "Send test" }).click();
    await expect(o.getByText("No such address was found").first()).toBeVisible();
    await o.getByRole("button", { name: "Log" }).click();
    await look(o, "connections-messages");
    await o.getByRole("button", { name: "Pause" }).click();
    await expect(o.getByRole("button", { name: "Resume" })).toBeVisible();
    await o.getByRole("button", { name: "Delete" }).click();
    await expect(o.getByText("No webhooks yet.")).toBeVisible();
  });

  for (const one of [manager, owner, cashier]) expect(one.problems).toEqual([]);
});
