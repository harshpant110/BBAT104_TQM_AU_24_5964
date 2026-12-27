import { Bluetooth, CircleCheck, CircleX, RefreshCw, Smartphone } from "lucide-react";
import { useState } from "react";
import { api, call, type Restaurant } from "../api";
import { hasBluetooth, holdPrinter, letGo, useHeld } from "../bluetooth";
import { useAct, useLive } from "../live";
import { isApp } from "../phone";
import type { Printer, PrintJob, Way } from "../printing";
import { linkLook } from "../sheet";
import { useAwake } from "../site/device";
import { isSoundOn, switchSound } from "../sound";
import { say, sayWhy } from "../toast";
import { Button, Card, Check, Choice, dayTime, Field, Form, Note, post, Skeleton, Tabs } from "../ui";
import { said, t } from "../words";
import { Box, SwitchRow, useSettings } from "./Settings";

type Full = Printer & { address: string; paper: 58 | 72 | 80; station_ids: number[]; receipt_by_itself: boolean };
type Setup = { printers: Full[]; stations: { id: number; name: string }[]; forgotten: string[]; jobs: PrintJob[] };

export const PrintingScreen = () => (
  <>
    <Tickets />
    <Sound />
    <BluetoothPrinter />
    <Printers />
    <MobileApp />
  </>
);

function Tickets() {
  const { data, save, busy } = useSettings<Restaurant>("restaurant");
  const guests = useLive<{ is_paused: boolean }>("guest-setup").data;
  const kitchen = useSettings<{ kitchen_target_minutes: number }>("service-settings");
  const pause = useAct(
    (paused: boolean) => post("guest-orders/pause", { paused }),
    () => say(t("Saved")),
  );
  if (!data || !guests) return <Skeleton className="h-72" />;
  return (
    <Box
      title={t("Kitchen tickets")}
      about={t(
        "Counter-service branches can turn kitchen tickets off completely: orders from every channel (POS, table QR, kiosk, online) become bills only — no KOT is created and nothing is sent to the Kitchen Display. That is the simple mode for takeaway counters: order, print the bill, take payment.",
      )}
    >
      <SwitchRow
        label={t("Generate kitchen tickets")}
        hint={t(
          "On = every order creates a kitchen ticket (default). Off = counter-only simple mode: orders are bills only on every channel, nothing goes to the Kitchen Display.",
        )}
        on={!data.no_kitchen}
        disabled={busy}
        onChange={(on) => save({ no_kitchen: !on })}
      />
      {!data.no_kitchen && (
        <SwitchRow
          label={t("Fast kitchen flow")}
          hint={t(
            "On = a new ticket’s main button is “Start cooking”, skipping the accept step (still recorded). Fewer taps per ticket. Off = the full New → Accepted → Preparing → Ready → Served steps.",
          )}
          on={data.fast_kitchen}
          disabled={busy}
          onChange={(fast_kitchen) => save({ fast_kitchen })}
        />
      )}
      <SwitchRow
        label={t("Pause customer ordering")}
        hint={t(
          "On = guests cannot place new orders from the kiosk or table QR (they are asked to order at the counter). Staff POS keeps working. Switch this on if fake orders appear, then check the Incoming orders.",
        )}
        on={guests.is_paused}
        disabled={pause.isPending}
        onChange={(paused) => pause.mutate(paused, { onError: sayWhy })}
      />
      {kitchen.data && (
        <details>
          <summary className="cursor-pointer text-xs text-muted-foreground">{t("More details")}</summary>
          <Form className="mt-3 flex items-end gap-2" onSubmit={({ minutes }) => kitchen.save({ kitchen_target_minutes: minutes })}>
            <Field
              label={t("Minutes until a ticket is late, where a station has none of its own")}
              name="minutes"
              type="number"
              min={1}
              max={240}
              defaultValue={kitchen.data.kitchen_target_minutes}
            />
            <Button type="submit" disabled={kitchen.busy}>
              {t("Save")}
            </Button>
          </Form>
        </details>
      )}
    </Box>
  );
}

