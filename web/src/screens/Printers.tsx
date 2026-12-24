import { useState } from "react";
import { call } from "../api";
import { hasBluetooth, holdPrinter, letGo, useHeld } from "../bluetooth";
import { useAct, useLive } from "../live";
import { type PrintJob, type Printer, usePrinters, type Way } from "../printing";
import { useMe } from "../session";
import { linkLook } from "../sheet";
import { useAwake } from "../site/device";
import { Actions, Button, Check, Choice, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, Rows, Section, when } from "../ui";
import { said, t } from "../words";

type Full = Printer & { address: string; paper: 58 | 72 | 80; station_ids: number[]; receipt_by_itself: boolean };
type Setup = { printers: Full[]; stations: { id: number; name: string }[]; forgotten: string[]; jobs: PrintJob[] };
const WAYS: Record<Way, string> = { network: t("On the network"), usb: t("By USB on the server"), windows: t("On a Windows computer"), phone: t("By Bluetooth from a phone") };
const STATES: Record<PrintJob["status"], string> = { waiting: t("Waiting"), sending: t("Being printed"), done: t("Printed"), unsure: t("Not sure"), dropped: t("Not needed any more") };
/** Nobody has asked for its jobs for a while: the program or the phone is not running. */
const isAlone = (printer: Printer) => ["windows", "phone"].includes(printer.way) && (!printer.seen_at || Date.now() - Date.parse(printer.seen_at) > 60_000);

