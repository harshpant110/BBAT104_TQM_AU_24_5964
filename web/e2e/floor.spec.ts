import { expect, type Locator, type Page, test } from "@playwright/test";
import { ask, go, look, signIn, visit } from "./people";

const dialog = (page: Page): Locator => page.getByRole("dialog");
const LIVE = { timeout: 2500 };

test("set meals, courses, stations, a floor plan, a waiting list and several bills", async ({ browser }) => {
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram");
  await expect(m.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();

  await test.step("Courses, stations and shared questions", async () => {
    for (const name of ["Starters", "Mains", "Meals"]) await ask(m, "POST", "menu/categories", { name });
    await go(m, "Menu");
    await m.getByRole("link", { name: "Courses and stations" }).click();
    const courses = m.getByRole("region", { name: "Courses" });
    for (const [i, name] of ["Starters", "Mains"].entries()) {
      await courses.getByRole("button", { name: "Add a course" }).click();
      await courses.getByLabel(`Name of course ${i + 1}`).fill(name);
    }
    await courses.getByRole("button", { name: "Save" }).click();
    await expect(courses.getByRole("button", { name: "Save" })).toHaveCount(0);
    const stations = m.getByRole("region", { name: "Kitchen stations" });
    for (const [i, name] of ["Tandoor", "Curry"].entries()) {
      await stations.getByRole("button", { name: "Add a station" }).click();
      await stations.getByLabel(`Name of station ${i + 1}`).fill(name);
    }
    await stations.getByLabel("Minutes until late, station 1").fill("10");
    await stations.getByRole("button", { name: "Save" }).click();
    await expect(stations.getByRole("button", { name: "Save" })).toHaveCount(0);
    await look(m, "menu-courses");
  });

  await test.step("A menu from a file, looked at first", async () => {
    await m.getByRole("link", { name: "Back to the menu" }).click();
    await m.getByRole("link", { name: "Excel or CSV file" }).click();
    const file = [
      "Name,Category,Price,Half price,Food type,Code,Course,Station",
      "Paneer tikka,Starters,280,160,Veg,ST1,Starters,Tandoor",
      "Dal makhani,Mains,260,,Veg,MA1,Mains,Curry",
      "Tandoori roti,Mains,30,,Veg,MA2,Mains,Tandoor",
      "Gulab jamun,Desserts,120,,Veg,DE1,,",
      "Mystery stew,Mains,cheap,,Veg,,,",
    ].join("\n");
    await m.getByLabel("File").setInputFiles({ name: "menu.csv", mimeType: "text/csv", buffer: Buffer.from(file) });
    await expect(m.getByText("4 new, 0 changed, 0 as they are, 1 with a problem")).toBeVisible();
    await expect(m.getByText("New categories: Desserts")).toBeVisible();
    await expect(m.getByRole("button", { name: "Save to the menu" })).toBeDisabled();
    await m.getByLabel("Leave out the lines with a problem").check();
    await look(m, "menu-file");
    await m.getByRole("button", { name: "Save to the menu" }).click();
    await expect(m.getByText("Done: 4 new, 0 changed.")).toBeVisible();
  });

  await test.step("A set meal, a dish by weight and a shared question", async () => {
    await m.getByRole("link", { name: "Back to the menu" }).click();
    await m.getByRole("link", { name: "Add a dish" }).click();
    await m.getByLabel("Name").fill("Veg thali");
    await m.getByLabel("Price in rupees").fill("350");
    await m.getByLabel("Category").selectOption("Meals");
    await m.getByLabel("This is a set meal").check();
    for (const name of ["Dal makhani", "Tandoori roti", "Gulab jamun"]) await m.getByLabel("Add a dish").selectOption(name);
    await m.getByRole("button", { name: /^One more, portions/ }).nth(1).click();
    await look(m, "menu-set-meal");
    await m.getByRole("button", { name: "Add to the menu" }).click();
    await expect(m.getByRole("link", { name: "Veg thali" })).toContainText("set meal of 3");

    await m.getByRole("link", { name: "Add a dish" }).click();
    await m.getByLabel("Name").fill("Kaju katli");
    await m.getByRole("button", { name: "By weight" }).click();
    await m.getByLabel("Price of a kilo").fill("900");
    await m.getByLabel("Category").selectOption("Desserts");
    await m.getByRole("button", { name: "Add to the menu" }).click();
    await expect(m.getByRole("link", { name: "Kaju katli" })).toContainText("₹900 a kilo");

    await m.getByRole("link", { name: "Shared choices" }).click();
    await m.getByRole("button", { name: "Add a shared question" }).click();
    await dialog(m).getByLabel("Question", { exact: true }).fill("How spicy");
    await dialog(m).getByLabel("Answer 1", { exact: true }).fill("Mild");
    await dialog(m).getByLabel("Answer 2", { exact: true }).fill("Hot");
    await dialog(m).getByText("Starters", { exact: false }).first().click();
    await dialog(m).getByLabel("Paneer tikka").check();
    await look(m, "menu-shared");
    await dialog(m).getByRole("button", { name: "Save" }).click();
    await expect(m.getByText("On 1 dish")).toBeVisible();
  });

  await test.step("Many prices at once, first only shown", async () => {
    await m.getByRole("link", { name: "Back to the menu" }).click();
    await m.getByRole("link", { name: "Change many prices" }).click();
    await m.getByLabel("Which dishes").selectOption("Desserts");
    await m.getByLabel("By how many percent").fill("10");
    await m.getByRole("button", { name: "Show the new prices" }).click();
    await expect(m.getByRole("row", { name: /Gulab jamun/ })).toContainText("₹132");
    await look(m, "menu-prices");
    await m.getByRole("button", { name: "Change 2 prices" }).click();
    await expect(m.getByText("The prices of 2 dishes are changed.")).toBeVisible();
  });

  await test.step("Many tables, and a plan of the floor", async () => {
    await go(m, "Tables");
    await m.getByRole("link", { name: "Set up tables" }).click();
    await m.getByRole("button", { name: "Add many" }).click();
    await m.getByLabel("How many").fill("6");
    await m.getByLabel("Letters before it").fill("T");
    await dialog(m).getByLabel("Section").fill("Hall");
    await dialog(m).getByRole("button", { name: "Add tables" }).click();
    await expect(m.getByText("Table T6")).toBeVisible();
    await m.getByRole("checkbox", { name: "Table T6" }).check();
    await m.getByRole("button", { name: "Change section or seats" }).click();
    await m.getByLabel("Seats at each").fill("8");
    await dialog(m).getByRole("button", { name: "Save" }).click();
    await expect(m.getByText("8 seats, Hall")).toBeVisible();
    await m.getByRole("link", { name: "Floor plan" }).click();
    for (let i = 1; i <= 6; i++) await m.getByRole("button", { name: `Place T${i}` }).click();
    await m.getByLabel("Shape").selectOption("Long");
    await m.getByLabel("Width").fill("28");
    for (let i = 0; i < 4; i++) await m.getByRole("button", { name: "Table T6" }).press("Shift+ArrowDown");
    const first = m.getByRole("button", { name: "Table T1" });
    const from = (await first.boundingBox())!;
    await m.mouse.move(from.x + 20, from.y + 20);
    await m.mouse.down();
    await m.mouse.move(from.x + 20, from.y + 260, { steps: 5 });
    await m.mouse.up();
    expect((await first.boundingBox())!.y).toBeGreaterThan(from.y + 200);
    await m.getByLabel("Shape").selectOption("Round");
    await first.press("Shift+ArrowRight");
    expect((await first.boundingBox())!.x).toBeGreaterThan(from.x + 20);
    await look(m, "floor-plan-editor");
    await m.getByRole("button", { name: "Save this plan" }).click();
    await dialog(m).getByLabel("Name").fill("Every day");
    await dialog(m).getByRole("button", { name: "Save" }).click();
    await expect(m.getByText("Every day, in use")).toBeAttached();
    await expect(m.getByText("Not saved yet")).toHaveCount(0);
  });

  const waiter = await visit(browser, "phone");
  const w = waiter.page;
  await signIn(w, "ravi");
  const chef = await visit(browser, "tablet");
  const c = chef.page;
  await signIn(c, "farah");

  await test.step("Tables set by hand, and guests who wait", async () => {
    await go(m, "Tables");
    await m.getByRole("button", { name: "Floor plan" }).click();
    await m.getByRole("button", { name: /^T5/ }).click();
    await dialog(m).getByRole("button", { name: "Keep" }).click();
    await m.getByLabel("Note").fill("Mrs Nair, 8 pm");
    await m.getByRole("button", { name: "Keep the table" }).click();
    await expect(m.getByText("Kept: Mrs Nair, 8 pm")).toBeVisible();
    await w.goto("/staff/tables");
    await w.getByRole("button", { name: /^T4/ }).click();
    await dialog(w).getByRole("button", { name: "Needs cleaning" }).click();
    await expect(m.getByText("Needs cleaning")).toBeVisible(LIVE);

    await m.getByRole("link", { name: "Waiting list" }).click();
    await m.getByRole("button", { name: "Add guests" }).click();
    await m.getByLabel("Name").fill("Sen family");
    await m.getByLabel("Guests", { exact: true }).fill("7");
    await m.getByLabel("Promised minutes").fill("15");
    await dialog(m).getByRole("button", { name: "Add" }).click();
    await expect(m.getByText("1 waiting, 7 guests together.")).toBeVisible();
    await look(m, "waiting-list");
    await w.getByRole("link", { name: "Waiting list (1)" }).click();
    await w.getByRole("button", { name: "Seat them" }).click();
    await expect(dialog(w).getByRole("option").first()).toHaveText("T6, 8 seats"); // the only one that fits comes first
    await dialog(w).getByRole("button", { name: "Seat and order" }).click();
    await expect(w.getByRole("heading", { name: "Add to Table T6" })).toBeVisible();
  });

  await test.step("An order in courses, with a set meal and an allergy", async () => {
    await expect(w.getByText("₹280, half ₹160")).toBeVisible();
    await w.getByLabel("Search the menu").fill("ST1");
    await w.getByLabel("Search the menu").press("Enter"); // like a scanner
    await dialog(w).getByRole("button", { name: "Half, ₹160" }).click();
    await dialog(w).getByLabel("Hot").check();
    await dialog(w).getByLabel("Seat").fill("2");
    await look(w, "phone-dish-half");
    await dialog(w).getByRole("button", { name: "Add, ₹160" }).click();
    await w.getByRole("button", { name: "Add Veg thali" }).click();
    await w.getByRole("button", { name: "Add Kaju katli" }).click();
    await expect(dialog(w).getByRole("button", { name: "Enter the weight" })).toBeDisabled();
    await dialog(w).getByLabel("Weight in grams").fill("300");
    await dialog(w).getByLabel("Container in grams").fill("50");
    await dialog(w).getByRole("button", { name: "Add, ₹247.50" }).click(); // 0.250 kg at ₹990
    await w.getByRole("button", { name: /^3 dishes/ }).click();
    await dialog(w).getByText("Allergies, or send it later").click();
    await dialog(w).getByLabel("Allergies at seat 2").fill("Peanuts");
    await look(w, "phone-check-allergy");
    await w.getByRole("button", { name: "Send 3 to the kitchen" }).click();
    await expect(w.getByRole("heading", { name: "Mains, not sent yet" })).toBeVisible();
    await look(w, "phone-order-courses");
  });

  await test.step("Each station sees its own, and talks to the waiter", async () => {
    await expect(c.getByRole("article")).toHaveCount(2, LIVE); // the tandoor and the things without a station
    await expect(c.getByText("Allergy: Peanuts")).toBeVisible();
    await w.getByRole("button", { name: "Send to the kitchen now" }).click();
    await expect(c.getByRole("article")).toHaveCount(4, LIVE);
    await look(c, "kitchen-stations");
    await c.getByRole("button", { name: "Curry" }).click();
    await expect(c.getByRole("article")).toHaveCount(2);
    const dal = c.getByRole("article").filter({ hasText: "Dal makhani" });
    await expect(dal).toContainText("for Veg thali");
    await dal.getByRole("button", { name: "Ask the waiter" }).click();
    await c.getByLabel("Your question").fill("Is less cream fine?");
    await c.getByRole("button", { name: "Send", exact: true }).click();
    await expect(w.getByRole("status").getByText("Is less cream fine?")).toBeVisible(LIVE);
    await w.getByRole("button", { name: "Answer" }).click();
    await w.getByLabel("Your answer").fill("Yes, please");
    await dialog(w).getByRole("button", { name: "Answer" }).or(w.getByRole("button", { name: "Answer", exact: true })).click();
    await expect(dal.getByText("Yes, please")).toBeVisible(LIVE);
    await c.getByRole("button", { name: "All stations" }).click();
    const roti = c.getByRole("article").filter({ hasText: "Tandoori roti" });
    await roti.getByRole("button", { name: "Cannot make it" }).click();
    await look(c, "kitchen-refuse");
    await dialog(c).getByRole("button", { name: "Close" }).click();
  });

  await test.step("Two bills for one table", async () => {
    await w.getByRole("button", { name: "Change the order" }).click();
    await w.getByRole("button", { name: "Split or join bills" }).click();
    await w.getByRole("button", { name: /^One more, Kaju katli/ }).click();
    await look(w, "phone-split");
    await w.getByRole("button", { name: "Make a new bill" }).click();
    await expect(w.getByText("Other bills of these guests:")).toBeVisible();
    await expect(w.getByText("Paneer tikka")).toHaveCount(0);
    await go(m, "Tables");
    await expect(m.getByText("2 bills")).toBeVisible();
    await look(m, "tables-plan");
    await m.getByRole("button", { name: /^T6/ }).click();
    await dialog(m).getByRole("link").first().click();
    await look(m, "order-split");
    await m.getByRole("button", { name: "Change the order" }).click();
    await m.getByRole("button", { name: "Split or join bills" }).click();
    await dialog(m).getByRole("button", { name: "Join orders" }).click();
    await dialog(m).getByLabel("Join with").selectOption({ index: 1 });
    await dialog(m).getByRole("button", { name: "Join orders" }).last().click();
    await expect(m.getByText("Kaju katli")).toBeVisible();
  });

  await test.step("A waiter asks to change the table", async () => {
    await w.getByRole("link", { name: "Tables" }).click();
    await w.getByRole("link", { name: /^T6/ }).click();
    await w.getByRole("button", { name: "Change the order" }).click();
    await w.getByRole("button", { name: "Move table" }).click();
    await w.getByLabel("To table").selectOption("T1 (4 seats)");
    await w.getByLabel("Reason").fill("Too close to the door");
    await w.getByRole("button", { name: "Ask to move" }).click();
    await m.getByRole("status").getByText(/Move .* to/).click(LIVE);
    await m.getByRole("button", { name: /^Approve: Move/ }).click();
    await expect(w.getByRole("heading", { name: "Table T1" })).toBeVisible(LIVE);
    await w.getByRole("button", { name: /^Hide: Approved/ }).click();
  });

  await test.step("A planned order by phone", async () => {
    await w.getByRole("link", { name: "Tables" }).click();
    await w.getByRole("button", { name: "New takeaway" }).click();
    await w.getByRole("button", { name: "By phone" }).click();
    await w.getByRole("button", { name: "Choose dishes" }).click();
    await expect(dialog(w).getByText(/phone/i).last()).toBeVisible(); // a call needs a number
    await w.getByLabel("Phone", { exact: true }).fill("98765 43210");
    await w.getByRole("button", { name: "Choose dishes" }).click();
    await w.getByRole("button", { name: "Add Gulab jamun" }).click();
    await w.getByRole("button", { name: /^1 dish/ }).click();
    await dialog(w).getByText("Allergies, or send it later").click();
    await dialog(w).getByRole("button", { name: "At a time" }).click();
    const later = new Date(Date.now() + 3 * 3600_000 + 5.5 * 3600_000).toISOString().slice(0, 16);
    await dialog(w).getByLabel("Goes to the kitchen at").fill(later);
    await w.getByRole("button", { name: "Order 1 for later" }).click();
    await expect(w.getByRole("heading", { name: /^Planned for/ })).toBeVisible();
    await look(w, "phone-planned");
  });

  await test.step("The new screens fit a phone", async () => {
    await m.setViewportSize({ width: 390, height: 844 });
    for (const path of ["tables", "tables/waiting", "tables/setup", "tables/plan", "menu/choices", "menu/kitchen", "menu/prices", "menu/file", "menu/dish/5", "orders"]) {
      await m.goto(`/staff/${path}`);
      await expect(m.getByRole("heading", { level: 1 })).toBeVisible();
      await look(m, `phone-new-${path.replaceAll("/", "-")}`);
    }
  });

  expect([...manager.problems, ...waiter.problems, ...chef.problems]).toEqual([]);
});
