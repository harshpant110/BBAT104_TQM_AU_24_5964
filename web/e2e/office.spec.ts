import { createCipheriv, randomBytes } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { ask, go, look, signIn, visit } from "./people";

const dialog = (page: Page) => page.getByRole("dialog").last();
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
  m.on("dialog", (question) => question.accept());
  await signIn(m, "vikram");
  await expect(m.getByRole("heading", { level: 1, name: "Manager workspace" })).toBeVisible();

  await test.step("A machine that is overdue stands out until its service is noted", async () => {
    await go(m, "Operations");
    await m.getByLabel("Equipment name").fill("Tandoor");
    await m.getByLabel("Location").fill("Back kitchen");
    await m.getByLabel("Service every (days)").fill("90");
    await m.getByLabel("Last serviced").fill(day(120));
    await m.getByRole("button", { name: "Add", exact: true }).click();
    await expect(m.getByText("Overdue", { exact: true })).toBeVisible();
    await look(m, "equipment");
    await m.getByRole("button", { name: "Serviced today" }).click();
    await expect(m.getByText("Service logged")).toBeVisible();
    await expect(m.getByText("Overdue", { exact: true })).toHaveCount(0);
    await m.getByRole("button", { name: "Tandoor", exact: true }).click();
    await dialog(m).getByLabel("Cost (optional)").fill("2500");
    await dialog(m).getByLabel("Note (optional)").fill("New burner, clay repaired");
    await dialog(m).getByRole("button", { name: "Log a service" }).click();
    await expect(dialog(m).getByText(/₹2,500.*New burner, clay repaired/)).toBeVisible();
    await look(m, "equipment-history");
    await m.keyboard.press("Escape");
    await m.getByRole("button", { name: "Retire" }).click();
    await expect(m.getByText("No equipment tracked yet.")).toBeVisible();
  });

  await test.step("A document with a text and files", async () => {
    await m.getByRole("tab", { name: "Documents" }).click();
    await m.getByRole("button", { name: "New document" }).click();
    await m.getByLabel("Title").fill("Closing the kitchen");
    await m
      .getByLabel("Text", { exact: true })
      .fill("1. Gas off at the main tap.\n2. Fridge doors shut, temperatures written down.\n3. Lights off, back door locked.");
    await m.getByRole("button", { name: "Save", exact: true }).click();
    await m.getByRole("button", { name: /^Closing the kitchen/ }).click();
    const files = m.getByLabel("Attach a file");
    await files.setInputFiles({ name: "gas-plan.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF") });
    await expect(m.getByRole("link", { name: "gas-plan.pdf" })).toBeVisible();
    await files.setInputFiles({ name: "phone numbers.txt", mimeType: "text/plain", buffer: Buffer.from("Gas company: 1906") });
    await expect(m.getByRole("link", { name: "phone numbers.txt" })).toBeVisible();
    await files.setInputFiles({ name: "tool.pdf", mimeType: "application/pdf", buffer: Buffer.from([0x4d, 0x5a, 0, 1, 2]) });
    await expect(m.getByText(/Choose a PDF/)).toBeVisible();
    await expect(m.getByRole("link", { name: "tool.pdf" })).toHaveCount(0);
    await look(m, "document");
    await m.getByRole("button", { name: "Edit", exact: true }).click();
    await m.getByLabel("Title").fill("Closing the kitchen at night");
    await m.getByRole("button", { name: "Save", exact: true }).click();
    await expect(m.getByRole("heading", { name: "Closing the kitchen at night" })).toBeVisible();
    await m.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(m.getByText("No documents yet.")).toBeVisible();
  });

  const waiter = await visit(browser, "phone");
  const w = waiter.page;
  await test.step("A waiter was told about food that is ready, and reads it later", async () => {
    await signIn(w, "ravi");
    await expect(w.getByRole("heading", { level: 1, name: "Waiter workspace" })).toBeVisible();
    const menu = await ask<{ categories: { id: number }[] }>(m, "POST", "menu/categories", { name: "Mains" });
    const dish = await ask<{ id: number }>(m, "POST", "menu/dishes", {
      category_id: menu.categories[0]!.id,
      name: "Dal makhani",
      price: 24000,
      food_type: "veg",
    });
    const { tables } = await ask<{ tables: { id: number }[] }>(m, "POST", "tables", { name: "7", seats: 4, section: "" });
    const order = await ask<{ id: number }>(w, "POST", "orders", { key: crypto.randomUUID(), kind: "dine_in", table_id: tables[0]!.id });
    await ask(w, "POST", `orders/${order.id}/send`, { key: crypto.randomUUID(), items: [{ dish_id: dish.id, quantity: 2 }] });
    const c = (await visit(browser)).page;
    await signIn(c, "farah");
    await expect(c.getByRole("heading", { level: 1, name: "Kitchen workspace" })).toBeVisible();
    const { tickets } = await ask<{ tickets: { id: number }[] }>(c, "GET", "kitchen");
    await ask(c, "POST", `kitchen/tickets/${tickets[0]!.id}/move`, { to: "ready" });
    await w.getByRole("button", { name: "Notifications, 1 unread" }).click();
    await expect(w.getByRole("img", { name: "Unread" })).toBeVisible();
    await expect(w.getByText(/Table 7: 2 × Dal makhani/).last()).toBeVisible();
    await look(w, "notes");
    await w.getByRole("button", { name: "Mark all notifications read" }).click();
    await expect(w.getByRole("img", { name: "Unread" })).toHaveCount(0);
  });

  const owner = await visit(browser);
  const o = owner.page;
  await test.step("The Owner keeps the GST certificate", async () => {
    await signIn(o, "asha");
    await expect(o.getByRole("heading", { level: 1, name: "Owner workspace" })).toBeVisible();
    await o.goto("/staff/settings/tax");
    await o.getByLabel("Registration certificate").setInputFiles({ name: "gst.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") });
    await expect(o.getByRole("link", { name: "gst.pdf" })).toBeVisible();
    await look(o, "gst-certificate");
  });

  await test.step("A guest holds a phone to the tag on a free table and orders", async () => {
    const rules = await ask<object>(o, "GET", "guest-rules");
    await ask(o, "PUT", "guest-rules", { ...rules, table_ordering: true });
    await ask(m, "POST", "tables", { name: "8", seats: 2, section: "" });
    await m.goto("/staff/tables/nfc");
    await m.getByRole("switch", { name: "Secure NFC tags" }).click();
    await expect(m.getByRole("switch", { name: "Open and close tables automatically" })).toBeEnabled();
    await m.getByRole("switch", { name: "Open and close tables automatically" }).click();
    await expect(m.getByText("Advanced", { exact: true })).toBeVisible();
    await m.getByRole("combobox", { name: "Table" }).selectOption({ label: "Table 8" });
    await m.getByLabel("Label (optional)").fill("Window side");
    await m.getByRole("button", { name: "Add tag" }).click();
    await expect(m.getByText("Not proven yet")).toBeVisible();
    await dialog(m).getByRole("button", { name: "Show the link and the keys" }).click();
    const box = (label: RegExp) => dialog(m).getByRole("textbox", { name: label }).inputValue();
    const tag = { address: await box(/^Link to write/), keys: [await box(/^Key 0/), await box(/^Key 1/), await box(/^Key 2/)] };
    await look(m, "table-tag-keys");
    await dialog(m).getByRole("button", { name: "I have written the keys" }).click();

    await m.getByRole("button", { name: "Test tap" }).click();
    await dialog(m).getByLabel("Link the tag opened").fill(tag.address);
    await dialog(m).getByRole("button", { name: "Verify" }).click();
    await expect(dialog(m).getByRole("alert")).toBeVisible();
    await dialog(m)
      .getByLabel("Link the tag opened")
      .fill(new URL(touched(tag, 1), tag.address).href);
    await dialog(m).getByRole("button", { name: "Verify" }).click();
    await expect(m.getByText("Tag verified")).toBeVisible();
    await expect(m.getByText("Active", { exact: true })).toBeVisible();

    const guest = await visit(browser, "phone", touched(tag, 2));
    const g = guest.page;
    await g.getByLabel("What's your name?").fill("Nila");
    await g.getByRole("button", { name: "Continue to menu" }).click();
    await expect(g.getByText("Your table is verified. Your first order opens the table.")).toBeVisible();
    await look(g, "tag-menu");
    await g
      .getByRole("button", { name: /Dal makhani/ })
      .first()
      .click();
    await look(g, "tag-order");
    await g.getByRole("button", { name: /^Place order/ }).click();
    await expect(g.getByRole("heading", { name: "Thank you, Nila!" })).toBeVisible();
    await look(g, "tag-sent");
    const copy = await visit(browser, "phone", touched(tag, 2));
    await expect(copy.page.getByRole("heading", { name: "Tap again" })).toBeVisible();
    await look(copy.page, "tag-copied");
    await m.getByRole("button", { name: "Tap log" }).click();
    await expect(dialog(m).getByText("Good", { exact: true }).first()).toBeVisible();
    await look(m, "table-tag-taps");
    await m.keyboard.press("Escape");
    await look(m, "table-tags");
    await m.getByRole("button", { name: "Disable", exact: true }).click();
    await dialog(m).getByLabel("Why (kept in the record)").fill("Fell into the soup");
    await dialog(m).getByRole("button", { name: "Disable tag" }).click();
    await expect(m.getByText("Disabled", { exact: true })).toBeVisible();
    for (const one of [guest, copy]) expect(one.problems).toEqual([]);
  });

  for (const one of [manager, waiter, owner]) expect(one.problems).toEqual([]);
});