/** For everybody who prints: which printer has a problem, and what may be missing. Managers set them up here too. */
export function PrintersScreen() {
  const sets = useMe().permissions.includes("manage_devices");
  const list = usePrinters();
  const setup = useLive<Setup>("printers/setup", { on: sets });
  const [open, setOpen] = useState<Full | "new" | null>(null);
  const settle = useAct(({ id, again }: { id: number; again: boolean }) => post(`print-jobs/${id}/settle`, { again }));
  const test = useAct(({ id, what }: { id: number; what: "test" | "sample" | "drawer" }) => post(`printers/${id}/test?what=${what}`));
  if (!list.data || (sets && !setup.data)) return <Loading error={list.error ?? setup.error} />;
  const { printers, unsure } = list.data;
  const all = setup.data?.printers;
  return (
    <>
      <PageHead title={t("Printers")}>
        {sets && (
          <Button kind="main" onClick={() => setOpen("new")}>
            {t("Add a printer")}
          </Button>
        )}
      </PageHead>
      {unsure.length > 0 && (
        <Section title={t("Did these come out?")}>
          <ul className="max-w-3xl divide-y divide-line rounded-lg border border-accent bg-panel">
            {unsure.map((job) => (
              <li key={job.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <span>
                  <span className="font-semibold">{job.title}</span>
                  <span className="block text-base text-quiet">
                    {job.printer}, {when(job.at)}
                  </span>
                </span>
                <span className="flex flex-wrap gap-2">
                  <Button disabled={settle.isPending} onClick={() => settle.mutate({ id: job.id, again: false })}>
                    {job.can_repeat ? t("It is here") : t("Done")}
                  </Button>
                  {job.can_repeat && (
                    <Button disabled={settle.isPending} onClick={() => settle.mutate({ id: job.id, again: true })}>
                      {t("Print it again")}
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <Problem error={settle.error} />
        </Section>
      )}
      {setup.data && setup.data.forgotten.length > 0 && (
        <p role="status" className="mb-6 max-w-3xl rounded-lg border border-accent p-4">
          {t("No kitchen printer prints for {forgotten}. Those tickets are on the kitchen screen only.", { forgotten: setup.data.forgotten.join(" and ") })}
        </p>
      )}
      {printers.length === 0 ? (
        <p className="max-w-2xl text-quiet">{t("No printer yet. Until there is one, bills and kitchen tickets open as a PDF, and the browser prints them.")}</p>
      ) : (
        <ul className="mb-10 max-w-3xl divide-y divide-line rounded-lg border border-line bg-panel">
          {printers.map((printer) => (
            <li key={printer.id} className="grid gap-3 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>
                  <span className="font-semibold">{printer.name}</span> {!printer.is_on && <Mark tone="quiet">{t("Off")}</Mark>}
                  <span className="block text-base text-quiet">
                    {[WAYS[printer.way], printer.for_tickets && t("kitchen tickets"), printer.for_bills && "bills", printer.for_kiosk && t("kiosk numbers"), printer.has_drawer && t("cash drawer")].filter(Boolean).join(", ")}
                  </span>
                </span>
                {sets && (
                  <span className="flex flex-wrap gap-2">
                    <Button disabled={!printer.is_on || test.isPending} onClick={() => test.mutate({ id: printer.id, what: "test" })} aria-label={t("Test print on {name}", { name: printer.name })}>
                      {t("Test print")}
                    </Button>
                    {printer.for_tickets && (
                      <Button disabled={!printer.is_on || test.isPending} onClick={() => test.mutate({ id: printer.id, what: "sample" })} aria-label={t("Sample kitchen ticket on {name}", { name: printer.name })}>
                        {t("Sample ticket")}
                      </Button>
                    )}
                    {printer.has_drawer && (
                      <Button disabled={!printer.is_on || test.isPending} onClick={() => test.mutate({ id: printer.id, what: "drawer" })} aria-label={t("Open the drawer at {name}", { name: printer.name })}>
                        {t("Open the drawer")}
                      </Button>
                    )}
                    <Button onClick={() => setOpen(all!.find((one) => one.id === printer.id)!)} aria-label={t("Change {name}", { name: printer.name })}>
                      {t("Change")}
                    </Button>
                  </span>
                )}
              </div>
              {printer.is_on && printer.fault && (
                <p className="text-bad">
                  {t("{fault} Since {fault_at}.", { fault: said(printer.fault), fault_at: when(printer.fault_at!) })}
                </p>
              )}
              {printer.is_on && printer.way === "windows" && isAlone(printer) && <p className="text-bad">{printer.seen_at ? t("The program on the Windows computer was last heard at {seen_at}. Start it again there.", { seen_at: when(printer.seen_at) }) : t("Not running yet. Open Change to download the program for the Windows computer.")}</p>}
              {printer.is_on && printer.way === "phone" && <ThisPhone printer={printer} />}
            </li>
          ))}
        </ul>
      )}
      <Problem error={test.error} />
      {setup.data && setup.data.jobs.length > 0 && (
        <Section title={t("Last prints")}>
          <Rows
            head={[t("What"), t("Printer"), t("When"), t("State")]}
            rows={setup.data.jobs.map((job) => [
              <>
                {job.title}
                {job.copy > 0 && t(", copy {copy}", { copy: job.copy })}
              </>,
              job.printer,
              `${when(job.at)}${job.by ? `, ${job.by}` : ""}`,
              <>
                {STATES[job.status]}
                {job.missing && <span className="block text-base text-bad">{t("It cannot print these letters: {missing}", { missing: job.missing })}</span>}
              </>,
            ])}
          />
        </Section>
      )}
      {open && <PrinterForm printer={open === "new" ? null : open} stations={setup.data!.stations} onClose={() => setOpen(null)} />}
    </>
  );
}

function Awake() {
  useAwake();
  return null;
}

function ThisPhone({ printer }: { printer: Printer }) {
  const held = useHeld();
  const connect = useAct(() => holdPrinter(printer.id));
  if (!hasBluetooth) return <p className="text-base text-quiet">{t("This browser cannot use Bluetooth. Chrome on an Android phone can, over a secure (https) address.{printer}", { printer: isAlone(printer) && t(" No phone prints for it now.") })}</p>;
  if (held?.printer === printer.id) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <Awake />
        <span className={held.is_there ? "text-good" : "text-bad"}>{held.is_there ? t("This phone prints on {device}.", { device: held.device }) : t("{device} is out of reach. This phone keeps trying.", { device: held.device })}</span>
        <Button onClick={letGo}>{t("Stop")}</Button>
        <p className="w-full text-base text-quiet">{t("It prints while the app is open, the screen is on, and you are signed in.")}</p>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button disabled={connect.isPending} onClick={() => connect.mutate()}>
        {t("Print from this phone")}
      </Button>
      <span className="text-base text-quiet">{isAlone(printer) ? t("No phone prints for it now.") : t("Another phone prints for it.")}</span>
      <Problem error={connect.error && { ...connect.error, message: t("The connection to the printer did not work. Is it switched on and near?") }} />
    </div>
  );
}

function PrinterForm({ printer, stations, onClose }: { printer: Full | null; stations: Setup["stations"]; onClose: () => void }) {
  const [way, setWay] = useState<Way>(printer?.way ?? "network");
  const [tickets, setTickets] = useState(printer?.for_tickets ?? false);
  const [bills, setBills] = useState(printer?.for_bills ?? false);
  const save = useAct((values: Record<string, string>) => {
    const body = {
      name: values.name,
      way,
      address: values.address ?? "",
      paper: Number(values.paper),
      for_tickets: tickets,
      station_ids: tickets ? stations.filter((station) => `station_${station.id}` in values).map((station) => station.id) : [],
      for_bills: bills,
      for_kiosk: "for_kiosk" in values,
      receipt_by_itself: bills && "receipt_by_itself" in values,
      has_drawer: bills && "has_drawer" in values,
      is_on: !printer || "is_on" in values,
    };
    return printer ? call("PUT", `printers/${printer.id}`, body) : post("printers", body);
  }, onClose);
  const renew = useAct(() => post(`printers/${printer!.id}/new-code`));
  const remove = useAct(() => call("DELETE", `printers/${printer!.id}`), onClose);
  return (
    <Dialog title={printer ? printer.name : t("Add a printer")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Name")} name="name" defaultValue={printer?.name} maxLength={60} autoComplete="off" error={save.error} hint={t("For example: Kitchen, or Counter 1.")} />
        <Choice label={t("How it is connected")} name="way" value={way} onChange={(event) => setWay(event.target.value as Way)}>
          {Object.entries(WAYS).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </Choice>
        {way === "network" && <Field key="network" label={t("Its address")} name="address" defaultValue={printer?.way === way ? printer.address : ""} autoComplete="off" inputMode="url" error={save.error} hint={t("Such as 192.168.1.50. Most printers print it when you hold their button while you switch them on. Let your router give it always the same one.")} />}
        {way === "usb" && <Field key="usb" label={t("Its place on the server")} name="address" defaultValue={printer?.way === way ? printer.address : "/dev/usb/lp0"} autoComplete="off" error={save.error} hint={t("For a server with Linux. The README says how to give the printer to the app.")} />}
        {way === "windows" && <Field key="windows" label={t("Its name in Windows")} name="address" defaultValue={printer?.way === way ? printer.address : ""} autoComplete="off" error={save.error} hint={t("As it stands under Printers and scanners.")} />}
        {way === "windows" && printer?.way === "windows" && (
          <div className="grid gap-2 rounded-lg border border-line p-3 text-base">
            <p>{t("Download this program on the Windows computer, right-click it, and choose “Run with PowerShell”. It prints while its window is open.")}</p>
            <p className="flex flex-wrap gap-2">
              <a href={`/api/printers/${printer.id}/program`} className={linkLook}>
                {t("Download the program")}
              </a>
              <Button disabled={renew.isPending} onClick={() => renew.mutate()}>
                {t("Stop every earlier download")}
              </Button>
            </p>
            <p role="status">{renew.isSuccess && t("Done. Download it again for the computer that prints.")}</p>
          </div>
        )}
        {way === "windows" && printer?.way !== "windows" && <p className="text-base text-quiet">{t("After saving, open it again to download the small program for that computer.")}</p>}
        <Choice label={t("Paper")} name="paper" defaultValue={printer?.paper ?? 80} hint={t("Print a test after changing it: both edges must be on the paper. English and Hindi come out on every printer, so there is no set of letters to choose.")}>
          <option value={80}>{t("80 mm, the usual width, 48 letters in a line")}</option>
          <option value={72}>{t("80 mm with wide edges, 42 letters in a line")}</option>
          <option value={58}>{t("58 mm, narrow, 32 letters in a line")}</option>
        </Choice>
        <fieldset>
          <legend className="mb-1 font-medium">{t("What it prints")}</legend>
          <Check label={t("Kitchen tickets")} hint={t("Each one by itself, once, when it reaches the kitchen.")} checked={tickets} onChange={(event) => setTickets(event.target.checked)} />
          {tickets && stations.length > 0 && (
            <div className="mb-2 ml-8">
              <p className="text-base text-quiet">{t("Only for these stations. None means all of them.")}</p>
              {stations.map((station) => (
                <Check key={station.id} name={`station_${station.id}`} label={station.name} defaultChecked={printer?.station_ids.includes(station.id)} />
              ))}
            </div>
          )}
          <Check label={t("Bills and receipts")} checked={bills} onChange={(event) => setBills(event.target.checked)} />
          {bills && (
            <div className="ml-8">
              <Check name="receipt_by_itself" label={t("Print the receipt by itself when a bill is paid")} defaultChecked={printer?.receipt_by_itself} />
              <Check name="has_drawer" label={t("A cash drawer hangs on it")} hint={t("It opens when cash comes in or goes out, and by hand under My till.")} defaultChecked={printer?.has_drawer} />
            </div>
          )}
          <Check name="for_kiosk" label={t("Order numbers of the kiosk")} hint={t("Guests at the kiosk get their number on paper.")} defaultChecked={printer?.for_kiosk} />
        </fieldset>
        {printer && <Check name="is_on" label={t("Switched on")} defaultChecked={printer.is_on} />}
        <Problem error={save.error ?? renew.error ?? remove.error} />
        <Actions onClose={onClose} busy={save.isPending} label={printer ? t("Save") : t("Add")} />
        {printer && (
          <Button kind="danger" className="justify-self-start" disabled={remove.isPending} onClick={() => remove.mutate()}>
            {t("Remove this printer")}
          </Button>
        )}
      </Form>
    </Dialog>
  );
}