function Sound() {
  const [on, setOn] = useState(isSoundOn);
  return (
    <Box title={t("Notifications")} about={t("New orders, table reservations, and kitchen tickets on this device.")}>
      <SwitchRow
        label={t("Notification sound")}
        hint={t(
          "Plays a chime for new orders, reservations, and kitchen display tickets. This only affects this device/browser — mute the kitchen display separately from the office if needed.",
        )}
        on={on}
        onChange={(now) => {
          switchSound(now);
          setOn(now);
        }}
      />
    </Box>
  );
}

function Awake() {
  useAwake();
  return null;
}

/** On a phone with the app: a small printer that this phone prints on. */
function BluetoothPrinter() {
  const setup = useLive<Setup>("printers/setup").data;
  const held = useHeld();
  const mine = setup?.printers.find((one) => one.id === held?.printer);
  const choose = useAct(async () => {
    const free =
      setup!.printers.find((one) => one.way === "phone") ??
      (await post<Setup>("printers", { name: t("Bluetooth printer"), way: "phone", paper: 58, for_bills: true, for_tickets: true })).printers.find(
        (one) => one.way === "phone",
      )!;
    await holdPrinter(free.id);
  });
  const test = useAct(
    (id: number) => post(`printers/${id}/test?what=test`),
    () => say(t("Test slip sent.")),
  );
  if (!hasBluetooth || !isApp || !setup) return null;
  return (
    <Card className="gap-4! sm:px-6!">
      <h2 className="flex items-center gap-2 text-[18px] font-medium">
        <Bluetooth aria-hidden className="size-[18px] text-muted-foreground" /> {t("Bluetooth printer (this phone)")}
      </h2>
      <p className="text-muted-foreground">
        {t(
          "Print bills and kitchen tickets from this phone on a 58 mm or 80 mm Bluetooth thermal printer. It prints while the app is open, the screen is on, and you are signed in.",
        )}
      </p>
      {held && <Awake />}
      <p>
        {held
          ? held.is_there
            ? t("Printer: {device}", { device: held.device })
            : t("{device} is out of reach. This phone keeps trying.", { device: held.device })
          : t("No printer chosen yet.")}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          kind="main"
          disabled={choose.isPending}
          onClick={() => choose.mutate(undefined, { onError: () => say(t("The connection to the printer did not work. Is it switched on and near?"), true) })}
        >
          {held ? t("Change printer") : t("Choose printer")}
        </Button>
        <Button disabled={!mine || test.isPending} onClick={() => test.mutate(mine!.id, { onError: sayWhy })}>
          {t("Print test slip")}
        </Button>
        {held && (
          <Button kind="ghost" onClick={letGo}>
            {t("Forget")}
          </Button>
        )}
      </div>
    </Card>
  );
}

const NEW = {
  name: "",
  way: "usb" as Way,
  address: "",
  paper: 80 as Full["paper"],
  for_tickets: true,
  station_ids: [] as number[],
  for_bills: true,
  for_kiosk: false,
  receipt_by_itself: false,
  has_drawer: true,
  is_on: true,
};
type Draft = typeof NEW;

/** One printer at a time, the way it is connected and what it prints. */
function Printers() {
  const { data } = useLive<Setup>("printers/setup");
  const [chosen, setChosen] = useState<number | "new">();
  if (!data) return <Skeleton className="h-72" />;
  const now = data.printers.find((one) => one.id === chosen) ?? (chosen === "new" ? undefined : data.printers[0]);
  const tabs = [...data.printers.map((one) => ({ value: String(one.id), name: one.name })), ...(now ? [] : [{ value: "new", name: t("New printer") }])];
  return (
    <Card className="gap-4! px-6!">
      {tabs.length > 1 && (
        <Tabs
          small
          label={t("Printers")}
          value={String(now?.id ?? "new")}
          options={tabs}
          onChange={(value) => setChosen(value === "new" ? "new" : Number(value))}
        />
      )}
      <OnePrinter key={now?.id ?? "new"} printer={now} setup={data} onSaved={setChosen} />
      {now && (
        <Button kind="link" size="small" className="self-start px-0!" onClick={() => setChosen("new")}>
          {t("Add another printer")}
        </Button>
      )}
    </Card>
  );
}

