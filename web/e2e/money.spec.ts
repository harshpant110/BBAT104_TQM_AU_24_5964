import { expect, type Locator, type Page, test } from "@playwright/test";
import { apiOf, ask, go, look, signIn, visit } from "./people";

const dialog = (page: Page): Locator => page.getByRole("dialog");
const tab = (page: Page, name: string): Promise<void> => page.getByRole("tab", { name, exact: true }).click();
const LIVE = { timeout: 2500 }; // everyone sees a change within about two seconds (ALL-012)
type Named = { id: number; name: string };

test("money: part payments and dues, expenses, the till, the books and every report", async ({ browser }) => {
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram");
  await expect(m.getByRole("heading", { level: 1, name: "Manager workspace" })).toBeVisible();
  const { categories } = await ask<{ categories: Named[] }>(m, "POST", "menu/categories", { name: "Mains" });
  const thali = await ask<Named>(m, "POST", "menu/dishes", { category_id: categories[0]!.id, name: "Thali", price: 30000, food_type: "veg" });

  const cashier = await visit(browser, "tablet");
  const c = cashier.page;
  await signIn(c, "meera");
  await expect(c.getByRole("heading", { level: 1, name: "Cashier workspace" })).toBeVisible();
  const order = async (quantity: number) => {
    const made = await ask<Named>(c, "POST", "orders", { key: crypto.randomUUID(), kind: "takeaway", guest_name: "" });
    await ask(c, "POST", `orders/${made.id}/send`, { key: crypto.randomUUID(), items: [{ dish_id: thali.id, quantity }] });
  };

  const owner = await visit(browser);
  const o = owner.page;
  await test.step("The Owner sets the limits and the GST details", async () => {
    await signIn(o, "asha");
    await go(o, "Settings");
    await o.goto("/staff/settings/tax");
    await o.getByLabel("GSTIN", { exact: true }).fill("29AAPFU0939F1ZR");
    await o.getByLabel("State of registration").selectOption("29 · Karnataka");
    await o.getByRole("button", { name: /^Save/ }).first().click();
    await expect(o.getByText(/saved/i).first()).toBeVisible();
    await look(o, "money-gst");
    await o.getByRole("link", { name: "Limits and cash rules" }).click();
    await o.getByLabel("Highest cashier discount (%)").fill("15");
    const saved = () => o.waitForResponse((answer) => answer.request().method() === "PUT" && answer.url().endsWith("/money-rules") && answer.ok());
    await Promise.all([saved(), o.getByRole("button", { name: "Save", exact: true }).first().click()]);
    await o.getByText("More details").click();
    await o.getByLabel("Expenses above").fill("5000");
    await o.getByLabel("Expenses a cashier may write down alone, per day").fill("50");
    await o.getByLabel("Sales target for a day").fill("800");
    await look(o, "money-rules");
    await Promise.all([saved(), o.getByRole("button", { name: "Save", exact: true }).last().click()]);
  });

  const till = c.getByRole("region", { name: "My till shift" });
  await test.step("Part is paid, the rest stays on the guest's account", async () => {
    await c.reload();
    await expect(c.getByRole("region", { name: "Approval limits" })).toContainText("15%");
    await c.getByLabel("Opening float").fill("2000");
    await c.getByRole("button", { name: "Open my shift" }).click();
    await expect(till).toContainText("₹2,000");
    await order(2);
    await go(c, "Orders", "Billing");
    await c.getByRole("button", { name: "Collect Payment" }).click();
    const sheet = c.getByRole("dialog", { name: /^Record a payment/ });
    await sheet.getByRole("button", { name: /^More options/ }).click();
    await sheet.getByRole("button", { name: "Add customer" }).click();
    const add = c.getByRole("dialog", { name: "Add customer" });
    await add.getByLabel("Name", { exact: true }).fill("Nila Bose");
    await add.getByLabel("Phone", { exact: true }).fill("98765 43210");
    await add.getByRole("button", { name: "Add customer" }).click();
    await expect(add).toHaveCount(0);
    await expect(sheet).toContainText("Nila Bose");
    await sheet.getByRole("button", { name: "Other", exact: true }).click();
    await sheet.getByLabel("Amount received").fill("100");
    await expect(sheet.getByText("Part payment: ₹530.00 will stay due and the bill remains unpaid.")).toBeVisible();
    await sheet.getByRole("button", { name: /^Record partial payment/ }).click();
    await expect(c.getByText("Part payment of ₹100.00 recorded. ₹530.00 is still due.")).toBeVisible();
    await c.keyboard.press("Escape");
    await go(c, "Customers");
    await c.getByRole("link", { name: "Customer dues" }).click();
    const due = c.getByRole("article", { name: /^Bill #NC-/ });
    await expect(due).toContainText("of ₹630.00 · paid ₹100.00");
    await expect(due.getByRole("link", { name: "Remind on WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/919876543210\?text=Hello%20Nila/);
    await look(c, "money-owed");
  });

  await test.step("Expenses from the till, the box and the bank", async () => {
    const expense = async (page: Page, amount: string, category: string, note: string) => {
      await page.getByLabel("Expense category").fill(category);
      await page.getByLabel("Expense amount").fill(amount);
      await page.getByLabel("Expense note").fill(note);
      await page.getByRole("button", { name: /^(Add expense|Submit for approval)$/ }).click();
      await expect(page.getByLabel("Expense amount")).toHaveValue("");
    };
    await go(c, "Accounting");
    await expect(c.getByRole("tab")).toHaveText(["Expenses", "Petty Cash"]); // the books are not for the Cashier
    await c.getByLabel("Paid from till").check();
    await expense(c, "250", "Cleaning", "Soap and cloths");
    await expect(c.getByText("Expense of ₹250.00 sent for approval.")).toBeVisible();
    await expect(c.getByText("Awaiting approval")).toBeVisible();
    await tab(c, "Petty Cash");
    await c.getByLabel("Top-up amount").fill("1000");
    await c.getByLabel("Top-up note").fill("Taken out at the bank");
    await c.getByRole("button", { name: "Add to box" }).click();
    await expect(c.getByText("Added ₹1,000.00 to the box.")).toBeVisible();

    await go(m, "Accounting");
    await m.getByRole("button", { name: "Reject" }).click(); // looks, and thinks again
    await look(m, "expense-reject");
    await m.keyboard.press("Escape");
    await m.getByRole("button", { name: "Approve" }).click();
    await expect(m.getByText("Awaiting approval")).toHaveCount(0);
    await expense(m, "4800", "Repairs", "Oven door");
    await expense(m, "999", "Repairs", "The same again");
    await m.getByRole("button", { name: "Void", exact: true }).first().click();
    await dialog(m).getByRole("button", { name: "Entered twice" }).click();
    await dialog(m).getByRole("button", { name: "Void expense" }).click();
    await expect(m.getByText("Total (approved)").locator("..")).toContainText("₹5,050.00");
    await look(m, "expenses");
    await tab(m, "Petty Cash");
    await m.getByLabel("Voucher amount").fill("120");
    await m.getByLabel("Voucher category").fill("Transport");
    await m.getByLabel("Paid to").fill("Rickshaw");
    await m.getByRole("button", { name: "Pay out" }).click();
    await expect(m.getByText("₹880.00", { exact: true })).toBeVisible();
    await look(m, "petty-cash");
    await c.getByLabel("Counted cash").fill("870");
    await c.getByRole("button", { name: "Record count" }).click();
    await expect(c.getByText("Recorded a difference of -₹10.00.")).toBeVisible();
    await expect(c.getByText("₹870.00", { exact: true })).toBeVisible();
    await look(c, "petty-count");
  });

  await test.step("The rest is paid in cash, the till and the day are closed", async () => {
    await go(c, "Customers");
    await c.getByRole("link", { name: "Customer dues" }).click();
    await c.getByRole("button", { name: "Record payment" }).click();
    const sheet = c.getByRole("dialog", { name: /^Record a payment/ });
    await expect(sheet.getByText("Discount and coupon are locked until this bill is settled.")).toBeVisible();
    await sheet.getByRole("button", { name: "Cash", exact: true }).click();
    await sheet.getByLabel("Amount received (cash)").fill("600");
    await expect(sheet.getByRole("button", { name: "Complete payment · change ₹70.00" })).toBeVisible();
    await look(c, "money-change");
    await sheet.getByRole("button", { name: /^Complete payment/ }).click();
    await expect(sheet.getByText("Payment status: PAID")).toBeVisible();
    await sheet.getByRole("button", { name: "Done", exact: true }).click();
    await expect(c.getByText("No one owes anything for these filters.")).toBeVisible();

    // Another one leaves without paying, so that something stays owed
    await order(1);
    await go(c, "Home", "Cashier workspace");
    await till.getByLabel("Cash counted in the drawer").fill("2280");
    await expect(till).toContainText("₹2,280.00"); // 2,000 + 530 − 250
    await till.getByRole("button", { name: "Count and close my shift" }).click();
    await expect(till).toContainText("Waiting for approval");
    await go(m, "Home", "Manager workspace");
    const counts = m.getByRole("region", { name: "Till counts to approve" });
    await counts.getByRole("button", { name: "Review" }).click();
    await look(m, "tills");
    await dialog(m)
      .or(counts)
      .getByRole("button", { name: /^Approve/ })
      .last()
      .click();
    await expect(counts).toContainText("No till counts are waiting for approval.");
    await expect(till.getByRole("button", { name: "Open my shift" })).toBeVisible(LIVE);

    await go(m, "Accounting");
    await tab(m, "Cash Close");
    await m.getByRole("textbox", { name: "Opening float" }).fill("2000");
    await m.getByLabel("Counted cash").fill("2280");
    await expect(m.getByText("Balanced")).toBeVisible();
    await m.getByRole("button", { name: "Close day" }).click();
    await expect(m.getByText("No closed days yet.")).toHaveCount(0);
    await look(m, "cash-close");
  });

  await test.step("The Owner reads the books", async () => {
    await go(o, "Accounting");
    await expect(o.getByRole("tab")).toHaveCount(9);
    await tab(o, "Profit & Loss");
    // 630 taken, 30 of it tax, 5,170 spent
    await expect(o.getByRole("main")).toContainText(/Collected from 1 paid orders \(excl\. tips\)\s*₹630\.00/);
    await expect(o.getByRole("main")).toContainText(/Net profit\s*-₹4,570\.00/);
    await look(o, "profit");
    await tab(o, "Balance Sheet");
    await expect(o.getByText("Management snapshot built from POS records, not a statutory balance sheet.")).toBeVisible();
    await look(o, "balance");
    await tab(o, "Budgets");
    for (const [name, amount] of [
      ["Repairs", "4000"],
      ["Rent", "60000"],
    ] as const) {
      await o.getByLabel("Expense category").fill(name);
      await o.getByLabel("Budget", { exact: true }).fill(amount);
      await o.getByRole("button", { name: "Set budget" }).click();
      await expect(o.getByRole("row", { name: new RegExp(`^${name}`) })).toBeVisible();
    }
    await expect(o.getByRole("row", { name: /^Repairs/ })).toContainText("120%");
    await expect(o.getByText("Spending with no budget: Cleaning (₹250.00), Transport (₹120.00)")).toBeVisible();
    await look(o, "budgets");
    await tab(o, "Bank");
    const today = new Date().toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata" });
    const file = `Date,Narration,Debit,Credit\n${today},NEFT OVEN SERVICE,"4,800.00",\n${today},CASH AT MACHINE,1000,\n${today},UPI SETTLEMENT,,2500.50\n`;
    await o.locator("input[type=file]").setInputFiles({ name: "bank.csv", mimeType: "text/csv", buffer: Buffer.from(file) });
    await expect(o.getByText("Imported 3 line(s), matched 1")).toBeVisible();
    await expect(o.getByRole("row", { name: /NEFT OVEN SERVICE/ })).toContainText("Repairs · Oven door");
    await o
      .getByRole("row", { name: /CASH AT MACHINE/ })
      .getByRole("button", { name: "Match" })
      .click();
    await expect(o.getByText("No unmatched expenses nearby")).toBeVisible();
    await o
      .getByRole("row", { name: /CASH AT MACHINE/ })
      .getByRole("button", { name: "Ignore" })
      .click();
    await expect(o.getByRole("row", { name: /CASH AT MACHINE/ })).toContainText("Ignored");
    await look(o, "bank");
    await tab(o, "Gst");
    await expect(o.getByRole("row", { name: /^Total/ })).toContainText("₹30.00");
    await look(o, "books-gst");
    await tab(o, "Branches");
    await expect(o.getByRole("row").nth(1)).toContainText("₹630.00");
  });

  await test.step("Every report opens and downloads, and one goes out by email", async () => {
    await go(o, "Reports");
    const { reports } = await o.evaluate(
      async () => (await fetch(`/api/t/${sessionStorage.getItem("tab")}/reports`)).json() as Promise<{ reports: { code: string; name: string }[] }>,
    );
    const api = await apiOf(o);
    expect(reports.length).toBeGreaterThan(24);
    const met = new Set<string>();
    for (const section of ["Overview", "Sales", "Payments", "Orders", "Inventory", "Staff", "GST"]) {
      await tab(o, section);
      await expect(o.getByRole("tab", { name: section, exact: true })).toHaveAttribute("aria-selected", "true");
      const reportsHere = o.getByRole("group", { name: "Reports in this section" });
      const list = reportsHere.getByRole("button");
      await expect(list.first()).toBeVisible();
      for (const name of await list.allTextContents()) {
        met.add(name);
        await reportsHere.getByRole("button", { name, exact: true }).click();
        await expect(o.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
        await expect(o.getByText("Loading")).toHaveCount(0);
      }
      await look(o, `reports-${section.toLowerCase()}`);
    }
    expect(reports.filter((one) => !met.has(one.name))).toEqual([]);
    for (const { code } of reports)
      for (const kind of ["csv", "xlsx", "pdf"])
        expect((await o.request.get(`${api}reports/files/${code}.${kind}`)).status(), `${code}.${kind}`).toBe(code === "counts" ? 422 : 200); // usage between counts needs a count first
    const [file] = await Promise.all([o.waitForEvent("download"), o.getByRole("link", { name: "Excel" }).click()]);
    expect(file.suggestedFilename()).toMatch(/\.xlsx$/);

    await o.getByLabel("Frequency").selectOption("Monthly");
    await o.getByLabel("File format").selectOption("PDF");
    await o.getByLabel("Recipients").fill("books@example.com, asha@example.com");
    await o.getByRole("button", { name: "Schedule", exact: true }).click();
    await expect(o.getByText("Schedule created")).toBeVisible();
    await o.getByRole("button", { name: "Send now" }).click();
    await expect(o.getByText("The mail server did not take the email. Try again later.")).toBeVisible(); // there is none in this walkthrough
    await o.getByRole("button", { name: "Pause" }).click();
    await expect(o.getByRole("button", { name: "Resume" })).toBeVisible();
    await look(o, "report-mails");
    o.once("dialog", (question) => question.accept());
    await o.getByRole("button", { name: "Delete" }).click();
    await expect(o.getByRole("button", { name: "Resume" })).toHaveCount(0);
  });

  await test.step("Every part of a page has its own address: reload, Back, Forward and old links lead to it", async () => {
    const at = (name: string) => expect(o.getByRole("tab", { name, exact: true })).toHaveAttribute("aria-selected", "true");
    await go(o, "Accounting");
    await tab(o, "Budgets");
    await tab(o, "Bank");
    await expect(o).toHaveURL(/\/accounting\?tab=bank$/);
    await o.reload();
    await at("Bank");
    await o.goBack();
    await at("Budgets");
    await o.goBack();
    await at("Expenses");
    await o.goForward();
    await at("Budgets");
    for (const [old, now, name] of [
      ["petty-cash", "accounting?tab=box", "Petty Cash"],
      ["days", "accounting?tab=close", "Cash Close"],
      ["staff-times", "team?tab=leave", "Leave"],
      ["shifts", "team?tab=schedule", "Schedule"],
      ["wages", "team?tab=payroll", "Payroll"],
      ["letters", "marketing?tab=campaigns", "Campaigns"],
      ["documents", "operations?tab=documents", "Documents"],
    ] as const) {
      const page = old === "wages" ? o : m; // only the Owner pays wages
      await page.goto(`/staff/${old}`);
      await expect(page).toHaveURL(new RegExp(`/staff/${now.replace("?", "\\?")}$`));
      await expect(page.getByRole("tab", { name, exact: true })).toHaveAttribute("aria-selected", "true");
    }
    await go(c, "Orders", "Billing");
    await tab(c, "Order History");
    await tab(c, "Takeaway");
    await expect(c).toHaveURL(/\/orders\?tab=history&filter=takeaway$/);
    await c.reload();
    await expect(c.getByRole("tab", { name: "Takeaway", exact: true })).toHaveAttribute("aria-selected", "true");
    await c.goBack();
    await expect(c.getByRole("tab", { name: "Takeaway", exact: true })).toHaveAttribute("aria-selected", "false");
    await c.goto("/staff/accounting?tab=profit"); // not hers: she lands on the first part she may see
    await expect(c.getByRole("tab", { name: "Expenses", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(c.getByRole("tab", { name: "Profit & Loss" })).toHaveCount(0);
  });

  await test.step("The Owner arranges the dashboard, and it stays like that", async () => {
    await go(o, "Dashboard", /Asha/);
    await expect(o.getByRole("link", { name: /^Today's Revenue ₹630\.00/ })).toBeVisible();
    await o.getByRole("button", { name: "Customize" }).click();
    await o.getByRole("button", { name: "Hide Order channels" }).click();
    await o.getByRole("button", { name: "Move Revenue and waste charts up" }).click();
    const kept = o.waitForResponse((answer) => answer.request().method() === "PUT" && answer.request().postDataJSON().days === 7);
    await o.getByLabel("Chart period").selectOption("Last 7 days");
    await look(o, "dashboard-customize");
    await o.getByRole("region", { name: "Customize dashboard" }).getByRole("button", { name: "Done" }).click();
    await expect(o.getByRole("heading", { name: /last 7 days/ }).first()).toBeVisible();
    await expect(o.getByRole("heading", { name: "Order channels" })).toHaveCount(0);
    await kept;
    await o.reload();
    await expect(o.getByRole("heading", { name: /last 7 days/ }).first()).toBeVisible();
    await expect(o.getByRole("heading", { name: "Order channels" })).toHaveCount(0);
    await look(o, "dashboard");
    const phone = await visit(browser, "phone");
    const p = phone.page;
    await signIn(p, "asha");
    await go(p, "Dashboard", /Asha/);
    await look(p, "phone-dashboard");
    for (const one of ["Expenses", "Petty Cash", "Cash Close", "Profit & Loss", "Balance Sheet", "Budgets", "Bank", "Gst", "Branches"]) {
      await p.goto("/staff/accounting");
      await tab(p, one);
      await look(p, `phone-books-${one.replaceAll(/\W+/g, "-").toLowerCase()}`);
    }
    await p.goto("/staff/reports?show=bills");
    await expect(p.getByRole("heading", { level: 2, name: /day book/ })).toBeVisible();
    await look(p, "phone-reports");
    expect(phone.problems).toEqual([]);
  });

  for (const visitor of [manager, cashier, owner]) expect(visitor.problems).toEqual([]);
});
