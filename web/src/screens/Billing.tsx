import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import type { Bill, Order, OrderRow } from "../api";
import { useAct, useLive, useTick } from "../live";
import { useMe } from "../session";
import { Button, Field, Loading, Mark, PageHead, post, Problem, rupees, Segments, type Tone, when } from "../ui";
import { PrintSoFar } from "../printing";
import { BillsDialog, cameFrom, isKind, type Kind, KindChoice, LineText, Pages, placeOf, Stage, STEP } from "./Orders";
import { forHowLong } from "./Tables";
import { said, t } from "../words";

type Row = OrderRow & { bill: { id: number; status: "draft" | "issued"; number: string; cashier: string; is_mine: boolean; due: number; total: number } | null };
type Which = "all" | "asked" | "unbilled" | "unpaid";

/** Every open order and where its bill stands. Guests who asked for the bill come first. */
export function BillingScreen() {
  useTick(30_000);
  const me = useMe();
  const { data, error } = useLive<{ orders: Row[] }>("billing");
  const [which, setWhich] = useState<Which>("all");
  const [text, setText] = useState("");
  const [kind, setKind] = useState<Kind>("");
  if (!data) return <Loading error={error} />;
  const tests: Record<Which, (row: Row) => boolean> = {
    all: () => true,
    asked: (row) => row.bill_asked && !row.is_billed,
    unbilled: (row) => !row.is_billed,
    unpaid: (row) => row.is_billed && !row.is_paid,
  };
  const wanted = text.trim().toLowerCase().replace("#", "");
  const shown = data.orders.filter((row) => tests[which](row) && isKind(kind, row)).filter((row) => `${row.id} ${placeOf(row)} ${row.waiter.name}`.toLowerCase().includes(wanted));
  const count = (value: Which) => data.orders.filter(tests[value]).length;
  return (
    <>
      <PageHead title={t("Billing")}>{me.permissions.includes("take_orders") && <Link to="/tables" className="font-medium text-accent underline">{t("New order")}</Link>}</PageHead>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Segments
          label={t("Which orders")}
          value={which}
          onChange={setWhich}
          options={[
            { value: "all", name: t("All open"), count: count("all") },
            { value: "asked", name: t("Bill asked"), count: count("asked") },
            { value: "unbilled", name: t("No bill yet"), count: count("unbilled") },
            { value: "unpaid", name: t("To pay"), count: count("unpaid") },
          ]}
        />
        <div className="min-w-48 flex-1">
          <Field label={t("Order number, table or waiter")} name="text" type="search" value={text} onChange={(event) => setText(event.target.value)} />
        </div>
        <KindChoice value={kind} onChange={setKind} />
      </div>
      {shown.length === 0 && <p className="text-quiet">{data.orders.length ? t("No order fits.") : t("No open orders.")}</p>}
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
                  #{row.id} · {said(row.waiter.name)}
                  {cameFrom(row)}
                </span>
              </span>
              <span className="text-base max-sm:order-3 max-sm:col-span-2">
                <Where row={row} />
                <span className="ml-2 text-quiet">
                  {row.bill ? `${row.bill.number || t("not issued")} · ${row.bill.is_mine ? t("you") : row.bill.cashier}` : forHowLong(row.opened_at)}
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
  if (row.bill?.status === "issued" && row.bill.due > 0) return <Mark tone="accent">{t("{due} to pay", { due: rupees(row.bill.due) })}</Mark>;
  if (row.bill?.status === "draft") return <Mark>{t("Bill started")}</Mark>;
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
        {t("Order #{id} · {name} · {opened_at}", { id: order.id, name: said(order.waiter.name), opened_at: when(order.opened_at) })}
      </p>
      <ul className="mb-4 divide-y divide-line rounded-lg border border-line bg-panel">
        {lines.map((line) => (
          <li key={line.id} className="flex items-center justify-between gap-4 px-4 py-2.5">
            <LineText line={line} />
            <Mark tone={STEP[line.status].tone}>{STEP[line.status].name}</Mark>
          </li>
        ))}
        {!lines.length && <li className="px-4 py-3 text-quiet">{t("Nothing is ordered yet.")}</li>}
      </ul>
      {waiting > 0 && <p className="mb-4 text-accent">{t("{waiting} of these are not served yet.", { waiting })}</p>}
      <Problem error={start.error} />
      <div className="mt-4 flex flex-wrap gap-2">
        <Button kind="main" disabled={start.isPending || !lines.length} onClick={() => start.mutate()}>
          {t("Make the bill")}
        </Button>
        {lines.length > 0 && !order.is_billed && <PrintSoFar orderId={order.id} />}
        {lines.length > 0 && <Button onClick={() => setSplitting(true)}>{t("Split or join bills")}</Button>}
        <Link to={`/orders/${order.id}`} className="inline-flex min-h-11 items-center rounded-md border border-line px-4 font-medium hover:bg-raised">
          {t("Open the order")}
        </Link>
      </div>
      {splitting && <BillsDialog order={order} to={(id) => `/billing/${id}`} onClose={() => setSplitting(false)} />}
    </>
  );
}

