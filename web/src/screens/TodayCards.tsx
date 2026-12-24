import { useState } from "react";
import { Link, useNavigate } from "react-router";
import type { AuditPage, Bill, DayReport, Figures, OrderRow, Shift, Table, Tables } from "../api";
import { useAct, useLive, useTick } from "../live";
import { type Period, PeriodChoice, thisMonth } from "../period";
import { useMe } from "../session";
import { linkLook } from "../sheet";
import { Button, clock, dayName, Mark, PdfLink, post, Problem, Rows, rupees, Section, Sum, when } from "../ui";
import type { Profit } from "./Books";
import type { Booking } from "./Bookings";
import { cameFrom, placeOf, Stage } from "./Orders";
import { Collected } from "./Reports";
import { forHowLong, LooksAfter, type Waiters } from "./Tables";
import { said, t, workingDay } from "../words";

/* Cards for the first page: what each role looks at first. Today.tsx puts them in order. */

const quiet = "underline decoration-line underline-offset-4";
const list = "divide-y divide-line rounded-lg border border-line bg-panel";
const All = ({ to, name }: { to: string; name: string }) => (
  <Link to={to} className={quiet}>
    {name}
  </Link>
);

/** What this person starts most often. */
export function QuickCard() {
  const { permissions } = useMe();
  const links: [string, string, string][] = [
    ["take_orders", "/tables", t("New order")],
    ["take_orders", "/quick", t("Dine-in Ordering")],
    ["take_payments", "/billing", t("Billing")],
    ["manage_bookings", "/bookings", t("Bookings")],
    ["manage_menu", "/menu", t("Menu")],
    ["record_expenses", "/expenses", t("Expenses")],
    ["see_sales", "/reports", t("Reports")],
    ["pay_wages", "/wages", t("Wages")],
    ["edit_restaurant", "/restaurant", t("Restaurant")],
  ];
  return (
    <nav aria-label={t("Quick buttons")} className="flex flex-wrap gap-2">
      {links
        .filter(([needs]) => permissions.includes(needs))
        .map(([, to, name]) => (
          <Link key={to} to={to} className={linkLook}>
            {name}
          </Link>
        ))}
    </nav>
  );
}

type MyDay = Record<"orders" | "open" | "sales" | "dine_in" | "takeaway" | "settled" | "bill_asked" | "served" | "guests", number>;
/** What this person did today. */
export function MyDayCard() {
  const { data } = useLive<MyDay>("reports/mine");
  if (!data) return null;
  const figures: [string, string | number, string?][] = [
    [t("Orders taken"), data.orders, t("{dine_in} at tables, {takeaway} takeaway", { dine_in: data.dine_in, takeaway: data.takeaway })],
    [t("Still open"), data.open, data.bill_asked ? t("{bill_asked} with the cashier", { bill_asked: data.bill_asked }) : ""],
    [t("Paid"), data.settled, t("{sales} of food and drinks", { sales: rupees(data.sales) })],
    [t("Dishes served"), data.served, t("for {guests} guests", { guests: data.guests })],
  ];
  return (
    <Section title={t("My day")} side={<All to="/my-work" name={t("My work")} />}>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line xl:grid-cols-4">
        {figures.map(([name, value, more]) => (
          <div key={name} className="bg-panel p-4">
            <span className="block font-medium text-quiet">{name}</span>
            <span className="block text-3xl font-semibold tabular-nums">{value}</span>
            <span className="block text-quiet">{more}</span>
          </div>
        ))}
      </div>
    </Section>
  );
}

/** What cannot wait, the most urgent first. */
const urgency = (order: OrderRow) => (order.called_at ? 4 : order.progress.waiting ? 3 : order.progress.ready ? 2 : order.bill_asked && !order.is_billed ? 1 : 0);

