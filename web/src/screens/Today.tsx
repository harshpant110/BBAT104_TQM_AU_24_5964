import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import { type Booked, call, type DayReport } from "../api";
import { useAct, useAlerts, useLive } from "../live";
import { useMe } from "../session";
import { amount, type Stock } from "../stock";
import { Button, Check, clock, dayName, Dialog, Loading, PageHead, post, Problem, Ranked, rupees, Section, Segments } from "../ui";
import type { Spent } from "./Expenses";
import { NowList, type Now as StaffNow } from "./StaffTimes";
import { Bars, Collected, Revenue } from "./Reports";
import { ClockCard } from "./MyWork";
import { ActivityCard, BookingsCard, CollectCard, MyDayCard, MyTillCard, OrdersCard, OwedCard, PeriodCard, QuickCard, RefundsCard, TablesCard, TillsCard } from "./TodayCards";
import { said, t } from "../words";

type Now = {
  orders: Record<"open" | "takeaway" | "closed" | "cancelled" | "online" | "all", number>;
  tables: Record<"all" | "busy" | "free" | "blocked", number>;
  kitchen: Record<"new" | "cooking" | "ready" | "late" | "plates", number>;
  booked: Booked;
};
type Mine = { cards: string[]; hidden: string[]; span: "week" | "month" | "quarter" | "year" };
type Home = {
  mine: Mine;
  today: string;
  unusual: { key: string; day: string; kind: string; text: string; to: string }[] | null;
  trends?: { name: string; than: string; value: number; before: number; change: string | null }[];
  chart?: { step: "day" | "week" | "month"; rows: { from: string; revenue: number; collected: number; bills: number }[] };
  target?: number | null;
  expenses?: { today: number; yesterday: number; month: Spent };
};

const NAMES: Record<string, string> = {
  waiting: t("Decisions that wait"),
  quick: t("Quick buttons"),
  clock: t("Clock"),
  myday: t("My day"),
  collect: t("To collect"),
  mytill: t("My till today"),
  orders: t("Running orders"),
  tables: t("Tables"),
  bookings: t("Bookings today"),
  period: t("Profit and GST"),
  owed: t("Money owed"),
  refunds: t("Refunds today"),
  tills: t("Tills, the last 30 days"),
  activity: t("What happened last"),
  unusual: t("What stands out"),
  service: t("The running service"),
  staff: t("Who is here"),
  stock: t("Stock"),
  target: t("Sales target"),
  trends: t("Compared with before"),
  chart: t("Revenue over time"),
  revenue: t("Revenue today"),
  received: t("Money received today"),
  expenses: t("Expenses"),
};
const HALF = ["revenue", "received", "expenses", "collect", "tables", "bookings", "period", "owed", "refunds", "tills", "activity"];

