import { Printer as PrinterIcon } from "lucide-react";
import { Fragment, useState } from "react";
import { api, call, newKey, type Order } from "./api";
import { besideThis } from "./beside";
import { useAct, useLive } from "./live";
import { useMe } from "./session";
import { asButton, Button, post } from "./ui";
import { t } from "./words";

export type Way = "network" | "usb" | "windows" | "phone";
export type Printer = {
  id: number;
  name: string;
  way: Way;
  for_tickets: boolean;
  for_bills: boolean;
  for_kiosk: boolean;
  has_drawer: boolean;
  is_on: boolean;
  fault: string;
  fault_at: string | null;
  seen_at: string | null;
};
export type PrintJob = {
  id: number;
  printer: string;
  title: string;
  copy: number;
  status: "waiting" | "sending" | "done" | "unsure" | "dropped";
  at: string;
  by: string;
  missing: string;
  can_repeat: boolean;
};

export const usePrinters = (on = true) => useLive<{ printers: Printer[]; unsure: PrintJob[] }>("printers", { on });

/** The printer for bills beside this device: the one chosen under My account, or the only one there is. */
export function usePrinterHere() {
  const { permissions } = useMe();
  const printers = (usePrinters(permissions.includes("take_payments") || permissions.includes("take_orders")).data?.printers ?? []).filter(
    (printer) => printer.is_on && printer.for_bills,
  );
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

/** The paper of a bill: from the browser, or from the receipt printer beside this device. */
export const PrintBill = ({ billId }: { billId: number }) => <PrintHere path={`bills/${billId}/print`} pdf={`bills/${billId}/invoice.pdf`} />;
/** What the guests had until now and what it comes to, before there is a bill. */
export const PrintSoFar = ({ orderId }: { orderId: number }) => <PrintHere path={`orders/${orderId}/print-so-far`} pdf={`orders/${orderId}/so-far.pdf`} />;

function PrintHere({ path, pdf }: { path: string; pdf: string }) {
  const printer = usePrinterHere();
  const [key, setKey] = useState(newKey);
  const print = useAct(
    async () => {
      if (!printer) throw new Error(t("No receipt printer is chosen for this device. Choose one in your account, or print from the browser."));
      return post<{ printer: string }>(path, { printer_id: printer.id, key });
    },
    () => setKey(newKey()),
  );
  return (
    <>
      <a href={`${api}${pdf}`} target="_blank" rel="noreferrer" className={asButton("plain", "tall")}>
        <PrinterIcon aria-hidden /> {t("Print bill")}
      </a>
      <Button size="tall" disabled={print.isPending} onClick={() => print.mutate()}>
        <PrinterIcon aria-hidden /> {t("Print bill (thermal)")}
      </Button>
      <PrintedOn to={print.data?.printer} error={print.error} />
    </>
  );
}

const PrintedOn = ({ to, error }: { to?: string; error: Error | null }) =>
  to || error ? (
    <span role="status" className={`col-span-full basis-full text-xs ${error ? "text-destructive" : "text-success"}`}>
      {error?.message ?? t("Sent to {printer}", { printer: to! })}
    </span>
  ) : null;

/** The kitchen tickets of an order: from the browser, or another copy from the kitchen printer. */
export function PrintTickets({ order }: { order: Pick<Order, "tickets"> }) {
  const print = useAct((id: number) => post<{ printer: string }>(`kitchen/tickets/${id}/print`, { key: newKey() }));
  const sent = order.tickets.filter((ticket) => ticket.number);
  const which = (number: number | null) => (sent.length > 1 ? ` ${number}` : "");
  return (
    <div className="flex flex-wrap gap-2">
      {sent.map(({ id, number }) => (
        <Fragment key={id}>
          <a href={`${api}kitchen/tickets/${id}/slip.pdf`} target="_blank" rel="noreferrer" className={asButton("plain", "small")}>
            <PrinterIcon aria-hidden /> {t("KOT{which} (browser)", { which: which(number) })}
          </a>
          <Button size="small" disabled={print.isPending} onClick={() => print.mutate(id)}>
            <PrinterIcon aria-hidden /> {t("KOT{which} (thermal)", { which: which(number) })}
          </Button>
        </Fragment>
      ))}
      <PrintedOn to={print.data?.printer} error={print.error} />
    </div>
  );
}
