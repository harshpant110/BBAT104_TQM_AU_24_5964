import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { expect, test } from "@playwright/test";
import { ask, go, look, signIn, visit } from "./people";

type Named = { id: number; name: string };

/** A receipt printer on this computer's own address: it says that it is well, and keeps what it gets. */
async function pretendPrinter() {
  const got: Buffer[] = [];
  let has_paper = true;
  const server = createServer((visitor) => {
    visitor.on("error", () => {});
    visitor.on("data", (data) => {
      if (typeof data === "string") return;
      if (data.length === 3 && data[0] === 16) visitor.write(Buffer.from([has_paper ? 0x12 : 0x32]));
      else got.push(data);
    });
  });
  const here = Object.values(networkInterfaces())
    .flat()
    .find((one) => one?.family === "IPv4" && !one.internal)!.address;
  const port = await new Promise<number>((found, failed) => {
    let next = 9100;
    server.on("error", () => (++next < 9110 ? server.listen(next) : failed(new Error("no free port"))));
    server.on("listening", () => found(next));
    server.listen(next);
  });
  const all = () => Buffer.concat(got);
  return {
    host: here,
    port,
    paper: (there: boolean) => (has_paper = there),
    count: (what: number[]) =>
      all()
        .toString("latin1")
        .split(String.fromCharCode(...what)).length - 1,
    keep: (name: string) => (mkdirSync("shots", { recursive: true }), writeFileSync(`shots/${name}.bin`, all())),
    close: () => server.close(),
  };
}
/** Paper takes its time, more so on a busy computer. */
const soon = (what: () => number) => expect.poll(what, { timeout: 20_000 });
const CUT = [0x1d, 0x56, 0x42, 0x00];
const KICK = [0x1b, 0x70, 0x00, 0x19, 0xfa];

let program: ChildProcess;
test.afterAll(() => {
  program?.kill();
});

