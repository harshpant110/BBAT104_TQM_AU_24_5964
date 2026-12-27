import { useState } from "react";
import type { Table, Tables } from "../api";
import { useLive, useTick } from "../live";
import { ago, Card, Choice, Field, Loading, minutesAgo, rupees, Skeleton } from "../ui";
import { many, t } from "../words";
import { byName, forHowLong, nameOf, ordersOf } from "./Tables";

/** Grey: nothing happens. Green: served. Blue: the kitchen works. Orange: money is expected. Red: somebody has to look. The words always say it too. */
const STATES = {
  look: { name: t("Needs attention"), mark: "bg-[#e7000b]/15 text-[#c10007] dark:text-[#ff6467]", edge: "border-[#e7000b]/60" },
  money: { name: t("Payment pending"), mark: "bg-[#ff6900]/15 text-[#ca3500] dark:text-[#ff8904]", edge: "border-[#ff6900]/60" },
  kitchen: { name: t("With the kitchen"), mark: "bg-[#155dfc]/15 text-[#1447e6] dark:text-[#51a2ff]", edge: "border-[#155dfc]/50" },
  open: { name: t("Occupied"), mark: "bg-[#00a63e]/15 text-[#008236] dark:text-[#05df72]", edge: "border-[#00a63e]/50" },
  tapped: { name: t("Guest tapped in"), mark: "bg-muted", edge: "border-dashed border-muted-foreground/50" },
  paid: { name: t("Paid"), mark: "bg-[#00a63e]/10 text-[#008236] dark:text-[#05df72]", edge: "border-[#00a63e]/30" },
  free: { name: t("Available"), mark: "bg-muted text-muted-foreground", edge: "border-border" },
};
type State = keyof typeof STATES;
const URGENT = Object.keys(STATES) as State[];

/** What a table is doing, worked out from its orders, with the reasons in words. */
export function reading(table: Table): { state: State; why: string[] } {
  const orders = ordersOf(table);
  const some = (test: (order: (typeof orders)[number]) => unknown) => orders.some(test);
  const look = [
    ...(some((order) => order.called_at) ? [t("Guests called the waiter")] : []),
    ...(table.guests && some((order) => order.bill_asked && !order.is_billed) ? [t("Guests asked for the bill")] : []),
    ...(some((order) => order.paying === "odd") ? [t("A payment needs review: money was taken but the order could not be settled")] : []),
  ];
  if (look.length) return { state: "look", why: look };
  if (some((order) => order.paying === "now")) return { state: "money", why: [t("An online payment is in progress")] };
  if (some((order) => order.paying === "first")) return { state: "money", why: [t("An order is held until it is paid online")] };
  const cooking = orders.filter(({ progress }) => progress.waiting + progress.later + progress.kitchen + progress.ready > 0).length;
  if (cooking) return { state: "kitchen", why: [many(cooking, "{n} order with the kitchen", "{n} orders with the kitchen")] };
  if (some((order) => order.progress.served)) return { state: "open", why: [t("Served; waiting for the bill")] };
  if (table.state === "busy") return { state: "open", why: [t("Session open, nothing ordered yet")] };
  if (table.tapped) return { state: "tapped", why: [t("A guest tapped the table tag; the first order opens the table")] };
  return table.just_paid ? { state: "paid", why: [t("Paid and cleared")] } : { state: "free", why: [] };
}

const billOf = (table: Table) => ordersOf(table).reduce((sum, order) => sum + order.total, 0);
const lastOf = (table: Table) =>
  ordersOf(table)
    .map((order) => order.last_at)
    .toSorted()
    .at(-1) ?? "";
const SORTS: Record<string, (a: Table, b: Table) => number> = {
  state: (a, b) => URGENT.indexOf(reading(a).state) - URGENT.indexOf(reading(b).state),
  name: () => 0,
  last: (a, b) => lastOf(b).localeCompare(lastOf(a)),
  bill: (a, b) => billOf(b) - billOf(a),
};

