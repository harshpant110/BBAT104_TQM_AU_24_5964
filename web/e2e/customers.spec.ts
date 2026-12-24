import { expect, type Locator, type Page, test } from "@playwright/test";
import { ask, go, look, signIn, visit } from "./people";

const dialog = (page: Page): Locator => page.getByRole("dialog");
const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
type Named = { id: number; name: string };
type Bill = { id: number; due: number };

test("customers: points, a friend, vouchers, happy hours, gift cards, store credit and messages", async ({ browser }) => {
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram");
  await expect(m.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  const { categories } = await ask<{ categories: Named[] }>(m, "POST", "menu/categories", { name: "Mains" });
  const thali = await ask<Named>(m, "POST", "menu/dishes", { category_id: categories[0]!.id, name: "Thali", price: 100000, food_type: "veg" });

  const cashier = await visit(browser, "tablet");
  const c = cashier.page;
  await signIn(c, "meera");
  await expect(c.getByRole("heading", { level: 1 })).toBeVisible();
  const cook = (order: number, quantity: number) => ask(c, "POST", `orders/${order}/send`, { key: crypto.randomUUID(), items: [{ dish_id: thali.id, quantity }] });

  await test.step("The Owner decides about points and friends", async () => {
    const owner = await visit(browser);
    const o = owner.page;
    await signIn(o, "asha");
    await go(o, "Points and friends");
    await o.getByLabel("Guests can bring friends").check();
    await o.getByRole("button", { name: "Save", exact: true }).click();
    await expect(o.getByText("Saved")).toBeVisible();
    await look(o, "points-rules");
    await expect(o.getByRole("link", { name: "Customers", exact: true })).toHaveCount(0); // names of guests are not for the Owner
    expect(owner.problems).toEqual([]);
    await o.context().close();
  });

  await test.step("A customer is written down", async () => {
    await go(m, "Customers");
    await m.getByRole("button", { name: "Write down a customer" }).click();
    await dialog(m).getByLabel("Name", { exact: true }).fill("Nila Bose");
    await dialog(m).getByLabel("Phone").fill("98765 43210");
    await dialog(m).getByLabel("Email").fill("nila@example.com");
    await dialog(m).getByLabel("Birthday").fill("1990-04-12");
    await dialog(m).getByLabel("Allergies").fill("Peanuts");
    await dialog(m).getByRole("button", { name: "Add an address" }).click();
    await dialog(m).getByLabel("Called").fill("Home");
    await dialog(m).getByLabel("Address", { exact: true }).fill("4 Lake Road, Kochi");
    await look(m, "customer-form");
    await dialog(m).getByRole("button", { name: "Save" }).click();
    await expect(m.getByRole("heading", { level: 1, name: "Nila Bose" })).toBeVisible();
    await expect(m.getByText("Birthday 12 April")).toBeVisible();
  });
  const code = (await m.getByText(/^Their code to share/).locator("strong").textContent())!;

  await test.step("Vouchers and a happy hour", async () => {
    await go(m, "Vouchers", "Vouchers and happy hours");
    await m.getByRole("button", { name: "New voucher" }).click();
    await dialog(m).getByLabel("Code").fill("MONSOON10");
    await dialog(m).getByLabel("Percentage off").fill("10");
    await dialog(m).getByLabel("Takes off at most").fill("250");
    await dialog(m).getByLabel("How often in all").fill("1");
    await dialog(m).getByRole("button", { name: "Save" }).click();
    await expect(m.getByRole("cell", { name: "MONSOON10", exact: true })).toBeVisible();
    await m.getByRole("button", { name: "New happy hour" }).click();
    await dialog(m).getByLabel("Name").fill("Slow afternoon");
    await dialog(m).getByLabel("Percentage off").fill("5");
    await dialog(m).getByLabel("Sat").check();
    await dialog(m).getByLabel("Sun").check();
    await dialog(m).getByLabel("From").fill("00:00");
    await dialog(m).getByLabel("Until").fill("23:59");
    await look(m, "happy-hour-form");
    await dialog(m).getByRole("button", { name: "Save" }).click();
    await expect(m.getByRole("cell", { name: "Every day" })).toBeVisible();
  });

  let bill: Bill;
  await test.step("A takeaway for a guest we know, with a voucher", async () => {
    await go(c, "My till");
    await c.getByLabel("Cash in the drawer now").fill("2000");
    await c.getByRole("button", { name: "Open my till" }).click();
    await expect(c.getByText("Cash that should be in the drawer")).toBeVisible();
    await go(c, "Tables");
    await c.getByRole("button", { name: "New takeaway" }).click();
    await dialog(c).getByLabel("Phone (optional)").fill("98765");
    await dialog(c).getByRole("button", { name: /^Nila Bose/ }).click();
    await expect(dialog(c).getByLabel("Guest’s name (optional)")).toHaveValue("Nila Bose");
    await look(c, "takeaway-known");
    await dialog(c).getByRole("button", { name: "Choose dishes" }).click();
    await expect(c.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(c).toHaveURL(/orders\/\d+/);
    const order = Number(c.url().match(/orders\/(\d+)/)![1]);
    await cook(order, 3);
    bill = await ask<Bill>(c, "POST", `orders/${order}/bill`);
    await c.goto(`/staff/bills/${bill.id}`);
    await expect(region(c, "Customer").getByText("Nila Bose")).toBeVisible();
    await expect(c.getByText("Slow afternoon")).toBeVisible();
    await c.getByLabel("Voucher code (optional)").fill("nothing");
    await c.getByRole("button", { name: "Use the voucher" }).click();
    await expect(c.getByText("There is no voucher with this code.")).toBeVisible();
    await c.getByLabel("Voucher code (optional)").fill("monsoon10");
    await c.getByRole("button", { name: "Use the voucher" }).click();
    await expect(c.getByText(/Does not count: another offer is better/)).toBeVisible();
    await look(c, "bill-offers");
    await c.getByRole("button", { name: /^Issue the bill/ }).click();
    await c.getByRole("button", { name: /^Record ₹2,88[78].* by UPI$/ }).click(); // 3,000 less 250, with 5% GST
    await expect(region(c, "Customer").getByText(/27 points worth ₹27/)).toBeVisible();
  });

  await test.step("A gift card is sold, shown once and printed", async () => {
    await go(c, "Gift cards");
    await c.getByRole("button", { name: "New gift card" }).click();
    await dialog(c).getByLabel("Value").fill("500");
    await dialog(c).getByLabel("Paid by").selectOption({ label: "Cash" });
    await dialog(c).getByLabel("For a customer (optional)").fill("Nil");
    await dialog(c).getByRole("button", { name: /^Nila Bose/ }).click();
    await dialog(c).getByRole("button", { name: "Make the card" }).click();
    await expect(dialog(c).getByText("The gift card is ready")).toBeVisible();
    await look(c, "gift-card-made");
  });
  const card = (await dialog(c).getByLabel("Code").textContent())!;
  const slip = await c.request.get(`${new URL(c.url()).origin}${await dialog(c).getByRole("link", { name: "Print it" }).getAttribute("href")}`);
  expect(slip.headers()["content-type"]).toBe("application/pdf");
  await dialog(c).getByRole("button", { name: "Done" }).click();

  await test.step("The friend comes, and pays with a gift card, points and money", async () => {
    const order = await ask<Named>(c, "POST", "orders", { key: crypto.randomUUID(), kind: "takeaway", guest_name: "" });
    await cook(order.id, 1);
    bill = await ask<Bill>(c, "POST", `orders/${order.id}/bill`);
    await c.goto(`/staff/bills/${bill.id}`);
    await c.getByRole("button", { name: "Find or add" }).click();
    await dialog(c).getByLabel("Phone number or name").fill("9812312312");
    await expect(dialog(c).getByText("Nobody we know.")).toBeVisible();
    await dialog(c).getByRole("button", { name: "Somebody new" }).click();
    await expect(dialog(c).getByLabel("Phone", { exact: true })).toHaveValue("9812312312");
    await dialog(c).getByLabel("Name", { exact: true }).fill("Arun Das");
    await dialog(c).getByLabel("Code of a friend (optional)").fill(code);
    await look(c, "customer-on-the-spot");
    await dialog(c).getByRole("button", { name: "Write them down" }).click();
    await expect(region(c, "Customer").getByText("Arun Das")).toBeVisible();
    await c.getByRole("button", { name: /^Issue the bill/ }).click();
    await c.getByLabel("Another way (optional)").selectOption({ label: "Gift card" });
    await c.getByLabel("Code of the gift card").fill(card);
    await c.getByRole("button", { name: "How much is left?" }).click();
    await expect(c.getByText("₹500 left on this card.")).toBeVisible();
    await expect(c.getByLabel("Amount")).toHaveValue("500");
    await look(c, "pay-gift-card");
    await c.getByRole("button", { name: "Record ₹500 by Gift card" }).click();
    await expect(c.getByText(/^Take the rest/)).toBeVisible();
    await c.getByRole("button", { name: "UPI", exact: true }).click();
    await c.getByRole("button", { name: /^Record .* by UPI$/ }).click();
    await expect(region(c, "Customer").getByText(/19 points/)).toBeVisible(); // 9 for the dishes, 10 for coming with a code
  });

  await test.step("Money back stays here as store credit, and pays the next bill", async () => {
    await c.getByRole("button", { name: "Give money back" }).click();
    await dialog(c).getByLabel("Amount").fill("200");
    await dialog(c).getByLabel(/^Keep it here as store credit/).check();
    await dialog(c).getByLabel("Reason").fill("Rice was cold");
    await look(c, "refund-credit");
    await dialog(c).getByRole("button", { name: "Give money back" }).click();
    await expect(c.getByText("Waiting for a Manager")).toBeVisible();
    await go(m, "Approvals");
    await m.getByRole("button", { name: /^Approve: Refund ₹200 as store credit/ }).click();
    await expect(m.getByText("Nothing is waiting for you.")).toBeVisible();
    await expect(region(c, "Customer").getByText(/₹200 store credit/)).toBeVisible();
    await look(c, "bill-with-credit");
    const { id } = (await ask<{ customers: Named[] }>(c, "GET", "customers/find?text=Arun")).customers[0]!;
    const order = await ask<Named>(c, "POST", "orders", { key: crypto.randomUUID(), kind: "takeaway", guest_name: "" });
    await cook(order.id, 1);
    await ask(c, "PUT", `orders/${order.id}/customer`, { customer_id: id });
    const next = await ask<Bill>(c, "POST", `orders/${order.id}/bill`);
    await c.goto(`/staff/bills/${next.id}`);
    await c.getByRole("button", { name: /^Issue the bill/ }).click();
    await c.getByLabel("Another way (optional)").selectOption({ label: "Store credit, ₹200" });
    await c.getByRole("button", { name: "Record ₹200 by Store credit" }).click();
    await expect(c.getByText(/^Take the rest/)).toBeVisible();
    await c.getByLabel("Another way (optional)").selectOption("points");
    await c.getByRole("button", { name: /^Record ₹1\d by Points$/ }).click();
    await expect(c.getByText(/^Take the rest/)).toBeVisible();
    await expect(region(c, "Customer").getByText(/^0 points/)).toBeVisible();
    await look(c, "pay-mixed");
  });

  await test.step("The customer’s page tells it all", async () => {
    await go(m, "Customers");
    await expect(m.getByRole("cell", { name: "Arun Das" })).toBeVisible();
    await look(m, "customers");
    await m.getByRole("link", { name: "Nila Bose" }).click();
    await expect(m.getByText("1 guest came with it.")).toBeVisible();
    await expect(m.getByText("MONSOON10, used once")).toHaveCount(1);
    await expect(m.getByText("42, worth ₹42")).toBeVisible(); // 27 and 15 for the friend
    await m.getByRole("button", { name: "Correct the points" }).click();
    await dialog(m).getByLabel("Add or take off").fill("-2");
    await dialog(m).getByLabel("Why").fill("Counted twice");
    await dialog(m).getByRole("button", { name: "Save" }).click();
    await expect(m.getByText("40, worth ₹40")).toBeVisible();
    await look(m, "customer");
    await go(m, "Vouchers", "Vouchers and happy hours");
    await expect(m.getByText("1 of 1")).toBeVisible();
    await look(m, "vouchers");
    await go(m, "Gift cards");
    await expect(m.getByText("Paid by Cash")).toBeVisible();
    await look(m, "gift-cards");
  });

  await test.step("A message goes to everybody who can be reached", async () => {
    await go(m, "Messages to customers");
    await m.getByLabel("Message", { exact: true }).fill("Mango week starts on Monday.");
    await m.getByRole("button", { name: "Send the message" }).click();
    await expect(m.getByText("This goes to 1 person by email now.")).toBeVisible();
    await look(m, "letters");
    await m.getByRole("button", { name: "Yes, send it to 1" }).click();
    await expect(m.getByText("of 1 sent")).toBeVisible();
    await m.getByLabel("Message", { exact: true }).fill("Once more, mango week!");
    await m.getByRole("button", { name: "Send the message" }).click();
    await m.getByRole("button", { name: "Yes, send it to 1" }).click();
    await expect(m.getByText(/hour/).last()).toBeVisible();
  });

  await test.step("On the website: an account with a friend’s code", async () => {
    const guest = await visit(browser, "phone", "/account");
    const g = guest.page;
    await g.getByRole("button", { name: "New here" }).click();
    await g.getByLabel("Your name").fill("Tara Sen");
    await g.getByLabel("Phone number").fill("9000011111");
    await g.getByLabel("Code of a friend (optional)").fill(code);
    await g.getByLabel("Password").fill("lake-of-stars-7");
    await g.getByLabel(/I agree to the/).check();
    await look(g, "site-sign-up-friend");
    await g.getByRole("button", { name: "Make the account" }).click();
    await expect(g.getByRole("heading", { name: "Your points" })).toBeVisible();
    await expect(g.getByText("Your code for friends:")).toBeVisible();
    await look(g, "site-points");
    await g.getByRole("button", { name: "Change details" }).click();
    await dialog(g).getByLabel("No messages about offers").check();
    await dialog(g).getByRole("button", { name: "Save" }).click();
    await expect(dialog(g)).toHaveCount(0);
    await g.getByRole("button", { name: "Change details" }).click();
    await expect(dialog(g).getByLabel("No messages about offers")).toBeChecked();
    await g.goto("/no-more/wrong");
    await g.getByRole("button", { name: "Stop these messages" }).click();
    await expect(g.getByRole("alert")).toBeVisible();
    await look(g, "site-no-more");
    expect(guest.problems).toEqual([]);
  });

  expect(manager.problems).toEqual([]);
  expect(cashier.problems).toEqual([]);
});
