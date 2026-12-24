import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import type { ApiError, Bill, Order, Table, Upi } from "../api";
import { useCustomerScreen } from "../beside";
import { useAct, useLive } from "../live";
import { paidHere, PrintBill, usePrinterHere } from "../printing";
import { useMe } from "../session";
import { Button, Choice, Dialog, Field, Loading, METHODS, PageHead, post, Problem, rupees, Segments, Stepper, Sum, UpiCode } from "../ui";
import { type Cart, empty, Picker, SendProblem, unsure, useCart, wanted } from "./PickDishes";
import { said, t } from "../words";

type Done = { order: Order; bill: Bill | null };
type Sums = { items_total: number; discount: number; gst_inside: number; gst: number; rounding: number; total: number; upi: Upi | null };

/** One screen for a whole order: where, what, and paid by UPI or card. Waiters send theirs to the cashier. */
export function QuickScreen() {
  const me = useMe();
  const [cart, setCart] = useCart("quick");
  const [place, setPlace] = useState("");
  const [guests, setGuests] = useState(2);
  const [name, setName] = useState("");
  const [paying, setPaying] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const tables = useLive<{ tables: Table[] }>("tables");
  const takes = me.permissions.includes("take_payments");
  const every = me.permissions.includes("manage_orders");

  useCustomerScreen(!takes ? null : cart.items.length ? { items: wanted(cart), paying } : done?.bill ? { bill_id: done.bill.id } : null);
  const printer = usePrinterHere();
  const send = useAct(
    (pay: { method: "" | "upi" | "card"; reference: string; total: number }) =>
      post<Done>("quick-orders", {
        key: cart.key,
        kind: place ? "dine_in" : "takeaway",
        table_id: place ? Number(place) : null,
        guests: place ? guests : null,
        guest_name: name,
        items: wanted(cart),
        is_priority: cart.is_priority,
        ...pay,
      }),
    (result) => {
      setCart(empty());
      setPlace("");
      setName("");
      setPaying(false);
      setDone(result);
      if (result.bill) paidHere(result.bill.id, printer);
    },
  );
  const sendNow = (pay: Parameters<typeof send.mutate>[0]) => send.mutate(pay, { onError: (error) => setCart(unsure(cart, error)) });
  if (!tables.data) return <Loading error={tables.error} />;
  // A waiter may open their own tables and those nobody looks after.
  const free = tables.data.tables.filter((table) => table.state === "free" && (every || !table.waiter || table.is_mine || takes));

  return (
    <>
      <Picker
        cart={cart}
        setCart={setCart}
        title={place ? t("Table {name}", { name: free.find((table) => String(table.id) === place)?.name ?? "" }) : t("Takeaway")}
        next={takes ? t("Check and pay") : t("Check and send")}
        head={
          <>
            <PageHead title={t("Dine-in Ordering")} />
            <fieldset disabled={cart.unsure} className="mb-5 grid items-end gap-4 sm:grid-cols-2">
              <Choice label={t("Where")} name="place" value={place} onChange={(event) => setPlace(event.target.value)}>
                <option value="">{t("Takeaway")}</option>
                {free.map((table) => (
                  <option key={table.id} value={table.id}>
                    {t("Table {name}, {seats} seats{section}", { name: table.name, seats: table.seats, section: table.section && `, ${table.section}` })}
                  </option>
                ))}
              </Choice>
              {place ? (
                <div>
                  <p className="mb-1 font-medium">{t("Guests")}</p>
                  <Stepper label={t("guests")} value={guests} max={200} onChange={setGuests} />
                </div>
              ) : (
                <Field label={t("Guest’s name (optional)")} name="guest_name" autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} />
              )}
            </fieldset>
          </>
        }
        foot={({ count }) =>
          takes ? (
            <>
              {!paying && <SendProblem cart={cart} error={send.error} />}
              <Button kind="main" className="text-lg" onClick={() => setPaying(true)}>
                {t("Take the payment")}
              </Button>
              {place && (
                <Button disabled={send.isPending} onClick={() => sendNow({ method: "", reference: "", total: 0 })}>
                  {t("Send {count} now, pay later", { count })}
                </Button>
              )}
            </>
          ) : (
            <>
              <SendProblem cart={cart} error={send.error} />
              <Button kind="main" className="text-lg" disabled={send.isPending} onClick={() => sendNow({ method: "", reference: "", total: 0 })}>
                {send.isPending ? t("Sending…") : t("Send {count} to the kitchen and the cashier", { count })}
              </Button>
            </>
          )
        }
      />
      {paying && <Pay cart={cart} busy={send.isPending} error={send.error} onClose={() => setPaying(false)} onPay={(method, reference, total) => sendNow({ method, reference, total })} />}
      {done && <Finished {...done} onClose={() => setDone(null)} />}
    </>
  );
}

