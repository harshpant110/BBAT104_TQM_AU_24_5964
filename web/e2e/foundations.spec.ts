import { execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { expect, type Page, test } from "@playwright/test";
import { ask, go, look, mine, PASSWORD, signIn, visit } from "./people";

const setupCode = execFileSync(
  process.env.PYTHON ?? "python",
  ["manage.py", "shell", "-v", "0", "-c", "from people.setup import setup_code; print(setup_code())"],
  { cwd: "../server", encoding: "utf8" },
).trim();

async function chooseOwnPassword(page: Page, given: string) {
  await expect(page.getByRole("heading", { name: "Change password" })).toBeVisible();
  await page.getByLabel("Current password").fill(given);
  await page.getByLabel("New password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Repeat the new password").fill(PASSWORD);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByRole("heading", { level: 1, name: / workspace$/ })).toBeVisible();
}

const GIVEN = "Given-for-today-1";
async function addPerson(page: Page, name: string, email: string, role: string) {
  await page.getByRole("button", { name: "Add staff" }).click();
  const slip = page.getByRole("dialog", { name: "New staff account" });
  await slip.getByLabel("Name").fill(name);
  await slip.getByLabel("Email").fill(email);
  await slip.getByLabel("Password", { exact: true }).fill(GIVEN);
  await slip.getByLabel("Role").selectOption({ label: role });
  await slip.getByLabel("Main Branch").check();
  await slip.getByRole("button", { name: "Add staff" }).click();
  await expect(slip).toHaveCount(0);
  await expect(page.getByRole("row", { name })).toContainText(role);
}

