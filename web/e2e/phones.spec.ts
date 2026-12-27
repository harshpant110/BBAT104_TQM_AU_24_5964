import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { ask, go, look, signIn, visit } from "./people";

/** A browser that agrees to messages. The service of its maker is out of reach here, so the test hands it the messages itself. */
async function withMessages(context: BrowserContext, page: Page) {
  await context.grantPermissions(["notifications"]);
  await page.addInitScript(() => {
    PushManager.prototype.getSubscription = () => Promise.resolve(null);
    PushManager.prototype.subscribe = async () => {
      const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"])) as CryptoKeyPair;
      const keys = { p256dh: await crypto.subtle.exportKey("raw", pair.publicKey), auth: new Uint8Array(16).buffer };
      return { endpoint: "https://push.example.com/send/walkthrough", getKey: (name: "p256dh" | "auth") => keys[name] } as unknown as PushSubscription;
    };
  });
  await page.reload();
}

test("phones: the app, messages while it is closed, and a lost phone", async ({ browser }) => {
  const office = await visit(browser);
  const o = office.page;
  await signIn(o, "asha");
  await expect(o.getByRole("heading", { level: 1, name: "Owner workspace" })).toBeVisible();
  const waiter = await visit(browser, "phone");
  const w = waiter.page;

  await test.step("The staff screens can be installed as an app", async () => {
    const app = await w.evaluate(async () => (await fetch(document.querySelector<HTMLLinkElement>("link[rel=manifest]")!.href)).json());
    expect(app).toMatchObject({ name: "Neem & Clay", start_url: "/staff/", scope: "/staff/", display: "standalone" });
    for (const icon of app.icons) expect((await w.request.get(icon.src)).headers()["content-type"]).toBe("image/png");
    await go(o, "Settings");
    await o.getByRole("link", { name: "Operations", exact: true }).click();
    await o.getByRole("link", { name: "Phones and devices" }).click();
    await expect(o.getByText("Active", { exact: true }).first()).toBeVisible();
    await look(o, "phones");
  });

  await test.step("A waiter switches on messages, and one arrives while the app is closed", async () => {
    await withMessages(w.context(), w);
    await signIn(w, "ravi");
    await expect(w.getByRole("heading", { level: 1, name: "Waiter workspace" })).toBeVisible();
    await w.goto("/staff/me");
    await w.getByRole("button", { name: "Switch messages on" }).click();
    await expect(w.getByRole("button", { name: "Switch messages off" })).toBeVisible();
    await look(w, "phones-account");
    await w.getByRole("button", { name: "Send a test" }).click();
    await expect(w.getByText("The message did not get out.")).toBeVisible(); // there is no push.example.com
  });

  const told = async (body: string, to: string) => {
    // As if the service of the browser had passed it on, already opened.
    const devtools = await w.context().newCDPSession(w);
    const registration = new Promise<string>((found) =>
      devtools.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => registrations[0] && found(registrations[0].registrationId)),
    );
    await devtools.send("ServiceWorker.enable");
    await devtools.send("ServiceWorker.deliverPushMessage", {
      origin: new URL(w.url()).origin,
      registrationId: await registration,
      data: JSON.stringify({ title: "Neem & Clay", body, to, tag: to }),
    });
    await devtools.detach();
    const shown = () =>
      w.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(({ title, body, data }) => ({ title, body, data })));
    await expect.poll(async () => (await shown()).some(({ data }) => data.to === to)).toBe(true);
    return (await shown()).find(({ data }) => data.to === to)!;
  };

  await test.step("The message is in the language of the screens", async () => {
    expect(await told("Table 4 asks for you", "/orders")).toEqual({ title: "Neem & Clay", body: "Table 4 asks for you", data: { to: "/orders" } });
    await w.getByLabel("Language", { exact: true }).selectOption("hi");
    await w.getByRole("button", { name: "Save details" }).click();
    await expect(w.getByRole("button", { name: "मैसेज बंद करें" })).toBeVisible();
    const { body } = await told("Table 4 asks for a waiter", "/tables");
    expect(body).toMatch(/[\u0900-\u097f]/);
    expect(body).toContain("4");
    await look(w, "phones-account-hindi");
    await w.locator("select[name=language]").selectOption("en");
    await w.getByRole("button", { name: "जानकारी सेव करें" }).click();
    await expect(w.getByRole("button", { name: "Switch messages off" })).toBeVisible();
  });

  await test.step("Tapping a message opens its screen in the app that is open", async () => {
    await w.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { open: "/orders" } })));
    await expect(w.getByRole("heading", { level: 1, name: "Billing" })).toBeVisible();
  });

  await test.step("The phone is lost: the Owner blocks it, and nobody gets in on it", async () => {
    const phone = o.getByRole("main"); // the Owner's own device has no such button
    await phone.getByRole("button", { name: "Remove this phone" }).click();
    await phone.getByRole("button", { name: "Yes, remove" }).click();
    await expect(phone.getByText("Removed", { exact: true })).toBeVisible();
    await expect(w.getByRole("heading", { name: "This device is blocked" })).toBeVisible();
    await look(w, "phones-blocked");
    await look(o, "phones-list");
    await phone.getByRole("button", { name: "Allow again" }).click();
    await expect(phone.getByText("Active", { exact: true })).toHaveCount(2);
    await w.reload();
    await signIn(w, "ravi");
    await expect(w.getByRole("heading", { level: 1, name: "Billing" })).toBeVisible();
    const { entries } = await ask<{ entries: { action: string }[] }>(o, "GET", "audit");
    expect(entries.map(({ action }) => action)).toEqual(expect.arrayContaining(["Blocked a phone", "Allowed a phone again"]));
  });
  expect([...office.problems, ...waiter.problems]).toEqual([]);
});
