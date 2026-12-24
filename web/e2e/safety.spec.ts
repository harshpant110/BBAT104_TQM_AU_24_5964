import { createHmac } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { copies } from "../playwright.config";
import { go, look, PASSWORD, signIn, visit } from "./people";

const dialog = (page: Page): Locator => page.getByRole("dialog");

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
    await expect(c.getByRole("navigation", { name: "Quick", exact: true })).toBeVisible();
    await c.goto("/staff/me");
    const section = c.getByRole("region", { name: "Code app" });
    await section.getByLabel("Your password").fill(PASSWORD);
    await section.getByRole("button", { name: "Set up a code app" }).click();
    await expect(section.getByAltText("QR code for your authenticator app")).toBeVisible();
    key = (await section.locator(".font-mono").textContent())!;
    await look(c, "code-app");
    await section.getByLabel("Code from your app").fill(codeOf(key, step() - 1)); // an older one still counts, so the next one is new
    await section.getByRole("button", { name: "Switch it on" }).click();
    await expect(section.getByRole("listitem")).toHaveCount(10);
    const onPaper = await section.getByRole("listitem").first().innerText();
    await look(c, "recovery-codes");
    await section.getByRole("button", { name: "I have kept them" }).click();
    await expect(section.getByRole("button", { name: "Switch it off" })).toBeVisible();
    await c.context().clearCookies();
    await c.goto("/staff/");
    await signIn(c, "meera");
    await expect(c.getByLabel("Code from your app")).toBeFocused();
    await look(c, "sign-in-code");
    await c.getByLabel("Code from your app").fill(codeOf(key, step()));
    await c.getByRole("button", { name: "Sign in" }).click();
    await expect(c.getByRole("navigation", { name: "Quick", exact: true })).toBeVisible();

    // The phone is gone: one of the codes on paper, once.
    await c.context().clearCookies();
    await c.goto("/staff/");
    await signIn(c, "meera");
    await c.getByRole("button", { name: "Without the phone: use a recovery code" }).click();
    await c.getByLabel("Recovery code").fill(onPaper);
    await c.getByRole("button", { name: "Sign in" }).click();
    await expect(c.getByRole("navigation", { name: "Quick", exact: true })).toBeVisible();
    await c.goto("/staff/me");
    await expect(c.getByText("9 recovery codes left.")).toBeVisible();
    expect(problems).toEqual([]);
  });

  await test.step("A tablet is shared, and a waiter signs in with a PIN", async () => {
    const own = await visit(browser, "phone");
    await signIn(own.page, "ravi");
    await expect(own.page.getByRole("navigation", { name: "Quick", exact: true })).toBeVisible();
    await own.page.goto("/staff/me");
    const pin = own.page.getByRole("region", { name: "PIN" });
    await pin.getByLabel("Your password").fill(PASSWORD);
    await pin.getByLabel("New PIN").fill("4826");
    await pin.getByRole("button", { name: "Save PIN" }).click();
    await expect(pin.getByText("Saved")).toBeVisible();

    const { page: t, problems } = await visit(browser, "tablet");
    await signIn(t, "vikram");
    await go(t, "Team");
    await expect(t.getByText("Meera Iyer")).toBeVisible();
    await t.getByRole("button", { name: "Shared devices" }).click();
    await dialog(t).getByLabel("Name for this device").fill("Tablet at the bar");
    await dialog(t).getByRole("button", { name: "Share this device" }).click();
    await expect(dialog(t).getByText("This device", { exact: true })).toBeVisible();
    await look(t, "shared-devices");
    await dialog(t).getByRole("button", { name: "Close" }).click();
    await t.getByRole("button", { name: "Sign out" }).click();
    await expect(t.getByRole("heading", { name: "Who are you?" })).toBeVisible();
    await look(t, "who-are-you");
    await t.getByRole("button", { name: /^Ravi/ }).click();
    await t.getByLabel("Your PIN").fill("1111");
    await t.getByRole("button", { name: "Sign in" }).click();
    await expect(t.getByText("Not right.")).toBeVisible();
    await t.getByLabel("Your PIN").fill("4826");
    await look(t, "pin");
    await t.getByRole("button", { name: "Sign in" }).click();
    await expect(t.getByRole("navigation", { name: "Main" })).toBeVisible();
    expect(problems).toEqual([]);
  });

  await test.step("The Owner takes the audit log and looks after the copies", async () => {
    const { page: o, problems } = await visit(browser);
    await signIn(o, "asha");
    await go(o, "Audit log");
    await o.getByLabel("Action").selectOption("wrong_pin");
    const taken = o.waitForEvent("download");
    await o.getByRole("link", { name: "CSV" }).click();
    expect((await taken).suggestedFilename()).toMatch(/^audit-log-.*\.csv$/);

    rmSync(copies, { recursive: true, force: true });
    mkdirSync(copies, { recursive: true });
    writeFileSync(join(copies, "restroflow-20261220-030000.dump"), "a copy");
    await go(o, "Backups");
    await expect(o.getByText("There is no good copy of your data yet.")).toBeVisible();
    await o.getByLabel("How often").selectOption({ label: "On a day of the week" });
    await o.getByLabel("Day", { exact: true }).selectOption({ label: "Sunday" });
    await o.getByLabel("How many to keep").fill("8");
    await o.getByRole("button", { name: "Save", exact: true }).click();
    await expect(o.getByText("Saved")).toBeVisible();
    await o.getByRole("button", { name: /^Download the copy/ }).click();
    await dialog(o).getByLabel("Your password").fill(PASSWORD);
    const copy = o.waitForEvent("download");
    await dialog(o).getByRole("button", { name: "Download" }).click();
    expect((await copy).suggestedFilename()).toBe("restroflow-20261220-030000.dump");
    await o.getByRole("button", { name: "Set it up" }).click();
    await dialog(o).getByLabel("Address").fill("http://localhost:1");
    await dialog(o).getByLabel("Region").fill("auto");
    await dialog(o).getByLabel("Bucket").fill("copies");
    await dialog(o).getByLabel("Key ID").fill("key-1");
    await dialog(o).getByLabel("Secret key").fill("not-a-key");
    await dialog(o).getByRole("button", { name: "Try it and save" }).click();
    await expect(dialog(o).getByText(/could not be reached/)).toBeVisible();
    await look(o, "backup-outside");
    await dialog(o).getByRole("button", { name: "Close" }).click();
    await o.getByRole("button", { name: /^Put back the copy/ }).click();
    await dialog(o).getByLabel("Type RESTORE").fill("RESTORE");
    await dialog(o).getByLabel("Your password").fill(PASSWORD);
    await look(o, "backup-restore");
    await dialog(o).getByRole("button", { name: "Close" }).click();
    await o.getByRole("button", { name: "Make a copy now" }).click();
    await expect(o.getByText(/A copy is being made/)).toBeVisible();
    await look(o, "backups");
    expect(problems).toEqual([]);
  });
});
