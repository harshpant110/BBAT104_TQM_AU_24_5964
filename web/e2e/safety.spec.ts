import { createHmac } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { copies } from "../playwright.config";
import { look, PASSWORD, signIn, visit } from "./people";

const dialog = (page: Page) => page.getByRole("dialog");

/** What the app on a phone does: a new code every 30 seconds (RFC 6238). */
function codeOf(key: string, step: number) {
  let bits = "";
  for (const letter of key.replaceAll(" ", "")) bits += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(letter).toString(2).padStart(5, "0");
  const secret = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
  const moment = Buffer.alloc(8);
  moment.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", secret).update(moment).digest();
  return String((mac.readUInt32BE(mac[19]! & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
const step = () => Math.floor(Date.now() / 30_000);

test("safety: a code app, a PIN on a shared tablet, the audit log as a file, and copies of all data", async ({ browser }) => {
  let key = "";
  await test.step("A cashier adds a code app and signs in with it", async () => {
    const { page: c, problems } = await visit(browser, "phone");
    await signIn(c, "meera");
    await expect(c.getByRole("navigation", { name: "Primary", exact: true })).toBeVisible();
    await c.goto("/staff/me");
    await c.getByRole("button", { name: "Set up" }).click();
    const own = c.locator("form").filter({ has: c.getByRole("button", { name: "Continue" }) });
    await own.getByLabel("Your password").fill(PASSWORD);
    await own.getByRole("button", { name: "Continue" }).click();
    await expect(c.getByAltText("QR code for your authenticator app")).toBeVisible();
    key = (await c.locator(".font-mono").textContent())!;
    await look(c, "code-app");
    await c.getByLabel("Code from your app").fill(codeOf(key, step() - 1)); // an older one still counts, so the next one is new
    await c.getByRole("button", { name: "Turn on" }).click();
    const codes = c.locator(".font-mono li");
    await expect(codes).toHaveCount(10);
    const onPaper = await codes.first().innerText();
    await look(c, "recovery-codes");
    await c.getByRole("button", { name: "I’ve saved them" }).click();
    await expect(c.getByText("On · 10 recovery codes left")).toBeVisible();
    await c.context().clearCookies();
    await c.goto("/staff/");
    await signIn(c, "meera");
    await expect(c.getByLabel("Verification code")).toBeFocused();
    await look(c, "sign-in-code");
    await c.getByLabel("Verification code").fill(codeOf(key, step()));
    await c.getByRole("button", { name: "Sign in" }).click();
    await expect(c.getByRole("navigation", { name: "Primary", exact: true })).toBeVisible();

    // The phone is gone: one of the codes on paper, once.
    await c.context().clearCookies();
    await c.goto("/staff/");
    await signIn(c, "meera");
    await c.getByLabel("Verification code").fill(onPaper);
    await c.getByRole("button", { name: "Sign in" }).click();
    await expect(c.getByRole("navigation", { name: "Primary", exact: true })).toBeVisible();
    await c.goto("/staff/me");
    await expect(c.getByText("On · 9 recovery codes left")).toBeVisible();
    await c.getByRole("button", { name: "Turn off" }).click();
    const off = c.locator("form").filter({ has: c.getByLabel("Current code or a recovery code") });
    await off.getByLabel("Your password").fill(PASSWORD);
    await off.getByLabel("Current code or a recovery code").fill(codeOf(key, step() + 1));
    await off.getByRole("button", { name: "Turn off" }).click();
    await expect(c.getByText("Two-factor authentication turned off")).toBeVisible();
    await expect(c.getByRole("button", { name: "Set up" })).toBeVisible();
    expect(problems).toEqual([]);
  });

  await test.step("A tablet is shared, and a waiter signs in with a PIN", async () => {
    const own = await visit(browser, "phone");
    await signIn(own.page, "ravi");
    await expect(own.page.getByRole("navigation", { name: "Primary", exact: true })).toBeVisible();
    await own.page.goto("/staff/me");
    const pin = own.page.locator("form").filter({ has: own.page.getByLabel("New PIN") });
    await pin.getByLabel("Your password").fill(PASSWORD);
    await pin.getByLabel("New PIN").fill("4826");
    await pin.getByRole("button", { name: "Save PIN" }).click();
    await expect(own.page.getByText("You have a PIN. Choose a new one here.")).toBeVisible();

    const { page: t, problems } = await visit(browser, "tablet");
    await signIn(t, "asha");
    await expect(t.getByRole("heading", { level: 1, name: "Owner workspace" })).toBeVisible();
    await t.goto("/staff/settings/devices");
    await t.getByLabel("Name for this device").fill("Tablet at the bar");
    await t.getByRole("button", { name: "Share this device" }).click();
    await expect(t.getByText("Tablet at the bar")).toBeVisible();
    await look(t, "shared-devices");
    await t.getByRole("button", { name: "Asha Rao" }).click();
    await t.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(t.getByRole("heading", { name: "Who are you?" })).toBeVisible();
    await look(t, "who-are-you");
    await t.getByRole("button", { name: /^Ravi/ }).click();
    await t.getByLabel("Your PIN").fill("1111");
    await t.getByRole("button", { name: "Sign in" }).click();
    await expect(t.getByText("Not right.")).toBeVisible();
    await t.getByLabel("Your PIN").fill("4826");
    await look(t, "pin");
    await t.getByRole("button", { name: "Sign in" }).click();
    await expect(t.getByRole("heading", { level: 1, name: "Waiter workspace" })).toBeVisible();
    expect(problems).toEqual([]);
  });

  await test.step("The Owner takes the audit log and looks after the copies", async () => {
    const { page: o, problems } = await visit(browser);
    await signIn(o, "asha");
    await expect(o.getByRole("heading", { level: 1, name: "Owner workspace" })).toBeVisible();
    await o.goto("/staff/settings/audit-log");
    await look(o, "audit-log");
    const taken = o.waitForEvent("download");
    await o.getByRole("link", { name: "CSV" }).click();
    expect((await taken).suggestedFilename()).toMatch(/^audit-log-.*\.csv$/);

    rmSync(copies, { recursive: true, force: true });
    mkdirSync(copies, { recursive: true });
    writeFileSync(join(copies, "restroflow-20261220-030000.dump"), "a copy");
    await o.goto("/staff/settings/backup");
    await o.getByRole("button", { name: "Edit schedule" }).click();
    await o.getByLabel("Frequency").selectOption({ label: "Weekly" });
    await o.getByLabel("Day of the week").selectOption({ label: "Sunday" });
    await o.getByLabel("Copies to keep").selectOption({ label: "8 copies" });
    await o.getByRole("button", { name: "Save schedule" }).click();
    await expect(o.getByText("Backup schedule saved")).toBeVisible();
    await o.getByRole("button", { name: /^Download the copy of/ }).click();
    await dialog(o).getByLabel("Your password").fill(PASSWORD);
    const copy = o.waitForEvent("download");
    await dialog(o).getByRole("button", { name: "Download" }).click();
    expect((await copy).suggestedFilename()).toBe("restroflow-20261220-030000.dump");
    await expect(o.getByText("Not connected")).toBeVisible();
    await o.getByLabel("Endpoint URL").fill("http://localhost:1");
    await o.getByLabel("Bucket").fill("copies");
    await o.getByLabel("Access key ID").fill("key-1");
    await o.getByLabel("Secret access key").fill("not-a-key");
    await o.getByRole("button", { name: "Connect and save" }).click();
    await expect(o.getByText(/could not be reached/)).toBeVisible();
    await look(o, "backup-outside");
    await o.getByRole("button", { name: /^Restore the copy of/ }).click();
    await expect(dialog(o).getByRole("button", { name: "Confirm restore" })).toBeDisabled();
    await dialog(o).getByLabel("Confirmation").fill("RESTORE");
    await dialog(o).getByLabel("Your password").fill(PASSWORD);
    await expect(dialog(o).getByRole("button", { name: "Confirm restore" })).toBeEnabled();
    await look(o, "backup-restore");
    await dialog(o).getByRole("button", { name: "Cancel" }).click();
    await o.getByRole("button", { name: "Download backup now" }).click();
    await expect(o.getByRole("button", { name: "Making the backup…" })).toBeDisabled(); // the backup service does the rest
    await look(o, "backups");
    expect(problems).toEqual([]);
  });
});