test("printers: tickets by themselves, a fault, bills, the drawer, and a phone with Bluetooth", async ({ browser }) => {
  // The same program that runs beside the app in Docker.
  program = spawn(process.env.PYTHON ?? "python", ["manage.py", "printing"], {
    cwd: "../server",
    env: { ...process.env, POSTGRES_DB: "test_walkthrough_devices" },
    stdio: "inherit",
  });
  const printer = await pretendPrinter();
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram");
  await expect(m.getByRole("heading", { level: 1, name: "Manager workspace" })).toBeVisible();
  await ask(m, "PUT", "menu/stations", {
    rows: [
      { name: "Tandoor", target_minutes: 10 },
      { name: "Bar", target_minutes: 5 },
    ],
  });
  const { categories } = await ask<{ categories: Named[] }>(m, "POST", "menu/categories", { name: "Mains" });
  const thali = await ask<Named>(m, "POST", "menu/dishes", {
    category_id: categories[0]!.id,
    name: "Thali with paneer butter masala",
    price: 40000,
    food_type: "veg",
  });

  const owner = await visit(browser);
  const o = owner.page;
  const save = () => o.getByRole("button", { name: "Save printer" }).click();
  await test.step("The Owner sets up the kitchen printer, and it prints a test", async () => {
    await signIn(o, "asha");
    await go(o, "Settings");
    await o.getByRole("link", { name: "Operations", exact: true }).click();
    await o.getByRole("link", { name: "Printing and alerts" }).click();
    await expect(o.getByText("No printer detected")).toBeVisible();
    await o.getByText("Network (IP address)").click();
    await o.getByLabel("Printer address").fill("8.8.8.8");
    await save();
    await expect(o.getByText("This is not an address inside your own network.").first()).toBeVisible();
    await o.getByLabel("Printer address").fill(printer.host);
    await o.getByLabel("Port", { exact: true }).fill(String(printer.port));
    await o.getByText("More details").last().click();
    await o.getByLabel("Name", { exact: true }).fill("Kitchen");
    if (await o.getByLabel("Prints bills and receipts").isChecked()) await o.getByLabel("Prints bills and receipts").uncheck();
    await look(o, "printer-form");
    await save();
    await expect(o.getByText("Printer settings saved")).toBeVisible();
    await o.getByRole("button", { name: "Send test print" }).click();
    await soon(() => printer.count(CUT)).toBe(1);
    await o.getByRole("button", { name: "Test kitchen ticket" }).click();
    await soon(() => printer.count(CUT)).toBe(2);
    await look(o, "printer");
  });

  const cashier = await visit(browser, "tablet");
  const c = cashier.page;
  await signIn(c, "meera");
  await expect(c.getByRole("heading", { level: 1, name: "Cashier workspace" })).toBeVisible();
  await c.getByLabel("Opening float").fill("2000");
  await c.getByRole("button", { name: "Open my shift" }).click();
  await expect(c.getByRole("region", { name: "My till shift" })).toContainText("₹2,000");
  const order = await ask<Named>(c, "POST", "orders", { key: crypto.randomUUID(), kind: "takeaway", guest_name: "" });
  const cook = () => ask(c, "POST", `orders/${order.id}/send`, { key: crypto.randomUUID(), items: [{ dish_id: thali.id, quantity: 2, note: "Less spicy" }] });

  const chef = await visit(browser, "tablet");
  const k = chef.page;
  await signIn(k, "farah");
  await expect(k.getByRole("heading", { level: 1, name: "Kitchen workspace" })).toBeVisible();
  await go(k, "Kitchen Display");
  await test.step("A ticket prints by itself, and once more by hand", async () => {
    await cook();
    await soon(() => printer.count(CUT)).toBe(3);
    await k.getByRole("button", { name: "Reprint ticket" }).click();
    await soon(() => printer.count(CUT)).toBe(4);
    await look(k, "kitchen-printed");
  });

  await test.step("Without paper people are told, and nothing is lost", async () => {
    printer.paper(false);
    await cook();
    await expect(k.getByText("Printer Kitchen: The paper is out.")).toBeVisible({ timeout: 15_000 });
    await expect(o.getByText(/^The paper is out\. Since/)).toBeVisible({ timeout: 15_000 });
    await look(k, "printers-fault");
    printer.paper(true);
    await expect(o.getByText(/^The paper is out\. Since/)).toHaveCount(0, { timeout: 20_000 });
    expect(printer.count(CUT)).toBe(5);
  });

  await test.step("Bills and the drawer at the till", async () => {
    await o.getByRole("button", { name: "Add another printer" }).click();
    await o.getByText("Network (IP address)").click();
    await o.getByLabel("Printer address").fill(printer.host);
    await o.getByLabel("Port", { exact: true }).fill(String(printer.port));
    if (!(await o.getByLabel("Name", { exact: true }).isVisible())) await o.getByText("More details").last().click();
    await o.getByLabel("Name", { exact: true }).fill("Counter 1");
    await o.getByLabel("Prints kitchen tickets").uncheck();
    await o.getByLabel("Prints bills and receipts").check();
    await o.getByLabel("Prints the receipt by itself when a bill is paid").check();
    await o.getByLabel("A cash drawer is plugged into it").check();
    await save();
    await expect(o.getByText("Printer settings saved")).toBeVisible();
    await o.getByRole("button", { name: "Open cash drawer" }).click();
    await soon(() => printer.count(KICK)).toBe(1);
    await go(c, "Orders", "Billing");
    await c.getByRole("button", { name: "Collect Payment" }).click();
    const sheet = c.getByRole("dialog", { name: /^Record a payment/ });
    await sheet.getByRole("button", { name: "Print bill (thermal)" }).click();
    await soon(() => printer.count(CUT)).toBe(6);
    expect(printer.count(KICK)).toBe(1); // only a look at the bill: the drawer stays shut
    await sheet.getByRole("button", { name: /^Complete payment/ }).click();
    await soon(() => printer.count(KICK)).toBe(2);
    await soon(() => printer.count(CUT)).toBe(7);
    await look(c, "bill-printed");
    printer.keep("paper");
  });

  await test.step("A phone prints by Bluetooth", async () => {
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    await phone.addInitScript(() => {
      const got: number[] = [];
      const spot = { properties: { write: true, writeWithoutResponse: false }, writeValueWithResponse: async (data: Uint8Array) => void got.push(...data) };
      const gatt = {
        connected: false,
        connect: async () => ((gatt.connected = true), gatt),
        disconnect: () => (gatt.connected = false),
        getPrimaryServices: async () => [{ getCharacteristics: async () => [spot] }],
      };
      Object.defineProperty(navigator, "bluetooth", { value: { requestDevice: async () => ({ name: "MTP-2", gatt }) } });
      Object.assign(window, { got });
      const real = window.matchMedia.bind(window);
      window.matchMedia = (what) =>
        what.includes("standalone") ? ({ matches: true, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList) : real(what); // as an installed app
    });
    const p = await phone.newPage();
    await p.goto("/staff/");
    await signIn(p, "asha");
    await expect(p.getByRole("navigation").first()).toBeVisible();
    await p.goto("/staff/settings/printing");
    await p.getByRole("button", { name: "Choose printer" }).click();
    await expect(p.getByText("Printer: MTP-2")).toBeVisible();
    await p.getByRole("button", { name: "Print test slip" }).click();
    await expect(p.getByText("Test slip sent.")).toBeVisible();
    await expect.poll(() => p.evaluate(() => String.fromCharCode(...(window as unknown as { got: number[] }).got.slice(-4)))).toBe(String.fromCharCode(...CUT));
    await look(p, "phone-printing");
    await p.getByRole("button", { name: "Forget" }).click();
    await expect(p.getByText("No printer chosen yet.")).toBeVisible();
    await phone.close();
  });

  await test.step("The program for a Windows computer, and removing a printer", async () => {
    await o.getByRole("button", { name: "Add another printer" }).click();
    await o.getByLabel("Windows printer name").fill("EPSON TM-T20");
    if (!(await o.getByLabel("Name", { exact: true }).isVisible())) await o.getByText("More details").last().click();
    await o.getByLabel("Name", { exact: true }).fill("Office");
    await save();
    const download = o.waitForEvent("download");
    await o.getByRole("link", { name: "Download the program" }).click();
    await (await download).saveAs("shots/print.ps1");
    await look(o, "printer-windows");
    o.on("dialog", (question) => question.accept());
    if (!(await o.getByRole("button", { name: "Remove this printer" }).isVisible())) await o.getByText("More details").last().click();
    await o.getByRole("button", { name: "Remove this printer" }).click();
    await expect(o.getByText("Office", { exact: true })).toHaveCount(0);
    await o.getByRole("switch", { name: "Generate kitchen tickets" }).click();
    await expect(o.getByRole("switch", { name: "Generate kitchen tickets" })).not.toBeChecked();
    const before = printer.count(CUT);
    const quick = await ask<Named>(c, "POST", "orders", { key: crypto.randomUUID(), kind: "takeaway", guest_name: "" });
    await ask(c, "POST", `orders/${quick.id}/send`, { key: crypto.randomUUID(), items: [{ dish_id: thali.id, quantity: 1 }] });
    expect((await ask<{ tickets: unknown[] }>(k, "GET", "kitchen")).tickets).toHaveLength(2); // the two from before
    expect(printer.count(CUT)).toBe(before);
  });
  printer.close();
  for (const { problems } of [manager, owner, cashier, chef]) expect(problems).toEqual([]);
});
