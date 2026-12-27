import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CalendarPlus,
  ChefHat,
  ClipboardList,
  Eye,
  EyeOff,
  Flame,
  Globe,
  HandCoins,
  LayoutGrid,
  type LucideIcon,
  Plus,
  ReceiptText,
  RotateCcw,
  SlidersHorizontal,
  Store,
  Timer,
  Trash2,
  TrendingUp,
  UserRound,
  Users,
  UtensilsCrossed,
  Wallet,
} from "lucide-react";
import { type CSSProperties, type ReactNode, use, useState } from "react";
import { Link } from "react-router";
import { call, type OrderRow } from "../api";
import { Connected, useAct, useLive } from "../live";
import { may } from "../nav";
import { useMe } from "../session";
import { asButton, Button, Card, Fit, Loading, Note, rupees, Skeleton } from "../ui";
import { locale, t, workingDay } from "../words";
import { KIND_NAMES, OrderDialog, RefundDialog } from "./OrderDialog";
import { type Desk, type Sales, TrendCard } from "./Workspace";

type Mine = { top: string[]; cards: string[]; hidden: string[]; days: number };
const STANDARD: Mine = { top: ["figures", "attention", "charts"], cards: ["tables", "kitchen", "paid", "channels"], hidden: [], days: 14 };
const PARTS: Record<string, string> = {
  figures: t("Key figures"),
  attention: t("Needs attention"),
  charts: t("Revenue and waste charts"),
  tables: t("Tables"),
  kitchen: t("Kitchen queue"),
  paid: t("Recent transactions"),
  channels: t("Order channels"),
};