/** Running orders with the next thing to do for each, and the last ones that are done. */
export function OrdersCard() {
  useTick(30_000);
  const { permissions } = useMe();
  const serves = permissions.includes("take_orders");
  const { data } = useLive<{ orders: OrderRow[]; more: boolean }>("orders?status=open");
  const [past, setPast] = useState(false);
  const done = useLive<{ orders: OrderRow[] }>("orders?status=closed", { on: past });
  const act = useAct(({ id, what }: { id: number; what: "serve" | "called" | "ask-bill" }) => post(`orders/${id}/${what}`, what === "serve" ? { line_ids: null } : undefined));
  if (!data) return null;
  const orders = data.orders.toSorted((a, b) => urgency(b) - urgency(a) || a.id - b.id);
  const row = (order: OrderRow, buttons: boolean) => (
    <li key={order.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5">
      <Link to={`/orders/${order.id}`} className="min-w-0 hover:text-accent">
        <span className="font-semibold">{placeOf(order)}</span>{" "}
        <span className="text-base text-quiet">
          #{order.id} · {said(order.waiter.name)}
          {cameFrom(order)} · {order.status === "open" ? forHowLong(order.opened_at) : when(order.closed_at ?? order.opened_at)} · {rupees(order.total)}
        </span>
      </Link>
      <span className="flex flex-wrap items-center gap-2">
        <Stage order={order} />
        {buttons && serves && (
          <>
            {order.called_at && (
              <Button disabled={act.isPending} onClick={() => act.mutate({ id: order.id, what: "called" })} aria-label={t("On my way to {place}", { place: placeOf(order) })}>
                {t("I am on my way")}
              </Button>
            )}
            {order.progress.ready > 0 && (
              <Button kind="main" disabled={act.isPending} onClick={() => act.mutate({ id: order.id, what: "serve" })} aria-label={t("{place}: all served", { place: placeOf(order) })}>
                {t("Served")}
              </Button>
            )}
            {!order.is_billed && (
              <Link to={`/orders/${order.id}/add`} className={linkLook} aria-label={t("Add dishes to {place}", { place: placeOf(order) })}>
                {t("Add dishes")}
              </Link>
            )}
            {!order.is_billed && !order.bill_asked && order.total > 0 && !order.progress.kitchen && !order.progress.ready && (
              <Button disabled={act.isPending} onClick={() => act.mutate({ id: order.id, what: "ask-bill" })} aria-label={t("Ask for the bill of {place}", { place: placeOf(order) })}>
                {t("Ask for the bill")}
              </Button>
            )}
          </>
        )}
      </span>
    </li>
  );
  return (
    <Section title={t("Running orders")} side={<All to="/orders" name={t("All orders")} />}>
      <Problem error={act.error} />
      {orders.length ? <ul className={list}>{orders.slice(0, 10).map((order) => row(order, true))}</ul> : <p className="text-quiet">{t("No open orders.")}</p>}
      {orders.length > 10 && <p className="mt-2 text-quiet">{t("And {n} more.", { n: orders.length - 10 })}</p>}
      <details className="mt-2" onToggle={(event) => setPast(event.currentTarget.open)}>
        <summary className="min-h-11 py-2 font-medium text-accent">{t("The last completed ones")}</summary>
        {done.data && (done.data.orders.length ? <ul className={list}>{done.data.orders.slice(0, 5).map((order) => row(order, false))}</ul> : <p className="text-quiet">{t("None yet.")}</p>)}
      </details>
    </Section>
  );
}

/** Which tables are free, and who looks after each. */
export function TablesCard() {
  const { permissions } = useMe();
  const plans = permissions.includes("manage_tables");
  const { data } = useLive<Tables>("tables");
  const waiters = useLive<Waiters>("waiters", { on: plans });
  if (!data?.tables.length) return null;
  const names = (which: Table[]) => which.map((table) => table.name).join(", ") || t("none");
  const without = data.tables.filter((table) => !table.waiter);
  const mine = data.tables.filter((table) => table.is_mine);
  return (
    <Section title={t("Tables")} side={<All to="/tables" name={t("All tables")} />}>
      <Sum
        parts={[
          mine.length > 0 && [t("Yours"), names(mine)],
          [t("Free now"), names(data.tables.filter((table) => table.state === "free"))],
          [t("Need attention"), names(data.tables.filter((table) => [table.order, ...table.more_orders].some((order) => order && (order.called_at || order.progress.waiting || order.progress.ready))))],
          [t("Waiting for the bill or to pay"), names(data.tables.filter((table) => [table.order, ...table.more_orders].some((order) => order && (order.bill_asked || order.is_billed) && !order.is_paid)))],
        ]}
      />
      {plans && (
        <details className="mt-3">
          <summary className="min-h-11 py-2 font-medium text-accent">{without.length ? t("Give tables to waiters, {n} without one", { n: without.length }) : t("Give tables to waiters")}</summary>
          <div className="mt-2 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[...without, ...data.tables.filter((table) => table.waiter)].map((table) => (
              <LooksAfter key={table.id} table={table} waiters={waiters.data?.waiters} label={t("Table {name}", { name: table.name })} />
            ))}
          </div>
        </details>
      )}
    </Section>
  );
}

