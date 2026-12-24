import { expect, type Locator, type Page, test } from "@playwright/test";
import { ask, go, look, signIn, visit } from "./people";

const dialog = (page: Page): Locator => page.getByRole("dialog");
type Named = { id: number; name: string };
type Bill = { id: number; due: number; figures: { total: number } };

test("money: other ways to pay, guests who pay later, handing a till over, expenses and the books", async ({ browser }) => {
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram");
  await expect(m.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  const { categories } = await ask<{ categories: Named[] }>(m, "POST", "menu/categories", { name: "Mains" });
  const thali = await ask<Named>(m, "POST", "menu/dishes", { category_id: categories[0]!.id, name: "Thali", price: 30000, food_type: "veg" });

  const cashier = await visit(browser, "tablet");
  const c = cashier.page;
  await signIn(c, "meera");
  await expect(c.getByRole("heading", { level: 1 })).toBeVisible();
  const order = async (quantity: number, guest = {}) => {
    const made = await ask<Named>(c, "POST", "orders", { key: crypto.randomUUID(), kind: "takeaway", guest_name: "", ...guest });
    await ask(c, "POST", `orders/${made.id}/send`, { key: crypto.randomUUID(), items: [{ dish_id: thali.id, quantity }] });
    return ask<Bill>(c, "POST", `orders/${made.id}/bill`);
  };

  await test.step("The Owner sets the limits and the GST details", async () => {
    const owner = await visit(browser);
    const o = owner.page;
    await signIn(o, "asha");
    await go(o, "Restaurant");
    await o.getByLabel("GST registration").selectOption("regular");
    await o.getByLabel("GSTIN").first().fill("29AAPFU0939F1ZR");
    await o.getByLabel("State where guests are served").selectOption({ label: "Karnataka" });
    await expect(o.getByLabel("HSN or SAC code")).toHaveValue("996331");
    await o.getByRole("button", { name: "Save details" }).click();
    await expect(o.getByText("Saved")).toBeVisible();
    await look(o, "money-gst");
    await go(o, "Money rules");
    await o.getByLabel("The most anyone can take off a bill, in percent").fill("50");
    await o.getByLabel("You approve expenses above").fill("5000");
    await o.getByRole("region", { name: "Limits for everyone" }).getByRole("button", { name: "Save", exact: true }).click();
    await expect(o.getByText("Saved")).toBeVisible();
    await look(o, "money-rules");
    expect(owner.problems).toEqual([]);
    await o.context().close();
  });

  await test.step("Part by wallet, and the rest later", async () => {
    await go(c, "My till");
    await c.getByLabel("Cash in the drawer now").fill("2000");
    await c.getByRole("button", { name: "Open my till" }).click();
    await expect(c.getByText("Cash that should be in the drawer")).toBeVisible();
    const bill = await order(2);
    await go(c, "Billing");
    await c.goto(`/staff/bills/${bill.id}`);
    await c.getByText("Guest’s name, phone or firm on the bill").click();
    await c.getByLabel("Name", { exact: true }).fill("Nila Bose");
    await c.getByLabel("Phone", { exact: true }).fill("98765 43210");
    await c.getByRole("button", { name: "Put on the bill" }).click();
    await expect(c.getByText("Nila Bose 98765 43210")).toBeVisible();
    await c.getByRole("button", { name: /^Issue the bill/ }).click();
    await c.getByLabel("Another way (optional)").selectOption({ label: "Wallet" });
    await c.getByLabel("Amount").fill("100");
    await c.getByRole("button", { name: "Record ₹100 by Wallet" }).click();
    await expect(c.getByText("Take the rest, ₹530")).toBeVisible();
    await c.getByText("They pay later").click();
    await look(c, "money-pay-later");
    await c.getByRole("button", { name: "Let Nila Bose pay later" }).click();
    await expect(c.getByText(/Pays later, since/)).toBeVisible();
    await go(c, "Money owed");
    await expect(c.getByText("₹530 is owed by 1 known guest.")).toBeVisible();
    await expect(c.getByRole("link", { name: "Remind on WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/919876543210\?text=Hello%20Nila/);
    await look(c, "money-owed");
  });

  await test.step("Expenses from the till, the box and the bank", async () => {
    await go(c, "Expenses");
    await c.getByRole("button", { name: "Write down an expense" }).click();
    await dialog(c).getByLabel("Amount").fill("250");
    await dialog(c).getByLabel("Category").selectOption({ label: "Cleaning" });
    await dialog(c).getByLabel("What for").fill("Soap and cloths");
    await look(c, "expense-form");
    await dialog(c).getByRole("button", { name: "Write it down" }).click();
    await expect(dialog(c).getByText("It counts once a Manager approves it.")).toBeVisible();
    await dialog(c).getByRole("button", { name: "Done" }).click();
    await expect(c.getByRole("cell", { name: "Cleaning" })).toBeVisible();

    await go(c, "Petty cash");
    await c.getByRole("button", { name: "Put money in" }).click();
    await dialog(c).getByLabel("Amount").fill("1000");
    await dialog(c).getByLabel("Where it comes from").fill("Taken out at the bank");
    await dialog(c).getByRole("button", { name: "Put it in" }).click();
    await expect(c.getByRole("cell", { name: /Put in/ })).toBeVisible();

    await go(m, "Approvals");
    await m.getByRole("button", { name: /^Approve: Expense of ₹250 for Cleaning, paid from the till/ }).click();
    await expect(m.getByText("Nothing is waiting for you.")).toBeVisible();
    await go(m, "Expenses");
    for (const [amount, category, note, from] of [["120", "Transport", "Rickshaw to the market", "Petty cash"], ["4800", "Repairs", "Oven door", "Bank or other"]] as const) {
      await m.getByRole("button", { name: "Write down an expense" }).click();
      await dialog(m).getByRole("button", { name: from }).click();
      await dialog(m).getByLabel("Amount").fill(amount);
      await dialog(m).getByLabel("Category").selectOption({ label: category });
      await dialog(m).getByLabel("What for").fill(note);
      await dialog(m).getByRole("button", { name: "Write it down" }).click();
      await expect(dialog(m)).toHaveCount(0);
    }
    await expect(m.getByRole("region", { name: "Spent" }).getByText("₹5,170")).toBeVisible();
    await look(m, "expenses");
    await m.getByRole("link", { name: "Categories and limit" }).click();
    await m.getByLabel("What a cashier may spend in a day without asking").fill("500");
    await m.getByRole("button", { name: "Add a category" }).click();
    await m.getByLabel("Category 12").fill("Flowers");
    await look(m, "expense-setup");
    await m.getByRole("button", { name: "Save", exact: true }).click();
    await expect(m.getByLabel("Category 5")).toHaveValue("Flowers"); // in its place in the alphabet

    await go(c, "Petty cash");
    await c.getByRole("button", { name: "Count the box" }).click();
    await dialog(c).getByLabel("Money you counted").fill("870");
    await expect(dialog(c).getByText("₹10 is missing.")).toBeVisible();
    await dialog(c).getByLabel("What you know about it").fill("Parking, no receipt");
    await dialog(c).getByRole("button", { name: "Save the count" }).click();
    await expect(c.getByRole("region", { name: "In the box" }).getByText("₹870")).toBeVisible();
    await look(c, "petty-cash");
  });

  await test.step("The till goes to the next cashier", async () => {
    const bill = await order(1);
    await ask(c, "POST", `bills/${bill.id}/issue`, { total: bill.figures.total });
    await go(c, "My till");
    await c.getByRole("button", { name: "Count and close" }).click();
    await expect(dialog(c).getByText(/Not paid yet: .*₹315/)).toBeVisible();
    await dialog(c).getByLabel("Cash you counted").fill("1750");
    await expect(dialog(c).getByText("It matches.")).toBeVisible();
    await look(c, "till-count");
    await dialog(c).getByRole("button", { name: "Send to the Manager" }).click();
    await expect(c.getByText("Waiting for approval")).toBeVisible();
    await go(m, "Tills");
    await m.getByRole("button", { name: "Approve and close" }).click();
    await expect(m.getByRole("link", { name: "Excel" })).toHaveAttribute("href", /settlement\.xlsx$/);
    await look(m, "tills");
  });

  await test.step("The Owner reads the books", async () => {
    const owner = await visit(browser);
    const o = owner.page;
    await signIn(o, "asha");
    await go(o, "Money owed");
    await expect(o.getByText("₹845 is owed")).toBeVisible();
    await expect(o.getByText("Nila")).toHaveCount(0);
    await go(o, "Profit and loss");
    await expect(o.getByRole("region", { name: "What is left" }).getByText("₹4,270")).toBeVisible(); // 900 of revenue, 5,170 spent
    await expect(o.getByText(/nobody knows what these dishes cost to make/)).toBeVisible();
    await look(o, "profit");
    await o.getByRole("button", { name: "Balance" }).click();
    await expect(o.getByText("Owed by guests")).toBeVisible();
    await look(o, "balance");
    await o.getByRole("button", { name: "Journal" }).click();
    await expect(o.getByRole("link", { name: "Excel" })).toHaveAttribute("href", /journal\.xlsx\?since=/);
    await go(o, "Budgets");
    await o.getByLabel("Budget for Repairs").fill("4000");
    await o.getByLabel("Budget for Rent").fill("60000");
    await o.getByRole("button", { name: "Save the budgets" }).click();
    await expect(o.getByText("₹800 over")).toBeVisible();
    await look(o, "budgets");
    await go(o, "Bank statement");
    const today = new Date().toLocaleDateString("en-GB");
    const file = `Date,Narration,Debit,Credit\n${today},NEFT OVEN SERVICE,"4,800.00",\n${today},CASH AT MACHINE,1000,\n${today},UPI SETTLEMENT,,2500.50\n`;
    await o.getByLabel("File from your bank, CSV or Excel").setInputFiles({ name: "bank.csv", mimeType: "text/csv", buffer: Buffer.from(file) });
    await o.getByRole("button", { name: "Look at the file" }).click();
    await o.getByRole("button", { name: "Load 3 lines" }).click();
    await expect(o.getByText("Loaded 3 lines, 1 matched by themselves.")).toBeVisible();
    await expect(o.getByRole("cell", { name: "CASH AT MACHINE", exact: true })).toBeVisible();
    await look(o, "bank");
    await o.getByRole("button", { name: /^Set aside CASH AT MACHINE/ }).click();
    await expect(o.getByText("Every amount that went out this year belongs to something.")).toBeVisible();
    await o.getByRole("button", { name: "Matched" }).click();
    await expect(o.getByText("Repairs")).toBeVisible();
    expect(owner.problems).toEqual([]);
    await o.context().close();
  });

  await test.step("Every report opens and downloads, and one goes out by email", async () => {
    const owner = await visit(browser);
    const o = owner.page;
    await signIn(o, "asha");
    await go(o, "Reports");
    const { reports } = await o.evaluate(async () => (await fetch("/api/reports")).json() as Promise<{ reports: { code: string; name: string }[] }>);
    expect(reports.length).toBeGreaterThan(24);
    for (const { code, name } of reports) {
      await o.getByRole("navigation", { name: "Reports" }).getByRole("button", { name, exact: true }).click();
      await expect(o.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
      await expect(o.getByRole("link", { name: "PDF" })).toHaveAttribute("href", new RegExp(`/${code}\\.pdf\\?since=`));
      if (["summary", "hours", "gst", "invoices", "cashiers"].includes(code)) await look(o, `report-${code}`);
    }
    const [file] = await Promise.all([o.waitForEvent("download"), o.getByRole("link", { name: "Excel" }).click()]);
    expect(file.suggestedFilename()).toMatch(/\.xlsx$/);
    await o.getByRole("link", { name: "Reports by email" }).click();
    await o.getByRole("button", { name: "Set up an email" }).click();
    await dialog(o).getByLabel("Report").selectOption({ label: "GST: Invoice register" });
    await dialog(o).getByLabel("When").selectOption("month");
    await dialog(o).getByLabel("To").fill("books@example.com, asha@example.com");
    await dialog(o).getByRole("button", { name: "Save" }).click();
    await expect(o.getByText("books@example.com, asha@example.com")).toBeVisible();
    await o.getByRole("button", { name: "Send now" }).click();
    await expect(o.getByText("The mail server did not take the email. Try again later.")).toBeVisible(); // there is none in this walkthrough
    await look(o, "report-mails");
    await o.getByRole("button", { name: "Switch off" }).click();
    await expect(o.getByText("Off", { exact: true })).toBeVisible();
    await o.getByRole("button", { name: "Remove" }).click();
    await expect(o.getByText("No emails are set up.")).toBeVisible();

    await go(o, "Money rules");
    await o.getByLabel("Sales target for a day").fill("800");
    await o.getByRole("button", { name: "Save what I am told" }).click();
    await expect(o.getByText("Saved")).toBeVisible();
    await go(o, "Today");
    const unusual = o.getByRole("region", { name: "What stands out" });
    await expect(unusual.getByText("The target of ₹800 was reached: ₹900")).toBeVisible();
    await expect(o.getByText("₹900 of ₹800, reached")).toBeVisible();
    await look(o, "today-owner");
    await unusual.getByRole("button", { name: "I have seen this" }).click();
    await expect(unusual).toHaveCount(0);
    await o.getByRole("button", { name: "Arrange" }).click();
    await dialog(o).getByRole("checkbox", { name: "The running service" }).click();
    await dialog(o).getByRole("button", { name: "Move up: Revenue over time" }).click();
    await look(o, "today-arrange");
    await dialog(o).getByRole("button", { name: "Save" }).click();
    await expect(o.getByText("Bookings", { exact: true })).toHaveCount(1); // only in the menu now
    await o.getByRole("button", { name: "12 months" }).click();
    await expect(o.getByRole("button", { name: "12 months" })).toHaveAttribute("aria-pressed", "true");
    await look(o, "today-own");
    const phone = await visit(browser, "phone");
    await signIn(phone.page, "asha");
    await expect(phone.page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    await look(phone.page, "today-phone");
    await phone.page.goto("/staff/reports?show=bills");
    await expect(phone.page.getByLabel("Report", { exact: true })).toHaveValue("bills");
    await look(phone.page, "report-phone");
    for (const visitor of [owner, phone]) expect(visitor.problems).toEqual([]);
  });

  for (const visitor of [manager, cashier]) expect(visitor.problems).toEqual([]);
});
