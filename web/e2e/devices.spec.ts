import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { ask, go, look, signIn, visit } from "./people";

const dialog = (page: Page): Locator => page.getByRole("dialog").last();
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
  const here = Object.values(networkInterfaces()).flat().find((one) => one?.family === "IPv4" && !one.internal)!.address;
  const port = await new Promise<number>((found, failed) => {
    let next = 9100;
    server.on("error", () => (++next < 9110 ? server.listen(next) : failed(new Error("no free port"))));
    server.on("listening", () => found(next));
    server.listen(next);
  });
  const all = () => Buffer.concat(got);
  return {
    address: `${here}:${port}`,
    paper: (there: boolean) => (has_paper = there),
    count: (what: number[]) => all().toString("latin1").split(String.fromCharCode(...what)).length - 1,
    keep: (name: string) => (mkdirSync("shots", { recursive: true }), writeFileSync(`shots/${name}.bin`, all())),
    close: () => server.close(),
  };
}
const CUT = [0x1d, 0x56, 0x42, 0x00];
const KICK = [0x1b, 0x70, 0x00, 0x19, 0xfa];

let program: ChildProcess;
test.afterAll(() => {
  program?.kill();
});

test("printers: tickets by themselves, a fault, bills, the drawer, and a phone with Bluetooth", async ({ browser }) => {
  // The same program that runs beside the app in Docker.
  program = spawn(process.env.PYTHON ?? "python", ["manage.py", "printing"], { cwd: "../server", env: { ...process.env, POSTGRES_DB: "test_walkthrough_devices" }, stdio: "inherit" });
  const printer = await pretendPrinter();
  const manager = await visit(browser);
  const m = manager.page;
  await signIn(m, "vikram");
  await expect(m.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  await ask(m, "PUT", "menu/stations", { rows: [{ name: "Tandoor", target_minutes: 10 }, { name: "Bar", target_minutes: 5 }] });
  const { categories } = await ask<{ categories: Named[] }>(m, "POST", "menu/categories", { name: "Mains" });
  const thali = await ask<Named>(m, "POST", "menu/dishes", { category_id: categories[0]!.id, name: "Thali with paneer butter masala", price: 40000, food_type: "veg" });

  await test.step("A Manager adds the kitchen printer, and it prints a test", async () => {
    await go(m, "Printers");
    await m.getByRole("button", { name: "Add a printer" }).click();
    await dialog(m).getByLabel("Name", { exact: true }).fill("Kitchen");
    await dialog(m).getByLabel("Its address").fill("8.8.8.8");
    await dialog(m).getByLabel("Kitchen tickets").check();
    await dialog(m).getByRole("button", { name: "Add", exact: true }).click();
    await expect(m.getByText("This is not an address inside your own network.")).toBeVisible();
    await dialog(m).getByLabel("Its address").fill(printer.address);
    await look(m, "printer-form");
    await dialog(m).getByRole("button", { name: "Add", exact: true }).click();
    await expect(m.getByRole("dialog")).toHaveCount(0);
    await m.getByRole("button", { name: "Test print on Kitchen" }).click();
    await expect(m.getByRole("row", { name: /Test print Kitchen .* Printed/ })).toBeVisible();
    expect(printer.count(CUT)).toBe(1);
  });

  const cashier = await visit(browser, "tablet");
  const c = cashier.page;
  await signIn(c, "meera");
  await expect(c.getByRole("navigation", { name: "Main" })).toBeVisible();
  const order = await ask<Named>(c, "POST", "orders", { key: crypto.randomUUID(), kind: "takeaway", guest_name: "" });
  const cook = () => ask(c, "POST", `orders/${order.id}/send`, { key: crypto.randomUUID(), items: [{ dish_id: thali.id, quantity: 2, note: "Less spicy" }] });

  const chef = await visit(browser, "tablet");
  const k = chef.page;
  await signIn(k, "farah");
  await test.step("A ticket prints by itself, and a copy is marked", async () => {
    await cook();
    await expect(k.getByRole("button", { name: "Print a copy of KOT 1" })).toBeVisible();
    await expect.poll(() => printer.count(CUT)).toBe(2);
    await k.getByRole("button", { name: "Print a copy of KOT 1" }).click();
    await expect(k.getByText("Sent to Kitchen")).toBeVisible();
    await expect.poll(() => printer.count(CUT)).toBe(3);
  });

  await test.step("Without paper the kitchen is told, and nothing is lost", async () => {
    printer.paper(false);
    await cook();
    await expect(k.getByRole("status").getByText("Printer Kitchen: The paper is out.")).toBeVisible({ timeout: 15_000 });
    await k.getByRole("status").getByText("Printer Kitchen: The paper is out.").click();
    await expect(k.getByRole("heading", { level: 1, name: "Printers" })).toBeVisible();
    await expect(k.getByText(/^The paper is out\. Since/)).toBeVisible();
    await expect(k.getByRole("button", { name: "Add a printer" })).toHaveCount(0);
    await look(k, "printers-fault");
    printer.paper(true);
    await expect(k.getByText(/^The paper is out\. Since/)).toHaveCount(0, { timeout: 20_000 });
    expect(printer.count(CUT)).toBe(4);
  });

  await test.step("Bills and the drawer at the till", async () => {
    await m.getByRole("button", { name: "Add a printer" }).click();
    await dialog(m).getByLabel("Name", { exact: true }).fill("Counter 1");
    await dialog(m).getByLabel("Its address").fill(printer.address);
    await dialog(m).getByLabel("Bills and receipts").check();
    await dialog(m).getByLabel("Print the receipt by itself when a bill is paid").check();
    await dialog(m).getByLabel(/^A cash drawer hangs on it/).check();
    await dialog(m).getByRole("button", { name: "Add", exact: true }).click();
    await expect(m.getByRole("dialog")).toHaveCount(0);
    await go(c, "My till");
    await c.getByLabel("Cash in the drawer now").fill("2000");
    await c.getByRole("button", { name: "Open my till" }).click();
    await expect(c.getByText("Cash that should be in the drawer")).toBeVisible();
    const bill = await ask<{ id: number }>(c, "POST", `orders/${order.id}/bill`);
    await c.goto(`/staff/bills/${bill.id}`);
    await c.getByRole("button", { name: /^Issue the bill/ }).click();
    await c.getByRole("button", { name: "Print the bill" }).click();
    await expect(c.getByText("Sent to Counter 1")).toBeVisible();
    await expect.poll(() => printer.count(CUT)).toBe(5);
    expect(printer.count(KICK)).toBe(0); // only a look at the bill: the drawer stays shut
    await c.getByRole("button", { name: "Cash", exact: true }).click();
    await c.getByRole("button", { name: /^Record .* by Cash$/ }).click();
    await expect.poll(() => printer.count(KICK)).toBe(1);
    await expect.poll(() => printer.count(CUT)).toBe(6);
    await look(c, "bill-printed");
    printer.keep("paper");
  });

  await test.step("A phone prints by Bluetooth", async () => {
    await ask(m, "POST", "printers", { name: "Garden", way: "phone", paper: 58, for_tickets: true });
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    await phone.addInitScript(() => {
      const got: number[] = [];
      const spot = { properties: { write: true, writeWithoutResponse: false }, writeValueWithResponse: async (data: Uint8Array) => void got.push(...data) };
      const gatt = { connected: false, connect: async () => ((gatt.connected = true), gatt), disconnect: () => (gatt.connected = false), getPrimaryServices: async () => [{ getCharacteristics: async () => [spot] }] };
      Object.defineProperty(navigator, "bluetooth", { value: { requestDevice: async () => ({ name: "MTP-2", gatt }) } });
      Object.assign(window, { got });
    });
    const p = await phone.newPage();
    await p.goto("/staff/");
    await signIn(p, "farah");
    await expect(p.getByRole("navigation").first()).toBeVisible();
    await p.goto("/staff/printers");
    await p.getByRole("button", { name: "Print from this phone" }).click();
    await expect(p.getByText("This phone prints on MTP-2.")).toBeVisible();
    await look(p, "printer-phone");
    const other = await ask<Named>(c, "POST", "orders", { key: crypto.randomUUID(), kind: "takeaway", guest_name: "" });
    await ask(c, "POST", `orders/${other.id}/send`, { key: crypto.randomUUID(), items: [{ dish_id: thali.id, quantity: 1 }] });
    await expect.poll(() => p.evaluate(() => String.fromCharCode(...(window as unknown as { got: number[] }).got.slice(-4)))).toBe(String.fromCharCode(...CUT));
    await phone.close();
  });

  await test.step("The program for a Windows computer", async () => {
    await m.reload();
    await m.getByRole("button", { name: "Add a printer" }).click();
    await dialog(m).getByLabel("Name", { exact: true }).fill("Office");
    await dialog(m).getByLabel("How it is connected").selectOption("On a Windows computer");
    await dialog(m).getByLabel("Its name in Windows").fill("EPSON TM-T20");
    await dialog(m).getByLabel("Kitchen tickets").check();
    await dialog(m).getByLabel("Bar").check();
    await dialog(m).getByRole("button", { name: "Add", exact: true }).click();
    await expect(m.getByText(/^Not running yet/)).toBeVisible();
    await m.getByRole("button", { name: "Change Office" }).click();
    const download = m.waitForEvent("download");
    await dialog(m).getByRole("link", { name: "Download the program" }).click();
    await (await download).saveAs("shots/print.ps1");
    await look(m, "printer-windows");
    await dialog(m).getByRole("button", { name: "Close" }).click();
    await look(m, "printers");
  });
  printer.close();
  for (const { problems } of [manager, cashier, chef]) expect(problems).toEqual([]);
});
