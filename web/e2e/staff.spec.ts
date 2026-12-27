import { expect, type Locator, type Page, test } from "@playwright/test";
import { go, look, signIn, visit } from "./people";

const dialog = (page: Page): Locator => page.getByRole("dialog");
const tab = (page: Page, name: string): Promise<void> => page.getByRole("tab", { name, exact: true }).click();
const day = (back: number) => {
  const date = new Date(Date.now() - back * 86_400_000 - 4 * 3_600_000); // a working day begins at four in the morning
  return date.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
};

test("staff: accounts, the plan, the clock, leave, wages, and the rights of one person", async ({ browser }) => {
  const manager = await visit(browser);
  const waiter = await visit(browser, "phone");
  const owner = await visit(browser);
  const m = manager.page;
  const w = waiter.page;
  const o = owner.page;
  const row = (name: string) => o.getByRole("row", { name: new RegExp(`^${name}`) });

  await test.step("The Owner adds departments and a new person", async () => {
    await signIn(o, "asha");
    await expect(o.getByRole("heading", { level: 1, name: "Owner workspace" })).toBeVisible();
    await go(o, "Settings");
    await o.getByRole("link", { name: "People" }).click();
    for (const name of ["Floor", "Bar"]) {
      await o.getByRole("textbox", { name: "New department name" }).fill(name);
      await o.getByRole("button", { name: "Add", exact: true }).click();
      await expect(o.getByText(`${name} added`)).toBeVisible();
    }
    for (const [name, email] of [
      ["Kabir Lal", "kabir@example.com"],
      ["Imran Sheikh", "imran@example.com"],
    ] as const) {
      await o.getByRole("button", { name: "Add staff" }).click();
      await dialog(o).getByLabel("Name", { exact: true }).fill(name);
      await dialog(o).getByLabel("Email").fill(email);
      await dialog(o).getByLabel("Password", { exact: true }).fill("Copper-kettle-58");
      await dialog(o).getByLabel("Role").selectOption("Cashier");
      await dialog(o).getByLabel("Department (optional)").selectOption("Bar");
      await dialog(o).getByLabel("Main Branch").check();
      await look(o, "staff-new");
      await dialog(o).getByRole("button", { name: "Add staff" }).click();
      await expect(row(name)).toBeVisible();
    }
    await expect(row("Imran Sheikh")).toContainText("Bar");
    await o.getByRole("button", { name: "Ravi Kumar", exact: true }).click();
    await dialog(o).getByLabel("Phone").fill("98200 22222");
    await dialog(o).getByLabel("Department (optional)").selectOption("Floor");
    await dialog(o).getByRole("button", { name: "Save" }).click();
    await expect(row("Ravi Kumar")).toContainText("Floor");
    await look(o, "staff");
  });

  await test.step("They choose their own password, and lose the account again", async () => {
    const newcomer = await visit(browser);
    const n = newcomer.page;
    await n.goto("/staff/");
    await n.getByLabel("Email or phone number").fill("imran@example.com");
    await n.getByLabel("Password", { exact: true }).fill("Copper-kettle-58");
    await n.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(n.getByRole("heading", { level: 1, name: "Cashier workspace" })).toBeVisible();
    // Forgotten: the Owner makes a new one, which is good for one sign-in, and the old session ends
    await o.getByRole("button", { name: "Imran Sheikh", exact: true }).click();
    o.once("dialog", (question) => question.accept());
    await dialog(o).getByRole("button", { name: "Make a new password" }).click();
    const slip = o.getByRole("dialog", { name: "Give this to Imran Sheikh" });
    const once = (await slip.getByRole("definition").nth(1).textContent())!;
    await slip.getByRole("button", { name: "Done" }).click();
    await expect(n.getByRole("heading", { name: "RestroFlow" })).toBeVisible();
    await n.getByLabel("Email or phone number").fill("imran@example.com");
    await n.getByLabel("Password", { exact: true }).fill(once);
    await n.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(n.getByRole("heading", { level: 1, name: "Change password" })).toBeVisible();
    await look(n, "first-password");
    await n.getByLabel("Current password").fill(once);
    await n.getByLabel("New password", { exact: true }).fill("Silver-lantern-73");
    await n.getByLabel("Repeat the new password").fill("Silver-lantern-73");
    await n.getByRole("button", { name: "Change password" }).click();
    await expect(n.getByRole("heading", { level: 1, name: "Cashier workspace" })).toBeVisible();
    await o.getByRole("switch", { name: "Imran Sheikh active" }).click();
    await n.reload();
    await expect(n.getByLabel("Password", { exact: true })).toBeVisible(); // out at once
    await n.getByLabel("Email or phone number").fill("imran@example.com");
    await n.getByLabel("Password", { exact: true }).fill("Silver-lantern-73");
    await n.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(n.getByRole("alert")).toBeVisible();
    await n.context().close();
    o.on("dialog", (question) => question.accept());
    await o.getByRole("button", { name: "Delete Imran Sheikh" }).click(); // what they did stays theirs
    await expect(o.getByText(/cannot be deleted\. Disable it instead\.$/)).toBeVisible();
    await o.getByRole("button", { name: "Delete Kabir Lal" }).click();
    await expect(row("Kabir Lal")).toHaveCount(0);
  });

  await test.step("The Manager plans a shift", async () => {
    await signIn(m, "vikram");
    await expect(m.getByRole("heading", { level: 1, name: "Manager workspace" })).toBeVisible();
    await go(m, "Team");
    await expect(m.getByRole("tab")).toHaveText(["Staff", "Schedule", "Leave", "Performance"]); // wages are the Owner's
    await expect(m.getByRole("row", { name: /^Ravi Kumar/ })).toContainText("Waiter");
    await look(m, "team");
    await tab(m, "Schedule");
    await m.getByLabel("Staff", { exact: true }).selectOption("Ravi Kumar");
    await m.getByLabel("From", { exact: true }).fill("10:00");
    await m.getByLabel("Until", { exact: true }).fill("18:00");
    await m.getByRole("button", { name: "Add shift" }).click();
    await expect(m.getByText(/^Ravi Kumar.* · 10:00 – 18:00/)).toBeVisible();
    await m.getByLabel("Staff", { exact: true }).selectOption("Ravi Kumar");
    await m.getByLabel("From", { exact: true }).fill("12:00");
    await m.getByLabel("Until", { exact: true }).fill("20:00");
    await m.getByRole("button", { name: "Add shift" }).click();
    await expect(
      m
        .getByRole("alert")
        .or(m.getByText(/already|overlap/i))
        .first(),
    ).toBeVisible(); // nobody works twice at a time
    await look(m, "staff-plan");
  });

  await test.step("A waiter clocks in and asks for leave", async () => {
    await signIn(w, "ravi");
    await expect(w.getByRole("heading", { level: 1, name: "Waiter workspace" })).toBeVisible();
    await go(w, "Attendance");
    await w.getByRole("button", { name: "Clock in" }).click();
    await expect(w.getByText(/^On shift since/)).toBeVisible();
    await w.getByLabel("Leave type").selectOption("Other");
    await w.getByLabel("Leave start date").fill(day(-20));
    await w.getByLabel("Leave end date").fill(day(-22));
    await w.getByLabel("Reason (optional)").fill("My sister marries");
    await w.getByRole("button", { name: "Request" }).click();
    await expect(w.getByRole("listitem").filter({ hasText: "· Other ·" })).toContainText("Pending");
    await look(w, "phone-attendance");
  });

  await test.step("The Manager approves the leave and corrects the time", async () => {
    await tab(m, "Leave");
    await look(m, "staff-leave");
    await m.getByRole("button", { name: "Approve the leave of Ravi Kumar" }).click();
    await expect(m.getByRole("button", { name: /^Approve the leave/ })).toHaveCount(0);
    await expect(w.getByRole("listitem").filter({ hasText: "· Other ·" })).toContainText("Approved");
    await go(m, "Attendance");
    await m.getByRole("button", { name: "Ravi Kumar", exact: true }).click();
    await dialog(m).getByLabel("Day").fill(day(1));
    await dialog(m).getByLabel("From", { exact: true }).fill("10:00");
    await dialog(m).getByLabel("Until", { exact: true }).fill("18:00");
    await dialog(m).getByLabel("Break (min)").fill("30");
    await dialog(m).getByRole("button", { name: "Save" }).click();
    await expect(
      dialog(m)
        .getByRole("alert")
        .or(dialog(m).getByText(/reason|why/i))
        .first(),
    ).toBeVisible(); // not without a reason
    await dialog(m).getByLabel("Why").fill("Forgot to clock out");
    await look(m, "staff-correct");
    await dialog(m).getByRole("button", { name: "Save" }).click();
    await expect(dialog(m)).toHaveCount(0);
    await m.getByLabel("Date", { exact: true }).fill(day(1));
    await expect(m.getByText("7h 30m").first()).toBeVisible();
    await look(m, "attendance");
    await m.getByRole("button", { name: "History" }).click();
    await expect(m.getByText(/10:00 – 18:00/)).toBeVisible();
    await look(m, "attendance-history");
  });

  await test.step("The Owner sets the pay, runs the payroll and pays it", async () => {
    await go(o, "Team");
    await tab(o, "Payroll");
    const rate = o.getByLabel("Rate, Ravi Kumar");
    await o.getByLabel("Pay type, Ravi Kumar").selectOption("Hourly");
    await rate.fill("100");
    await o.getByLabel("Overtime after hours a day, Ravi Kumar").fill("7");
    await o.getByLabel("Overtime multiplier, Ravi Kumar").fill("2");
    await rate.locator("xpath=ancestor::*[.//button][1]").getByRole("button", { name: "Save" }).click();
    await expect(o.getByText("Saved", { exact: true })).toBeVisible();
    await o.getByRole("textbox", { name: "First day" }).fill(day(1));
    await o.getByRole("textbox", { name: "Last day" }).fill(day(1));
    await o.getByRole("button", { name: "Run payroll" }).click();
    const wage = o.getByRole("row", { name: /^Ravi Kumar 7\.5/ });
    await expect(wage).toContainText("₹800.00"); // seven hours, and half an hour that counts twice
    await wage.getByRole("button", { name: /^Adjust/ }).click();
    await dialog(o).getByLabel("Bonus (+)").fill("80");
    await dialog(o).getByLabel("Advance recovery (−)").fill("30");
    await dialog(o).getByLabel("Note").fill("Festival");
    await look(o, "payroll-adjust");
    await dialog(o).getByRole("button", { name: "Save" }).click();
    await expect(wage).toContainText("₹850.00");
    await o.getByRole("button", { name: "Finalize" }).click();
    await expect(o.getByText("Payroll finalized - adjustments are now locked")).toBeVisible();
    await expect(wage.getByRole("button", { name: /^Adjust/ })).toHaveCount(0);
    const slip = await o.request.get((await wage.getByRole("link", { name: "Payslip of Ravi Kumar" }).getAttribute("href"))!);
    expect((await slip.body()).subarray(0, 4).toString()).toBe("%PDF");
    await o.getByRole("button", { name: "Mark as paid" }).click();
    await dialog(o).getByLabel("Paid by").selectOption("UPI");
    await look(o, "payroll-pay");
    await dialog(o).getByRole("button", { name: "Confirm payment" }).click();
    await expect(o.getByRole("button", { name: /· Paid/ })).toBeVisible();
    await look(o, "payroll");
    await tab(o, "Performance");
    await expect(o.getByRole("row", { name: /^Ravi Kumar/ })).toContainText("7.5");
    await go(o, "Accounting");
    await tab(o, "Profit & Loss");
    await expect(o.getByRole("main")).toContainText(/Payroll \(finalized runs\)\s*− ₹850\.00/);
  });

  await test.step("One waiter gets a right the others do not have, and a role loses one", async () => {
    await go(o, "Settings");
    await o.getByRole("link", { name: "People" }).click();
    await o.getByRole("button", { name: "Access exceptions for Ravi Kumar" }).click();
    await dialog(o).getByRole("radiogroup", { name: "Handle guest orders" }).getByText("Allow").click();
    await dialog(o).getByRole("radiogroup", { name: "Take orders" }).getByText("Block").click();
    await look(o, "staff-access");
    await dialog(o).getByRole("button", { name: /^Save/ }).click();
    await expect(dialog(o)).toHaveCount(0);
    await w.goto("/staff/workspace");
    await expect(w.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(w.getByRole("link", { name: "Point of Sale" })).toHaveCount(0);
    await o.getByRole("button", { name: "Discount limit for Meera Iyer" }).click();
    await dialog(o).getByLabel("Up to (%)").fill("5");
    await dialog(o).getByRole("button", { name: "Save" }).click();
    await expect(dialog(o)).toHaveCount(0);
    await o.getByRole("link", { name: "Roles & permissions" }).click();
    await look(o, "roles");
    await o.setViewportSize({ width: 390, height: 844 });
    for (const path of ["settings/staff", "settings/roles", "team", "team?tab=payroll", "team?tab=performance", "team?tab=schedule"]) {
      await o.goto(`/staff/${path}`);
      await look(o, `phone-${path.replaceAll(/\W+/g, "-")}`);
    }
  });

  for (const { problems } of [manager, waiter, owner]) expect(problems).toEqual([]);
});
