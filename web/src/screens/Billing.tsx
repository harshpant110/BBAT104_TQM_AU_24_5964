import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { Bill, Order, OrderRow } from "../api";
import { useAct, useLive, useTick } from "../live";
import { useMe } from "../session";
import { Button, Field, Loading, Mark, PageHead, post, Problem, rupees, Segments, type Tone, when } from "../ui";
import { BillsDialog, LineText, Pages, placeOf, Stage, STEP } from "./Orders";
import { forHowLong } from "./Tables";

type Row = OrderRow & { bill: { id: number; status: "draft" | "issued"; number: string; cashier: string; is_mine: boolean; due: number; total: number } | null };
type Which = "all" | "asked" | "unbilled" | "unpaid";

/** Every open order and where its bill stands. Guests who asked for the bill come first. */
export function BillingScreen() {
  useTick(30_000);
  const me = useMe();
  const { data, error } = useLive<{ orders: Row[] }>("billing");
  const [which, setWhich] = useState<Which>("all");
  const [text, setText] = useState("");
  if (!data) return <Loading error={error} />;
  const tests: Record<Which, (row: Row) => boolean> = {
    all: () => true,
    asked: (row) => row.bill_asked && !row.is_billed,
    unbilled: (row) => !row.is_billed,
    unpaid: (row) => row.is_billed && !row.is_paid,
  };
  const wanted = text.trim().toLowerCase().replace("#", "");
  const shown = data.orders.filter(tests[which]).filter((row) => `${row.id} ${placeOf(row)} ${row.waiter.name}`.toLowerCase().includes(wanted));
  const count = (value: Which) => data.orders.filter(tests[value]).length;
  return (
    <>
      <PageHead title="Billing">{me.permissions.includes("take_orders") && <Link to="/tables" className="font-medium text-accent underline">New order</Link>}</PageHead>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Segments
          label="Which orders"
          value={which}
          onChange={setWhich}
          options={[
            { value: "all", name: "All open", count: count("all") },
            { value: "asked", name: "Bill asked", count: count("asked") },
            { value: "unbilled", name: "No bill yet", count: count("unbilled") },
            { value: "unpaid", name: "To pay", count: count("unpaid") },
          ]}
        />
        <div className="min-w-48 flex-1">
          <Field label="Order number, table or waiter" name="text" type="search" value={text} onChange={(event) => setText(event.target.value)} />
        </div>
      </div>
      {shown.length === 0 && <p className="text-quiet">{data.orders.length ? "No order fits." : "No open orders."}</p>}
      <ul className="divide-y divide-line rounded-lg border border-line bg-panel empty:hidden">
        {shown.map((row) => (
          <li key={row.id}>
            <Link
              to={row.bill ? `/bills/${row.bill.id}` : `/billing/${row.id}`}
              className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-raised sm:grid-cols-[12rem_1fr_auto]"
            >
              <span className="min-w-0">
                <span className="block truncate font-semibold">{placeOf(row)}</span>
                <span className="block text-base text-quiet">
                  #{row.id} · {row.waiter.name}
                </span>
              </span>
              <span className="text-base max-sm:order-3 max-sm:col-span-2">
                <Where row={row} />
                <span className="ml-2 text-quiet">
                  {row.bill ? `${row.bill.number || "not issued"} · ${row.bill.is_mine ? "you" : row.bill.cashier}` : forHowLong(row.opened_at)}
                </span>
              </span>
              <span className="text-right font-semibold tabular-nums">{rupees(row.bill?.status === "issued" ? row.bill.total : row.total)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

function Where({ row }: { row: Row }) {
  if (row.bill?.status === "issued" && row.bill.due > 0) return <Mark tone="accent">{rupees(row.bill.due)} to pay</Mark>;
  if (row.bill?.status === "draft") return <Mark>Bill started</Mark>;
  return <Stage order={row} />;
}

/** What was ordered and how far the kitchen is, before the bill is made. */
export function OrderToBill() {
  const { orderId } = useParams();
  const go = useNavigate();
  const { data: order, error } = useLive<Order>(`orders/${orderId}`);
  const [splitting, setSplitting] = useState(false);
  const start = useAct(() => post<Bill>(`orders/${orderId}/bill`), (bill) => go(`/bills/${bill.id}`, { replace: true }));
  if (!order) return <Loading error={error} />;
  const lines = order.tickets.flatMap((ticket) => ticket.lines).filter((line) => line.status !== "cancelled" && !line.part_of);
  const waiting = order.progress.kitchen + order.progress.ready;
  return (
    <>
      <PageHead title={placeOf(order)}>
        <Stage order={order} />
      </PageHead>
      <p className="mb-4 text-quiet">
        Order #{order.id} · {order.waiter.name} · {when(order.opened_at)}
      </p>
      <ul className="mb-4 divide-y divide-line rounded-lg border border-line bg-panel">
        {lines.map((line) => (
          <li key={line.id} className="flex items-center justify-between gap-4 px-4 py-2.5">
            <LineText line={line} />
            <Mark tone={STEP[line.status].tone}>{STEP[line.status].name}</Mark>
          </li>
        ))}
        {!lines.length && <li className="px-4 py-3 text-quiet">Nothing is ordered yet.</li>}
      </ul>
      {waiting > 0 && <p className="mb-4 text-accent">{waiting} of these are not served yet.</p>}
      <Problem error={start.error} />
      <div className="mt-4 flex flex-wrap gap-2">
        <Button kind="main" disabled={start.isPending || !lines.length} onClick={() => start.mutate()}>
          Make the bill
        </Button>
        {lines.length > 0 && <Button onClick={() => setSplitting(true)}>Split or join bills</Button>}
        <Link to={`/orders/${order.id}`} className="inline-flex min-h-11 items-center rounded-md border border-line px-4 font-medium hover:bg-raised">
          Open the order
        </Link>
      </div>
      {splitting && <BillsDialog order={order} to={(id) => `/billing/${id}`} onClose={() => setSplitting(false)} />}
    </>
  );
}

type State = "paid" | "part_paid" | "unpaid" | "cancelled";
type BillRow = { id: number; number: string; order_id: number; place: string; issued_at: string; cashier: string; total: number; received: number; due: number; discount: number; refunded: number; state: State };
const STATES: Record<State, [string, Tone]> = { paid: ["Paid", "good"], part_paid: ["Partly paid", "accent"], unpaid: ["Unpaid", "accent"], cancelled: ["Cancelled", "bad"] };

/** Every issued bill, to look up, print again or refund. */
export function BillsScreen() {
  const [filters, setFilters] = useState({ status: "", text: "", since: "", until: "" });
  const [page, setPage] = useState(1);
  const query = new URLSearchParams(Object.entries({ ...filters, page: String(page) }).filter(([, value]) => value));
  const { data, error } = useLive<{ bills: BillRow[]; more: boolean }>(`bills?${query}`, { keep: true });
  const change = (part: Partial<typeof filters>) => {
    setFilters({ ...filters, ...part });
    setPage(1);
  };
  return (
    <>
      <PageHead title="Bills" />
      <div className="mb-5 grid items-end gap-3 lg:grid-cols-[auto_1fr_10rem_10rem]">
        <Segments
          label="Which bills"
          value={filters.status}
          onChange={(status) => change({ status })}
          options={[
            { value: "", name: "All" },
            { value: "unpaid", name: "To pay" },
            { value: "part_paid", name: "Partly paid" },
            { value: "paid", name: "Paid" },
            { value: "discounted", name: "Discount" },
            { value: "refunded", name: "Refund" },
            { value: "cancelled", name: "Cancelled" },
          ]}
        />
        <Field label="Bill or order number, guest" name="text" type="search" value={filters.text} onChange={(event) => change({ text: event.target.value })} />
        <div className="grid grid-cols-2 gap-3 lg:contents">
          <Field label="From" name="since" type="date" value={filters.since} onChange={(event) => change({ since: event.target.value })} />
          <Field label="Until" name="until" type="date" value={filters.until} onChange={(event) => change({ until: event.target.value })} />
        </div>
      </div>
      {!data ? (
        <Loading error={error} />
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
          {data.bills.map((bill) => (
            <li key={bill.id}>
              <Link to={`/bills/${bill.id}`} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-raised sm:grid-cols-[13rem_1fr_auto]">
                <span>
                  <span className="block font-semibold">{bill.number}</span>
                  <span className="block text-base text-quiet">
                    #{bill.order_id} · {bill.place}
                  </span>
                </span>
                <span className="text-base max-sm:order-3 max-sm:col-span-2">
                  <Mark tone={STATES[bill.state][1]}>{STATES[bill.state][0]}</Mark>
                  <span className="ml-2 text-quiet">
                    {when(bill.issued_at)} · {bill.cashier}
                  </span>
                </span>
                <span className="text-right tabular-nums">
                  <span className="font-semibold">{rupees(bill.total)}</span>
                  {bill.due > 0 && bill.received > 0 && <span className="block text-base text-quiet">{rupees(bill.due)} left</span>}
                  {bill.discount > 0 && <span className="block text-base text-quiet">{rupees(bill.discount)} discount</span>}
                  {bill.refunded > 0 && <span className="block text-base text-quiet">{rupees(bill.refunded)} given back</span>}
                </span>
              </Link>
            </li>
          ))}
          {data.bills.length === 0 && <li className="px-4 py-6 text-quiet">No bills found.</li>}
        </ul>
      )}
      {data && (page > 1 || data.more) && <Pages page={page} more={data.more} onChange={setPage} />}
    </>
  );
}