/** Every table at once, for whoever runs the floor. */
export function TableBoardScreen() {
  const { data, error } = useLive<Tables>("tables");
  const [state, setState] = useState<State | "">("");
  const [look, setLook] = useState({ text: "", floor: "", sort: "state" });
  useTick(30_000);
  const tables = data?.tables ?? [];
  const count = (one: State) => tables.filter((table) => reading(table).state === one).length;
  const text = look.text.trim().toLowerCase();
  const shown = tables
    .filter(
      (table) =>
        (!state || reading(table).state === state) &&
        (!look.floor || table.section === look.floor) &&
        `${table.name} ${table.label}`.toLowerCase().includes(text),
    )
    .toSorted((a, b) => SORTS[look.sort]!(a, b) || byName(a, b));
  const figures = [
    [t("Active sessions"), tables.filter((table) => table.guests).length],
    [t("Open orders"), tables.reduce((sum, table) => sum + ordersOf(table).length, 0)],
    [t("Payment pending"), count("money")],
    [t("Needs attention"), count("look")],
  ] as const;
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-[32px] leading-normal">{t("Live tables")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("What every table is doing right now. Worked out by the server from orders, the kitchen and payments; it refreshes by itself.")}
        </p>
      </div>
      {!data ? (
        error ? (
          <Loading error={error} />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-36 rounded-xl" />
            ))}
          </div>
        )
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {figures.map(([name, value]) => (
              <Card key={name} className="gap-0 px-3!">
                <dt className="text-xs text-muted-foreground">{name}</dt>
                <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
              </Card>
            ))}
          </dl>
          <div role="group" aria-label={t("Filter by state")} className="flex flex-wrap gap-2">
            {(["", ...URGENT] as const).map((one) => (
              <button
                key={one}
                type="button"
                aria-pressed={state === one}
                onClick={() => setState(one)}
                className="h-10 rounded-full border border-border px-3 text-sm aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:font-semibold"
              >
                {one ? `${STATES[one].name} (${count(one)})` : t("All ({count})", { count: tables.length })}
              </button>
            ))}
          </div>
          <Card className="grid grid-cols-2 sm:grid-cols-3">
            <div className="col-span-2 sm:col-span-1">
              <Field
                label={t("Search")}
                name="text"
                type="search"
                placeholder={t("Table number or name")}
                value={look.text}
                onChange={(event) => setLook({ ...look, text: event.target.value })}
              />
            </div>
            <Choice
              className="control h-9! text-base not-dark:bg-transparent md:text-sm"
              label={t("Floor")}
              name="floor"
              value={look.floor}
              onChange={(event) => setLook({ ...look, floor: event.target.value })}
            >
              <option value="">{t("All floors")}</option>
              {data.floors
                .filter(({ name }) => name)
                .map(({ name }) => (
                  <option key={name}>{name}</option>
                ))}
            </Choice>
            <Choice
              className="control h-9! text-base not-dark:bg-transparent md:text-sm"
              label={t("Sort by")}
              name="sort"
              value={look.sort}
              onChange={(event) => setLook({ ...look, sort: event.target.value })}
            >
              <option value="state">{t("Needs me first")}</option>
              <option value="name">{t("Table number")}</option>
              <option value="last">{t("Latest activity")}</option>
              <option value="bill">{t("Biggest bill")}</option>
            </Choice>
          </Card>
          {shown.length ? (
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {shown.map((table) => (
                <li key={table.id}>
                  <OneTable table={table} />
                </li>
              ))}
            </ul>
          ) : (
            <Card className="py-10 text-center text-muted-foreground">
              {tables.length ? t("No table matches these filters.") : t("No tables yet. Add tables under Tables.")}
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function OneTable({ table }: { table: Table }) {
  const { state, why } = reading(table);
  const orders = ordersOf(table);
  const phones = orders.reduce((sum, order) => sum + order.phones, 0);
  const time = (at?: string) => (!at ? "–" : minutesAgo(at) < 1 ? ago(at) : forHowLong(at));
  const facts = [
    [t("Bill"), orders.length ? rupees(billOf(table)) : "–"],
    [t("Orders"), orders.length || (table.state === "busy" ? "–" : 0)],
    [t("Seated"), time(orders[0]?.opened_at)],
    [t("Last activity"), time(lastOf(table))],
    ...(phones ? [[t("Guests"), phones] as const] : []),
  ] as const;
  return (
    <Card aria-label={`${nameOf(table)}, ${STATES[state].name}`} className={`gap-2 border-2 ring-0! ${STATES[state].edge}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold">{nameOf(table)}</p>
          <p className="truncate text-xs text-muted-foreground">{t("{floor} · seats {seats}", { floor: table.section || t("Tables"), seats: table.seats })}</p>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${STATES[state].mark}`}>{STATES[state].name}</span>
      </div>
      {why.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {why[0]}
          {why.length > 1 && ` ${t("(+{n} more)", { n: why.length - 1 })}`}
        </p>
      )}
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
        {facts.map(([name, value], i) => (
          <div key={name}>
            <dt className="text-xs text-muted-foreground">{name}</dt>
            <dd className={i < 2 ? "font-semibold tabular-nums" : ""}>{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
