import { expect, type Locator, type Page, test } from "@playwright/test";
import { ask, go, look, plate, signIn, visit } from "./people";

const dialog = (page: Page): Locator => page.getByRole("dialog").last();
type Named = { id: number; name: string };

/** Half a second of video, recorded in the browser itself. */
async function film(page: Page) {
  const data = await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
    const pen = canvas.getContext("2d")!;
    const recorder = new MediaRecorder(canvas.captureStream(25), { mimeType: "video/webm" });
    const parts: Blob[] = [];
    recorder.ondataavailable = (event) => parts.push(event.data);
    const over = new Promise((done) => (recorder.onstop = done));
    recorder.start();
    for (let i = 0; i < 25; i++) {
      pen.fillStyle = `hsl(${i * 9} 60% 45%)`;
      pen.fillRect(0, 0, 320, 180);
      await new Promise((next) => setTimeout(next, 40));
    }
    recorder.stop();
    await over;
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    return btoa(String.fromCharCode(...bytes));
  });
  return { name: "kitchen.webm", mimeType: "video/webm", buffer: Buffer.from(data, "base64") };
}

test("paying: UPI codes, other prices online, a deposit for a booking, and the customer screen", async ({ browser, baseURL }) => {
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram");
  await expect(m.getByRole("heading", { level: 1, name: "Manager workspace" })).toBeVisible();
  const { categories } = await ask<{ categories: Named[] }>(m, "POST", "menu/categories", { name: "Mains" });
  const dish = (name: string, price: number) => ask<Named>(m, "POST", "menu/dishes", { category_id: categories[0]!.id, name, price, food_type: "veg" });
  const thali = await dish("Thali", 40000);
  await dish("Lime soda", 9000);
  await ask(m, "POST", "tables", { name: "1", seats: 4, section: "Hall" });
  await ask(m, "PUT", "opening/week", { opening_hours: Array(7).fill([["00:00", "23:59"]]) });

  const owner = await visit(browser);
  const o = owner.page;
  const saved = (path: string) => o.waitForResponse((answer) => answer.request().method() === "PUT" && answer.url().endsWith(path) && answer.ok());
  await test.step("The Owner sets the UPI address and other prices online", async () => {
    await signIn(o, "asha");
    await go(o, "Settings");
    await o.getByRole("link", { name: "Finance" }).click();
    await o.getByRole("link", { name: "Limits and cash rules" }).click();
    await o.getByLabel("UPI id").fill("neemclay@okbank");
    await Promise.all([saved("/money-rules"), o.getByRole("button", { name: "Save", exact: true }).first().click()]);
    await look(o, "upi-address");
    await o.getByRole("link", { name: "Restaurant", exact: true }).click();
    await o.getByRole("link", { name: "Customer experience" }).click();
    await o.getByLabel("Percent", { exact: true }).fill("10");
    await Promise.all([saved("/guest-rules"), o.getByRole("button", { name: "Save", exact: true }).first().click()]);
    for (const name of ["Takeaway orders from the website", "Table booking on the website"])
      await Promise.all([saved("/guest-rules"), o.getByRole("switch", { name }).click()]);
    await look(o, "online-prices");
    // What another page saved in the same group is still there
    await o.goto("/staff/settings/finance");
    await expect(o.getByLabel("UPI id")).toHaveValue("neemclay@okbank");
  });

  const visitor = await visit(browser, "phone", "/order-online");
  const g = visitor.page;
  let booking = "";
  await test.step("A guest sees the online prices, and books a table", async () => {
    await g.goto("/takeaway");
    await expect(g.getByText("₹440").first()).toBeVisible();
    await look(g, "online-menu");
    await g.goto("/book");
    await g.getByLabel("Date", { exact: true }).fill(new Date(Date.now() + 3 * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));
    await g.getByLabel(/^Guests/).selectOption("4");
    await g.getByText("19:00", { exact: true }).click();
    await g.getByLabel("Name", { exact: true }).fill("Nila Bose");
    await g.getByLabel("Phone number").fill("98765 43210");
    await g.getByRole("button", { name: "Book this table" }).click();
    await expect(g.getByRole("heading", { name: "Your table is booked" })).toBeVisible();
    booking = (await g.getByRole("link", { name: "View or cancel this booking" }).getAttribute("href"))!;
  });

  const cashier = await visit(browser, "tablet");
  const c = cashier.page;
  await signIn(c, "meera");
  await expect(c.getByRole("heading", { level: 1, name: "Cashier workspace" })).toBeVisible();
  await c.getByLabel("Opening float").fill("2000");
  await c.getByRole("button", { name: "Open my shift" }).click();
  await expect(c.getByRole("region", { name: "My till shift" })).toContainText("₹2,000");
  await test.step("A deposit is asked for, paid by UPI, and shown to both sides", async () => {
    await go(m, "Reservations");
    await m
      .getByRole("button", { name: /^Nila Bose/ })
      .first()
      .click();
    await dialog(m).getByLabel("Amount").last().fill("500");
    await dialog(m).getByRole("button", { name: "Set requested amount" }).click();
    await expect(dialog(m)).toContainText("Requested ₹500.00 · Received ₹0.00 · Held ₹0.00");
    await g.goto(booking);
    await expect(g.getByAltText("UPI code for ₹500.00")).toBeVisible();
    await expect(g.locator("a[href^='upi:']")).toHaveAttribute("href", /^upi:\/\/pay\?pa=neemclay@okbank&pn=.*&am=500\.00&cu=INR&tn=Booking/);
    await look(g, "booking-deposit");
    await dialog(m).getByLabel("Amount").first().fill("500");
    await dialog(m).getByLabel("Payment method").selectOption("UPI");
    await dialog(m).getByRole("button", { name: "Record payment" }).click();
    await expect(dialog(m)).toContainText("Received ₹500.00 · Held ₹500.00");
    await look(m, "deposit");
    await m.keyboard.press("Escape");
    await g.reload();
    await expect(g.getByText(/₹500\.00/).first()).toBeVisible();
    await expect(g.getByAltText(/^UPI code/)).toHaveCount(0);
    await look(g, "booking-deposit-paid");
  });

  const shown = await visit(browser, "desktop", "/");
  const s = shown.page;
  await test.step("The Owner adds a customer screen with a picture and a video", async () => {
    await o.goto("/staff/settings/customer-screen");
    await o.getByLabel("New screen name").fill("Counter 1");
    await o.getByRole("button", { name: "Add screen" }).click();
    await expect(o.getByText("Never connected")).toBeVisible();
    for (const [i, file] of [await plate(o, "#c8742a", "#e8c25a", 1200), await film(o)].entries()) {
      await o.locator("input[type=file]").setInputFiles(file);
      await o.getByLabel("Advert title").fill(`Advert ${i + 1}`);
      await o.getByRole("button", { name: "Add advert" }).click();
      await expect(o.getByText(`Advert ${i + 1}`)).toBeVisible();
    }
    await o.getByLabel("Advert each (s)").fill("3");
    await o.getByLabel("Advert each (s)").blur();
    await look(o, "customer-screens");
    const link = (await o.getByRole("link", { name: "Open", exact: true }).getAttribute("href"))!;
    expect(new URL(link, baseURL).pathname).toMatch(/^\/screen\//);
    await s.goto(link);
    await expect(s.locator("video, img").first()).toBeVisible();
    await expect(s.locator("video")).toBeVisible({ timeout: 15_000 });
    await expect
      .poll(() =>
        s
          .locator("video")
          .evaluate((video: HTMLVideoElement) => video.currentTime)
          .catch(() => 1),
      )
      .toBeGreaterThan(0);
    await expect(o.getByText("Connected", { exact: true })).toBeVisible({ timeout: 15_000 });
  });

  await test.step("The cashier types an order, and the guest follows it to the thank-you", async () => {
    await c.goto("/staff/me");
    await c.getByLabel("Customer screen beside this device").selectOption("Counter 1");
    await go(c, "Point of Sale", "Choose order type");
    await c.getByRole("button", { name: /^Takeaway/ }).click();
    await c.getByRole("button", { name: /Thali/ }).first().click();
    await expect(s.getByText("Thali")).toBeVisible();
    await c
      .getByRole("button", { name: /Lime soda/ })
      .first()
      .click();
    await expect(s.getByText("Lime soda")).toBeVisible();
    await expect(s.getByText(/₹51[45]/).first()).toBeVisible();
    await expect(s.getByAltText(/UPI code/)).toHaveCount(0);
    await look(s, "screen-order");
    await look(c, "pos-beside-screen");
    await c.getByRole("button", { name: "Send to kitchen" }).click();
    await c.getByRole("button", { name: "UPI", exact: true }).click();
    await expect(c.getByAltText("UPI code for ₹515.00")).toBeVisible();
    await expect(c.getByText("Also shown on the customer display")).toBeVisible();
    await expect(s.getByAltText("UPI code for ₹515.00")).toBeVisible();
    await look(c, "pos-pay-upi");
    await look(s, "screen-pay");
    await c.getByRole("button", { name: "Complete payment · ₹515.00" }).click();
    await expect(s.getByRole("heading", { name: "Thank you!" })).toBeVisible();
    await look(s, "screen-thanks");
    await expect(s.getByRole("heading", { name: "Thank you!" })).toHaveCount(0, { timeout: 15_000 });
  });

  await test.step("The guests come: their deposit pays a part of the bill, the code is for the rest", async () => {
    const { bookings } = await ask<{ bookings: { id: number; table: Named }[] }>(m, "GET", "bookings?all_days=true");
    // They come today after all
    await ask(m, "PUT", `bookings/${bookings[0]!.id}`, {
      ...bookings[0],
      table_id: bookings[0]!.table.id,
      starts_at: new Date(Date.now() + 5 * 60_000).toISOString(),
    });
    await m.goto("/staff/reservations");
    await m.getByRole("button", { name: "Nila Bose: Confirmed" }).click();
    await m.getByRole("menuitem", { name: "Arrived" }).click();
    await expect(m.getByRole("button", { name: "Nila Bose: Arrived" })).toBeVisible();
    const { tables } = await ask<{ tables: { order: { id: number } }[] }>(m, "GET", "tables");
    const { order } = tables[0]!;
    await ask(m, "POST", `orders/${order.id}/send`, { key: crypto.randomUUID(), items: [{ dish_id: thali.id, quantity: 3 }] });
    await go(c, "Orders", "Billing");
    await c.getByRole("button", { name: "Collect Payment" }).click();
    const sheet = c.getByRole("dialog", { name: /^Record a payment/ });
    await sheet.getByRole("button", { name: /^More options/ }).click();
    await expect(sheet).toContainText("₹1,260.00");
    await expect(sheet.getByRole("checkbox", { name: "Use the booking deposit (₹500.00)" })).toBeChecked();
    await expect(sheet).toContainText("₹760.00");
    await sheet.getByRole("button", { name: "UPI", exact: true }).click();
    await expect(sheet.getByAltText("UPI code for ₹760.00")).toBeVisible();
    await expect(s.getByAltText("UPI code for ₹760.00")).toBeVisible();
    await look(c, "bill-deposit");
    await sheet.getByRole("button", { name: /^Complete payment/ }).click();
    await expect(sheet.getByText("Payment status: PAID")).toBeVisible();
    await c.keyboard.press("Escape");
    await expect(s.getByRole("heading", { name: "Thank you!" })).toBeVisible();
  });
  for (const { problems } of [manager, owner, visitor, cashier, shown]) expect(problems).toEqual([]);
});