/** The figures of the whole house, for the Owner and the Manager. Each person arranges it for themselves. */
export function DashboardScreen() {
  const me = useMe();
  const live = use(Connected);
  const can = (needs: string, to: string) => (may(me, needs) ? to : undefined);
  const home = useLive<{ mine: Mine }>("home");
  const desk = useLive<Desk>("workspace", { every: 30_000 });
  const [draft, setDraft] = useState<Mine | null>(null);
  const [arranging, setArranging] = useState(false);
  const save = useAct((next: Mine) => call("PUT", "home", next));
  const mine = draft ?? home.data?.mine ?? STANDARD;
  const trend = useLive<{ days: { day: string; revenue: number; waste: number }[] }>(`workspace/trends?days=${mine.days}`, {
    keep: true,
    on: Boolean(home.data),
  });
  const [open, setOpen] = useState<number | null>(null);
  const [refund, setRefund] = useState<number | null>(null);
  const sales = desk.data?.sales;
  const hour = new Date().getHours();
  const today = new Date(`${workingDay()}T12:00:00`).toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" });
  const greeting =
    hour < 12
      ? t("Good morning, {name}", { name: me.full_name.split(/\s+/)[0]! })
      : hour < 17
        ? t("Good afternoon, {name}", { name: me.full_name.split(/\s+/)[0]! })
        : t("Good evening, {name}", { name: me.full_name.split(/\s+/)[0]! });
  /** Where a part stands, or that it is hidden. */
  const at = (part: string): { style: CSSProperties; hidden: boolean } => {
    const top = mine.top.indexOf(part);
    return { style: { order: top < 0 ? mine.cards.indexOf(part) : top }, hidden: mine.hidden.includes(part) };
  };
  const line = (which: "revenue" | "waste") => trend.data?.days.map((one) => ({ day: one.day, value: one[which] / 100 }));
  const orders = can("take_orders", "/orders") ?? can("see_sales", "/reports");
  const history = can("take_orders", "/orders?tab=history") ?? "/reports";
  if (desk.error && !desk.data) return <Loading error={desk.error} />;
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="mb-1 flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${live ? "border-success/25 bg-success/10 text-success" : "border-warning/25 bg-warning/10 text-warning"}`}
            >
              <span className="relative flex size-2" aria-hidden>
                {live && <span className="absolute inline-flex size-full animate-ping rounded-full bg-success/60 motion-reduce:animate-none" />}
                <span className={`relative inline-flex size-2 rounded-full ${live ? "bg-success" : "bg-warning"}`} />
              </span>
              {live ? t("Live") : t("Not updating")}
            </span>
            <span className="hidden text-xs text-muted-foreground sm:inline">· {today}</span>
          </div>
          <h1 className="text-2xl font-bold sm:text-3xl">{greeting}</h1>
          <p className="mt-0.5 text-xs text-muted-foreground sm:hidden">{today}</p>
        </div>
        <Button
          size="large"
          className="self-start rounded-xl! bg-card! text-xs! sm:self-auto"
          aria-expanded={arranging}
          onClick={() => setArranging(!arranging)}
        >
          <SlidersHorizontal className="size-3.5" aria-hidden /> {t("Customize")}
        </Button>
      </header>
      {arranging && (
        <Arrange
          mine={mine}
          saving={save.isPending}
          onChange={(next) => {
            setDraft(next);
            save.mutate(next);
          }}
          onClose={() => setArranging(false)}
        />
      )}
      {save.error && <Note kind="error">{save.error.message}</Note>}
      {may(me, "take_orders") && <PendingOnline onOpen={setOpen} />}
      <Quick />
      <div className="flex flex-col gap-6">
        <div {...at("figures")}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {!sales ? (
              [1, 2, 3, 4].map((n) => <Skeleton key={n} className="h-[110px] rounded-2xl!" />)
            ) : (
              <>
                <Figure
                  size="hero"
                  tone="success"
                  className="sm:col-span-3 lg:col-span-1"
                  name={t("Today's Revenue")}
                  value={rupees(sales.revenue.today)}
                  icon={Wallet}
                  hint={t("Paid bills after refunds, without tips. Same as Reports.")}
                  to="/reports"
                />
                <Figure name={t("Today's Orders")} value={sales.orders} icon={ReceiptText} to={orders} />
                <Figure
                  name={t("Occupied Tables")}
                  value={`${sales.tables.busy} / ${sales.tables.free + sales.tables.busy + sales.tables.reserved + sales.tables.cleaning}`}
                  icon={ClipboardList}
                  to="/tables"
                />
                <Figure tone={queue(sales) > 0 && "warning"} name={t("Kitchen Queue")} value={queue(sales)} icon={Flame} to={can("work_kitchen", "/kds")} />
              </>
            )}
          </div>
        </div>
        {sales && (
          <div {...at("attention")}>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-2.5">
              <Figure
                size="small"
                tone={sales.part_paid.count > 0 && "warning"}
                name={t("Pending payments")}
                value={sales.part_paid.count ? `${sales.part_paid.count} (${rupees(sales.part_paid.due)})` : "0"}
                icon={HandCoins}
                to={orders}
              />
              {sales.low_stock !== null && (
                <Figure
                  size="small"
                  tone={sales.low_stock > 0 && "warning"}
                  name={t("Low stock items")}
                  value={sales.low_stock}
                  icon={AlertTriangle}
                  to={can("manage_stock", "/inventory?filter=low")}
                />
              )}
              {sales.customers !== null && <Figure size="small" name={t("Active customers")} value={sales.customers} icon={Users} to="/customers" />}
              {sales.team !== null && <Figure size="small" name={t("Active team")} value={sales.team} icon={UserRound} to="/team" />}
              {sales.wages !== null && (
                <Figure
                  size="small"
                  tone={sales.wages > 0 && "warning"}
                  name={t("Payroll pending")}
                  value={sales.wages}
                  icon={Wallet}
                  to={can("pay_wages", "/team?tab=payroll")}
                />
              )}
            </div>
          </div>
        )}
        <div {...at("charts")}>
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <TrendCard
              title={t("Revenue — last {days} days", { days: mine.days })}
              icon={TrendingUp}
              asked={trend}
              days={line("revenue")}
              colour="var(--success)"
              empty={t("No sales recorded in this period yet.")}
            />
            <TrendCard
              title={t("Food waste cost — last {days} days", { days: mine.days })}
              icon={Trash2}
              asked={trend}
              days={line("waste")}
              colour="var(--warning)"
              empty={t("No waste recorded in this period. Good.")}
            />
          </div>
        </div>
      </div>
      {sales && (
        <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Part {...at("tables")} title={t("Tables")} link={[t("Tables"), "/tables"]}>
            <Counts
              to="/tables"
              rows={[
                [t("Available"), sales.tables.free, "bg-success"],
                [t("Occupied"), sales.tables.busy, "bg-primary"],
                [t("Reserved"), sales.tables.reserved, "bg-warning"],
                [t("Cleaning"), sales.tables.cleaning, "bg-muted-foreground"],
              ]}
            />
          </Part>
          <Part {...at("kitchen")} title={t("Kitchen queue")} icon={ChefHat} link={may(me, "work_kitchen") && [t("Kitchen queue"), "/kds"]}>
            <Counts
              to={can("work_kitchen", "/kds")}
              rows={[
                [t("New incoming"), sales.kitchen.new, "bg-primary"],
                [t("Accepted"), sales.kitchen.accepted, "bg-warning"],
                [t("Preparing"), sales.kitchen.cooking, "bg-warning"],
                [t("Ready for pickup"), sales.kitchen.ready, "bg-success"],
              ]}
            />
          </Part>
          <Part {...at("paid")} title={t("Orders")} icon={Timer} link={[t("All orders"), history]}>
            <ul className="divide-y divide-border/60">
              {sales.recent.length === 0 && <li className="py-4 text-xs text-muted-foreground">—</li>}
              {sales.recent.map((order) => (
                <li key={order.id} className="flex items-center justify-between gap-2 py-2">
                  <button
                    type="button"
                    title={t("Open")}
                    className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg text-left hover:opacity-80"
                    onClick={() => setOpen(order.id)}
                  >
                    <span className="flex flex-col items-start">
                      <span className="font-semibold">#{order.number}</span>
                      <span className="mt-0.5 rounded-full bg-secondary px-2 py-0.5 text-[10px] font-medium uppercase">
                        {KIND_NAMES[order.kind].replace("-", " ")}
                      </span>
                    </span>
                    <span className="font-bold tabular-nums">{rupees(order.total)}</span>
                  </button>
                  {may(me, "take_payments") && (
                    <Button
                      kind="ghost"
                      size="small-icon"
                      aria-label={t("Refund #{number}", { number: order.number })}
                      onClick={() => setRefund(order.bill_id)}
                    >
                      <RotateCcw />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Part>
          <Part {...at("channels")} title={t("Order channels")} icon={ReceiptText}>
            <Channels online={sales.online} all={sales.orders} to={history} />
          </Part>
        </div>
      )}
      {open !== null && <OrderDialog orderId={open} onOpen={setOpen} onClose={() => setOpen(null)} />}
      {refund !== null && <RefundDialog billId={refund} onClose={() => setRefund(null)} />}
    </div>
  );
}

const queue = ({ kitchen }: Sales) => kitchen.new + kitchen.accepted + kitchen.cooking;

const SIZES = { hero: ["gap-4 p-5 sm:p-6", 1.75], usual: ["gap-3 p-4 sm:p-5", 1.375], small: ["gap-2 p-3.5 sm:p-4", 1.125] } as const;
function Figure({
  name,
  value,
  icon: Icon,
  hint,
  to,
  tone,
  size = "usual",
  className = "",
}: {
  name: string;
  value: string | number;
  icon: LucideIcon;
  hint?: string;
  to?: string;
  tone?: "success" | "warning" | false;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const [room, max] = SIZES[size];
  const small = size === "small";
  const round = tone === "success" ? "bg-success/15 text-success" : tone === "warning" ? "bg-warning/15 text-warning" : "bg-secondary";
  const box = `relative flex h-full flex-col justify-between overflow-hidden rounded-2xl border bg-card ring-1 ring-foreground/10 ${tone === "warning" ? "border-warning/30" : "border-border/80"} ${room} ${className}`;
  const inside = (
    <>
      {size === "hero" && <span aria-hidden className="absolute inset-x-0 top-0 h-1 bg-primary" />}
      <span className="flex items-center justify-between gap-2">
        <span className={`min-w-0 text-xs font-medium text-muted-foreground ${small ? "" : "sm:text-[13px]"}`}>{name}</span>
        <span className={`flex shrink-0 items-center justify-center rounded-full ${small ? "size-7" : "size-9"} ${round}`}>
          <Icon className={small ? "size-3.5" : "size-4 sm:size-[18px]"} aria-hidden />
        </span>
      </span>
      <Fit value={String(value)} max={max} className="font-bold tracking-tight" />
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </>
  );
  return to ? (
    <Link to={to} className={`${box} transition hover:border-primary/50 hover:shadow-xs`}>
      {inside}
    </Link>
  ) : (
    <div className={box}>{inside}</div>
  );
}

function Part({
  title,
  icon: Icon,
  link,
  children,
  ...place
}: {
  title: string;
  icon?: LucideIcon;
  link?: [string, string] | false;
  children: ReactNode;
  style: CSSProperties;
  hidden: boolean;
}) {
  if (place.hidden) return null;
  return (
    <div style={place.style}>
      <Card className="p-5! sm:p-6!">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-base font-bold">
            {Icon && <Icon className="size-[18px] text-primary" aria-hidden />} {title}
          </h2>
          {link && (
            <Link to={link[1]} className="text-xs font-semibold text-primary hover:underline">
              {link[0]}
            </Link>
          )}
        </div>
        {children}
      </Card>
    </div>
  );
}

function Counts({ rows, to }: { rows: [string, number, string][]; to?: string }) {
  const look = "-mx-2 flex items-center justify-between rounded-xl px-2.5 py-2 text-xs sm:text-sm";
  return (
    <div className="flex flex-col divide-y divide-border/60">
      {rows.map(([name, count, dot]) => {
        const inside = (
          <>
            <span className="flex items-center gap-2 font-medium text-muted-foreground">
              <span className={`size-2 rounded-full ${dot}`} aria-hidden /> {name}
            </span>
            <span className="font-bold tabular-nums">{count}</span>
          </>
        );
        return to ? (
          <Link key={name} to={to} className={`${look} transition hover:bg-secondary/70`}>
            {inside}
          </Link>
        ) : (
          <div key={name} className={look}>
            {inside}
          </div>
        );
      })}
    </div>
  );
}

function Channels({ online, all, to }: { online: number; all: number; to: string }) {
  const row = (Icon: LucideIcon, look: string, name: string, count: number, filter: string) => (
    <Link
      to={to.startsWith("/orders") ? `${to}&filter=${filter}` : to}
      className="-mx-2 flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs transition hover:bg-secondary"
    >
      <span className="flex items-center gap-2 text-muted-foreground">
        <Icon className={`size-3.5 ${look}`} aria-hidden /> {name}
      </span>
      <span className="font-bold tabular-nums">{count}</span>
    </Link>
  );
  return (
    <>
      <div className="flex flex-col gap-1.5">
        {row(Globe, "text-info", t("Online"), online, "online")}
        {row(Store, "text-primary", t("Walk-in"), all - online, "offline")}
      </div>
      <div aria-hidden className="mt-1 h-2 overflow-hidden rounded-full bg-secondary">
        <div className="h-full bg-primary transition-all" style={{ width: `${all ? (online / all) * 100 : 0}%` }} />
      </div>
    </>
  );
}

function Quick() {
  const me = useMe();
  const links = [
    { to: "/pos", name: t("New Order"), icon: Plus, needs: "take_orders" },
    { to: "/tables", name: t("Tables"), icon: LayoutGrid, needs: "watch_service take_orders manage_tables" },
    { to: "/kds", name: t("Kitchen Display"), icon: ChefHat, needs: "work_kitchen" },
    { to: "/reservations", name: t("Reservations"), icon: CalendarPlus, needs: "manage_bookings" },
    { to: "/menu", name: t("Menu"), icon: UtensilsCrossed, needs: "manage_menu take_orders take_payments see_sales" },
  ].filter((link) => may(me, link.needs) && !(link.to === "/pos" && me.role === "manager"));
  return (
    <nav aria-label={t("Quick buttons")} className="flex items-center gap-2 overflow-x-auto pb-1 [scrollbar-width:none] sm:flex-wrap">
      {links.map(({ to, name, icon: Icon }) => (
        <Link
          key={to}
          to={to}
          className={`${asButton(to === "/pos" ? "main" : "plain", "tall")} rounded-xl! text-xs! sm:h-9! ${to === "/pos" ? "" : "bg-card! px-3.5!"}`}
        >
          <Icon aria-hidden /> {name}
        </Link>
      ))}
    </nav>
  );
}

/** Orders from guests that nobody has accepted yet. */
function PendingOnline({ onOpen }: { onOpen: (id: number) => void }) {
  const { data } = useLive<{ orders: OrderRow[] }>("orders?status=open");
  const rows = data?.orders.filter((order) => order.is_online && order.progress.waiting > 0) ?? [];
  if (!rows.length) return null;
  return (
    <Card className="gap-3.5! rounded-2xl! bg-primary/5! p-4! sm:flex-row! sm:items-center sm:justify-between sm:p-5!">
      <div className="flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary font-bold text-primary-foreground">{rows.length}</span>
        <p className="font-bold">{rows.length === 1 ? t("1 online order pending") : t("{count} online orders pending", { count: rows.length })}</p>
      </div>
      <div className="flex items-center gap-2">
        <Button kind="main" size="tall" className="rounded-xl! px-4! text-xs! font-semibold! sm:h-9!" onClick={() => onOpen(rows[0]!.id)}>
          {t("Open")} #{rows[0]!.number}
        </Button>
        <Link to="/orders?tab=pending" className={`${asButton("plain", "tall")} rounded-xl! border-border/80! px-4! text-xs! font-semibold! sm:h-9!`}>
          {t("All orders")}
        </Link>
      </div>
    </Card>
  );
}

function Arrange({ mine, saving, onChange, onClose }: { mine: Mine; saving: boolean; onChange: (next: Mine) => void; onClose: () => void }) {
  const group = (title: string, which: "top" | "cards") => {
    const parts = mine[which];
    const move = (from: number, to: number) => {
      const next = [...parts];
      next.splice(to, 0, ...next.splice(from, 1));
      onChange({ ...mine, [which]: next });
    };
    return (
      <div className="flex flex-col gap-1">
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</p>
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {parts.map((part, i) => {
            const name = PARTS[part]!;
            const off = mine.hidden.includes(part);
            return (
              <li key={part} className="flex items-center justify-between gap-2 px-3 py-1.5">
                <span className={off ? "text-muted-foreground" : ""}>
                  <span className={off ? "line-through" : ""}>{name}</span>
                  {off && <span className="ml-2 text-xs">{t("(hidden)")}</span>}
                </span>
                <span className="flex items-center gap-0.5">
                  <Button kind="ghost" size="icon" disabled={i === 0} aria-label={t("Move {value} up", { value: name })} onClick={() => move(i, i - 1)}>
                    <ArrowUp />
                  </Button>
                  <Button
                    kind="ghost"
                    size="icon"
                    disabled={i === parts.length - 1}
                    aria-label={t("Move {value} down", { value: name })}
                    onClick={() => move(i, i + 1)}
                  >
                    <ArrowDown />
                  </Button>
                  <Button
                    kind="ghost"
                    size="icon"
                    aria-label={off ? t("Show {value}", { value: name }) : t("Hide {value}", { value: name })}
                    onClick={() => onChange({ ...mine, hidden: off ? mine.hidden.filter((one) => one !== part) : [...mine.hidden, part] })}
                  >
                    {off ? <EyeOff /> : <Eye />}
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    );
  };
  return (
    <section aria-label={t("Customize dashboard")}>
      <Card className="gap-4! p-5!">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2>{t("Customize your dashboard")}</h2>
          <div className="flex items-center gap-2">
            <Button size="small" onClick={() => onChange(STANDARD)}>
              <RotateCcw aria-hidden /> {t("Restore default")}
            </Button>
            <Button size="small" kind="main" onClick={onClose}>
              {t("Done")}
            </Button>
          </div>
        </div>
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {t("This only changes what you see and in what order. The numbers always come from your records.")}{" "}
          {saving ? t("Saving…") : t("Saved automatically for your account.")}
        </p>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {group(t("Main sections"), "top")}
          {group(t("Cards"), "cards")}
        </div>
        <label className="flex flex-wrap items-center gap-2">
          {t("Chart period")}
          <select className="control h-9 w-auto py-0" value={mine.days} onChange={(event) => onChange({ ...mine, days: Number(event.target.value) })}>
            {[7, 14, 30, 90].map((days) => (
              <option key={days} value={days}>
                {t("Last {d} days", { d: days })}
              </option>
            ))}
          </select>
        </label>
      </Card>
    </section>
  );
}
