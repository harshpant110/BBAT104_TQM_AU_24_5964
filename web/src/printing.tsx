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
  const takes = useMe().permissions.includes("take_payments");
  const printers = (usePrinters(takes).data?.printers ?? []).filter((printer) => printer.is_on && printer.for_bills);
  const chosen = besideThis("printer");
  return chosen ? printers.find((printer) => String(printer.id) === chosen) : printers.length === 1 ? printers[0] : undefined;
}

/** Cash opens the drawer, and the receipt may print by itself. What goes wrong there is told by the printer, not by the payment. */
export const paidHere = (billId: number, printer?: Printer) => {
  if (printer) call("POST", `bills/${billId}/paid-here`, { printer_id: printer.id }).catch(() => {});
};

/** On the receipt printer when there is one here, and always as a PDF. */
export function PrintBill({ billId }: { billId: number }) {
  const printer = usePrinterHere();
  const [key, setKey] = useState(newKey);
  const print = useAct(() => post<{ printer: string }>(`bills/${billId}/print`, { printer_id: printer!.id, key }), () => setKey(newKey()));
  if (!printer) return <PdfLink path={`bills/${billId}/invoice.pdf`}>{t("Print the bill")}</PdfLink>;
  return (
    <>
      <Button disabled={print.isPending} onClick={() => print.mutate()}>
        {t("Print the bill")}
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