/** The first page. Each person chooses what is on it, and in which order. False: this card is not for this person. */
export function TodayScreen() {
  const me = useMe();
  const home = useLive<Home>("home");
  const [open, setOpen] = useState(false);
  const day = home.data?.today;
  const money = useLive<DayReport>(`days/${day}`, { on: Boolean(day) && me.permissions.includes("see_sales") });
  if (!home.data) return <Loading error={home.error} />;
  const { mine, unusual, trends, chart, target, expenses } = home.data;
  const can = (...codes: string[]) => codes.some((code) => me.permissions.includes(code));
  const sees = can("see_sales");
  const cards: Record<string, ReactNode> = {
    waiting: can("approve_requests") && <WaitingCard />,
    unusual: Boolean(unusual) && <UnusualCard rows={unusual!} />,
    quick: <QuickCard />,
    clock: can("keep_time") && <ClockCard />,
    myday: can("take_orders") && <MyDayCard />,
    collect: can("take_payments") && <CollectCard />,
    mytill: can("take_payments") && <MyTillCard />,
    service: can("watch_service") && <ServiceCard />,
    orders: can("take_orders", "watch_service", "manage_orders") && <OrdersCard />,
    tables: can("take_orders", "manage_tables") && <TablesCard />,
    bookings: can("manage_bookings", "take_orders") && <BookingsCard />,
    staff: can("plan_staff") && <StaffCard />,
    stock: can("see_stock") && <StockCard />,
    target: Boolean(target) && sees && (money.data ? <TargetCard target={target!} sold={money.data.figures.revenue} /> : null),
    trends: Boolean(trends) && <TrendsCard rows={trends!} />,
    chart: Boolean(chart) && <ChartCard chart={chart!} mine={mine} />,
    revenue: sees && (money.data ? <Revenue figures={money.data.figures} /> : null),
    received: sees && (money.data ? <Collected figures={money.data.figures} /> : null),
    period: can("see_profit") && sees && <PeriodCard />,
    owed: can("take_payments", "see_sales") && <OwedCard />,
    refunds: sees && (money.data ? <RefundsCard rows={money.data.refunds} /> : null),
    expenses: Boolean(expenses) && <ExpensesCard expenses={expenses!} />,
    tills: can("approve_requests", "see_sales") && <TillsCard />,
    activity: can("view_audit_log") && <ActivityCard />,
  };
  const possible = mine.cards.filter((card) => cards[card] !== false);
  return (
    <>
      <PageHead title={t("Today")}>
        <p className="text-quiet">{dayName(day!, { weekday: "long", day: "numeric", month: "long" })}</p>
        <Button onClick={() => setOpen(true)}>{t("Arrange")}</Button>
      </PageHead>
      <div className="grid items-start gap-x-12 gap-y-10 md:grid-cols-2 [&_section]:mb-0">
        {mine.cards
          .filter((card) => !mine.hidden.includes(card) && cards[card])
          .map((card) => (
            <div key={card} className={`min-w-0 empty:hidden ${HALF.includes(card) ? "" : "md:col-span-2"}`}>
              {cards[card]}
            </div>
          ))}
      </div>
      {open && <Arrange mine={mine} possible={possible} onClose={() => setOpen(false)} />}
    </>
  );
}

function Arrange({ mine, possible, onClose }: { mine: Mine; possible: string[]; onClose: () => void }) {
  const [cards, setCards] = useState(possible);
  const [hidden, setHidden] = useState(mine.hidden);
  const save = useAct((next: Mine) => call("PUT", "home", next), onClose);
  const move = (at: number, by: number) => {
    const next = [...cards];
    [next[at], next[at + by]] = [next[at + by]!, next[at]!];
    setCards(next);
  };
  return (
    <Dialog title={t("Arrange this page")} onClose={onClose}>
      <p className="mb-4 text-quiet">{t("Only you see it this way.")}</p>
      <ul className="mb-5 divide-y divide-line rounded-lg border border-line">
        {cards.map((card, i) => (
          <li key={card} className="flex items-center justify-between gap-3 px-3 py-1.5">
            <Check label={NAMES[card]} checked={!hidden.includes(card)} onChange={(event) => setHidden(event.target.checked ? hidden.filter((one) => one !== card) : [...hidden, card])} />
            <span className="flex gap-1">
              <Button disabled={i === 0} onClick={() => move(i, -1)} aria-label={t("Move up: {NAMES}", { NAMES: NAMES[card] })}>
                ↑
              </Button>
              <Button disabled={i === cards.length - 1} onClick={() => move(i, 1)} aria-label={t("Move down: {NAMES}", { NAMES: NAMES[card] })}>
                ↓
              </Button>
            </span>
          </li>
        ))}
      </ul>
      <Problem error={save.error} />
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={() => save.mutate({ cards: [], hidden: [], span: "month" })}>{t("Back to the standard")}</Button>
        <Button kind="main" disabled={save.isPending} onClick={() => save.mutate({ ...mine, cards, hidden })}>
          {t("Save")}
        </Button>
      </div>
    </Dialog>
  );
}

