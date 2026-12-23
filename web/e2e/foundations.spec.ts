import { execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { expect, type Page, test } from "@playwright/test";
import { look, PASSWORD, signIn, visit } from "./people";

const setupCode = execFileSync(
  process.env.PYTHON ?? "python",
  ["manage.py", "shell", "-v", "0", "-c", "from people.setup import setup_code; print(setup_code())"],
  { cwd: "../server", encoding: "utf8" },
).trim();

async function chooseOwnPassword(page: Page, given: string) {
  await page.getByLabel("Password you were given").fill(given);
  await page.getByLabel("New password").fill(PASSWORD);
  await page.getByRole("button", { name: "Save and continue" }).click();
}

async function addPerson(page: Page, name: string, username: string, role?: string) {
  await page.getByRole("button", { name: /^Add a/ }).click();
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Username").fill(username);
  if (role) await page.getByLabel("Role").selectOption({ label: role });
  await page.getByRole("button", { name: "Add and show password" }).click();
  const slip = page.getByRole("dialog", { name: `Give this to ${name}` });
  const password = await slip.locator("dd").last().innerText();
  await page.screenshot({ path: `shots/slip-${username}.png` });
  await slip.getByRole("button", { name: "Done" }).click();
  return password;
}

/** A mail server for one message: answers just enough SMTP, then hands back the link in the mail. */
function nextEmailedLink() {
  return new Promise<string>((resolve, reject) => {
    // Python looks up the computer's own name before it sends, which can take many seconds on a build server
    setTimeout(() => reject(new Error("No email arrived")), 30_000);
    const server = createServer((socket) => {
      let mail = "";
      let reading = false;
      socket.write("220 test\r\n");
      socket.on("data", (chunk) => {
        const text = chunk.toString();
        if (!reading) {
          reading = /^data/i.test(text);
          socket.write(reading ? "354 go\r\n" : /^quit/i.test(text) ? "221 bye\r\n" : "250 ok\r\n");
          return;
        }
        mail += text;
        if (!mail.endsWith("\r\n.\r\n")) return;
        reading = false;
        socket.write("250 ok\r\n");
        server.close();
        resolve(mail.replaceAll("=\r\n", "").match(/http\S+\/reset\/\S+/)![0]);
      });
    }).listen(8098, "localhost");
  });
}

test("a new restaurant, from first setup to a full team", async ({ browser }) => {
  const owner = await visit(browser);
  const o = owner.page;

  await expect(o.getByRole("heading", { name: "Set up your restaurant" })).toBeVisible();
  await o.getByLabel("Setup code").fill("wrong-code");
  await o.getByLabel("Restaurant name").fill("Neem & Clay");
  await o.getByLabel("Your full name").fill("Asha Rao");
  await o.getByLabel("Username").fill("asha");
  await o.getByLabel("Password").fill(PASSWORD);
  await o.getByRole("button", { name: "Create the Owner account" }).click();
  await expect(o.getByRole("alert")).toHaveText("That setup code is not right.");
  await look(o, "setup");
  await o.getByLabel("Setup code").fill(setupCode);
  await o.getByRole("button", { name: "Create the Owner account" }).click();
  await expect(o.getByRole("heading", { name: "Today" })).toBeVisible();
  await look(o, "home-owner");

  // Restaurant details, with a mistake first
  await o.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Restaurant" }).click();
  await o.getByLabel("GST registration").selectOption("regular");
  await o.getByLabel("GSTIN").fill("27AAPFU0939F1ZX");
  await o.getByRole("button", { name: "Save details" }).click();
  await expect(o.getByText("This is not a valid GSTIN")).toBeVisible();
  await o.getByLabel("GSTIN").fill("27AAPFU0939F1ZV");
  await o.getByLabel("Address").fill("12 Lake Road, Pune");
  await o.getByRole("button", { name: "Save details" }).click();
  await expect(o.getByText("Saved", { exact: true })).toBeVisible();
  await look(o, "restaurant");

  // The Owner adds a Manager, and can add nobody else
  await o.getByRole("link", { name: "Team" }).click();
  await o.getByRole("button", { name: "Add a Manager" }).click();
  await expect(o.getByLabel("Role").locator("option")).toHaveText(["Manager"]);
  await o.getByRole("button", { name: "Close" }).click();
  const managerPassword = await addPerson(o, "Vikram Shah", "vikram");

  // The Manager signs in with it, must choose their own password, then adds the rest of the team
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram", "not the password");
  await expect(m.getByRole("alert")).toHaveText("That username and password do not match.");
  await signIn(m, "Vikram", managerPassword);
  await expect(m.getByRole("heading", { name: "Choose your own password" })).toBeVisible();
  await look(m, "choose-password");
  await chooseOwnPassword(m, managerPassword);
  await expect(m.getByRole("heading", { name: "Today" })).toBeVisible();
  await expect(m.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Audit log" })).toHaveCount(0);
  await m.goto("/staff/roles");
  await expect(m.getByRole("heading", { name: "Nothing here" })).toBeVisible();

  await m.getByRole("link", { name: "Team" }).click();
  await addPerson(m, "Meera Iyer", "meera", "Cashier");
  const waiterPassword = await addPerson(m, "Ravi Kumar", "ravi", "Waiter");
  await addPerson(m, "Farah Khan", "farah", "Chef");
  await addPerson(m, "Joseph D'Souza", "joseph", "Kitchen staff");
  await expect(m.getByRole("button", { name: "Edit Asha Rao" })).toHaveCount(0);
  await expect(m.getByRole("button", { name: "Edit Ravi Kumar" })).toBeVisible();
  await look(m, "team-manager");

  // A waiter on a phone
  const waiter = await visit(browser, "phone");
  const w = waiter.page;
  await expect(w.getByRole("heading", { name: "Staff sign-in" })).toBeVisible();
  await look(w, "phone-sign-in");
  await signIn(w, "ravi", waiterPassword);
  await chooseOwnPassword(w, waiterPassword);
  await expect(w.getByRole("heading", { name: "Tables" })).toBeVisible();
  await w.getByRole("button", { name: "More" }).click();
  await expect(w.getByRole("navigation", { name: "Main" }).getByRole("link")).toHaveText(["Tables", "Orders", "My requests"]);
  await look(w, "phone-menu-waiter");
  await w.getByRole("link", { name: "Ravi Kumar" }).click();
  await w.getByLabel("Phone").fill("+91 98765 43210");
  await w.getByRole("button", { name: "Save details" }).click();
  await expect(w.getByText("Saved", { exact: true })).toBeVisible();
  await w.getByLabel("Light").check();
  await look(w, "phone-account-light");
  await w.reload();
  await expect(w.locator("html")).toHaveAttribute("data-theme", "light");

  // Switching the waiter off signs them out at once
  await m.getByRole("button", { name: "Switch off Ravi Kumar" }).click();
  await m.getByRole("dialog").getByRole("button", { name: "Switch off" }).click();
  await expect(m.getByRole("dialog").getByRole("alert")).toBeVisible();
  await m.getByLabel("Reason").fill("Left the restaurant");
  await m.getByRole("dialog").getByRole("button", { name: "Switch off" }).click();
  await expect(m.getByText("Switched off")).toBeVisible();
  await w.getByRole("button", { name: "Save details" }).click();
  await expect(w.getByRole("heading", { name: "Staff sign-in" })).toBeVisible();
  await signIn(w, "ravi", PASSWORD);
  await expect(w.getByRole("alert")).toHaveText("That username and password do not match.");

  // The Owner gives Managers the audit log, which works without signing in again
  await o.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Roles" }).click();
  const managerCard = o.getByRole("region", { name: "Manager" });
  await managerCard.getByLabel("Read the audit log").click();
  await expect(managerCard.getByLabel("Read the audit log")).toBeChecked();
  await expect(o.getByRole("region", { name: "Owner" }).getByLabel("Manage staff accounts")).toBeDisabled();
  await look(o, "roles");
  await m.reload();
  await m.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Audit log" }).click();
  await expect(m.getByText("Reason: Left the restaurant")).toBeVisible();

  // The Owner reads and filters the log
  await o.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Audit log" }).click();
  await look(o, "audit");
  await o.getByLabel("Action").selectOption({ label: "Added a staff account" });
  await expect(o.getByRole("listitem").filter({ hasText: "Added a staff account" })).toHaveCount(5);
  await o.getByLabel("Person").selectOption({ label: "Asha Rao" });
  await expect(o.getByRole("listitem").filter({ hasText: "Added a staff account" })).toHaveCount(1);

  // Every Owner screen on a phone, in both themes
  await o.setViewportSize({ width: 390, height: 844 });
  for (const path of ["today", "team", "roles", "restaurant", "audit", "me"]) {
    await o.goto(`/staff/${path}`);
    await expect(o.getByRole("heading", { level: 1 })).toBeVisible();
    await look(o, `phone-owner-${path}`);
  }
  await o.setViewportSize({ width: 1280, height: 800 });
  await o.getByLabel("Light").check();
  await o.goto("/staff/team");
  await expect(o.getByRole("heading", { level: 1 })).toBeVisible();
  await look(o, "team-owner-light");

  // Forgetting the password: the emailed link sets a new one, once
  await o.getByRole("link", { name: "Asha Rao" }).click();
  await o.getByLabel("Email").fill("asha@example.com");
  await o.getByRole("button", { name: "Save details" }).click();
  await expect(o.getByText("Saved", { exact: true })).toBeVisible();
  await o.getByRole("button", { name: "Sign out" }).click();
  await o.getByRole("link", { name: "Forgot your password?" }).click();
  const link = nextEmailedLink();
  await o.getByLabel("Username").fill("asha");
  await o.getByRole("button", { name: "Email me a link" }).click();
  await expect(o.getByRole("status")).toContainText("a link is on its way");
  const resetLink = await link;
  for (const works of [true, false]) {
    await o.goto(resetLink);
    await o.getByLabel("New password").fill("Cardamom-harbour-52");
    await o.getByRole("button", { name: "Save and go to sign-in" }).click();
    if (works) await expect(o.getByRole("heading", { name: "Staff sign-in" })).toBeVisible();
    else await expect(o.getByRole("alert")).toContainText("link");
  }
  await o.goto("/staff/");
  await signIn(o, "asha", "Cardamom-harbour-52");
  await expect(o.getByRole("heading", { name: "Today" })).toBeVisible();
  await o.getByRole("button", { name: "Sign out" }).click();
  await expect(o.getByRole("heading", { name: "Staff sign-in" })).toBeVisible();
  await o.goto("/");
  await expect(o.getByRole("heading", { name: "Neem & Clay" })).toBeVisible();
  await look(o, "public-home");

  expect([...owner.problems, ...manager.problems, ...waiter.problems]).toEqual([]);
});