type State = "paid" | "part_paid" | "unpaid" | "cancelled";
type BillRow = { id: number; number: string; order_id: number; place: string; source: OrderRow["source"]; issued_at: string; cashier: string; total: number; received: number; due: number; discount: number; refunded: number; state: State };
const STATES: Record<State, [string, Tone]> = { paid: [t("Paid"), "good"], part_paid: [t("Partly paid"), "accent"], unpaid: [t("Unpaid"), "accent"], cancelled: [t("Cancelled"), "bad"] };

/** Every issued bill, to look up, print again or refund. */
export function BillsScreen() {
  const [asked] = useSearchParams(); // a report leads here with its days
  const [filters, setFilters] = useState({ status: "", of: "" as Kind, text: "", since: asked.get("since") ?? "", until: asked.get("until") ?? "" });
  const [page, setPage] = useState(1);
  const query = new URLSearchParams(Object.entries({ ...filters, page: String(page) }).filter(([, value]) => value));
  const { data, error } = useLive<{ bills: BillRow[]; more: boolean }>(`bills?${query}`, { keep: true });
  const change = (part: Partial<typeof filters>) => {
    setFilters({ ...filters, ...part });
    setPage(1);
  };
  return (
    <>
      <PageHead title={t("Bills")} />
      <div className="mb-5 grid items-end gap-3 lg:grid-cols-[1fr_12rem_10rem_10rem] [&>:first-child]:lg:col-span-4">
        <Segments
          label={t("Which bills")}
          value={filters.status}
          onChange={(status) => change({ status })}
          options={[
            { value: "", name: t("All") },
            { value: "unpaid", name: t("To pay") },
            { value: "part_paid", name: t("Partly paid") },
            { value: "paid", name: t("Paid") },
            { value: "discounted", name: t("Discount") },
            { value: "refunded", name: t("Refund") },
            { value: "cancelled", name: t("Cancelled") },
          ]}
        />
        <Field label={t("Bill or order number, guest")} name="text" type="search" value={filters.text} onChange={(event) => change({ text: event.target.value })} />
        <KindChoice value={filters.of} onChange={(of) => change({ of })} />
        <div className="grid grid-cols-2 gap-3 lg:contents">
          <Field label={t("From")} name="since" type="date" value={filters.since} onChange={(event) => change({ since: event.target.value })} />
          <Field label={t("Until")} name="until" type="date" value={filters.until} onChange={(event) => change({ until: event.target.value })} />
        </div>
      </div>
      {!data ? (
        <Loading error={error} />
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
          {data.bills.map((bill) => (
            <li key={bill.id} className="flex items-center">
              <Link to={`/bills/${bill.id}`} className="grid min-w-0 flex-1 grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-raised sm:grid-cols-[13rem_1fr_auto]">
                <span>
                  <span className="block font-semibold">{bill.number}</span>
                  <span className="block text-base text-quiet">
                    #{bill.order_id} · {said(bill.place)}
                    {cameFrom(bill)}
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
                  {bill.due > 0 && bill.received > 0 && <span className="block text-base text-quiet">{t("{due} left", { due: rupees(bill.due) })}</span>}
                  {bill.discount > 0 && <span className="block text-base text-quiet">{t("{discount} discount", { discount: rupees(bill.discount) })}</span>}
                  {bill.refunded > 0 && <span className="block text-base text-quiet">{t("{refunded} given back", { refunded: rupees(bill.refunded) })}</span>}
                </span>
              </Link>
              <a href={`/api/bills/${bill.id}/invoice.pdf`} target="_blank" rel="noreferrer" aria-label={t("Bill {number} as a PDF", { number: bill.number })} className="grid min-h-11 min-w-14 place-items-center text-accent underline">
                PDF
              </a>
            </li>
          ))}
          {data.bills.length === 0 && <li className="px-4 py-6 text-quiet">{t("No bills found.")}</li>}
        </ul>
      )}
      {data && (page > 1 || data.more) && <Pages page={page} more={data.more} onChange={setPage} />}
    </>
  );
}