function OnePrinter({ printer, setup, onSaved }: { printer?: Full; setup: Setup; onSaved: (id?: number) => void }) {
  const [host = "", port = "9100"] = printer?.way === "network" ? printer.address.split(":") : [];
  const [draft, setDraft] = useState<Draft>({ ...NEW, ...printer });
  const [place, setPlace] = useState({
    host,
    port,
    device: printer?.way === "usb" ? printer.address : "/dev/usb/lp0",
    windows: printer?.way === "windows" ? printer.address : "",
  });
  const [changed, setChanged] = useState(false);
  const check = useLive<{ is_there: boolean; text: string }>(`printers/${printer?.id}/check`, { on: Boolean(printer) });
  const set = (some: Partial<Draft>) => {
    setDraft({ ...draft, ...some });
    setChanged(true);
  };
  const at = (some: Partial<typeof place>) => {
    setPlace({ ...place, ...some });
    setChanged(true);
  };
  const isNetwork = draft.way === "network";
  const way: Way = !isNetwork && draft.way !== "phone" ? (place.windows.trim() ? "windows" : "usb") : draft.way;
  const save = useAct(
    () => {
      const address = { network: `${place.host.trim()}:${place.port}`, usb: place.device, windows: place.windows, phone: "" }[way];
      const body = { ...draft, way, address, name: draft.name.trim() || t("Printer {n}", { n: setup.printers.length + 1 }) };
      return printer ? call<Setup>("PUT", `printers/${printer.id}`, body) : post<Setup>("printers", body);
    },
    (now) => {
      say(t("Printer settings saved"));
      setChanged(false);
      onSaved(printer?.id ?? Math.max(...now.printers.map((one) => one.id)));
    },
  );
  const test = useAct(({ what }: { what: "test" | "sample" | "drawer"; done: string }) => post(`printers/${printer!.id}/test?what=${what}`));
  const renew = useAct(
    () => post(`printers/${printer!.id}/new-code`),
    () => say(t("Done. Download it again for the computer that prints.")),
  );
  const remove = useAct(
    () => call("DELETE", `printers/${printer!.id}`),
    () => onSaved(undefined),
  );
  const pick = <T,>(label: string, value: T, options: [T, string][], choose: (value: T) => void) => (
    <div className="flex flex-col gap-1.5">
      <span className="leading-none font-medium">{label}</span>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={label}>
        {options.map(([one, name]) => (
          <Button key={name} role="radio" aria-checked={value === one} kind={value === one ? "main" : "plain"} size="small" onClick={() => choose(one)}>
            {name}
          </Button>
        ))}
      </div>
    </div>
  );
  const send = (what: "test" | "sample" | "drawer", label: string, done: string) => (
    <Button
      size="small"
      disabled={!printer?.is_on || changed || test.isPending || (what === "drawer" && !printer.has_drawer)}
      onClick={() => test.mutate({ what, done }, { onSuccess: () => say(done), onError: sayWhy })}
    >
      {label}
    </Button>
  );
  const tick = (name: "for_tickets" | "for_bills" | "for_kiosk" | "receipt_by_itself" | "has_drawer" | "is_on", label: string, hint?: string) => (
    <Check label={label} hint={hint} checked={draft[name]} onChange={(event) => set({ [name]: event.target.checked })} />
  );
  const there = printer && check.data;
  return (
    <>
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-sm font-semibold">{t("Thermal printer (receipts & kitchen tickets)")}</h2>
          <p className="text-muted-foreground">
            {t(
              "Native ESC/POS printing, independent of the browser print dialog. The printer must be reachable from the machine running RestroFlow: USB on a Linux host, or a network printer on port 9100.",
            )}
          </p>
        </div>
        <Button kind="ghost" size="icon" aria-label={t("Refresh printer status")} disabled={!printer || check.isFetching} onClick={() => check.refetch()}>
          <RefreshCw aria-hidden className={`size-4 ${check.isFetching ? "animate-spin" : ""}`} />
        </Button>
      </div>
      {setup.forgotten.length > 0 && (
        <Note kind="warning">
          {t("No kitchen printer prints for {forgotten}. Those tickets are on the kitchen screen only.", { forgotten: setup.forgotten.join(", ") })}
        </Note>
      )}
      {printer && !there ? (
        <Skeleton className="h-16" />
      ) : (
        <div className="flex flex-col gap-2">
          <p className="flex items-center gap-2">
            {there?.is_there ? <CircleCheck aria-hidden className="size-4 text-success" /> : <CircleX aria-hidden className="size-4 text-destructive" />}
            {there ? said(there.text) : t("No printer detected")}
          </p>
          {printer?.is_on && printer.fault && (
            <p className="text-xs text-destructive">{t("{fault} Since {fault_at}.", { fault: said(printer.fault), fault_at: dayTime(printer.fault_at!) })}</p>
          )}
        </div>
      )}

      <Form className="flex flex-col gap-3 rounded-lg border border-border p-3" onSubmit={() => save.mutate(undefined, { onError: sayWhy })}>
        {pick(
          t("Connection"),
          isNetwork,
          [
            [false, t("USB (on this server)")],
            [true, t("Network (IP address)")],
          ],
          (network) => set({ way: network ? "network" : "usb" }),
        )}
        {!isNetwork && draft.way !== "phone" && (
          <Field
            label={t("Windows printer name")}
            name="windows"
            autoComplete="off"
            value={place.windows}
            onChange={(event) => at({ windows: event.target.value })}
            hint={t(
              "For a printer on a Windows computer: its name under Printers and scanners. After saving, download the small program for that computer below. Leave blank for a printer on the server itself.",
            )}
          />
        )}
        <div className="grid grid-cols-[1fr_6rem] gap-3">
          <Field
            label={t("Printer address")}
            name="address"
            inputMode="url"
            autoComplete="off"
            placeholder="192.168.1.50"
            value={place.host}
            onChange={(event) => at({ host: event.target.value })}
            error={isNetwork ? save.error : null}
          />
          <Field
            label={t("Port")}
            name="port"
            type="number"
            inputMode="numeric"
            min={9100}
            max={9109}
            value={place.port}
            onChange={(event) => at({ port: event.target.value })}
          />
        </div>
        {pick(
          t("Paper width"),
          draft.paper === 58,
          [
            [true, t("58 mm")],
            [false, t("80 mm")],
          ],
          (small) => set({ paper: small ? 58 : 80 }),
        )}
        <div className="grid grid-cols-2 gap-3">
          <Choice label={t("Character set")} name="letters" className="control h-10! bg-background!">
            <option>{t("English and Hindi, on every printer")}</option>
          </Choice>
          <Choice
            label={t("Columns")}
            name="columns"
            className="control h-10! bg-background!"
            value={draft.paper}
            onChange={(event) => set({ paper: Number(event.target.value) as Full["paper"] })}
          >
            {draft.paper === 58 ? (
              <option value={58}>32</option>
            ) : (
              <>
                <option value={80}>48</option>
                <option value={72}>{t("42, for wide edges")}</option>
              </>
            )}
          </Choice>
        </div>
        <p className="text-xs text-muted-foreground">{t("Run “Send test print” after changing these: both edges must be on the paper.")}</p>
        {printer?.way === "windows" && (
          <div className="flex flex-col gap-2 text-xs">
            <p>{t("Download this program on the Windows computer, right-click it, and choose “Run with PowerShell”. It prints while its window is open.")}</p>
            <p className="flex flex-wrap gap-2">
              <a href={`${api}printers/${printer.id}/program`} className={linkLook}>
                {t("Download the program")}
              </a>
              <Button disabled={renew.isPending} onClick={() => renew.mutate(undefined, { onError: sayWhy })}>
                {t("Stop every earlier download")}
              </Button>
            </p>
          </div>
        )}
        <details>
          <summary className="cursor-pointer text-xs text-muted-foreground">{t("More details")}</summary>
          <div className="mt-3 flex flex-col gap-3">
            <Field
              label={t("Name")}
              name="name"
              maxLength={60}
              autoComplete="off"
              value={draft.name}
              onChange={(event) => set({ name: event.target.value })}
              error={save.error}
            />
            {way === "usb" && (
              <Field
                label={t("Its place on the server")}
                name="address"
                autoComplete="off"
                value={place.device}
                onChange={(event) => at({ device: event.target.value })}
                error={save.error}
              />
            )}
            <div>
              {tick("for_tickets", t("Prints kitchen tickets"), t("Each one by itself, once, when it reaches the kitchen."))}
              {draft.for_tickets && setup.stations.length > 1 && (
                <fieldset className="ml-6">
                  <legend className="text-xs text-muted-foreground">{t("Only for these stations. None means all of them.")}</legend>
                  {setup.stations.map(({ id, name }) => (
                    <Check
                      key={id}
                      label={name}
                      checked={draft.station_ids.includes(id)}
                      onChange={(event) =>
                        set({ station_ids: event.target.checked ? [...draft.station_ids, id] : draft.station_ids.filter((one) => one !== id) })
                      }
                    />
                  ))}
                </fieldset>
              )}
              {tick("for_bills", t("Prints bills and receipts"))}
              {draft.for_bills && tick("receipt_by_itself", t("Prints the receipt by itself when a bill is paid"))}
              {draft.for_bills && tick("has_drawer", t("A cash drawer is plugged into it"))}
              {tick("for_kiosk", t("Prints the order numbers of the kiosk"))}
              {tick("is_on", t("Switched on"))}
            </div>
            {printer && (
              <Button
                kind="danger"
                size="small"
                className="self-start"
                disabled={remove.isPending}
                onClick={() => confirm(t("Remove {name}?", { name: printer.name })) && remove.mutate(undefined, { onError: sayWhy })}
              >
                {t("Remove this printer")}
              </Button>
            )}
          </div>
        </details>
        {changed && (
          <Button type="submit" kind="main" size="small" className="self-start" disabled={save.isPending}>
            {t("Save printer")}
          </Button>
        )}
      </Form>

      <div>
        <div className="flex flex-wrap gap-2">
          {send("test", t("Send test print"), t("Test slip sent"))}
          {send("sample", t("Test kitchen ticket"), t("Sample kitchen ticket sent"))}
          {send("drawer", t("Open cash drawer"), t("Cash drawer pulse sent"))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {t("The drawer must be plugged into the printer’s drawer (RJ11) port. Cash payments open it automatically.")}
        </p>
      </div>
      {setup.jobs.length > 0 && (
        <details>
          <summary className="cursor-pointer text-xs text-muted-foreground">{t("Last prints")}</summary>
          <ul className="mt-2 divide-y divide-border text-xs">
            {setup.jobs.map((job) => (
              <li key={job.id} className="flex flex-wrap justify-between gap-x-4 py-1.5">
                <span>{[job.title, job.printer, `${dayTime(job.at)}${job.by ? `, ${job.by}` : ""}`].join(" · ")}</span>
                <span className="text-muted-foreground">{STATES[job.status]}</span>
                {job.missing && <span className="w-full text-destructive">{t("It cannot print these letters: {missing}", { missing: job.missing })}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
const STATES: Record<PrintJob["status"], string> = {
  waiting: t("Waiting"),
  sending: t("Being printed"),
  done: t("Printed"),
  unsure: t("Not sure"),
  dropped: t("Not needed any more"),
};

function MobileApp() {
  const { data } = useLive<{ link: string; qr: string; is_secure: boolean }>("phones");
  if (!data) return null;
  return (
    <Card className="gap-4! sm:px-6!">
      <h2 className="flex items-center gap-2 text-[18px] font-medium">
        <Smartphone aria-hidden className="size-[18px] text-muted-foreground" /> {t("Mobile app")}
      </h2>
      <p className="text-muted-foreground">
        {t(
          "Staff can use RestroFlow on Android and iPhone. Scan the code with the camera of the phone and sign in with the same login as here. On Android choose “Install app” in the menu of Chrome; on an iPhone tap Share in Safari, then “Add to Home Screen”.",
        )}
      </p>
      <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
        <img src={data.qr} alt={t("Code with the address of the staff screens")} className="size-[174px] rounded-xl border bg-white p-3" />
        <div>
          <p className="text-muted-foreground">{t("Server address")}</p>
          <p className="font-mono break-all">{data.link}</p>
          {!data.is_secure && (
            <p className="mt-2 text-warning">
              {t("Phones install the app and show messages only when this address starts with https. The README says how to get that.")}
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}
