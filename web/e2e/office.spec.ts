import { createCipheriv, randomBytes } from "node:crypto";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { ask, go, look, signIn, visit } from "./people";

const dialog = (page: Page): Locator => page.getByRole("dialog").last();
const day = (back: number) => new Date(Date.now() - back * 86_400_000 - 4 * 3_600_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** One AES block after another, as the tag's chip does it. */
function aes(key: Buffer, data: Buffer) {
  const lock = createCipheriv("aes-128-cbc", key, Buffer.alloc(16)).setAutoPadding(false);
  return Buffer.concat([lock.update(data), lock.final()]);
}
/** The signature AES-CMAC of a message of 16 bytes or of none, which is all a tag needs. */
function signed(key: Buffer, message: Buffer) {
  const twice = (block: Buffer) => {
    const big = BigInt(`0x${block.toString("hex")}`) << 1n;
    return Buffer.from((big >> 128n ? (big & ((1n << 128n) - 1n)) ^ 0x87n : big).toString(16).padStart(32, "0"), "hex");
  };
  const once = twice(aes(key, Buffer.alloc(16)));
  const mask = message.length ? once : twice(once);
  const block = message.length ? message : Buffer.concat([Buffer.from([0x80]), Buffer.alloc(15)]);
  return aes(key, Buffer.from(block.map((byte, i) => byte ^ mask[i]!)));
}
/** The address a phone opens when it touches a tag for the `count`th time. */
function touched({ address, keys }: { address: string; keys: string[] }, count: number) {
  const who = Buffer.from([0x04, 1, 2, 3, 4, 5, 6, count, 0, 0]);
  const locked = aes(Buffer.from(keys[1]!, "hex"), Buffer.concat([Buffer.from([0xc7]), who, randomBytes(5)]));
  const proof = signed(signed(Buffer.from(keys[2]!, "hex"), Buffer.concat([Buffer.from("3cc300010080", "hex"), who])), Buffer.alloc(0));
  return `${new URL(address).pathname}?e=${locked.toString("hex")}&c=${Buffer.from(proof.filter((_, i) => i % 2)).toString("hex")}`;
}

test("office: machines, documents, and what people were told", async ({ browser }) => {
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram");

  await test.step("A machine that is overdue stands out until its service is noted", async () => {
    await go(m, "Equipment");
    await m.getByRole("button", { name: "Add a machine" }).click();
    await dialog(m).getByLabel("Name").fill("Tandoor");
    await dialog(m).getByLabel("Where it stands (optional)").fill("Back kitchen");
    await dialog(m).getByLabel("A service every so many days (optional)").fill("90");
    await dialog(m).getByLabel("Last service, if you know it (optional)").fill(day(120));
    await dialog(m).getByRole("button", { name: "Add", exact: true }).click();
    await expect(m.getByText("Service overdue")).toBeVisible();
    await look(m, "equipment");
    await m.getByRole("button", { name: "Note a service of Tandoor" }).click();
    await dialog(m).getByLabel("What it cost (optional)").fill("2500");
    await dialog(m).getByLabel("What was done (optional)").fill("New burner, clay repaired");
    await dialog(m).getByRole("button", { name: "Save" }).click();
    await expect(m.getByText("Service overdue")).toHaveCount(0);
    await m.getByRole("button", { name: "Services of Tandoor" }).click();
    await expect(dialog(m).getByText("New burner, clay repaired")).toBeVisible();
    await look(m, "equipment-history");
    await dialog(m).getByRole("button", { name: "Close" }).click();
  });

  await test.step("A document with a text and files", async () => {
    await go(m, "Documents");
    await m.getByRole("link", { name: "Add a document" }).click();
    await m.getByLabel("Title").fill("Closing the kitchen");
    await m.getByLabel("Text (optional)").fill("1. Gas off at the main tap.\n2. Fridge doors shut, temperatures written down.\n3. Lights off, back door locked.");
    await m.getByRole("button", { name: "Save, then add files" }).click();
    await m.getByLabel("Add files").setInputFiles([
      { name: "gas-plan.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF") },
      { name: "phone numbers.txt", mimeType: "text/plain", buffer: Buffer.from("Gas company: 1906") },
    ]);
    await expect(m.getByRole("link", { name: "phone numbers.txt" })).toBeVisible();
    await m.getByLabel("Add files").setInputFiles({ name: "tool.pdf", mimeType: "application/pdf", buffer: Buffer.from([0x4d, 0x5a, 0, 1, 2]) });
    await expect(m.getByRole("alert")).toContainText("Choose a PDF");
    await look(m, "document");
    await m.getByRole("link", { name: "All documents" }).click();
    await expect(m.getByRole("link", { name: /Closing the kitchen/ })).toContainText("2 files");
    await look(m, "documents");
  });

  const waiter = await visit(browser, "phone");
  const w = waiter.page;
  await test.step("A waiter was told about food that is ready, and reads it later", async () => {
    await signIn(w, "ravi");
    await expect(w.getByRole("heading", { level: 1, name: "Tables" })).toBeVisible();
    const menu = await ask<{ categories: { id: number }[] }>(m, "POST", "menu/categories", { name: "Mains" });
    const dish = await ask<{ id: number }>(m, "POST", "menu/dishes", { category_id: menu.categories[0]!.id, name: "Dal makhani", price: 24000, food_type: "veg" });
    const { tables } = await ask<{ tables: { id: number }[] }>(m, "POST", "tables", { name: "7", seats: 4, section: "" });
    const order = await ask<{ id: number }>(w, "POST", "orders", { key: crypto.randomUUID(), kind: "dine_in", table_id: tables[0]!.id });
    await ask(w, "POST", `orders/${order.id}/send`, { key: crypto.randomUUID(), items: [{ dish_id: dish.id, quantity: 2 }] });
    const c = (await visit(browser)).page;
    await signIn(c, "farah");
    await expect(c.getByRole("heading", { level: 1, name: "Kitchen" })).toBeVisible();
    const { tickets } = await ask<{ tickets: { id: number }[] }>(c, "GET", "kitchen");
    await ask(c, "POST", `kitchen/tickets/${tickets[0]!.id}/move`, { to: "ready" });
    await expect(w.getByRole("link", { name: /Table 7: 2 × Dal makhani/ })).toBeVisible();
    await ask(w, "POST", `orders/${order.id}/serve`, {});
    await w.getByRole("button", { name: "More" }).click();
    await w.getByRole("link", { name: "Notes 1" }).click();
    await expect(w.getByRole("img", { name: "Unread" })).toBeVisible();
    await look(w, "notes");
    await w.getByRole("button", { name: /^Mark as read/ }).click();
    await expect(w.getByRole("img", { name: "Unread" })).toHaveCount(0);
  });

  const owner = await visit(browser);
  const o = owner.page;
  await test.step("The Owner keeps the GST certificate", async () => {
    await signIn(o, "asha");
    await go(o, "Restaurant");
    await o.getByLabel("Keep a copy here (optional)").setInputFiles({ name: "gst.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") });
    await expect(o.getByRole("link", { name: "gst.pdf" })).toBeVisible();
    await look(o, "gst-certificate");
  });

  await test.step("A guest holds a phone to the tag on a free table and orders", async () => {
    const rules = await ask<object>(o, "GET", "guest-rules");
    await ask(o, "PUT", "guest-rules", { ...rules, table_ordering: true });
    await ask(m, "POST", "tables", { name: "8", seats: 2, section: "" });
    await go(m, "Table tags");
    await m.getByLabel("Guests can order after a tap").check();
    await m.getByLabel("The first order after a tap opens the table").check();
    await m.getByRole("button", { name: "Save" }).click();
    await expect(m.getByText("Saved")).toBeVisible();
    await m.getByRole("button", { name: "Add a tag" }).click();
    await dialog(m).getByLabel("Table").selectOption({ label: "Table 8" });
    await dialog(m).getByRole("button", { name: "Add", exact: true }).click();
    await m.getByRole("button", { name: "What to write on the tag of table 8" }).click();
    await dialog(m).getByRole("button", { name: "Show the address and the keys" }).click();
    await expect(dialog(m).getByText("Key 2, for the signature")).toBeVisible();
    await look(m, "table-tag-keys");
    const found = await dialog(m).locator("code").allTextContents();
    const tag = { address: found[0]!, keys: found.slice(1) };
    await dialog(m).getByRole("button", { name: "Close" }).click();

    const guest = await visit(browser, "phone", touched(tag, 1));
    const g = guest.page;
    await expect(g).toHaveURL(/\/menu$/);
    await expect(g.getByText("You are at Table 8.")).toBeVisible();
    await look(g, "tag-menu");
    await g.getByRole("button", { name: "Add Dal makhani" }).click();
    await g.getByRole("button", { name: /See your order/ }).click();
    await dialog(g).getByLabel("Your first name").fill("Nila");
    await look(g, "tag-order");
    await dialog(g).getByRole("button", { name: /to the kitchen/ }).click();
    await expect(g.getByRole("heading", { level: 1 })).toHaveText("The kitchen has your order");
    await look(g, "tag-sent");
    const copy = await visit(browser, "phone", touched(tag, 1));
    await expect(copy.page.getByRole("alert")).toContainText("once more");
    await look(copy.page, "tag-copied");
    await expect(m.getByText("Works", { exact: true })).toBeVisible();
    await look(m, "table-tags");
    for (const one of [guest, copy]) expect(one.problems).toEqual([]);
  });

  for (const one of [manager, waiter, owner]) expect(one.problems).toEqual([]);
});
