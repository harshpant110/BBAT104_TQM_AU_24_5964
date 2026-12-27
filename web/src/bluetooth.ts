import { useSyncExternalStore } from "react";
import { call } from "./api";
import { t } from "./words";

/* Only the parts of Web Bluetooth that a printer needs; the types that come with TypeScript do not have it. */
type Spot = {
  properties: { write: boolean; writeWithoutResponse: boolean };
  writeValueWithResponse(data: Uint8Array): Promise<void>;
  writeValueWithoutResponse(data: Uint8Array): Promise<void>;
};
type Gatt = { connected: boolean; connect(): Promise<Gatt>; disconnect(): void; getPrimaryServices(): Promise<{ getCharacteristics(): Promise<Spot[]> }[]> };
type Device = { name?: string; gatt: Gatt };
const bluetooth = (navigator as { bluetooth?: { requestDevice(wanted: object): Promise<Device> } }).bluetooth;
export const hasBluetooth = Boolean(bluetooth);

/* The services that small receipt printers offer. A browser shows only what was named before. */
const SERVICES = [
  "000018f0-0000-1000-8000-00805f9b34fb",
  "0000ff00-0000-1000-8000-00805f9b34fb",
  "0000ffe0-0000-1000-8000-00805f9b34fb",
  "49535343-fe7d-4ae5-8fa9-9fafd205e455",
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
];
const PIECE = 180; // bytes that go through at once, also on older phones
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The printer that this phone prints on. It lasts while the app is open, on whatever page. */
export type Held = { printer: number; device: string; is_there: boolean };
let held: Held | null = null;
let device: Device | null = null;
const listeners = new Set<() => void>();
const tell = (next: Held | null) => {
  held = next;
  for (const listener of listeners) listener();
};
export const useHeld = () =>
  useSyncExternalStore(
    (listener) => (listeners.add(listener), () => listeners.delete(listener)),
    () => held,
  );

async function writer() {
  const gatt = device!.gatt.connected ? device!.gatt : await device!.gatt.connect();
  for (const service of await gatt.getPrimaryServices()) {
    const spot = (await service.getCharacteristics()).find((one) => one.properties.write || one.properties.writeWithoutResponse);
    if (spot) return (data: Uint8Array) => (spot.properties.write ? spot.writeValueWithResponse(data) : spot.writeValueWithoutResponse(data));
  }
  throw new Error(t("This is not a printer that we can use."));
}

/** Lets the person pick a printer nearby, and prints there from now on. */
export async function holdPrinter(printer: number) {
  letGo();
  const found = await bluetooth!.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
  device = found;
  try {
    await writer();
  } catch (error) {
    letGo();
    throw error;
  }
  tell({ printer, device: found.name || t("Printer"), is_there: true });
  keepPrinting(found);
}

export function letGo() {
  device?.gatt.disconnect();
  device = null;
  tell(null);
}

async function keepPrinting(mine: Device) {
  while (device === mine && held) {
    let write: Awaited<ReturnType<typeof writer>>;
    try {
      write = await writer();
      if (!held.is_there) tell({ ...held, is_there: true });
    } catch {
      if (device === mine && held.is_there) tell({ ...held, is_there: false });
      await pause(5000);
      continue;
    }
    const answer = await call<{ job: { id: number; data: string } | null }>("POST", `printers/${held.printer}/next`, {}, true).catch(() => null);
    if (!answer?.job) {
      await pause(2000);
      continue;
    }
    const data = Uint8Array.from(atob(answer.job.data), (letter) => letter.charCodeAt(0));
    let sent = 0;
    let error = "";
    try {
      for (; sent < data.length; sent += PIECE) await write(data.subarray(sent, sent + PIECE));
    } catch {
      error = "The Bluetooth connection broke.";
    }
    const outcome = error ? (sent ? "unsure" : "not_sent") : "printed";
    // Without this word nobody knows whether the paper came out, so it is said again until it was heard.
    for (let tries = 0; tries < 5; tries++) {
      if (
        await call("POST", `print-jobs/${answer.job.id}/done`, { outcome, error }, true).then(
          () => true,
          () => false,
        )
      )
        break;
      await pause(3000);
    }
  }
}