function WaitingCard() {
  const waiting = useAlerts().filter((alert) => alert.kind === "approval");
  if (!waiting.length) return null;
  return (
    <section aria-label={t("Waiting for you")} className="rounded-lg border border-accent bg-panel p-4">
      <h2 className="mb-2">
        {t("{waiting} {decisions} for you", { waiting: waiting.length, decisions: waiting.length === 1 ? t("decision waits") : t("decisions wait") })}
      </h2>
      <ul className="grid gap-1">
        {waiting.map((alert) => (
          <li key={alert.key}>
            <Link to={alert.to} className="text-accent underline">
              {said(alert.text)}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function UnusualCard({ rows }: { rows: NonNullable<Home["unusual"]> }) {
  const seen = useAct((keys: string[]) => post("unusual/seen", { keys }));
  if (!rows.length) return null;
  return (
    <section aria-label={t("What stands out")} className="rounded-lg border border-line bg-panel p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <h2>{t("What stands out")}</h2>
        <Button disabled={seen.isPending} onClick={() => seen.mutate(rows.map((row) => row.key))}>
          {t("I have seen this")}
        </Button>
      </div>
      <ul className="grid gap-1.5">
        {rows.map((row) => (
          <li key={row.key}>
            <span className="text-quiet">{dayName(row.day, { day: "numeric", month: "short" })}</span>{" "}
            <Link to={row.to} className="underline decoration-line underline-offset-4 hover:decoration-current">
              {said(row.text)}
            </Link>
          </li>
        ))}
      </ul>
      <Problem error={seen.error} />
    </section>
  );
}

function ServiceCard() {
  const can = useMe().permissions;
  const { data } = useLive<Now>("today");
  if (!data) return null;
  return (
    <div className="grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2 xl:grid-cols-4">
      <Board title={t("Tables")} to="/tables" big={t("{busy} of {all} busy", { busy: data.tables.busy, all: data.tables.all })}>
        {t("{free} free{blocked}", { free: data.tables.free, blocked: data.tables.blocked > 0 && t(", {blocked} blocked", { blocked: data.tables.blocked }) })}
      </Board>
      <Board title={t("Orders")} to="/orders" big={t("{open} open", { open: data.orders.open })}>
        {data.orders.online > 0 && t("{online} of {all} from the internet. ", { online: data.orders.online, all: data.orders.all })}
        {t("{takeaway}{closed} completed, {cancelled} cancelled today", { takeaway: data.orders.takeaway > 0 && t("{takeaway} takeaway, ", { takeaway: data.orders.takeaway }), closed: data.orders.closed, cancelled: data.orders.cancelled })}
      </Board>
      <Board title={t("Kitchen")} big={t("{plates} to make", { plates: data.kitchen.plates })} alarm={data.kitchen.late > 0 && t("{late} late", { late: data.kitchen.late })}>
        {t("{new} new, {cooking} cooking, {ready} ready", { new: data.kitchen.new, cooking: data.kitchen.cooking, ready: data.kitchen.ready })}
      </Board>
      <Board title={t("Bookings")} to={can.includes("manage_bookings") ? "/bookings" : undefined} big={t("{guests} to come", { guests: data.booked.guests })} alarm={data.booked.to_answer > 0 && t("{to_answer} to answer", { to_answer: data.booked.to_answer })}>
        {data.booked.count ? t("{count} today, the next at {next}", { count: data.booked.count, next: clock(data.booked.next!) }) : t("No more bookings today")}
      </Board>
    </div>
  );
}

function StaffCard() {
  const { data } = useLive<StaffNow>("staff-now");
  if (!data || (!data.in.length && !data.missing.length)) return null;
  return (
    <Section title={t("Here now")} side={<Link to="/staff-times" className="underline decoration-line underline-offset-4">{t("Working times")}</Link>}>
      <NowList now={data} />
    </Section>
  );
}

function StockCard() {
  const { data } = useLive<Stock>("stock/items");
  if (!data?.items.length) return null;
  const low = data.items.filter((item) => item.is_low);
  return (
    <div>
    <p className="flex flex-wrap gap-x-6 gap-y-1">
      <Link to="/stock" className={data.low ? "text-accent underline" : "underline decoration-line underline-offset-4"}>
        {data.low ? t("{low} stock {items} low", { low: data.low, items: data.low === 1 ? t("item runs") : t("items run") }) : t("No stock runs low")}
      </Link>
      {data.expiring > 0 && (
        <Link to="/stock/expiring" className="text-accent underline">
          {t("{expiring} {batches} to use soon", { expiring: data.expiring, batches: data.expiring === 1 ? t("batch") : t("batches") })}
        </Link>
      )}
    </p>
      {low.length > 0 && (
        <p className="mt-1 text-quiet">
          {low.slice(0, 8).map((item) => `${item.name} ${amount(item.on_hand, item.unit)}`).join(", ")}
          {low.length > 8 && t(" and {n} more", { n: low.length - 8 })}
        </p>
      )}
    </div>
  );
}

function TargetCard({ target, sold }: { target: number; sold: number }) {
  const part = Math.max(0, Math.min(1, sold / target));
  return (
    <section aria-label={t("Sales target")}>
      <h2>{t("Sales target")}</h2>
      <p className="mb-2">
        {t("{sold} of {target}", { sold: rupees(sold), target: rupees(target) })}
        {sold >= target ? <span className="text-good">{t(", reached")}</span> : t(", {target} to go", { target: rupees(target - sold) })}
      </p>
      <div className="h-3 overflow-hidden rounded bg-raised">
        <div className={`h-full rounded-r ${sold >= target ? "bg-good" : "bg-bar"}`} style={{ width: `${part * 100}%` }} />
      </div>
    </section>
  );
}

function TrendsCard({ rows }: { rows: NonNullable<Home["trends"]> }) {
  return (
    <section aria-label={t("Compared with before")}>
      <h2 className="mb-1">{t("Compared with before")}</h2>
      <p className="mb-3 text-quiet">{t("Revenue so far, next to the same days and hours of the time before.")}</p>
      <div className="grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2 xl:grid-cols-4">
        {rows.map((row) => {
          const change = row.change === null ? null : Number(row.change);
          const than = row.than === "yesterday" ? t("yesterday") : said(row.than);
          return (
            <div key={row.name} className="bg-panel p-4">
              <span className="block font-medium text-quiet">{said(row.name)}</span>
              <span className="block text-3xl font-semibold tabular-nums">{rupees(row.value)}</span>
              <span className="block text-quiet">
                {change === null ? (row.before === 0 ? t("Nothing {than} by this time", { than }) : "") : (
                  <>
                    <span className={change < 0 ? "text-bad" : "text-good"}>{change < 0 ? `▼ ${-change}%` : `▲ ${change}%`}</span> {than}: {rupees(row.before)}
                  </>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ChartCard({ chart, mine }: { chart: NonNullable<Home["chart"]>; mine: Mine }) {
  const save = useAct((span: Mine["span"]) => call("PUT", "home", { ...mine, span }));
  const name = (from: string) => dayName(from, chart.step === "month" ? { month: "short", year: "2-digit" } : { day: "numeric", month: "short" });
  return (
    <Section
      title={t("Revenue over time")}
      side={
        <Segments
          label={t("How far back")}
          value={mine.span}
          onChange={(span) => save.mutate(span)}
          options={[
            { value: "week", name: t("7 days") },
            { value: "month", name: t("30 days") },
            { value: "quarter", name: t("3 months") },
            { value: "year", name: t("12 months") },
          ]}
        />
      }
    >
      <Bars note={t("The figures are under Reports.")} rows={chart.rows.map((row) => ({ name: name(row.from), value: row.revenue, more: t("{bills} {bills2}, {collected} received", { bills: row.bills, bills2: row.bills === 1 ? t("bill") : t("bills"), collected: rupees(row.collected) }) }))} />
    </Section>
  );
}

function ExpensesCard({ expenses }: { expenses: NonNullable<Home["expenses"]> }) {
  const { month } = expenses;
  return (
    <section aria-label={t("Expenses")}>
      <h2>
        <Link to="/expenses" className="underline decoration-line underline-offset-4">
          {t("Expenses")}
        </Link>
      </h2>
      <p className="mb-1 text-4xl font-semibold">{rupees(expenses.today)}</p>
      <p className="mb-4 text-quiet">
        {t("Today. {yesterday} yesterday, {total} this month{waiting}.", { yesterday: rupees(expenses.yesterday), total: rupees(month.total), waiting: month.waiting > 0 && t(", and {waiting} waits for approval", { waiting: rupees(month.waiting) }) })}
      </p>
      <Ranked rows={month.categories.slice(0, 5).map((row) => ({ name: row.name, value: row.amount }))} />
    </section>
  );
}

function Board({ title, to, big, alarm, children }: { title: string; to?: string; big: string; alarm?: string | false; children: ReactNode }) {
  const content = (
    <>
      <span className="block font-medium text-quiet">{title}</span>
      <span className="block text-3xl font-semibold">
        {big} {alarm && <span className="text-xl text-bad">{alarm}</span>}
      </span>
      <span className="block text-quiet">{children}</span>
    </>
  );
  return to ? (
    <Link to={to} className="bg-panel p-4 hover:bg-raised">
      {content}
    </Link>
  ) : (
    <div className="bg-panel p-4">{content}</div>
  );
}