/** A mail server for one message: answers just enough SMTP, then hands back the link in the mail. */
function nextEmailedLink() {
  return new Promise<string>((resolve, reject) => {
    const heard: string[] = [];
    setTimeout(() => reject(new Error(`No email arrived. The mail server heard: ${JSON.stringify(heard)}`)), 8000);
    const server = createServer((socket) => {
      heard.push("a connection");
      let mail = "";
      let reading = false;
      socket.write("220 test\r\n");
      socket.on("data", (chunk) => {
        const text = chunk.toString();
        heard.push(text);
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

  await expect(o.getByText("Set up your restaurant")).toBeVisible();
  await o.getByLabel("Restaurant name").fill("Neem & Clay");
  await o.getByLabel("Your name").fill("Asha Rao");
  await o.getByLabel("Email").fill("asha@example.com");
  await o.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await o.getByLabel("Setup token").fill("wrong-code");
  await o.getByRole("button", { name: "Create account" }).click();
  await expect(o.getByText("Check the token on the server.")).toBeVisible();
  await look(o, "setup");
  await o.getByLabel("Setup token").fill(setupCode);
  await o.getByRole("button", { name: "Create account" }).click();
  await expect(o.getByRole("heading", { level: 1, name: "Owner workspace" })).toBeVisible();
  await look(o, "home-owner");

  // Restaurant details, with a mistake first
  await go(o, "Settings");
  await o.getByLabel("GSTIN").fill("27AAPFU0939F1ZX");
  await o.getByRole("button", { name: "Save branch" }).click();
  await expect(o.getByText("This is not a valid GSTIN").first()).toBeVisible();
  await o.getByLabel("GSTIN").fill("27AAPFU0939F1ZV");
  await o.getByLabel("Address").fill("12 Lake Road, Pune");
  await o.getByRole("button", { name: "Save branch" }).click();
  await expect(o.getByText("Saved")).toBeVisible();
  await look(o, "restaurant");

  // The Owner adds the whole team
  await o.getByRole("link", { name: "People" }).click();
  await expect(o.getByRole("heading", { name: "Staff accounts" })).toBeVisible();
  await addPerson(o, "Vikram Shah", "vikram@example.com", "Manager");
  await addPerson(o, "Meera Iyer", "meera@example.com", "Cashier");
  await addPerson(o, "Farah Khan", "farah@example.com", "Chef");
  await addPerson(o, "Joseph D'Souza", "joseph@example.com", "Kitchen staff");
  // Without a password the server makes one that lasts for one sign-in
  const { temporary_password: temporary } = await ask<{ temporary_password: string }>(o, "POST", "team", {
    full_name: "Ravi Kumar",
    email: "ravi@example.com",
    role: "waiter",
  });
  await o.reload();
  await expect(o.getByRole("row", { name: "Ravi Kumar" })).toContainText("Waiter");
  await look(o, "staff-accounts");

  // The Manager signs in and finds no settings
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram@example.com", "not the password");
  await expect(m.getByRole("alert")).toHaveText("That username and password do not match.");
  await signIn(m, "Vikram@example.com", GIVEN);
  await expect(m.getByRole("heading", { level: 1, name: "Manager workspace" })).toBeVisible();
  await expect(m.getByRole("link", { name: "Settings", exact: true })).toHaveCount(0);
  await m.goto("/staff/settings/roles");
  await expect(m.getByRole("heading", { level: 1, name: "Manager workspace" })).toBeVisible();
  await go(m, "Team");
  await expect(m.getByRole("row", { name: "Ravi Kumar" })).toContainText("Waiter");
  await expect(m.getByRole("button", { name: "Add staff" })).toHaveCount(0);
  await look(m, "team-manager");

  // A waiter on a phone
  const waiter = await visit(browser, "phone");
  const w = waiter.page;
  await expect(w.getByText("Sign in to manage your restaurant")).toBeVisible();
  await look(w, "phone-sign-in");
  await signIn(w, "ravi@example.com", temporary);
  await expect(w.getByRole("heading", { name: "Change password" })).toBeVisible();
  await look(w, "choose-password");
  await chooseOwnPassword(w, temporary);
  await expect(w.getByRole("heading", { level: 1, name: "Waiter workspace" })).toBeVisible();
  await w.getByRole("button", { name: "More", exact: true }).click();
  await expect(w.getByRole("dialog").getByRole("link")).toHaveText([
    "Home",
    "Point of Sale",
    "Dine-in Ordering",
    "Orders",
    "Tables",
    "Reservation calendar",
    "Menu",
    "Attendance",
  ]);
  await look(w, "phone-menu-waiter");
  await w.keyboard.press("Escape");
  await mine(w, "Ravi Kumar", "My profile");
  await w.getByLabel("Phone").fill("+91 98765 43210");
  await w.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(w.getByRole("dialog")).toHaveCount(0);
  await w.getByRole("button", { name: "Toggle theme" }).click();
  await look(w, "phone-workspace-light");
  await w.reload();
  await expect(w.locator("html")).toHaveAttribute("data-theme", /light/);

  // Switching the waiter off signs them out at once
  await o.getByRole("switch", { name: "Ravi Kumar active" }).click();
  await expect(o.getByRole("switch", { name: "Ravi Kumar active" })).not.toBeChecked();
  await w.reload();
  await expect(w.getByText("Sign in to manage your restaurant")).toBeVisible();
  await signIn(w, "ravi@example.com", PASSWORD);
  await expect(w.getByRole("alert")).toHaveText("That username and password do not match.");

  // The Owner gives waiters one right more, which works without signing in again
  await o.getByRole("switch", { name: "Ravi Kumar active" }).click();
  await signIn(w, "ravi@example.com");
  await expect(w.getByRole("heading", { level: 1, name: "Waiter workspace" })).toBeVisible();
  await o.getByRole("link", { name: "Roles & permissions" }).click();
  await expect(o.getByRole("button", { name: /^Edit permissions of Owner/ })).toHaveCount(0);
  await o.getByRole("button", { name: "Edit permissions of Waiter" }).click();
  await o.getByRole("dialog").getByLabel("Take and change bookings").check();
  await o.getByRole("dialog").getByRole("button", { name: "Save changes" }).click();
  await expect(o.getByRole("dialog")).toHaveCount(0);
  await look(o, "roles");
  await w.reload();
  await go(w, "Reservations");

  // The Owner reads and filters the log
  await o.getByRole("link", { name: "Administration" }).click();
  await expect(o.getByRole("heading", { name: "Audit log" })).toBeVisible();
  await look(o, "audit");
  await o.getByRole("button", { name: "Staff", exact: true }).click();
  await expect(o.getByRole("row", { name: /Added a staff account/ })).toHaveCount(5);
  await o
    .getByRole("row", { name: /Added a staff account.*Farah Khan/ })
    .getByRole("button", { name: "View" })
    .click();
  await expect(o.getByRole("table")).toContainText("role: chef");

  // Every Owner screen on a phone, in both themes
  await o.setViewportSize({ width: 390, height: 844 });
  for (const path of ["workspace", "dashboard", "team", "settings", "settings/staff", "settings/roles", "settings/audit-log", "me"]) {
    await o.goto(`/staff/${path}`);
    await expect(o.getByRole("heading", { level: 1 })).toBeVisible();
    await look(o, `phone-owner-${path.replace("/", "-")}`);
  }
  await o.setViewportSize({ width: 1280, height: 800 });
  await o.getByRole("button", { name: "Toggle theme" }).click();
  await o.goto("/staff/team");
  await expect(o.getByRole("heading", { level: 1 })).toBeVisible();
  await look(o, "team-owner-light");

  // Forgetting the password: the emailed link sets a new one, once
  await mine(o, "Asha Rao", "Sign out");
  await o.getByRole("link", { name: "Forgot your password?" }).click();
  await expect(o.getByText("Reset your password")).toBeVisible();
  const link = nextEmailedLink();
  await o.getByLabel("Email or phone number").fill("asha@example.com");
  await o.getByRole("button", { name: "Email me a link" }).click();
  await expect(o.getByRole("status")).toContainText("a link is on its way");
  const resetLink = await link;
  for (const works of [true, false]) {
    await o.goto(resetLink);
    await o.getByLabel("New password").fill("Cardamom-harbour-52");
    await o.getByRole("button", { name: "Save and go to sign-in" }).click();
    if (works) await expect(o.getByText("Sign in to manage your restaurant")).toBeVisible();
    else await expect(o.getByRole("alert")).toContainText("link");
  }
  await o.goto("/staff/");
  await signIn(o, "asha@example.com", "Cardamom-harbour-52");
  await expect(o.getByRole("heading", { level: 1, name: "Owner workspace" })).toBeVisible();
  await mine(o, "Asha Rao", "Sign out");
  await expect(o.getByText("Sign in to manage your restaurant")).toBeVisible();
  await o.goto("/");
  await expect(o.getByRole("heading", { name: "Neem & Clay" })).toBeVisible();
  await look(o, "public-home");

  expect([...owner.problems, ...manager.problems, ...waiter.problems]).toEqual([]);
});
