import { useState } from "react";
import { call, newKey } from "./api";
import { besideThis } from "./beside";
import { useAct, useLive } from "./live";
import { useMe } from "./session";
import { Button, PdfLink, post, Problem } from "./ui";
import { t } from "./words";

export type Way = "network" | "usb" | "windows" | "phone";
export type Printer = { id: number; name: string; way: Way; for_tickets: boolean; for_bills: boolean; for_kiosk: boolean; has_drawer: boolean; is_on: boolean; fault: string; fault_at: string | null; seen_at: string | null };
export type PrintJob = { id: number; printer: string; title: string; copy: number; status: "waiting" | "sending" | "done" | "unsure" | "dropped"; at: string; by: string; missing: string; can_repeat: boolean };

export const usePrinters = (on = true) => useLive<{ printers: Printer[]; unsure: PrintJob[] }>("printers", { on });

/** The printer for bills beside this device: the one chosen under My account, or the only one there is. */
export function usePrinterHere() {
  const { permissions } = useMe();
  const printers = (usePrinters(permissions.includes("take_payments") || permissions.includes("take_orders")).data?.printers ?? []).filter((printer) => printer.is_on && printer.for_bills);
  const chosen = besideThis("printer");
  return chosen ? printers.find((printer) => String(printer.id) === chosen) : printers.length === 1 ? printers[0] : undefined;
}

/** Cash opens the drawer, and the receipt may print by itself. What goes wrong there is told by the printer, not by the payment. */
export const paidHere = (billId: number, printer?: Printer) => {
  if (printer) call("POST", `bills/${billId}/paid-here`, { printer_id: printer.id }).catch(() => {});
};

/** Cash that comes or goes another way opens the drawer too. The server knows whether it was cash. */
export function useDrawer() {
  const printer = usePrinterHere();
  return () => {
    if (printer?.has_drawer) call("POST", `printers/${printer.id}/drawer`, {}).catch(() => {});
  };
}

export function OpenDrawer() {
  const printer = usePrinterHere();
  const open = useAct(() => post(`printers/${printer!.id}/drawer`, { by_hand: true }));
  if (!printer?.has_drawer) return null;
  return (
    <>
      <Button disabled={open.isPending} onClick={() => open.mutate()}>
        {t("Open the drawer")}
      </Button>
      <Problem error={open.error} />
    </>
  );
}

export const PrintBill = ({ billId }: { billId: number }) => <PrintHere path={`bills/${billId}/print`} pdf={`bills/${billId}/invoice.pdf`} label={t("Print the bill")} />;
/** What the guests had until now and what it comes to, before there is a bill. */
export const PrintSoFar = ({ orderId }: { orderId: number }) => <PrintHere path={`orders/${orderId}/print-so-far`} pdf={`orders/${orderId}/so-far.pdf`} label={t("Print the sums so far")} />;

/** On the receipt printer when there is one here, and otherwise as a PDF. */
function PrintHere({ path, pdf, label }: { path: string; pdf: string; label: string }) {
  const printer = usePrinterHere();
  const [key, setKey] = useState(newKey);
  const print = useAct(() => post<{ printer: string }>(path, { printer_id: printer!.id, key }), () => setKey(newKey()));
  if (!printer) return <PdfLink path={pdf}>{label}</PdfLink>;
  return (
    <>
      <Button disabled={print.isPending} onClick={() => print.mutate()}>
        {label}
      </Button>
      <span role="status" className="self-center text-base text-good empty:hidden">
        {print.isSuccess && t("Sent to {printer}", { printer: print.data.printer })}
      </span>
      <Problem error={print.error} />
    </>
  );
}

/** Another copy of a ticket, from the kitchen printer. Without one, a PDF for the browser to print. */
export function PrintTicket({ id, number }: { id: number; number: number }) {
  const cooks = useMe().permissions.includes("work_kitchen");
  const printers = usePrinters(cooks).data?.printers ?? [];
  const [key, setKey] = useState(newKey);
  const print = useAct(() => post<{ printer: string }>(`kitchen/tickets/${id}/print`, { key }), () => setKey(newKey()));
  if (!printers.some((printer) => printer.is_on && printer.for_tickets)) {
    return (
      <a href={`/api/kitchen/tickets/${id}/slip.pdf`} target="_blank" rel="noreferrer" aria-label={t("Print KOT {number}", { number })} className="ml-3 inline-block underline">
        {t("Print")}
      </a>
    );
  }
  return (
    <button type="button" disabled={print.isPending} aria-label={t("Print a copy of KOT {number}", { number })} className="ml-3 underline disabled:opacity-60" onClick={() => print.mutate()}>
      {print.isSuccess ? t("Sent to {printer}", { printer: print.data.printer }) : print.error ? print.error.message : t("Print a copy")}
    </button>
  );
}

