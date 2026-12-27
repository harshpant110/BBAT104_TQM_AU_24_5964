import {
  AlarmClock,
  BellRing,
  BookOpen,
  CalendarClock,
  ChefHat,
  CircleCheck,
  ClipboardList,
  Flame,
  HandPlatter,
  History,
  Landmark,
  LayoutGrid,
  type LucideIcon,
  Package,
  Plus,
  ReceiptText,
  RotateCcw,
  Send,
  ShieldAlert,
  ShoppingCart,
  Trash2,
  TrendingUp,
  UserCog,
  UserRound,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import { type AuditPage, call, type Kitchen, type KitchenTicket, type OrderRow, type RefundRow, type Table, type Tables, type Waiters } from "../api";
import { DayLine } from "../chart";
import { useAct, useLive, useTick } from "../live";
import { useMay } from "../nav";
import { useMe } from "../session";
import { amount } from "../stock";
import {
  ago,
  asButton,
  Button,
  Card,
  clock,
  Dialog,
  Field,
  Foot,
  Form,
  Line,
  Lines,
  Loading,
  Mark,
  minutesAgo,
  Note,
  Panel,
  Problem,
  post,
  rupees,
  Stat,
  Stats,
} from "../ui";
import { said, t, workingDay } from "../words";
import type { Booking } from "./Bookings";
import type { PaidProfit } from "./Books";
import { PayDialog } from "./Checkout";
import { ApprovalLimits, BillsFromWaiters, dueOf, type Limits, MyShift, type OpenBill, OrderName, RequestsToApprove, StaffOnShift } from "./Panels";
import { CountsToApprove, MyTill, TillHistory, TodayAtTheTill } from "./TillPanels";

export type Sales = {
  revenue: Record<"today" | "week" | "month", number>;
  orders: number;
  online: number;
  tables: Record<"free" | "busy" | "reserved" | "cleaning" | "closed", number>;
  kitchen: Record<"new" | "accepted" | "cooking" | "ready" | "late", number>;
  part_paid: { count: number; due: number };
  recent: { id: number; number: string; kind: OrderRow["kind"]; total: number; bill_id: number }[];
  low_stock: number | null;
  customers: number | null;
  team: number | null;
  managers: number | null;
  wages: number | null;
};
export type Desk = { today: string; limits: Limits | null; sales: Sales | null };

const LATE = 15;
const HALVES = "grid gap-5 lg:grid-cols-2";

/** The first page of everybody: what this role looks after, and nothing else. */
export function WorkspaceScreen() {
  useTick(30_000);
  const { role } = useMe();
  const Page = { owner: ForOwner, manager: ForManager, cashier: ForCashier, waiter: ForWaiter }[role] ?? ForKitchen;
  return (
    <div className="flex flex-col gap-5">
      <Page />
    </div>
  );
}

function Head({ title, about, children }: { title: string; about: string; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-[28px] leading-normal sm:text-[32px]">{title}</h1>
        <p className="text-sm text-muted-foreground">{about}</p>
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </header>
  );
}

const Go = ({ to, icon: Icon, main, children }: { to: string; icon: LucideIcon; main?: boolean; children: ReactNode }) => (
  <Link to={to} className={asButton(main ? "main" : "plain")}>
    <Icon aria-hidden /> {children}
  </Link>
);

/* ---------------------------------------------------------------- Owner */

function ForOwner() {
  const today = workingDay();
  const week = workingDay(-6);
  const month = `${today.slice(0, 8)}01`;
  const [span, setSpan] = useState({ since: month, until: today });
  const right = Boolean(span.since && span.until && span.since <= span.until);
  const period = right ? span : { since: month, until: today };
  const desk = useLive<Desk>("workspace");
  const trend = useLive<{ days: { day: string; revenue: number }[] }>("workspace/trends?days=30");
  const audit = useLive<AuditPage>("audit");
  const emergency = useLive<{ active: { reason: string; ends_at: string } | null }>("emergency");
  const sales = desk.data?.sales;
  const active = emergency.data?.active;
  return (
    <>
      <Head title={t("Owner workspace")} about={t("How the business is doing, who is working and what needs your decision")} />
      <Panel title={t("Today")} icon={TrendingUp} to="/dashboard" link={t("Sales dashboard")} asked={desk}>
        {sales && (
          <Stats>
            <Stat label={t("Revenue today")} value={rupees(sales.revenue.today)} to="/dashboard" />
            <Stat label={t("Revenue, last 7 days")} value={rupees(sales.revenue.week)} />
            <Stat label={t("Revenue this month")} value={rupees(sales.revenue.month)} />
            <Stat label={t("Orders today")} value={sales.orders} />
            <Stat
              label={t("Still owed on open bills")}
              value={rupees(sales.part_paid.due)}
              hint={t("{count} part-paid bills", { count: sales.part_paid.count })}
              tone={sales.part_paid.count > 0 && "warning"}
            />
            <Stat
              label={t("Tables in use")}
              value={`${sales.tables.busy} / ${sales.tables.free + sales.tables.busy + sales.tables.reserved + sales.tables.cleaning}`}
            />
            <Stat
              label={t("Kitchen tickets in progress")}
              value={sales.kitchen.new + sales.kitchen.accepted + sales.kitchen.cooking}
              hint={t("{count} ready to serve", { count: sales.kitchen.ready })}
            />
          </Stats>
        )}
      </Panel>
      <ProfitAndTax period={period}>
        {(
          [
            [t("Last 7 days"), week],
            [t("This month"), month],
          ] as const
        ).map(([name, since]) => (
          <Button
            key={name}
            size="small"
            kind={span.since === since && span.until === today ? "main" : "plain"}
            onClick={() => setSpan({ since, until: today })}
          >
            {name}
          </Button>
        ))}
        <input
          type="date"
          aria-label={t("Report from date")}
          className="control h-9 w-40"
          value={span.since}
          max={today}
          onChange={(event) => setSpan({ ...span, since: event.target.value })}
        />
        <input
          type="date"
          aria-label={t("Report to date")}
          className="control h-9 w-40"
          value={span.until}
          max={today}
          onChange={(event) => setSpan({ ...span, until: event.target.value })}
        />
        {!right && (
          <span role="alert" className="text-xs text-destructive">
            {t("The start date must be on or before the end date.")}
          </span>
        )}
      </ProfitAndTax>
      <TrendCard
        title={t("Revenue, last 30 days")}
        icon={TrendingUp}
        asked={trend}
        days={trend.data?.days.map((one) => ({ day: one.day, value: one.revenue / 100 }))}
        colour="var(--success)"
        empty={t("No sales recorded in this period yet.")}
      />
      <div className={HALVES}>
        <RequestsToApprove />
        <CountsToApprove />
        <TillHistory {...period} />
        <Panel title={t("Team")} icon={Users} to="/team" link={t("Manage staff")} asked={desk}>
          <Stats>
            <Stat label={t("Active staff")} value={sales?.team ?? 0} />
            <Stat label={t("Managers")} value={sales?.managers ?? 0} />
          </Stats>
        </Panel>
        <StaffOnShift />
        <ApprovalLimits />
        <Panel title={t("Emergency access")} icon={ShieldAlert} asked={emergency}>
          <p>
            {active ? (
              <>
                <Mark tone="bad">{t("Active")}</Mark> {t("Until {time}: {reason}", { time: clock(active.ends_at), reason: active.reason })}
              </>
            ) : (
              t("Not active. Start it from your account menu only when no manager or cashier can cover; it ends by itself.")
            )}
          </p>
        </Panel>
      </div>
      <Panel
        title={t("Recent activity")}
        icon={History}
        to="/settings/audit-log"
        link={t("Full audit log")}
        asked={audit}
        empty={audit.data?.entries.length === 0 && t("No activity recorded yet.")}
      >
        <Lines>
          {audit.data?.entries.slice(0, 6).map((entry) => (
            <Line key={entry.id}>
              <span className="min-w-0 truncate">
                <span className="font-medium">{entry.who ? said(entry.who) : t("System")}</span> · {said(entry.action)}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{ago(entry.at)}</span>
            </Line>
          ))}
        </Lines>
      </Panel>
    </>
  );
}

function ProfitAndTax({ period, children }: { period: { since: string; until: string }; children: ReactNode }) {
  const days = `since=${period.since}&until=${period.until}`;
  const profit = useLive<PaidProfit>(`profit?${days}`, { keep: true });
  const sum = profit.data;
  return (
    <Panel title={t("Profit and tax")} icon={Landmark} to="/accounting" link={t("Accounting")} asked={profit}>
      <div className="mb-3 flex flex-wrap items-center gap-2">{children}</div>
      {sum && (
        <Stats>
          <Stat label={t("Net sales")} value={rupees(sum.net_sales)} hint={t("{count} bills", { count: sum.orders })} />
          <Stat label={t("Expenses and payroll")} value={rupees(sum.net_sales - sum.profit)} />
          <Stat label={t("Net profit")} value={rupees(sum.profit)} tone={sum.profit < 0 ? "danger" : "success"} />
          <Stat label={t("Refunds")} value={rupees(sum.refunds)} />
          <Stat label={t("Tax collected (GST)")} value={rupees(sum.tax)} hint={t("on {amount} taxable", { amount: rupees(sum.net_sales) })} />
        </Stats>
      )}
    </Panel>
  );
}

/** A line over the days with its name above it. */
export function TrendCard({
  title,
  icon: Icon,
  asked,
  days,
  colour,
  empty,
}: {
  title: string;
  icon: LucideIcon;
  asked: { error: Error | null };
  days?: { day: string; value: number }[];
  colour: string;
  empty: string;
}) {
  return (
    <Card className="min-w-0 px-6! py-4!">
      <h2 className="flex items-center gap-2 text-[18px] font-medium">
        <Icon className="size-[18px] text-muted-foreground" aria-hidden /> {title}
      </h2>
      {!days ? (
        <Loading error={asked.error} />
      ) : days.some((one) => one.value) ? (
        <DayLine label={title} days={days} colour={colour} tell={(value) => rupees(value * 100)} />
      ) : (
        <p className="flex h-24 items-center justify-center text-muted-foreground">{empty}</p>
      )}
    </Card>
  );
}

/* ---------------------------------------------------------------- Manager */

function ForManager() {
  const can = useMay();
  return (
    <>
      <Head title={t("Manager workspace")} about={t("Today's service: orders, kitchen, tables, stock, staff and approvals")} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {(
          [
            ["/team", t("Team & staff directory")],
            ["/inventory", t("Inventory")],
            ["/recipes", t("Dish recipes")],
            ["/reports", t("Reports")],
          ] as const
        ).map(([to, name]) => (
          <Link
            key={to}
            to={to}
            className="rounded-xl border border-border bg-card px-4 py-3 text-sm font-medium transition hover:border-primary/50 hover:bg-secondary/40"
          >
            {name}
          </Link>
        ))}
      </div>
      {can("see_sales") && <TodaysOperations />}
      <div className={HALVES}>
        {can("approve_requests") && <RequestsToApprove />}
        {can("approve_requests") && <CountsToApprove />}
        {can("take_payments") && <BillsFromWaiters />}
        {can("take_orders") && <ActiveOrders />}
        {can("see_sales") && <KitchenFigures />}
        <TableFigures />
        {can("manage_tables") && <TableAssignments />}
        {can("manage_bookings") && <TodaysBookings />}
        {can("manage_stock") && <LowStock />}
        {can("plan_staff") && <StaffOnShift />}
        <ApprovalLimits />
        {can("take_payments") && <MyTill />}
        {can("see_sales") && <RefundsToday />}
      </div>
    </>
  );
}

function TodaysOperations() {
  const desk = useLive<Desk>("workspace");
  const orders = useLive<{ orders: OrderRow[] }>("orders?status=open");
  const waiting = orders.data?.orders.filter((order) => order.progress.waiting > 0).length ?? 0;
  const sales = desk.data?.sales;
  return (
    <Panel title={t("Today's operations")} icon={TrendingUp} to="/reports" link={t("Operational reports")} asked={desk}>
      {sales && (
        <Stats>
          <Stat label={t("Revenue today")} value={rupees(sales.revenue.today)} />
          <Stat label={t("Orders today")} value={sales.orders} />
          <Stat label={t("Waiting for acceptance")} value={waiting} tone={waiting > 0 && "warning"} to="/orders?tab=pending" />
          <Stat label={t("Part-paid bills")} value={sales.part_paid.count} hint={rupees(sales.part_paid.due)} />
        </Stats>
      )}
    </Panel>
  );
}

function ActiveOrders() {
  const asked = useLive<{ orders: OrderRow[]; more: boolean }>("orders?status=open");
  const rows = asked.data?.orders ?? [];
  return (
    <Panel
      title={t("Active orders")}
      icon={ClipboardList}
      to="/orders?tab=active"
      asked={asked}
      empty={!rows.length && t("No orders in progress.")}
      action={
        rows.length > 0 && (
          <Mark>
            {rows.length}
            {asked.data?.more && "+"}
          </Mark>
        )
      }
    >
      <Lines>
        {rows.slice(0, 8).map((order) => (
          <Line key={order.id}>
            <OrderName order={order} />
            <span className="shrink-0 text-xs text-muted-foreground">{ago(order.opened_at)}</span>
          </Line>
        ))}
      </Lines>
    </Panel>
  );
}

function KitchenFigures() {
  const desk = useLive<Desk>("workspace");
  const now = desk.data?.sales?.kitchen;
  return (
    <Panel title={t("Kitchen")} icon={ChefHat} to="/kds" link={t("Kitchen display")} asked={desk}>
      {now && (
        <Stats>
          <Stat label={t("New")} value={now.new} />
          <Stat label={t("Preparing")} value={now.accepted + now.cooking} />
          <Stat label={t("Ready to serve")} value={now.ready} tone="success" />
          <Stat label={t("Delayed")} value={now.late} hint={t("waiting {minutes}+ min", { minutes: LATE })} tone={now.late > 0 && "danger"} />
        </Stats>
      )}
    </Panel>
  );
}

const ordersAt = (table: Table) => (table.order ? [table.order, ...table.more_orders] : []);
function TableFigures() {
  const asked = useLive<Tables>("tables");
  const tables = asked.data?.tables ?? [];
  const busy = tables.filter((table) => table.order).length;
  const some = (test: (order: NonNullable<Table["order"]>) => unknown) => tables.filter((table) => ordersAt(table).some(test)).length;
  const urgent = some((order) => order.called_at || order.progress.waiting || order.progress.ready);
  return (
    <Panel title={t("Tables")} icon={LayoutGrid} to="/tables/live" link={t("Table board")} asked={asked}>
      <Stats>
        <Stat label={t("Tables in use")} value={busy} />
        <Stat label={t("Free tables")} value={tables.length - busy} />
        <Stat label={t("Need attention")} value={urgent} tone={urgent > 0 && "warning"} />
        <Stat label={t("Waiting for payment")} value={some((order) => (order.bill_asked || order.is_billed) && !order.is_paid)} />
      </Stats>
    </Panel>
  );
}

function TableAssignments() {
  const asked = useLive<Tables>("tables");
  const waiters = useLive<Waiters>("waiters").data?.waiters ?? [];
  const give = useAct(({ table, waiter }: { table: number; waiter: number | null }) => post("tables/assign", { table_ids: [table], waiter_id: waiter }));
  const tables = asked.data?.tables ?? [];
  const without = tables.filter((table) => !table.waiter).length;
  return (
    <Panel
      title={t("Table assignments")}
      icon={UserCog}
      to="/tables"
      asked={asked}
      empty={!tables.length && t("No tables are set up yet.")}
      action={without > 0 && <span className="text-xs text-warning">{t("{count} without a waiter", { count: without })}</span>}
    >
      <Problem error={give.error} />
      <Lines className="max-h-72 overflow-y-auto">
        {tables.map((table) => (
          <Line key={table.id} className="py-1.5">
            <label htmlFor={`waiter-of-${table.id}`} className="min-w-0 break-words">
              {t("Table {name}", { name: table.name })} <span className="text-xs text-muted-foreground">· {table.section}</span>
            </label>
            <select
              id={`waiter-of-${table.id}`}
              className="control h-8 w-auto max-w-[55%] shrink-0 py-0"
              value={table.waiter?.id ?? ""}
              disabled={give.isPending}
              onChange={(event) => give.mutate({ table: table.id, waiter: Number(event.target.value) || null })}
            >
              <option value="">{t("No waiter")}</option>
              {table.waiter && !waiters.some((one) => one.id === table.waiter!.id) && <option value={table.waiter.id}>{table.waiter.name}</option>}
              {waiters.map((one) => (
                <option key={one.id} value={one.id}>
                  {one.name}
                </option>
              ))}
            </select>
          </Line>
        ))}
      </Lines>
    </Panel>
  );
}

function TodaysBookings() {
  const asked = useLive<{ bookings: Booking[] }>("bookings");
  const coming = asked.data?.bookings.filter((one) => ["asked", "confirmed"].includes(one.status)) ?? [];
  return (
    <Panel title={t("Today's reservations")} icon={CalendarClock} to="/reservations" asked={asked} empty={!coming.length && t("No reservations for today.")}>
      <Lines>
        {coming.slice(0, 6).map((one) => (
          <Line key={one.id}>
            <span className="truncate">{[clock(one.starts_at), one.name || t("Guest")].join(" · ")}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{t("{guestCount} guests", { guestCount: one.guests })}</span>
          </Line>
        ))}
      </Lines>
    </Panel>
  );
}

type Item = { id: number; name: string; unit: string; on_hand: string; lowest: string | null; is_low: boolean };
function LowStock() {
  const asked = useLive<{ items: Item[] }>("stock/items");
  const low = asked.data?.items.filter((item) => item.is_low) ?? [];
  return (
    <Panel title={t("Low stock")} icon={Package} to="/inventory" asked={asked} empty={!low.length && t("Everything is above its reorder level.")}>
      <Lines>
        {low.slice(0, 6).map((item) => (
          <Line key={item.id}>
            <span className="truncate">{item.name}</span>
            <span className="shrink-0 text-xs text-warning tabular-nums">
              {amount(item.on_hand, item.unit)} / {Number(item.lowest)}
            </span>
          </Line>
        ))}
      </Lines>
    </Panel>
  );
}

function RefundsToday() {
  const asked = useLive<RefundRow[]>("reports/refunds-today");
  const rows = asked.data ?? [];
  return (
    <Panel title={t("Refunds today")} icon={RotateCcw} to="/reports" link={t("Reports")} asked={asked} empty={!rows.length && t("No refunds today.")}>
      <Lines>
        {rows.slice(-6).map((row) => (
          <Line key={row.id}>
            <span className="min-w-0 truncate">
              #{row.bill} · {row.reason || t("no reason given")}
            </span>
            <span className="shrink-0 text-right text-xs text-muted-foreground">
              <span className="block font-medium text-foreground tabular-nums">{rupees(row.amount)}</span>
              {row.approved_by ? t("{by}, approved by {approver}", { by: row.by, approver: row.approved_by }) : row.by}
            </span>
          </Line>
        ))}
      </Lines>
    </Panel>
  );
}

/* ---------------------------------------------------------------- Cashier */

function ForCashier() {
  const can = useMay();
  return (
    <>
      <Head title={t("Cashier workspace")} about={t("Bills to settle, payments taken today and balances still owed")}>
        {can("take_orders") && (
          <Go main to="/pos" icon={ShoppingCart}>
            {t("Open the POS")}
          </Go>
        )}
      </Head>
      <TodayAtTheTill />
      <div className={HALVES}>
        <BillsFromWaiters />
        <OpenBills />
        {can("see_customers") && <Balances />}
        <ApprovalLimits />
        <MyShift />
      </div>
      <MyTill />
    </>
  );
}

function OpenBills() {
  const asked = useLive<{ orders: OpenBill[] }>("billing");
  const [paying, setPaying] = useState<OrderRow | null>(null);
  const rows = asked.data?.orders ?? [];
  const received = ({ bill }: OpenBill) => bill?.received ?? 0;
  const part = rows.filter((order) => received(order) > 0).length;
  return (
    <>
      <Panel
        title={t("Open bills")}
        icon={ReceiptText}
        to="/orders?tab=active"
        link={t("All orders")}
        asked={asked}
        empty={!rows.length && t("No open bills.")}
      >
        <Stats>
          <Stat label={t("Unpaid")} value={rows.length - part} />
          <Stat label={t("Part-paid")} value={part} tone={part > 0 && "warning"} />
          <Stat label={t("Still to collect")} value={rupees(rows.reduce((all, order) => all + dueOf(order), 0))} />
        </Stats>
        <Lines>
          {rows.slice(0, 10).map((order) => (
            <Line key={order.id} className="flex-wrap py-2">
              <span className="flex min-w-0 flex-col">
                <OrderName order={order} />
                <span className="text-xs text-muted-foreground">
                  {received(order) > 0
                    ? t("{received} of {total} received", { received: rupees(received(order)), total: rupees(order.bill!.total) })
                    : ago(order.opened_at)}
                </span>
              </span>
              <span className="flex items-center gap-3">
                <span className="font-semibold tabular-nums">{rupees(dueOf(order))}</span>
                <Button size="small" onClick={() => setPaying(order)}>
                  {t("Take payment")}
                </Button>
              </span>
            </Line>
          ))}
        </Lines>
      </Panel>
      {paying && <PayDialog orderId={paying.id} number={paying.number} onClose={() => setPaying(null)} />}
    </>
  );
}

function Balances() {
  const asked = useLive<{ owed: number; people: { key: number | string; name: string; phone: string; owed: number }[] }>("owed");
  const people = asked.data?.people ?? [];
  return (
    <Panel
      title={t("Customer balances owed")}
      icon={Users}
      to="/customers/dues"
      link={t("Dues")}
      asked={asked}
      empty={!people.length && t("No customer owes money right now.")}
    >
      {asked.data && <p>{t("{amount} owed by {count} customers", { amount: rupees(asked.data.owed), count: people.length })}</p>}
      <Lines>
        {people.slice(0, 6).map((one) => (
          <Line key={one.key}>
            <span className="truncate">{one.name || one.phone || t("Customer")}</span>
            <span className="shrink-0 tabular-nums">{rupees(one.owed)}</span>
          </Line>
        ))}
      </Lines>
    </Panel>
  );
}

/* ---------------------------------------------------------------- Waiter */

type MyDay = Record<"orders" | "open" | "sales" | "dine_in" | "takeaway" | "settled" | "bill_asked" | "served" | "guests", number>;

function ForWaiter() {
  const day = useLive<MyDay>("reports/mine");
  const open = useLive<{ orders: OrderRow[] }>("orders?status=open");
  const past = useLive<{ orders: OrderRow[] }>("orders?status=closed");
  const board = useLive<Tables>("tables");
  const [said_, setSaid] = useState("");
  const come = useAct((id: number) => post(`orders/${id}/called`));
  const mine = open.data?.orders.filter((order) => order.is_mine) ?? [];
  const ready = mine.filter((order) => order.progress.ready > 0);
  const calls = open.data?.orders.filter((order) => order.called_at) ?? [];
  const done = past.data?.orders.filter((order) => order.is_mine && order.is_paid).slice(0, 6) ?? [];
  const tables = board.data?.tables ?? [];
  const yours = tables.filter((table) => table.is_mine);
  const free = tables.filter((table) => table.state === "free");
  const today = day.data;
  return (
    <>
      <Head title={t("Waiter workspace")} about={t("Your tables, your orders and what the kitchen has ready")}>
        <Go main to="/pos" icon={Plus}>
          {t("New order")}
        </Go>
      </Head>
      {said_ && (
        <Note kind="success" onHide={() => setSaid("")}>
          {said_}
        </Note>
      )}
      <Panel title={t("My day")} icon={UserRound} asked={day}>
        {today && (
          <Stats>
            <Stat
              label={t("Orders taken")}
              value={today.orders}
              hint={t("{dineIn} dine-in · {takeaway} takeaway", { dineIn: today.dine_in, takeaway: today.takeaway })}
            />
            <Stat label={t("Still open")} value={today.open} />
            <Stat label={t("Settled")} value={today.settled} hint={t("{count} sent to the cashier", { count: today.bill_asked })} />
            <Stat label={t("Items served")} value={today.served} hint={today.guests > 0 ? t("{covers} guests", { covers: today.guests }) : undefined} />
          </Stats>
        )}
      </Panel>
      <div className={HALVES}>
        <Panel
          title={t("Ready to serve")}
          icon={HandPlatter}
          asked={open}
          empty={!ready.length && t("Nothing waiting at the pass.")}
          action={ready.length > 0 && <Mark tone="accent">{ready.length}</Mark>}
        >
          <Lines>
            {ready.map((order) => (
              <Line key={order.id}>
                <OrderName order={order} />
                <span className="shrink-0 text-xs text-muted-foreground">{ago(order.ready_at ?? order.opened_at)}</span>
              </Line>
            ))}
          </Lines>
        </Panel>
        <Panel title={t("Guest calls")} icon={BellRing} asked={open} empty={!calls.length && t("No guest is calling.")}>
          <Problem error={come.error} />
          <Lines>
            {calls.map((order) => (
              <Line key={order.id}>
                <span className="flex items-center gap-2">
                  <BellRing className="size-4" aria-hidden /> {said(order.place)} · {t("needs a waiter")}
                </span>
                <Button size="small" disabled={come.isPending} onClick={() => come.mutate(order.id)}>
                  {t("Done")}
                </Button>
              </Line>
            ))}
          </Lines>
        </Panel>
      </div>
      <Panel title={t("My active orders")} icon={ClipboardList} to="/orders?tab=active" asked={open} empty={!mine.length && t("You have no open orders.")}>
        <Lines>
          {mine.map((order) => (
            <MyOrder key={order.id} order={order} onSent={() => setSaid(t("Bill #{orderNumber} sent to the cashier.", { orderNumber: order.number }))} />
          ))}
        </Lines>
      </Panel>
      <div className={HALVES}>
        <Panel title={t("Tables")} icon={LayoutGrid} to="/tables" asked={board}>
          <div>
            <p className="mb-1 text-xs font-medium text-muted-foreground">{t("Assigned to you")}</p>
            {yours.length === 0 ? (
              <p className="text-muted-foreground">{t("No table is assigned to you.")}</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {yours.map((table) => (
                  <li key={table.id} className="rounded-lg border border-border px-2.5 py-1">
                    {t("Table {name}", { name: table.name })}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <p className="mb-1 text-xs font-medium text-muted-foreground">{t("Free now")}</p>
            {free.length === 0 ? (
              <p className="text-muted-foreground">{t("No free table right now.")}</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {free.map((table) => (
                  <li key={table.id}>
                    <Link to={`/pos?table=${table.id}`} className="block rounded-lg border border-success/40 px-2.5 py-1 hover:bg-success/10">
                      {t("Table {name}", { name: table.name })} · {t("{capacity} seats", { capacity: table.seats })}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Panel>
        <Panel
          title={t("Recently completed")}
          icon={CircleCheck}
          to="/orders?tab=history"
          asked={past}
          empty={!done.length && t("No completed orders in the last week.")}
        >
          <Lines>
            {done.map((order) => (
              <Line key={order.id}>
                <OrderName order={order} place="" />
                <span className="shrink-0 text-xs text-muted-foreground">{ago(order.closed_at ?? order.opened_at)}</span>
              </Line>
            ))}
          </Lines>
        </Panel>
      </div>
      <MyShift />
    </>
  );
}

function cookingState({ progress: { waiting, later, kitchen, ready, served } }: OrderRow): [string, boolean?] {
  if (ready) return [t("Ready to serve"), true];
  if (kitchen) return [t("Being prepared")];
  if (waiting || later) return [t("Waiting in the kitchen")];
  return [served ? t("Served") : t("Not sent to the kitchen")];
}

function MyOrder({ order, onSent }: { order: OrderRow; onSent: () => void }) {
  const [sure, setSure] = useState(false);
  const send = useAct(
    () => post(`orders/${order.id}/ask-bill`),
    () => (setSure(false), onSent()),
  );
  const [state, isReady] = cookingState(order);
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-2.5">
      <span className="flex min-w-0 flex-col">
        <OrderName order={order} place={order.guest_name && order.kind === "takeaway" ? order.guest_name : order.place} />
        <span className={`text-xs ${isReady ? "font-medium text-success" : "text-muted-foreground"}`}>
          {state} · {rupees(order.total)}
        </span>
        <Problem error={send.error} />
      </span>
      <span className="flex items-center gap-2">
        {!order.is_billed && (
          <Link to={`/pos?order=${order.id}`} className={asButton("ghost", "small")}>
            {t("Add items")}
          </Link>
        )}
        {order.bill_taken ? (
          <span className="flex items-center gap-1 text-xs font-medium text-success">
            <CircleCheck className="size-3.5" aria-hidden /> {t("Being processed")}
          </span>
        ) : order.bill_asked_at ? (
          <span className="flex items-center gap-1 text-xs text-warning">
            <CircleCheck className="size-3.5" aria-hidden /> {t("Sent to Cashier")} · {ago(order.bill_asked_at)}
          </span>
        ) : sure ? (
          <>
            <Button kind="main" size="small" disabled={send.isPending} onClick={() => send.mutate()}>
              {t("Confirm & send")}
            </Button>
            <Button size="small" disabled={send.isPending} onClick={() => setSure(false)}>
              {t("Cancel")}
            </Button>
          </>
        ) : (
          <Button kind="main" size="small" onClick={() => setSure(true)}>
            <Send aria-hidden /> {t("Send Bill to Cashier")}
          </Button>
        )}
      </span>
    </li>
  );
}

/* ---------------------------------------------------------------- Kitchen */

/** How far a ticket is: ready when nothing on it is cooked any more, begun when something is. */
export function stageOf({ lines, on_hold }: KitchenTicket): "new" | "accepted" | "cooking" | "ready" {
  const live = lines.filter((line) => line.status !== "cancelled" && line.status !== "served");
  if (live.length && live.every((line) => line.status === "ready")) return "ready";
  if (live.some((line) => line.status === "cooking" || line.status === "ready")) return "cooking";
  return !on_hold && live.some((line) => line.status === "accepted") ? "accepted" : "new";
}

type KitchenHome = {
  items: Item[] | null;
  waste: { entry_id: number; item: string; amount: string; unit: string; why: string; by: string; at: string }[] | null;
};

function ForKitchen() {
  const can = useMay();
  const board = useLive<Kitchen>("kitchen", { on: can("work_kitchen") });
  const home = useLive<KitchenHome>("kitchen/home", { on: can("work_kitchen") });
  const tickets = (board.data?.tickets ?? []).map((ticket) => ({ ...ticket, stage: stageOf(ticket), late: false }));
  for (const ticket of tickets) ticket.late = ticket.stage !== "ready" && minutesAgo(ticket.sent_at) >= LATE;
  const waiting = tickets.filter(({ stage }) => stage === "new" || stage === "accepted");
  const cooking = tickets.filter(({ stage }) => stage === "cooking");
  const ready = tickets.filter(({ stage }) => stage === "ready");
  const late = tickets.filter((ticket) => ticket.late).toSorted((a, b) => a.sent_at.localeCompare(b.sent_at));
  const stations = [...new Set(tickets.map((ticket) => ticket.station))];
  const at = (station: string, rows: typeof tickets) => rows.filter((ticket) => ticket.station === station).length;
  const items = home.data?.items?.toSorted((a, b) => Number(a.on_hand) - Number(b.on_hand));
  const out = items?.filter((item) => Number(item.on_hand) <= 0).length ?? 0;
  const list = (rows: typeof tickets) => (
    <Lines>
      {rows.map((ticket) => (
        <Line key={ticket.id}>
          <OrderName
            order={{ number: ticket.order, kind: ticket.table_id ? "dine_in" : "takeaway", place: "" }}
            place={[ticket.table_id ? said(ticket.place) : t("Takeaway"), ticket.station].filter(Boolean).join(" · ")}
          />
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{ago(ticket.sent_at)}</span>
        </Line>
      ))}
    </Lines>
  );
  return (
    <>
      <Head title={t("Kitchen workspace")} about={t("What is waiting, cooking, late and ready across the kitchen and bar")}>
        <Go to="/recipes" icon={BookOpen}>
          {t("Recipes")}
        </Go>
        {can("work_kitchen") && (
          <Go main to="/kds" icon={ChefHat}>
            {t("Open the Kitchen Display")}
          </Go>
        )}
      </Head>
      {can("work_kitchen") && (
        <>
          <Panel title={t("Tickets now")} icon={Flame} to="/kds" link={t("Kitchen display")} asked={board}>
            <Stats>
              <Stat label={t("Waiting")} value={waiting.length} to="/kds" />
              <Stat label={t("Preparing")} value={cooking.length} to="/kds" />
              <Stat label={t("Delayed")} value={late.length} hint={t("waiting {minutes}+ min", { minutes: LATE })} tone={late.length > 0 && "danger"} />
              <Stat label={t("Ready, not yet served")} value={ready.length} tone="success" />
            </Stats>
            {stations.length > 1 && (
              <ul className="flex flex-wrap gap-2 text-xs">
                {stations.map((name) => (
                  <li key={name} className="rounded-lg border border-border px-2.5 py-1">
                    <span className="font-medium">{name || t("All stations")}:</span>{" "}
                    {t("{waiting} waiting, {preparing} cooking, {ready} ready", {
                      waiting: at(name, waiting),
                      preparing: at(name, cooking),
                      ready: at(name, ready),
                    })}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <div className={HALVES}>
            <Panel
              title={t("Delayed tickets")}
              icon={AlarmClock}
              asked={board}
              empty={!late.length && t("Nothing is running late.")}
              action={late.length > 0 && <Mark tone="bad">{late.length}</Mark>}
            >
              {list(late)}
            </Panel>
            <Panel title={t("Ready at the pass")} icon={HandPlatter} asked={board} empty={!ready.length && t("Nothing waiting to be picked up.")}>
              {list(ready)}
            </Panel>
          </div>
        </>
      )}
      {can("mark_availability") && <DishAvailability />}
      {items && (
        <div className={HALVES}>
          <Panel
            title={t("Stock on hand")}
            icon={Package}
            asked={home}
            empty={!items.length && t("No stock items are set up yet.")}
            action={out > 0 && <Mark tone="bad">{t("{count} out", { count: out })}</Mark>}
          >
            <Lines className="max-h-64 overflow-y-auto">
              {items.slice(0, 12).map((item) => (
                <Line key={item.id} className="py-1.5">
                  <span className="truncate">{item.name}</span>
                  <span className={`shrink-0 tabular-nums ${Number(item.on_hand) <= 0 ? "text-destructive" : "text-muted-foreground"}`}>
                    {amount(item.on_hand, item.unit)}
                  </span>
                </Line>
              ))}
            </Lines>
          </Panel>
          <Panel
            title={t("Waste today")}
            icon={Trash2}
            to={can("record_stock") ? "/inventory/waste" : undefined}
            link={t("Log waste")}
            asked={home}
            empty={!home.data?.waste?.length && t("No waste logged today.")}
          >
            <Lines>
              {home.data?.waste?.slice(0, 8).map((row, i) => (
                <Line key={i} className="py-1.5">
                  <span className="truncate">{[row.item, said(row.why)].filter(Boolean).join(" · ")}</span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">{amount(row.amount, row.unit)}</span>
                </Line>
              ))}
            </Lines>
          </Panel>
        </div>
      )}
      <MyShift />
    </>
  );
}

type Shelf = {
  categories: { id: number; name: string; dishes: { id: number; name: string; is_available: boolean; returns_at: string | null; paused_by: string }[] }[];
};
function DishAvailability() {
  const asked = useLive<Shelf>("dishes");
  const [text, setText] = useState("");
  const [pausing, setPausing] = useState<{ id: number; name: string } | null>(null);
  const back = useAct((id: number) => call("PUT", `dishes/${id}/availability`, { is_available: true }));
  const all = asked.data?.categories.flatMap((category) => category.dishes.map((dish) => ({ ...dish, category: category.name }))) ?? [];
  const off = all.filter((dish) => !dish.is_available).length;
  return (
    <Panel
      title={t("Dish availability")}
      icon={UtensilsCrossed}
      asked={asked}
      empty={!all.length && t("No dishes are on the menu yet.")}
      action={off > 0 && <Mark tone="bad">{t("{count} unavailable", { count: off })}</Mark>}
    >
      <input
        type="search"
        className="control"
        aria-label={t("Find a dish")}
        placeholder={t("Find a dish")}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <Problem error={back.error} />
      <Lines className="max-h-72 overflow-y-auto">
        {all
          .filter((dish) => dish.name.toLowerCase().includes(text.trim().toLowerCase()))
          .map((dish) => (
            <Line key={dish.id} className="py-1.5">
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{dish.name}</span>
                <span className="text-xs text-muted-foreground">
                  {dish.is_available ? dish.category : dish.returns_at ? t("Paused until {time}", { time: clock(dish.returns_at) }) : t("Paused")}
                </span>
              </span>
              {dish.is_available ? (
                <Button
                  size="small"
                  className="border-destructive/40! text-destructive"
                  onClick={() => setPausing(dish)}
                  aria-label={t("Mark {name} unavailable", { name: dish.name })}
                >
                  {t("Mark unavailable")}
                </Button>
              ) : (
                <Button
                  size="small"
                  disabled={back.isPending}
                  onClick={() => back.mutate(dish.id)}
                  aria-label={t("{name} is available again", { name: dish.name })}
                >
                  {t("Available again")}
                </Button>
              )}
            </Line>
          ))}
      </Lines>
      {pausing && <PauseDish dish={pausing} onClose={() => setPausing(null)} />}
    </Panel>
  );
}

/** Takes a dish off sale for a while. It comes back by itself. */
export function PauseDish({ dish, onClose, onDone }: { dish: { id: number; name: string }; onClose: () => void; onDone?: () => void }) {
  const [until, setUntil] = useState(false);
  const pause = useAct(
    ({ time }: Record<string, string>) =>
      call("PUT", `dishes/${dish.id}/availability`, { is_available: false, ...(until ? { until: time } : { minutes: 30 }) }),
    () => (onDone?.(), onClose()),
  );
  return (
    <Dialog
      title={t("Pause sales for {name}", { name: dish.name })}
      about={t("Sales at this branch will resume automatically when the pause ends.")}
      onClose={onClose}
    >
      <Form className="grid gap-4" onSubmit={(values) => pause.mutate(values)}>
        <fieldset className="grid gap-2" disabled={pause.isPending}>
          <legend className="sr-only">{t("Pause duration")}</legend>
          {[false, true].map((later) => (
            <label
              key={String(later)}
              className="flex cursor-pointer items-center gap-3 rounded-lg border border-input px-3 py-2.5 font-medium has-checked:border-primary has-checked:bg-primary/5"
            >
              <input type="radio" name="how" className="size-4 accent-primary" checked={until === later} onChange={() => setUntil(later)} />
              {later ? t("Until a specific time") : t("For 30 minutes")}
            </label>
          ))}
          {until && (
            <Field
              label={t("Restaurant time")}
              name="time"
              type="time"
              required
              error={pause.error}
              hint={t("If this time has already passed today, sales resume tomorrow.")}
            />
          )}
        </fieldset>
        <Problem error={pause.error} />
        <Foot>
          <Button onClick={onClose}>{t("Cancel")}</Button>
          <Button type="submit" kind="main" disabled={pause.isPending}>
            {t("Pause sales")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}
