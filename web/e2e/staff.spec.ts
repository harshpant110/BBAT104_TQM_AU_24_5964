import { expect, test } from "@playwright/test";
import { go, look, signIn, visit } from "./people";

const day = (back: number) => {
  const date = new Date(Date.now() - back * 86_400_000 - 4 * 3_600_000); // a working day begins at four in the morning
  return date.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
};

test("staff: the plan, the clock, leave, wages, and the rights of one person", async ({ browser }) => {
  test.setTimeout(120_000);
  const manager = await visit(browser);
  const waiter = await visit(browser, "phone");
  const owner = await visit(browser);
  const m = manager.page;
  const w = waiter.page;
  const o = owner.page;

  await test.step("the Manager puts people in departments and plans a shift", async () => {
    await signIn(m, "vikram");
    await m.getByRole("button", { name: "Hide the side menu" }).click();
    await expect(m.getByRole("navigation", { name: "Main" })).toBeHidden();
    await m.reload(); // it stays as it was left
    await m.getByRole("button", { name: "Show the side menu" }).click();
    await go(m, "Team");
    await m.getByRole("button", { name: "Departments" }).click();
    for (const [i, name] of ["Floor", "Bar"].entries()) {
      await m.getByRole("button", { name: "Add a department" }).click();
      await m.getByLabel(`Department ${i + 1}`).fill(name);
    }
    await m.getByRole("button", { name: "Save" }).click();
    await m.getByRole("button", { name: "Edit Ravi" }).click();
    await m.getByLabel("Department").selectOption("Floor");
    await m.getByRole("button", { name: "Save" }).click();
    await expect(m.getByText("Waiter, Floor")).toBeVisible();
    await look(m, "staff-team");

    await go(m, "Shift plan");
    await m.getByRole("button", { name: /^Plan Ravi/ }).last().click();
    await m.getByLabel("Note (optional)").fill("Terrace");
    await m.getByRole("button", { name: "Plan", exact: true }).click();
    await expect(m.getByRole("button", { name: /^Ravi.*10:00/ })).toContainText("Terrace");
    await look(m, "staff-plan");
  });

  await test.step("a waiter clocks in, takes a break, adds a forgotten time and asks for leave", async () => {
    await signIn(w, "ravi");
    await expect(w.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    await w.goto("/staff/my-work");
    await expect(w.getByText("Terrace")).toBeVisible();
    await w.getByRole("button", { name: "Clock in" }).click();
    await expect(w.getByText("You are in")).toBeVisible();
    await w.getByRole("button", { name: "Take a break" }).click();
    await w.getByRole("button", { name: "Back from the break" }).click();

    await w.getByRole("button", { name: "Add a forgotten time" }).click();
    await w.getByLabel("Day").fill(day(1));
    await w.getByLabel("From", { exact: true }).last().fill("10:00");
    await w.getByLabel("Until", { exact: true }).last().fill("19:00");
    await w.getByLabel("Break, in minutes").fill("30");
    await w.getByLabel("Why was it not clocked?").fill("The phone was empty");
    await w.getByRole("button", { name: "Add", exact: true }).click();
    await w.getByLabel("Period").selectOption("Yesterday");
    await expect(w.getByText("The phone was empty")).toBeVisible();

    await w.getByRole("button", { name: "Ask for leave" }).click();
    await w.getByLabel("First day").fill(day(-20));
    await w.getByLabel("Last day").fill(day(-22));
    await w.getByLabel("Reason").fill("My sister marries");
    await w.getByRole("button", { name: "Ask", exact: true }).click();
    await expect(w.getByText("Waiting", { exact: true })).toBeVisible();
    await look(w, "staff-my-work");
  });

  await test.step("the Manager sees who is here, approves the leave and corrects the time", async () => {
    await go(m, "Today");
    await expect(m.getByRole("heading", { name: "Here now" })).toBeVisible();
    await go(m, "Working times");
    await m.getByRole("button", { name: /^Approve the leave of Ravi/ }).click();
    await expect(m.getByRole("heading", { name: "Asking for leave" })).toHaveCount(0);
    await m.getByRole("button", { name: "Yesterday" }).click();
    await m.getByRole("button", { name: /^Correct Ravi/ }).last().click();
    await m.getByLabel("Until", { exact: true }).last().fill("18:00");
    await m.getByLabel("Why").fill("Left at six");
    await m.getByRole("button", { name: "Correct", exact: true }).click();
    await expect(m.getByText("7 h 30 min")).toBeVisible();
    await look(m, "staff-times");
    await expect(w.getByText("Approved", { exact: true })).toBeVisible();
  });

  await test.step("the Owner agrees the pay, works out the wages and pays them", async () => {
    await signIn(o, "asha");
    await go(o, "Wages");
    await o.getByRole("button", { name: /^Set the pay of Ravi/ }).click();
    await o.getByLabel("Paid by").selectOption("hour");
    await o.getByLabel("For an hour").fill("100");
    await o.getByLabel("Hours in a normal day").fill("7");
    await o.getByRole("button", { name: "Save" }).click();
    await expect(o.getByText("₹100 for an hour")).toBeVisible();
    await look(o, "staff-pay");
    await o.getByRole("button", { name: "Work out wages" }).click();
    await o.getByLabel("First day").fill(day(1));
    await o.getByLabel("Last day").fill(day(1));
    await o.getByRole("button", { name: "Work out", exact: true }).click();
    await expect(o.getByText("Overtime, 0.5 hours at 2 times")).toBeVisible();
    await o.getByRole("button", { name: /^Correct the wages of Ravi/ }).click();
    await o.getByLabel("What").selectOption("Bonus");
    await o.getByLabel("Amount").fill("80");
    await o.getByLabel("Note (optional)").fill("Festival");
    await o.getByRole("button", { name: "Add a line" }).click();
    await o.getByLabel("What").last().selectOption("Advance paid before");
    await o.getByRole("button", { name: "Save" }).click();
    await expect(o.getByRole("alert")).toHaveText("Enter an amount on each line, or remove the line.");
    await o.getByLabel("Amount").last().fill("30");
    await look(o, "staff-wages-lines");
    await o.getByRole("button", { name: "Save" }).click();
    await expect(o.getByText("₹850").first()).toBeVisible();
    await look(o, "staff-wages");
    await o.getByRole("button", { name: "Finish" }).click();
    await o.getByRole("dialog").getByRole("button", { name: "Finish" }).click();
    const slip = await o.getByRole("link", { name: /^Payslip of Ravi/ }).getAttribute("href");
    const file = await o.request.get(slip!);
    expect((await file.body()).subarray(0, 4).toString()).toBe("%PDF");
    await o.getByRole("button", { name: "It is paid" }).click();
    await o.getByRole("dialog").getByRole("button", { name: "It is paid" }).click();
    await expect(o.getByText("Paid", { exact: true })).toBeVisible();
    await go(o, "Profit and loss");
    await o.getByRole("button", { name: "Yesterday" }).click();
    await expect(o.getByText("−₹850").first()).toBeVisible();
  });

  await test.step("one waiter gets a right the others do not have", async () => {
    await expect(w.getByRole("link", { name: "Guest orders" })).toHaveCount(0);
    await go(o, "Team");
    await o.getByRole("button", { name: /^Rights of Ravi/ }).click();
    await o.getByLabel("Handle guest orders", { exact: true }).selectOption("true");
    await o.getByLabel("Handle guest orders, last day").fill(day(-7));
    await o.screenshot({ path: "shots/staff-rights.png" });
    await o.getByRole("button", { name: "Save" }).click();
    await expect(o.getByRole("dialog")).toHaveCount(0);
    await w.goto("/staff/guest-orders");
    await expect(w.getByRole("heading", { level: 1, name: "Guest orders" })).toBeVisible();
    await w.goto("/staff/my-work");
    await w.getByRole("button", { name: "Clock out" }).click();
    await expect(w.getByText("You are not clocked in")).toBeVisible();
  });

  for (const { problems } of [manager, waiter, owner]) expect(problems).toEqual([]);
});
