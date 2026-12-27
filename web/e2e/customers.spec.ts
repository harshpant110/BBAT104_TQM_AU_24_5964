import { expect, type Locator, type Page, test } from "@playwright/test";
import { ask, go, look, signIn, visit } from "./people";

const dialog = (page: Page): Locator => page.getByRole("dialog").last();
const tab = (page: Page, name: string): Promise<void> => page.getByRole("tab", { name, exact: true }).click();
type Named = { id: number; name: string };

test("customers: points, a friend, coupons, happy hours, gift cards, store credit and campaigns", async ({ browser }) => {
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram");
  await expect(m.getByRole("heading", { level: 1, name: "Manager workspace" })).toBeVisible();
  const { categories } = await ask<{ categories: Named[] }>(m, "POST", "menu/categories", { name: "Mains" });
  const thali = await ask<Named>(m, "POST", "menu/dishes", { category_id: categories[0]!.id, name: "Thali", price: 100000, food_type: "veg" });

  const cashier = await visit(browser, "tablet");
  const c = cashier.page;
  await signIn(c, "meera");
  await expect(c.getByRole("heading", { level: 1, name: "Cashier workspace" })).toBeVisible();
  await c.getByLabel("Opening float").fill("2000");
  await c.getByRole("button", { name: "Open my shift" }).click();
  await expect(c.getByRole("region", { name: "My till shift" })).toContainText("₹2,000");
  const sheet = c.getByRole("dialog", { name: /^Record a payment/ });
  /** A takeaway for a guest, up to the open checkout. */
  const takeaway = async (quantity: number, guest: string) => {
    const made = await ask<Named>(c, "POST", "orders", { key: crypto.randomUUID(), kind: "takeaway", guest_name: "" });
    await ask(c, "POST", `orders/${made.id}/send`, { key: crypto.randomUUID(), items: [{ dish_id: thali.id, quantity }] });
    await go(c, "Orders", "Billing");
    await c.getByRole("button", { name: "Collect Payment" }).click();
    await sheet.getByRole("button", { name: /^More options/ }).click();
    await sheet.getByLabel("Attach customer").fill(guest.slice(0, 4).toLowerCase());
    await sheet.getByRole("button", { name: new RegExp(`^${guest}`) }).click();
    await expect(sheet.getByLabel("Attach customer")).toHaveCount(0);
  };
  const pay = async () => {
    await sheet.getByRole("button", { name: "UPI", exact: true }).click();
    await sheet.getByRole("button", { name: /^Complete payment/ }).click();
    await expect(sheet.getByText("Payment status: PAID")).toBeVisible();
    await sheet.getByRole("button", { name: "Done", exact: true }).click();
  };

  await test.step("The Owner switches rewards for friends on", async () => {
    const owner = await visit(browser);
    const o = owner.page;
    await signIn(o, "asha");
    await go(o, "Settings");
    await expect(o.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Customers", exact: true })).toHaveCount(0); // names of guests are not for the Owner
    await o.getByRole("link", { name: "Customer experience" }).click();
    await o.getByRole("switch", { name: "Enable referral rewards" }).click();
    await o.getByRole("button", { name: "Save", exact: true }).first().click();
    await expect(o.getByText("Saved", { exact: true })).toBeVisible();
    await look(o, "points-rules");
    expect(owner.problems).toEqual([]);
    await o.context().close();
  });

  let code = "";
  await test.step("A customer is written down, and a friend of theirs", async () => {
    await go(m, "Customers");
    await expect(m.getByRole("button", { name: "New customer" })).toBeVisible();
    await look(m, "customers-none");
    await m.getByRole("button", { name: "New customer" }).click();
    await dialog(m).getByLabel("Name", { exact: true }).fill("Nila Bose");
    await dialog(m).getByLabel("Phone").fill("98765 43210");
    await dialog(m).getByLabel("Email").fill("nila@example.com");
    await dialog(m).getByText("More details").click();
    await dialog(m).getByLabel("Birthday").fill("1990-04-12");
    await look(m, "customer-form");
    await dialog(m).getByRole("button", { name: "Add customer" }).click();
    await m.getByRole("link", { name: /^Nila Bose/ }).click();
    await expect(m.getByRole("heading", { level: 1, name: "Nila Bose" })).toBeVisible();
    code = (await m
      .getByRole("definition")
      .filter({ hasText: /^[A-Z0-9]{8}$/ })
      .textContent())!;
    await m.getByRole("button", { name: "Add address" }).click();
    await look(m, "customer-address");
    await m.keyboard.press("Escape");
    await m.getByRole("link", { name: "Customers" }).last().click();
    await m.getByRole("button", { name: "New customer" }).click();
    await dialog(m).getByLabel("Name", { exact: true }).fill("Arun Das");
    await dialog(m).getByLabel("Phone").fill("98765 43210");
    await dialog(m).getByRole("button", { name: "Add customer" }).click();
    await expect(
      dialog(m)
        .getByText(/already|Nila Bose/)
        .first(),
    ).toBeVisible(); // one number, one record
    await dialog(m).getByLabel("Phone").fill("98123 12312");
    await dialog(m).getByText("More details").click();
    await dialog(m).getByLabel("Code of a friend").fill(code);
    await dialog(m).getByRole("button", { name: "Add customer" }).click();
    await expect(m.getByRole("link", { name: /^Arun Das/ })).toBeVisible();
  });

  await test.step("A coupon and a happy hour", async () => {
    await go(m, "Marketing");
    await m.getByRole("textbox", { name: "CODE" }).fill("MONSOON10");
    await m.getByRole("textbox", { name: "Value" }).fill("10");
    await m.getByRole("textbox", { name: "Max uses" }).fill("1");
    await m.getByRole("button", { name: "Create" }).click();
    await m.getByRole("button", { name: "MONSOON10" }).click();
    await dialog(m).getByLabel("Takes off at most").fill("250");
    await look(m, "coupon");
    await dialog(m).getByRole("button", { name: "Save" }).click();
    await expect(m.getByRole("dialog")).toHaveCount(0);
    await tab(m, "Happy Hour");
    await m.getByRole("textbox", { name: /^Name/ }).fill("Slow afternoon");
    await m.getByRole("textbox", { name: "Value" }).fill("5");
    await m.getByRole("textbox", { name: "From" }).fill("00:00");
    await m.getByRole("textbox", { name: "Until" }).fill("23:59");
    for (const day of ["Sat", "Sun"]) await m.getByRole("button", { name: day }).click();
    await m.getByRole("button", { name: "Create" }).click();
    await expect(m.getByText("5% off · Sun, Mon, Tue, Wed, Thu, Fri, Sat · 00:00–23:59")).toBeVisible();
    await look(m, "happy-hours");
  });

  await test.step("The better offer counts, and points are earned", async () => {
    await takeaway(3, "Nila Bose");
    await expect(sheet).toContainText("Discount (Slow afternoon)");
    await expect(sheet).toContainText("₹2,993.00"); // 3,000 less 5%, with 5% GST
    await sheet.getByLabel("Coupon code (optional)").fill("nothing");
    await sheet.getByRole("button", { name: "Apply" }).click();
    await expect(sheet.getByRole("alert")).toHaveText("There is no coupon with this code.");
    await sheet.getByLabel("Coupon code (optional)").fill("monsoon10");
    await sheet.getByRole("button", { name: "Apply" }).click();
    await expect(sheet).toContainText("Discount (Coupon MONSOON10)");
    await expect(sheet).toContainText("₹2,888.00"); // 250 off, which is the most
    await look(c, "bill-offers");
    await pay();
    await takeaway(1, "Nila Bose");
    await expect(sheet.getByText("27 pts")).toBeVisible();
    await sheet.getByLabel("Coupon code (optional)").fill("monsoon10");
    await sheet.getByRole("button", { name: "Apply" }).click();
    await expect(sheet.getByRole("alert")).toHaveText("This coupon is used up.");
    await sheet.getByLabel("Coupon code (optional)").fill("");
    await sheet.getByRole("button", { name: /^Max \(27 available\)/ }).click();
    await expect(sheet).toContainText("₹971.00"); // 998 less 27
    await look(c, "pay-points");
    await pay();
  });

  await test.step("The friend pays with a gift card and money", async () => {
    const card = await ask<{ code: string }>(m, "POST", "gift-cards", { key: crypto.randomUUID(), value: 50000, paid_by: "", note: "First prize" });
    await takeaway(1, "Arun Das");
    await sheet.getByLabel("Gift card code (optional)").fill("AAAA-BBBB-CCCC");
    await sheet.getByRole("button", { name: "Check" }).click();
    await expect(sheet.getByRole("alert")).toBeVisible();
    await sheet.getByLabel("Gift card code (optional)").fill(card.code);
    await sheet.getByRole("button", { name: "Check" }).click();
    await expect(sheet.getByText("Balance ₹500.00, applying ₹500.00")).toBeVisible();
    await expect(sheet).toContainText("₹498.00");
    await look(c, "pay-gift-card");
    await pay();
  });

  await test.step("Money back stays here as store credit, and pays the next bill", async () => {
    await go(m, "Orders", "Billing");
    await tab(m, "Order History");
    await m
      .getByRole("row", { name: /-0003 / })
      .getByRole("button", { name: /^#/ })
      .click();
    await dialog(m).getByRole("button", { name: "Refund", exact: true }).click();
    await dialog(m).getByRole("button", { name: "Store credit" }).click();
    await dialog(m)
      .getByLabel(/^Amount/)
      .fill("200");
    await dialog(m).getByLabel("Reason").fill("Rice was cold");
    await look(m, "refund-credit");
    await dialog(m).getByRole("button", { name: "Issue refund" }).click();
    await expect(m.getByText(/^Refunded ₹200\.00 on order #/)).toBeVisible();
    await m.keyboard.press("Escape");
    await takeaway(1, "Arun Das");
    await sheet.getByText("Use store credit (₹200.00 available)").click();
    await expect(sheet).toContainText("₹798.00");
    await look(c, "pay-credit");
    await pay();
  });

  await test.step("The customer’s page tells it all", async () => {
    await go(m, "Customers");
    await look(m, "customers");
    await m.getByRole("searchbox").fill("arun");
    await expect(m.getByRole("link", { name: /^Nila Bose/ })).toHaveCount(0);
    await m.getByRole("searchbox").fill("");
    await m.getByRole("link", { name: /^Nila Bose/ }).click();
    await m.locator("details").last().click();
    await expect(m.getByText("MONSOON10 × 1")).toBeVisible();
    await expect(m.getByRole("heading", { name: "Order history" })).toBeVisible();
    await m.getByRole("button", { name: "Correct the points" }).click();
    await dialog(m).getByLabel("Add or take off").fill("-2");
    await dialog(m).getByLabel("Why").fill("Counted twice");
    await dialog(m).getByRole("button", { name: "Save" }).click();
    await expect(m.getByRole("dialog")).toHaveCount(0);
    // 27 earned and spent, 9 for the second meal, 15 for the friend, 2 taken off
    await expect(m.getByText("22 points · worth ₹22.00")).toBeVisible();
    await look(m, "customer");
  });

  await test.step("A campaign goes to everybody who can be reached", async () => {
    await go(m, "Marketing");
    await expect(m.getByText("10% off · used 1 / 1")).toBeVisible();
    await tab(m, "Campaigns");
    await m.getByRole("textbox", { name: "Campaign name" }).fill("Mango week");
    await m.getByRole("combobox", { name: "Channel" }).selectOption("Email");
    await m.getByRole("combobox", { name: "Audience" }).selectOption("All customers");
    await m.getByRole("textbox", { name: "Message" }).fill("Mango week starts on Monday.");
    await m.getByRole("button", { name: "Save campaign" }).click();
    const list = await Promise.all([m.waitForEvent("download"), m.getByText("Audience CSV").click()]);
    expect(list[0].suggestedFilename()).toMatch(/\.csv$/);
    m.on("dialog", (question) => question.accept());
    await m.getByRole("button", { name: "Send now" }).click();
    await expect(m.getByText("On its way to 1")).toBeVisible();
    await look(m, "campaigns");
    await tab(m, "Coupons");
    await m.getByRole("button", { name: "Delete" }).click();
    await expect(m.getByText("No coupons yet.")).toBeVisible();
    await m.setViewportSize({ width: 390, height: 844 });
    for (const path of ["customers", "customers/1", "customers/dues", "marketing", "marketing?tab=hours", "marketing?tab=campaigns"]) {
      await m.goto(`/staff/${path}`);
      await look(m, `phone-${path.replaceAll(/\W+/g, "-")}`);
    }
  });

  await test.step("On the website: an account with a friend’s code", async () => {
    const guest = await visit(browser, "phone", "/account");
    const g = guest.page;
    await g.getByRole("link", { name: "Create an account" }).click();
    await g.getByLabel("Full name").fill("Tara Sen");
    await g.getByLabel("Mobile number").fill("90000 33333");
    await g.getByLabel("Password", { exact: true }).fill("lake-of-stars-7");
    await g.getByLabel("Code of a friend (optional)").fill(code);
    await g.getByRole("button", { name: "Create account" }).click();
    await expect(g.getByText("Please tick this to create an account")).toBeVisible();
    await g.getByRole("checkbox").last().check();
    await look(g, "site-sign-up-friend");
    await g.getByRole("button", { name: "Create account" }).click();
    await expect(g).not.toHaveURL(/account\/(register|sign-up|login)/);
    await g.goto("/account");
    await expect(g.getByRole("heading", { name: "Hello, Tara" })).toBeVisible();
    await expect(g.getByText("Your code for friends:")).toBeVisible();
    await g.getByLabel("No messages about offers").check();
    await g.getByLabel("Email address").fill("tara@example.com");
    await g.getByLabel("Current password").first().fill("lake-of-stars-7");
    await g.getByRole("button", { name: "Save details" }).click();
    await expect(g.getByText("Your details are saved.")).toBeVisible();
    await look(g, "site-account");
    await g.getByText("Delete my account").click();
    await g.getByLabel("Current password").last().fill("lake-of-stars-7");
    await look(g, "site-account-delete");
    await g.getByRole("button", { name: "Delete it" }).click();
    await expect(g.getByRole("button", { name: "Delete it" })).toHaveCount(0);
    await g.goto("/account");
    await expect(g.getByRole("button", { name: "Sign in" })).toBeVisible();
    await expect(m.getByText("Tara Sen")).toHaveCount(0);
    await g.goto("/no-more/wrong");
    await g.getByRole("button", { name: "Stop these messages" }).click();
    await expect(g.getByRole("alert")).toBeVisible();
    await look(g, "site-no-more");
    expect(guest.problems).toEqual([]);
  });

  expect(manager.problems).toEqual([]);
  expect(cashier.problems).toEqual([]);
});