function Pay({ cart, busy, error, onClose, onPay }: { cart: Cart; busy: boolean; error: ApiError | null; onClose: () => void; onPay: (method: "upi" | "card", reference: string, total: number) => void }) {
  const [method, setMethod] = useState<"upi" | "card">("upi");
  const [reference, setReference] = useState("");
  const sums = useQuery<Sums, ApiError>({ queryKey: ["sum", JSON.stringify(wanted(cart))], queryFn: () => post<Sums>("quick-orders/sum", { items: wanted(cart) }), staleTime: 0 });
  return (
    <Dialog title={t("Take the payment")} onClose={onClose}>
      {!sums.data ? (
        <div className="grid gap-4">
          <Loading error={sums.error} />
          <Button onClick={onClose}>{t("Close")}</Button>
        </div>
      ) : (
        <div className="grid gap-4">
          <Sum
            parts={[[t("Dishes"), rupees(sums.data.items_total)], sums.data.discount > 0 && [t("Happy hour"), rupees(-sums.data.discount)], sums.data.gst > 0 && [sums.data.gst_inside ? t("GST, inside the prices") : "GST", rupees(sums.data.gst)], sums.data.rounding !== 0 && [t("Rounding"), rupees(sums.data.rounding)]]}
            total={[t("To pay"), rupees(sums.data.total)]}
          />
          <Segments label={t("Paid by")} value={method} onChange={setMethod} options={[{ value: "upi", name: said(METHODS.upi) }, { value: "card", name: said(METHODS.card) }]} />
          {method === "upi" && sums.data.upi && <UpiCode upi={sums.data.upi} />}
          <Field label={t("Reference (optional)")} name="reference" autoComplete="off" maxLength={60} value={reference} onChange={(event) => setReference(event.target.value)} />
          {cart.unsure ? <SendProblem cart={cart} error={error} /> : <Problem error={error} />}
          <Button kind="main" className="text-lg" disabled={busy} onClick={() => onPay(method, reference, sums.data.total)}>
            {t("{total} received by {METHODS}", { total: rupees(sums.data.total), METHODS: said(METHODS[method]) })}
          </Button>
          <Button onClick={onClose}>{t("Close")}</Button>
          <p className="text-base text-quiet">{t("Check that the money has arrived first. Then the dishes go to the kitchen and the bill is made.")}</p>
        </div>
      )}
    </Dialog>
  );
}

function Finished({ order, bill, onClose }: Done & { onClose: () => void }) {
  const kots = order.tickets.map((ticket) => ticket.number).filter(Boolean);
  return (
    <Dialog title={bill ? t("Paid, {total}", { total: rupees(bill.figures.total) }) : t("Sent to the kitchen")} onClose={onClose}>
      <div className="grid gap-4">
        <p>
          {t("{place}, order #{id}, KOT {kots}{bill}.{bill2}", { place: said(order.place), id: order.id, kots: kots.join(" and "), bill: bill && t(", bill {number}", { number: bill.number }), bill2: !bill && t(" The cashier takes the payment.") })}
        </p>
        <div className="flex flex-wrap gap-2">
          {bill && <PrintBill billId={bill.id} />}
          <Link to={`/orders/${order.id}`} className="inline-flex min-h-11 items-center rounded-md border border-line px-4 font-medium hover:bg-raised">
            {t("Open the order")}
          </Link>
          <Button kind="main" className="ml-auto" onClick={onClose}>
            {t("Next order")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

