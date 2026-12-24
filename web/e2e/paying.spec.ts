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
  await expect(m.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  const { categories } = await ask<{ categories: Named[] }>(m, "POST", "menu/categories", { name: "Mains" });
  const dish = (name: string, price: number) => ask<Named>(m, "POST", "menu/dishes", { category_id: categories[0]!.id, name, price, food_type: "veg" });
  const thali = await dish("Thali", 40000);
  await dish("Lime soda", 9000);
  await ask(m, "POST", "tables", { name: "1", seats: 4, section: "Hall" });

  const owner = await visit(browser);
  const o = owner.page;
  await test.step("The Owner sets the UPI address and other prices online", async () => {
    await signIn(o, "asha");
    await go(o, "Money rules");
    await o.getByLabel("Your UPI address (optional)").fill("neemclay@okbank");
    await o.getByLabel("Takeaway from the website costs").selectOption("More, by per cent");
    await o.getByLabel("Per cent", { exact: true }).fill("10");
    const part = o.getByRole("region", { name: "UPI code and website prices" });
    await part.getByRole("button", { name: "Save" }).click();
    await expect(part.getByText("Saved")).toBeVisible();
    await look(o, "upi-and-prices");
    // The other form on this page keeps what this one saved.
    await o.getByRole("region", { name: "Limits for everyone" }).getByRole("button", { name: "Save" }).click();
    await o.reload();
    await expect(o.getByLabel("Your UPI address (optional)")).toHaveValue("neemclay@okbank");
    const always = Array(7).fill([["00:00", "23:59"]]);
    await ask(m, "PUT", "opening/week", { opening_hours: always });
    const rules = await ask<object>(o, "PUT", "guest-rules", { online_bookings: true, bookings_wait: false, booking_emails: false, booking_reminders: false, reminder_hours: 24, table_ordering: false, first_table_order_waits: false, online_takeaway: true, takeaway_waits: true, smallest_takeaway: 0 });
    expect(rules).toBeTruthy();
  });

  const visitor = await visit(browser, "phone", "/menu");
  const g = visitor.page;
  let booking = "";
  await test.step("A guest sees the online prices, and books a table", async () => {
    await expect(g.getByText("₹440")).toBeVisible();
    await expect(g.getByText(/In the restaurant they can be different/)).toBeVisible();
    booking = await g.evaluate(async () => {
      const { csrf } = await (await fetch("/api/site")).json();
      const day = new Date(Date.now() + 3 * 86400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      const { times } = await (await fetch(`/api/site/booking-times?day=${day}&guests=4`)).json();
      const made = await fetch("/api/site/bookings", { method: "POST", headers: { "Content-Type": "application/json", "X-CSRFToken": csrf }, body: JSON.stringify({ key: crypto.randomUUID(), starts_at: times[20], guests: 4, name: "Nila Bose", phone: "98765 43210" }) });
      if (!made.ok) throw new Error(await made.text());
      return (await made.json()).code;
    });
  });

  const cashier = await visit(browser, "tablet");
  const c = cashier.page;
  await signIn(c, "meera");
  await expect(c.getByRole("heading", { level: 1 })).toBeVisible();
  await test.step("A deposit is asked for, paid by UPI, and shown to both sides", async () => {
    await go(m, "Bookings");
    await m.getByLabel("Name, phone or table").fill("Nila");
    await m.getByRole("button", { name: /Nila Bose/ }).click();
    await m.getByRole("button", { name: "Ask for a deposit" }).click();
    await dialog(m).getByLabel("Amount").fill("500");
    await dialog(m).getByRole("button", { name: "Ask for it" }).click();
    await expect(m.getByText("₹0 of ₹500 deposit received").first()).toBeVisible();
    await expect(m.getByRole("dialog")).toHaveCount(1); // only the small dialog closed
    await m.getByRole("button", { name: "Close" }).click();
    await g.goto(`/booking/${booking}`);
    await expect(g.getByAltText("UPI code for ₹500")).toBeVisible();
    await expect(g.getByRole("link", { name: "Open a UPI app on this phone" })).toHaveAttribute("href", /^upi:\/\/pay\?pa=neemclay@okbank&pn=.*&am=500\.00&cu=INR&tn=Booking/);
    await look(g, "booking-deposit");
    await go(c, "Bookings");
    await c.getByLabel("Name, phone or table").fill("Nila");
    await c.getByRole("button", { name: /Nila Bose/ }).click();
    await c.getByRole("button", { name: "Record money received" }).click();
    await dialog(c).getByLabel("Reference").fill("UPI 5521");
    await dialog(c).getByRole("button", { name: "Record it" }).click();
    await expect(c.getByText("₹500 deposit held").first()).toBeVisible();
    await look(c, "deposit");
    await c.getByRole("button", { name: "Close" }).click();
    await g.reload();
    await expect(g.getByText("We received ₹500. Thank you.")).toBeVisible();
  });

  const shown = await visit(browser, "desktop", "/");
  const s = shown.page;
  await test.step("A Manager adds a customer screen with a picture and a video", async () => {
    await go(m, "Customer screens");
    await m.getByRole("button", { name: "Add a screen" }).click();
    await dialog(m).getByLabel("Name").fill("Counter 1");
    await dialog(m).getByRole("button", { name: "Add" }).click();
    await m.getByLabel("Add pictures or videos").setInputFiles([await plate(m, "#c8742a", "#e8c25a", 1200), await film(m)]);
    await expect(m.getByRole("button", { name: "Change" })).toHaveCount(2);
    await m.getByRole("button", { name: "Change" }).first().click();
    await dialog(m).getByLabel("Text over it").fill("Thali every day until 4 pm");
    await dialog(m).getByLabel("Seconds").fill("3");
    await dialog(m).getByRole("button", { name: "Save" }).click();
    await expect(m.getByRole("dialog")).toHaveCount(0);
    await m.getByLabel("Seconds without an order").fill("10");
    await m.getByRole("button", { name: "Save", exact: true }).click();
    await expect(m.getByText("Saved")).toBeVisible();
    await look(m, "customer-screens");
    await m.getByRole("button", { name: "Address and name of Counter 1" }).click();
    const link = (await dialog(m).getByRole("link").getAttribute("href"))!;
    await look(m, "customer-screen-address");
    await dialog(m).getByRole("button", { name: "Close" }).click();
    expect(link.startsWith(`${baseURL}/screen/`)).toBe(true);
    await s.goto(link);
    await expect(s.getByText("Welcome")).toBeVisible();
    await look(s, "screen-welcome");
    await expect(s.getByText("Thali every day until 4 pm")).toBeVisible({ timeout: 15_000 });
    await look(s, "screen-advert");
    await expect(s.locator("video")).toBeVisible();
    await expect.poll(() => s.locator("video").evaluate((video: HTMLVideoElement) => video.currentTime).catch(() => 1)).toBeGreaterThan(0);
  });

  await test.step("The cashier types an order, and the guest follows it to the thank-you", async () => {
    await c.goto("/staff/me");
    await c.getByLabel("Customer screen beside this device").selectOption("Counter 1");
    await go(c, "Dine-in Ordering");
    await c.getByRole("button", { name: /^Add Thali/ }).click();
    await expect(s.getByText("1 × Thali")).toBeVisible();
    await c.getByRole("button", { name: /^Add Lime soda/ }).click();
    await expect(s.getByText("1 × Lime soda")).toBeVisible();
    await expect(s.locator("strong")).toHaveText("₹515");
    await expect(s.getByAltText(/UPI code/)).toHaveCount(0);
    await c.getByRole("button", { name: "Take the payment" }).click();
    await expect(c.getByAltText("UPI code for ₹515")).toBeVisible();
    await expect(s.getByAltText("UPI code for ₹515")).toBeVisible();
    await look(c, "quick-pay-upi");
    await look(s, "screen-order");
    await c.getByRole("button", { name: "₹515 received by UPI" }).click();
    await expect(s.getByRole("heading", { name: "Thank you" })).toBeVisible();
    await look(s, "screen-thanks");
    await dialog(c).getByRole("button", { name: "Next order" }).click();
    await expect(s.getByText("Welcome")).toBeVisible({ timeout: 12_000 });
  });

  await test.step("The guests come: their deposit pays a part of the bill, the code is for the rest", async () => {
    await m.goto("/staff/bookings");
    const { bookings } = await m.evaluate(async () => (await fetch("/api/bookings?text=Nila")).json());
    await ask(m, "PUT", `bookings/${bookings[0].id}`, { ...bookings[0], starts_at: new Date(Date.now() + 5 * 60_000).toISOString() }); // they come today after all
    const order = await ask<{ id: number }>(c, "POST", `bookings/${bookings[0].id}/seat`, { key: crypto.randomUUID() });
    await ask(c, "POST", `orders/${order.id}/send`, { key: crypto.randomUUID(), items: [{ dish_id: thali.id, quantity: 3 }] });
    const bill = await ask<{ id: number }>(c, "POST", `orders/${order.id}/bill`);
    await c.goto(`/staff/bills/${bill.id}`);
    await c.getByRole("button", { name: /^Issue/ }).click();
    if (await c.getByRole("dialog").isVisible()) await dialog(c).getByRole("button", { name: /^Issue/ }).click();
    await expect(s.getByAltText("UPI code for ₹1,260")).toBeVisible();
    await c.getByRole("button", { name: "Use the deposit" }).click();
    await look(c, "bill-deposit");
    await c.getByRole("button", { name: /₹500/ }).last().click();
    await expect(c.getByRole("heading", { name: "Take the rest, ₹760" })).toBeVisible();
    await expect(c.getByAltText("UPI code for ₹760")).toBeVisible();
    await c.getByRole("button", { name: "One more, guests who share it" }).click();
    await expect(c.getByAltText("UPI code for ₹380")).toBeVisible();
    await expect(s.getByAltText("UPI code for ₹380")).toBeVisible();
    await look(c, "bill-upi");
    await look(s, "screen-bill");
    await go(c, "Bookings");
    await c.waitForTimeout(1500);
    await expect(s.getByAltText("UPI code for ₹380")).toBeVisible(); // still there for a while: the guest may be scanning it
    await go(o, "Reports");
    await o.goto("/staff/reports?show=deposits");
    await expect(o.getByLabel("Report", { exact: true })).toHaveValue("deposits");
    await look(o, "report-deposits");
  });
  for (const { problems } of [manager, owner, visitor, cashier, shown]) expect(problems).toEqual([]);
});