export function BookingsCard() {
  const { data } = useLive<{ bookings: Booking[] }>("bookings");
  if (!data) return null;
  const coming = data.bookings.filter((booking) => ["asked", "confirmed"].includes(booking.status));
  return (
    <Section title={t("Bookings today")} side={<All to="/bookings" name={t("All bookings")} />}>
      <Rows
        head={[t("Time"), t("Guest"), t("Guests"), t("Table"), ""]}
        right={[2]}
        empty={t("No more bookings today")}
        rows={coming.map((booking) => [clock(booking.starts_at), booking.name || t("Guest"), booking.guests, booking.table.name, booking.status === "asked" && <Mark tone="accent">{t("To answer")}</Mark>])}
      />
    </Section>
  );
}

type ToCollect = OrderRow & { bill_asked_at: string | null; bill: { id: number; status: "draft" | "issued"; number: string; due: number; total: number } | null };
/** Bills that waiters asked for, and what is still to be collected. */
export function CollectCard() {
  useTick(30_000);
  const go = useNavigate();
  const { data } = useLive<{ orders: ToCollect[] }>("billing");
  const start = useAct((id: number) => post<Bill>(`orders/${id}/bill`), (bill) => go(`/bills/${bill.id}`));
  if (!data) return null;
  const asked = data.orders.filter((order) => order.bill_asked && !order.is_billed);
  const issued = data.orders.flatMap((order) => (order.bill?.status === "issued" && order.bill.due > 0 ? [order.bill] : []));
  const part = issued.filter((bill) => bill.due < bill.total);
  const sum = (bills: typeof issued) => rupees(bills.reduce((all, bill) => all + bill.due, 0));
  return (
    <Section title={t("To collect")} side={<All to="/billing" name={t("Billing")} />}>
      {asked.length > 0 && (
        <ul className={`${list} mb-4`}>
          {asked.map((order) => (
            <li key={order.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
              <span>
                <span className="font-semibold">{placeOf(order)}</span>{" "}
                <span className="text-quiet">{t("{waiter} asked {asked} ago", { waiter: said(order.waiter.name), asked: forHowLong(order.bill_asked_at ?? order.opened_at) })}</span>
              </span>
              <span className="flex items-center gap-3">
                <span className="font-semibold tabular-nums">{rupees(order.total)}</span>
                <Button kind="main" disabled={start.isPending} onClick={() => start.mutate(order.id)} aria-label={t("Make the bill of {place}", { place: placeOf(order) })}>
                  {t("Make the bill")}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <Problem error={start.error} />
      <Sum
        parts={[
          [t("Bills with nothing paid ({n})", { n: issued.length - part.length }), sum(issued.filter((bill) => bill.due >= bill.total))],
          [t("Bills paid in part ({n})", { n: part.length }), sum(part)],
        ]}
        total={[t("Still to collect"), sum(issued)]}
      />
    </Section>
  );
}

/** What guests owe, also from earlier days. */
export function OwedCard() {
  const { data } = useLive<{ owed: number; known: number; people: { bills: { received: number }[] }[] }>("owed");
  if (!data) return null;
  const bills = data.people.flatMap((person) => person.bills);
  return (
    <Section title={t("Money owed")} side={<All to="/owed" name={t("Who owes it")} />}>
      <p className="mb-1 text-4xl font-semibold">{rupees(data.owed)}</p>
      <p className="text-quiet">
        {t("{n} open bills, {part} of them paid in part, {known} known guests.", { n: bills.length, part: bills.filter((bill) => bill.received > 0).length, known: data.known })}
      </p>
    </Section>
  );
}

type MyTill = { shift: Shift | null; today: Figures; day_closed: boolean; limits: { discount_percent: string; discount_amount: number | null; refund: number; cancel: number } };
export function MyTillCard() {
  const { data } = useLive<MyTill>("till");
  if (!data) return null;
  const { shift, limits } = data;
  return (
    <Section title={t("My till today")} side={<All to="/till" name={shift ? t("Count and close") : t("Open my till")} />}>
      <div className="grid gap-x-12 gap-y-4 md:grid-cols-2">
        <div>
      <p className="mb-4">
        {shift ? t("{cash} should be in the drawer. It was opened {at} with {start}.", { cash: rupees(shift.expected_cash), at: when(shift.opened_at), start: rupees(shift.opening_cash) }) : data.day_closed ? t("The Manager has closed today, so no till can open.") : t("Your till is not open.")}
      </p>
      <p className="text-quiet">
        {t("Without asking you may give {percent}% discount{amount}, refund {refund} and cancel dishes for {cancel}.", { percent: Number(limits.discount_percent), amount: limits.discount_amount ? t(" up to {amount}", { amount: rupees(limits.discount_amount) }) : "", refund: rupees(limits.refund), cancel: rupees(limits.cancel) })}
      </p>
        </div>
        <Collected figures={data.today} />
      </div>
    </Section>
  );
}

/** Money given back today, with who and why. */
export function RefundsCard({ rows }: { rows: DayReport["refunds"] }) {
  return (
    <Section title={t("Refunds today")}>
      <Rows
        head={[t("Bill"), t("Amount"), t("Reason"), t("By")]}
        right={[1]}
        empty={t("No money was given back today.")}
        rows={rows.map((row) => [<Link key="bill" to={`/bills/${row.bill_id}`} className={quiet}>{row.bill}</Link>, rupees(row.amount), row.reason, [row.by, row.approved_by && t("approved by {approved_by}", { approved_by: row.approved_by })].filter(Boolean).join(", ")])}
      />
    </Section>
  );
}

/** Profit, GST and refunds of a time the Owner chooses. */
export function PeriodCard() {
  const [period, setPeriod] = useState<Period>(thisMonth);
  const days = `since=${period.since}&until=${period.until}`;
  const profit = useLive<Profit>(`profit?${days}`, { keep: true });
  const sales = useLive<{ figures: Figures }>(`reports/sales?${days}&step=month`, { keep: true });
  const figures = sales.data?.figures;
  return (
    <Section title={t("Profit and GST")} side={<All to="/profit" name={t("Profit and loss")} />}>
      <PeriodChoice value={period} onChange={setPeriod} error={profit.error} />
      {profit.data && figures && (
        <Sum
          parts={[
            [t("Net sales, {bills} bills", { bills: figures.bills }), rupees(profit.data.income)],
            [t("Food, waste and other stock"), rupees(-(profit.data.food + profit.data.waste + profit.data.other))],
            [t("Wages"), rupees(-profit.data.wages)],
            [t("Expenses"), rupees(-(profit.data.expenses.total + profit.data.given))],
          ]}
          total={[t("Net profit"), <span key="profit" className={profit.data.profit < 0 ? "text-bad" : ""}>{rupees(profit.data.profit)}</span>]}
        />
      )}
      {figures && (
        <div className="mt-4">
          <Sum
            parts={[
              [t("GST on {taxable}", { taxable: rupees(figures.sold.taxable - figures.credit_notes.taxable) }), rupees(figures.gst)],
              [t("Refunds ({count})", { count: figures.refunds.count }), rupees(figures.refunds.amount)],
            ]}
          />
        </div>
      )}
    </Section>
  );
}

/** Counted tills of the last 30 days: how much was short and how much over. */
export function TillsCard() {
  const { data } = useLive<{ running: Shift[]; closed: Shift[] }>(`tills?since=${workingDay(-29)}`);
  if (!data) return null;
  const waiting = data.running.filter((till) => till.status === "counted");
  const total = (sign: 1 | -1) => data.closed.reduce((sum, till) => sum + Math.max(0, sign * (till.difference ?? 0)), 0);
  return (
    <Section title={t("Tills, the last 30 days")} side={<All to="/tills" name={t("All tills")} />}>
      {waiting.length > 0 && (
        <p className="mb-3">
          <Link to="/tills" className="text-accent underline">
            {t("To check: {cashiers}", { cashiers: waiting.map((till) => till.cashier).join(", ") })}
          </Link>
        </p>
      )}
      <div className="mb-3">
        <Sum parts={[[t("Total short"), rupees(total(-1))], [t("Total over"), rupees(total(1))]]} />
      </div>
      <Rows
        head={[t("Day"), t("Cashier"), t("Difference"), ""]}
        right={[2]}
        empty={t("No till was closed.")}
        rows={data.closed.slice(0, 5).map((till) => [dayName(till.day, { day: "numeric", month: "short" }), till.cashier, <span key="d" className={till.difference ? "text-bad" : ""}>{rupees(till.difference ?? 0)}</span>, <PdfLink key="pdf" path={`tills/${till.id}/report.pdf`}>PDF</PdfLink>])}
      />
    </Section>
  );
}

export function ActivityCard() {
  const { data } = useLive<AuditPage>("audit");
  if (!data) return null;
  return (
    <Section title={t("What happened last")} side={<All to="/audit" name={t("Audit log")} />}>
      <ul className={list}>
        {data.entries.slice(0, 8).map((entry) => (
          <li key={entry.id} className="px-4 py-2">
            <span className="font-medium">{said(entry.action)}</span>
            {entry.subject && <>: {said(entry.subject)}</>}
            <span className="block text-base text-quiet">{[entry.who && said(entry.who), when(entry.at)].filter(Boolean).join(", ")}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
