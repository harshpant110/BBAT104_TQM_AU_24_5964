import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  ChefHat,
  ChevronLeft,
  Clock,
  type LucideIcon,
  Minus,
  MonitorSmartphone,
  Pencil,
  Plus,
  ShoppingBag,
  ShoppingCart,
  Trash2,
  UserRound,
  Users,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { Fragment, type ReactNode, useDeferredValue, useState } from "react";
import { useSearchParams } from "react-router";
import { type ApiError, call, type Dish, type Menu, type Named, newKey, type Order, type Table, type TableOrder, type Tables } from "../api";
import { putBeside, useCustomerScreen } from "../beside";
import { Catalogue, DishTile, NothingFound, Paused, pausedText, SearchMenu } from "../catalogue";
import type { Customer } from "../customers";
import { type Chosen, choicesOf, hasChoices, PickDish, priceOf, put } from "../dishes";
import { useAct, useLive, useTick } from "../live";
import { useScanner } from "../scanner";
import { useMe, useSession } from "../session";
import { Button, Form, Loading, minutesAgo, minutesShort, Note, Problem, post, rupees, Segments, Skeleton, Switch } from "../ui";
import { t } from "../words";
import { Checkout, PayOnline } from "./Checkout";
import { EditBill, orderLines } from "./OrderDialog";

type Kind = "takeaway" | "dine_in";
export type Item = Chosen & { id: string; dish_id: number };
/** What is picked and not sent yet, for one table, one bill or the next takeaway. `unsure`: the connection broke while sending. */
type Draft = { key: string; items: Item[]; name: string; phone: string; guests: string; due_at: string; customer: Customer | null; unsure: boolean };
export const fresh = (): Draft => ({ key: newKey(), items: [], name: "", phone: "", guests: "", due_at: "", customer: null, unsure: false });
const KEPT = "pos-drafts"; // a reload loses nothing; closing the window does

export function useDrafts() {
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(KEPT) ?? "{}");
    } catch {
      return {};
    }
  });
  const save = (name: string, draft: Draft | null) =>
    setDrafts((all) => {
      const { [name]: _, ...rest } = all;
      const next = draft ? { ...rest, [name]: draft } : rest;
      sessionStorage.setItem(KEPT, JSON.stringify(next));
      return next;
    });
  return [drafts, save] as const;
}

const ordersAt = (table?: Table) => (table?.order ? [table.order, ...table.more_orders] : []);
export const box = "rounded-2xl border border-border bg-card";

/** Where orders are taken: first the kind, then the table, then the menu beside the bill. `dineIn` is the page for the dining room, which starts with the tables. */
export function PosScreen({ dineIn = false }: { dineIn?: boolean }) {
  const [asked, setAsked] = useSearchParams();
  const wantsTable = Number(asked.get("table")) || null,
    wantsOrder = Number(asked.get("order")) || null;
  const [kind, setKind] = useState<Kind | "">(dineIn || wantsTable ? "dine_in" : "");
  const [tableId, setTableId] = useState(wantsTable);
  const [adding, setAdding] = useState(wantsOrder); // to this bill, which may be a takeaway
  const [bill, setBill] = useState<{ id: number; sent: boolean } | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [note, setNote] = useState("");
  const [drafts, keep] = useDrafts();
  const { data: menu, error } = useLive<Menu>("menu");
  const { data: tables, error: tablesError } = useLive<Tables>("tables");
  const { data: goesOn } = useLive<Order>(`orders/${adding}`, { on: adding !== null });
  const table = tables?.tables.find((one) => one.id === (adding ? goesOn?.table_id : tableId));
  const open = ordersAt(table).filter((order) => !order.is_billed);
  const target = adding ?? (kind === "dine_in" ? (open[0]?.id ?? null) : null);
  const { data: order } = useLive<Order>(`orders/${target}`, { on: target !== null });
  const name = target ? `order-${target}` : kind === "dine_in" ? `table-${tableId}` : "takeaway";
  const draft = drafts[name] ?? fresh();
  const dishes = new Map(menu?.categories.flatMap((one) => one.dishes.map((dish) => [dish.id, dish] as const)));
  const change = (values: Partial<Draft>) => keep(name, { ...draft, ...values });

  const start = (next: Kind | "", at: number | null = null) => {
    setKind(next);
    setTableId(at);
    setAdding(null);
    setBill(null);
    setCartOpen(false);
    if (asked.size) setAsked({}, { replace: true });
  };
  const send = useAct(
    async () => {
      const items = draft.items.map(({ id: _, ...item }) => item);
      const due_at = draft.due_at || null;
      if (target) return post<Order>(`orders/${target}/send`, { key: draft.key, items, due_at });
      const phone = draft.phone.trim();
      const { order } = await post<{ order: Order }>("quick-orders", {
        key: draft.key,
        kind,
        table_id: kind === "dine_in" ? tableId : null,
        guests: Number(draft.guests) || null,
        guest_name: draft.name.trim(),
        guest_phone: phone,
        customer_id: draft.customer?.id ?? null,
        items,
        due_at,
      });
      return order;
    },
    (sent) => {
      keep(name, null);
      setBill({ id: sent.id, sent: true });
      setAdding(null);
      setTableId(sent.table_id);
      setKind(sent.kind);
      setNote(menu?.no_kitchen ? t("Bill #{number} saved", { number: sent.number }) : t("Order #{number} sent to kitchen", { number: sent.number }));
    },
  );
  const showsKinds = !kind && !adding && !bill;
  const showsTables = kind === "dine_in" && !tableId && !adding && !bill;
  const count = draft.items.reduce((sum, item) => sum + item.quantity, 0);
  const total = draft.items.reduce((sum, item) => sum + priceOf(dishes.get(item.dish_id), item), 0);
  const tableName = table ? t("Table {name}", { name: table.name }) : "";

  if (error && !menu) return <Loading error={error} />;
  return (
    <div className="flex h-full min-h-0 flex-col gap-4 low:h-auto">
      {note && (
        <Note kind="success" onHide={() => setNote("")}>
          {note}
        </Note>
      )}
      {dineIn ? (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <h1 className="text-xl font-semibold tracking-tight">{t("Dine-in Ordering")}</h1>
          <KindTabs value={kind || "dine_in"} disabled={Boolean(bill ?? adding)} onChange={(next) => start(next)} order={["dine_in", "takeaway"]} />
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {!showsKinds && <h1 className="sr-only">{t("Point of Sale")}</h1>}
          <div className="min-w-0 flex-1">
            <KitchenNow />
          </div>
          <CustomerDisplay />
        </div>
      )}

      {showsKinds ? (
        <ChooseKind onChoose={start} />
      ) : showsTables ? (
        <div className={`${box} flex min-h-0 flex-1 flex-col gap-4 overflow-hidden p-5`}>
          {dineIn ? (
            <h2 className="text-base font-medium">{t("Select a table")}</h2>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
              <div className="flex items-center gap-3">
                <Button size="small" onClick={() => start("")}>
                  <ChevronLeft aria-hidden /> {t("Change order type")}
                </Button>
                <span className="text-sm font-medium">{t("Step 2 of 3 · Select a table")}</span>
              </div>
              <Button kind="ghost" size="small" onClick={() => start("takeaway")}>
                <ShoppingBag aria-hidden /> {t("Takeaway")}
              </Button>
            </div>
          )}
          <TablePicker tables={tables?.tables} error={tablesError} onPick={(one) => start("dine_in", one.id)} />
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-6 overflow-hidden lg:grid-cols-[minmax(0,1fr)_22.5rem]">
          <div className="flex min-h-0 min-w-0 flex-col gap-3">
            {dineIn && table && (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-primary/40 bg-primary/5 px-4 py-2.5">
                <div className="flex min-w-0 items-center gap-3">
                  <UtensilsCrossed className="size-6 shrink-0 text-primary" aria-hidden />
                  <div className="min-w-0">
                    <p className="truncate text-lg leading-tight font-semibold">{tableName}</p>
                    <p className="text-xs text-muted-foreground">
                      {STATES[table.state][0]} · {t("{n} seats", { n: table.seats })}
                    </p>
                  </div>
                </div>
                {!bill && !adding && (
                  <Button size="tall" onClick={() => start("dine_in")}>
                    {t("Change table")}
                  </Button>
                )}
              </div>
            )}
            <div className={`${box} flex min-h-0 flex-1 flex-col overflow-hidden p-3 sm:p-5`}>
              <DishGrid
                menu={menu}
                seats={kind === "dine_in" || Boolean(order?.table_id)}
                disabled={draft.unsure}
                onPick={(dish, chosen) => (setBill(null), change({ items: put(draft.items, dish, chosen, 99) }))}
              />
            </div>
          </div>
          <div
            className={`${box} flex min-h-0 flex-col overflow-hidden p-4 lg:px-5 ${cartOpen ? "max-lg:fixed max-lg:inset-0 max-lg:z-40 max-lg:rounded-none max-lg:border-0 max-lg:pt-[max(1rem,env(safe-area-inset-top))] max-lg:pb-[max(1rem,env(safe-area-inset-bottom))]" : "max-lg:hidden"}`}
          >
            <button
              type="button"
              onClick={() => setCartOpen(false)}
              className="mb-3 -ml-1 flex items-center gap-1 self-start text-sm font-medium text-muted-foreground lg:hidden"
            >
              <ChevronLeft className="size-4" aria-hidden /> {t("Back to menu")}
            </button>
            {bill ? (
              <>
                <ActiveBill
                  bill={bill}
                  table={tableName}
                  isNew={dineIn}
                  onTable={tableId ? () => (setBill(null), setCartOpen(false)) : undefined}
                  onMenu={() => start(dineIn ? "dine_in" : "")}
                />
                <div className="flex min-h-0 flex-1 flex-col">
                  {dineIn ? (
                    <PayAtTable orderId={bill.id} onDone={() => start("dine_in")} />
                  ) : (
                    <Checkout orderId={bill.id} onDone={() => start("")} onAdd={() => (setAdding(bill.id), setBill(null))} />
                  )}
                </div>
              </>
            ) : (
              <Cart
                draft={draft}
                change={change}
                dishes={dishes}
                courses={menu?.courses ?? []}
                total={total}
                noKitchen={Boolean(menu?.no_kitchen)}
                sending={send.isPending}
                error={send.error}
                onSend={() => send.mutate(undefined, { onError: (problem) => change({ unsure: ["offline", "server"].includes(problem.code) }) })}
                order={order && target ? order : null}
                bills={open}
                onBill={(id) => setAdding(id)}
                onView={target ? () => setBill({ id: target, sent: false }) : undefined}
                top={
                  <>
                    {!dineIn && !adding && !target && !wantsTable && (
                      <button
                        type="button"
                        onClick={() => start("")}
                        className="flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <ChevronLeft className="size-3.5" aria-hidden /> {t("Change order type")}
                      </button>
                    )}
                    {!dineIn && !adding && (
                      <KindTabs wide value={kind || "takeaway"} onChange={(next) => next !== kind && start(next)} order={["takeaway", "dine_in"]} />
                    )}
                  </>
                }
                isTable={kind === "dine_in" || Boolean(order?.table_id)}
                tables={
                  (kind === "dine_in" || order?.table_id) && (
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="pos-table" className="text-xs font-medium text-muted-foreground">
                          {t("Table")}
                        </label>
                        {!dineIn && !adding && (
                          <button type="button" onClick={() => start("dine_in")} className="text-xs font-medium text-primary hover:underline">
                            {t("Change table")}
                          </button>
                        )}
                      </div>
                      <select
                        id="pos-table"
                        className="control"
                        value={table?.id ?? ""}
                        disabled={Boolean(adding)}
                        onChange={(event) => start("dine_in", Number(event.target.value) || null)}
                      >
                        <option value="" disabled>
                          {t("Select table")}
                        </option>
                        {tables?.tables.map((one) => (
                          <option key={one.id} value={one.id} disabled={!mayPick(one)}>
                            {one.state === "busy" ? t("Table {name} (occupied)", { name: one.name }) : t("Table {name}", { name: one.name })}
                          </option>
                        ))}
                      </select>
                      {table?.state === "busy" && !table.order && <p className="text-xs text-warning">{t("Somebody else serves this table.")}</p>}
                    </div>
                  )
                }
              />
            )}
          </div>
        </div>
      )}
      {!showsKinds && !showsTables && !cartOpen && (count > 0 || bill || order) && (
        <button
          type="button"
          onClick={() => setCartOpen(true)}
          className="fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 flex h-14 items-center justify-between rounded-2xl bg-primary px-4 text-primary-foreground shadow-lg active:scale-[0.98] lg:hidden"
        >
          <span className="flex items-center gap-2 text-sm font-semibold">
            <ShoppingCart className="size-5" aria-hidden />
            {bill
              ? t("Order #{number}, pay", { number: order?.number ?? "" })
              : count
                ? count === 1
                  ? t("View cart · 1 item")
                  : t("View cart · {count} items", { count })
                : t("Open bill #{number}, view", { number: order?.number ?? "" })}
          </span>
          {!bill && count > 0 && <span className="text-sm font-semibold tabular-nums">{rupees(total)}</span>}
        </button>
      )}
    </div>
  );
}

const KINDS: Record<Kind, [name: string, icon: LucideIcon]> = { takeaway: [t("Takeaway"), ShoppingBag], dine_in: [t("Dine-in"), UtensilsCrossed] };

function KindTabs({
  value,
  order,
  wide,
  disabled,
  onChange,
}: {
  value: Kind;
  order: Kind[];
  wide?: boolean;
  disabled?: boolean;
  onChange: (kind: Kind) => void;
}) {
  return (
    <div
      role="group"
      aria-label={t("Order type")}
      className={`flex h-8 items-center rounded-lg bg-muted p-[3px] pointer-coarse:h-11 ${wide ? "w-full" : "w-fit"}`}
    >
      {order.map((one) => {
        const [name, Icon] = KINDS[one];
        return (
          <button
            key={one}
            type="button"
            aria-pressed={one === value}
            disabled={disabled}
            onClick={() => onChange(one)}
            className={`inline-flex h-full min-h-0! items-center justify-center gap-3 rounded-md border border-transparent px-1.5 text-sm font-medium text-foreground/60 hover:text-foreground disabled:opacity-50 aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm dark:aria-pressed:border-input dark:aria-pressed:bg-input/30 ${wide ? "min-w-0 flex-1" : ""}`}
          >
            <Icon className="size-4 shrink-0" aria-hidden /> <span className="truncate">{name}</span>
          </button>
        );
      })}
    </div>
  );
}

function KitchenNow() {
  const { data } = useLive<Record<"new" | "accepted" | "cooking" | "ready", number>>("kitchen/now");
  const steps = [
    [t("New"), data?.new, "bg-primary"],
    [t("Accepted"), data?.accepted, "bg-warning"],
    [t("Preparing"), data?.cooking, "bg-warning"],
    [t("Ready to serve"), data?.ready, "bg-success"],
  ] as const;
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border bg-secondary/30 px-3 py-2 text-xs">
      <span className="flex shrink-0 items-center gap-1.5 font-medium text-muted-foreground">
        <ChefHat className="size-3.5" aria-hidden /> {t("Kitchen")}
      </span>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {steps.map(([name, n, colour]) =>
          n ? (
            <span key={name} className="flex items-center gap-1.5">
              <span className={`size-1.5 rounded-full ${colour}`} />
              <span className="text-muted-foreground">{name}</span>
              <span className="font-semibold tabular-nums">{n}</span>
            </span>
          ) : null,
        )}
        {data && !(data.new + data.accepted + data.cooking + data.ready) && <span className="text-muted-foreground">{t("All clear")}</span>}
      </div>
    </div>
  );
}

/** Opens what the guest sees in a window of its own, for a second monitor. */
function CustomerDisplay() {
  const [problem, setProblem] = useState("");
  const show = () => {
    const other = window.open("", "customer-display"); // at once, or the browser takes it for an advert
    call<{ id: number; link: string }>("POST", "customer-screens/here").then(
      (screen) => {
        putBeside("customer-screen", String(screen.id));
        if (other) other.location.href = `${screen.link}?here`;
      },
      (error: Error) => (other?.close(), setProblem(error.message)),
    );
  };
  return (
    <>
      <button
        type="button"
        onClick={show}
        title={t("Opens the customer-facing screen in a new window. Drag it to the second monitor.")}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
      >
        <MonitorSmartphone className="size-3.5" aria-hidden /> <span className="max-sm:sr-only">{t("Customer display")}</span>
      </button>
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </>
  );
}

function ChooseKind({ onChoose }: { onChoose: (kind: Kind) => void }) {
  const steps = [t("1. Order type"), t("2. Table (dine-in)"), t("3. Menu & bill")];
  const about = { takeaway: t("Skip table selection and go straight to the menu"), dine_in: t("Pick an available table from the floor plan") };
  return (
    <div className={`${box} flex flex-1 flex-col items-center justify-center-safe gap-6 overflow-y-auto p-6 sm:p-10`}>
      <div className="flex max-w-xl flex-col items-center gap-2 text-center">
        <ol className="flex flex-wrap items-center justify-center gap-2 text-xs font-medium text-muted-foreground">
          {steps.map((step, i) => (
            <Fragment key={step}>
              {i > 0 && <li aria-hidden>→</li>}
              <li className={`rounded-full px-2.5 py-1 ${i ? "bg-muted" : "bg-primary/10 text-primary"}`}>{step}</li>
            </Fragment>
          ))}
        </ol>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">{t("Choose order type")}</h1>
        <p className="text-sm text-muted-foreground">{t("Select Takeaway to jump straight to the menu, or Dine-in to pick a table first.")}</p>
      </div>
      <div className="grid w-full max-w-xl grid-cols-1 gap-4 sm:grid-cols-2">
        {(["takeaway", "dine_in"] as const).map((kind) => {
          const [name, Icon] = KINDS[kind];
          return (
            <button
              key={kind}
              type="button"
              onClick={() => onChoose(kind)}
              className="group flex flex-col items-center gap-3 rounded-2xl border-2 border-border bg-card p-6 text-center max-sm:flex-row max-sm:p-4 max-sm:text-start shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary hover:bg-primary/5 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                <Icon className="size-7" aria-hidden />
              </span>
              <span className="flex flex-col gap-1">
                <span className="text-lg font-semibold">{name}</span>
                <span className="text-xs text-muted-foreground">{about[kind]}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the tables

/** What a table is doing: its name, its colours, and what a tap does. */
export const STATES: Record<Table["state"], [name: string, look: string, hint: string]> = {
  free: [t("Available"), "border-success/40 bg-success/10 text-success", t("Available")],
  busy: [t("Occupied"), "border-primary/40 bg-primary/10 text-primary", t("Occupied. Tap to add items or bill")],
  booked: [t("Reserved"), "border-warning/40 bg-warning/10 text-warning", t("Reserved")],
  reserved: [t("Reserved"), "border-warning/40 bg-warning/10 text-warning", t("Reserved")],
  cleaning: [t("Cleaning"), "border-border bg-muted text-muted-foreground opacity-60", t("Being cleaned")],
  blocked: [t("Out of service"), "border-border bg-muted text-muted-foreground opacity-60", t("Out of service")],
};
const mayPick = (table: Table) => !["cleaning", "blocked"].includes(table.state);

/** A table from above with its chairs. */
export function TableIcon({ seats, long, className = "" }: { seats: number; long?: boolean; className?: string }) {
  const n = Math.min(Math.max(seats, 1), 12),
    w = long ? 28 : 21,
    h = long ? 17 : 21,
    x = 20 - w / 2,
    y = 20 - h / 2;
  // Two chairs face each other above and below, the next two sit at the sides, and so on.
  const sides = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) sides[long && i % 6 > 3 ? i % 2 : n === 2 ? i : i % 4]! += 1;
  const chairs = sides.flatMap((many, side) =>
    Array.from({ length: many }, (_, i) => {
      const along = (i + 1) / (many + 1);
      return side < 2
        ? { x: x + w * along - 2.5, y: side ? y + h + 2.5 : y - 4.5, width: 5, height: 2 }
        : { x: side === 2 ? x - 4.5 : x + w + 2.5, y: y + h * along - 2.5, width: 2, height: 5 };
    }),
  );
  return (
    <svg viewBox="0 0 40 40" className={className} aria-hidden>
      {chairs.map((chair, i) => (
        <rect key={i} {...chair} rx="1" fill="currentColor" opacity="0.7" />
      ))}
      <rect x={x} y={y} width={w} height={h} rx="4" fill="currentColor" fillOpacity="0.12" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

const since = (at: string) => minutesShort(minutesAgo(at));

function TablePicker({ tables, error, onPick }: { tables?: Table[]; error: ApiError | null; onPick: (table: Table) => void }) {
  useTick(30_000);
  const [room, setRoom] = useState("");
  if (error && !tables) return <Loading error={error} />;
  if (!tables)
    return (
      <div aria-busy className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-5">
        {Array.from({ length: 10 }, (_, i) => (
          <Skeleton key={i} className="h-28 rounded-2xl!" />
        ))}
      </div>
    );
  if (!tables.length)
    return <p className="py-10 text-center text-sm text-muted-foreground">{t("No tables are set up yet. A manager can add them under Tables.")}</p>;
  const rooms = [...new Set(tables.map((table) => table.section))];
  const here = rooms.includes(room) ? room : rooms[0]!;
  const legend = [
    ["bg-success", t("Available")],
    ["bg-primary", t("Occupied")],
    ["bg-warning", t("Reserved")],
    ["bg-muted-foreground", t("Cleaning / out of service")],
  ];
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {rooms.length > 1 && (
        <Segments label={t("Floor")} value={here} onChange={setRoom} options={rooms.map((one) => ({ value: one, name: one || t("Other tables") }))} />
      )}
      <div className="grid min-h-0 flex-1 auto-rows-min grid-cols-3 items-start gap-3 overflow-y-auto pb-2 sm:grid-cols-4 lg:grid-cols-5 lg:gap-4 xl:grid-cols-6 2xl:grid-cols-7">
        {tables
          .filter((table) => table.section === here)
          .map((table) => {
            const [name, look, hint] = STATES[table.state];
            return (
              <button
                key={table.id}
                type="button"
                title={hint}
                disabled={!mayPick(table)}
                onClick={() => onPick(table)}
                className={`flex h-28 flex-col items-center justify-center gap-1 rounded-2xl border-2 p-3 text-xs font-medium shadow-sm transition-transform enabled:hover:scale-[1.03] enabled:hover:shadow-md disabled:cursor-not-allowed lg:h-36 lg:gap-1.5 ${look}`}
              >
                <TableIcon seats={table.seats} className="size-6 lg:size-8" />
                <span className="text-sm font-semibold lg:text-lg">{/^\d+$/.test(table.name) ? `T${table.name}` : table.name}</span>
                <span className="flex items-center gap-1 text-[11px] opacity-80">
                  <Users className="size-3" aria-hidden /> {table.seats}
                </span>
                <span className="hidden rounded-full bg-background/60 px-2 py-0.5 text-[10px] font-semibold tracking-wide uppercase lg:inline">{name}</span>
                {["busy", "booked", "reserved"].includes(table.state) && table.since && (
                  <span className="flex items-center gap-1 text-[10px] opacity-70">
                    <Clock className="size-3" aria-hidden /> {since(table.since)}
                  </span>
                )}
              </button>
            );
          })}
      </div>
      <div className="flex flex-wrap gap-4 text-xs text-muted-foreground lg:border-t lg:border-border lg:pt-3">
        {legend.map(([colour, name]) => (
          <span key={name} className="flex items-center gap-1.5">
            <span className={`size-2.5 rounded-full ${colour}`} /> {name}
          </span>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the menu

/** The dishes to tap. A scanned barcode adds its dish as well. */
export function DishGrid({ menu, seats, disabled, onPick }: { menu?: Menu; seats: boolean; disabled?: boolean; onPick: (dish: Dish, chosen: Chosen) => void }) {
  const [text, setText] = useState("");
  const [choosing, setChoosing] = useState<Dish | null>(null);
  const sees = Boolean(useSession().data?.me?.permissions.includes("manage_stock")); // without a connection nobody may be signed in
  const [withCost, setWithCost] = useState(localStorage.getItem("pos-cost") === "1");
  const { data: costs } = useQuery({
    queryKey: ["costs"],
    queryFn: () => call<{ dishes: { id: number; cost?: string | null }[] }>("GET", "stock/recipes", undefined, true),
    enabled: sees && withCost,
    staleTime: 300_000,
  });
  const costOf = new Map(costs?.dishes.map((dish) => [dish.id, dish.cost]));
  const all = menu?.categories.flatMap((one) => one.dishes) ?? [];
  const pick = (dish: Dish) => !disabled && dish.is_available && (hasChoices(dish) ? setChoosing(dish) : onPick(dish, { quantity: 1, options: [], note: "" }));
  const byCode = (typed: string) => {
    const code = typed.trim().toLowerCase();
    const found = all.find((dish) => code && [dish.barcode, dish.code].some((one) => one?.toLowerCase() === code));
    if (found) pick(found);
    return Boolean(found);
  };
  useScanner((code) => !choosing && byCode(code));
  const looked = text.trim().toLowerCase();
  const found = (menu?.categories ?? [])
    .map((one) => ({ ...one, dishes: one.dishes.filter((dish) => `${dish.name} ${dish.code} ${dish.barcode}`.toLowerCase().includes(looked)) }))
    .filter((one) => one.dishes.length);
  const enter = () => {
    if (byCode(text) || (found.length === 1 && found[0]!.dishes.length === 1 && (pick(found[0]!.dishes[0]!), true))) setText("");
  };
  return (
    <>
      <Catalogue
        inside
        categories={found}
        bar="bg-card"
        grid="grid-cols-2 @min-[504px]:grid-cols-[repeat(auto-fill,minmax(10rem,1fr))]"
        top={
          <div className="flex flex-col gap-2 p-1 pb-0 sm:flex-row">
            <SearchMenu className="sm:flex-1" label={t("Search menu")} more="…" value={text} onChange={setText} onEnter={enter} />
            {sees && (
              <span className="flex h-11 shrink-0 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm">
                <Switch
                  on={withCost}
                  label={t("Show production cost")}
                  onChange={(on) => (setWithCost(on), localStorage.setItem("pos-cost", on ? "1" : "0"))}
                />
                {t("Show production cost")}
              </span>
            )}
          </div>
        }
        empty={
          !menu ? (
            <div aria-busy className="grid grid-cols-2 gap-3 pt-4 sm:grid-cols-4">
              {Array.from({ length: 8 }, (_, i) => (
                <Skeleton key={i} className="h-60 rounded-2xl!" />
              ))}
            </div>
          ) : looked ? (
            <NothingFound onClear={() => setText("")}>{t('No items match "{text}"', { text })}</NothingFound>
          ) : (
            <NothingFound>{t("No items yet")}</NothingFound>
          )
        }
        card={(dish) => (
          <DishTile
            dish={dish}
            price={dish.per_kilo ? t("{price}/kg", { price: rupees(dish.price) }) : rupees(dish.price)}
            note={dish.half_price === null ? undefined : t("Half {price}", { price: rupees(dish.half_price) })}
            onPick={() => pick(dish)}
          >
            {withCost && sees && (
              <span className="block h-8 w-full overflow-hidden border-t border-border/70 pt-1 text-[11px] leading-snug text-muted-foreground">
                {costOf.get(dish.id) != null && (
                  <>
                    {t("Production cost")} <b className="text-foreground tabular-nums">{rupees(Number(costOf.get(dish.id)))}</b>
                  </>
                )}
              </span>
            )}
          </DishTile>
        )}
      />
      {choosing && (
        <PickDish dish={choosing} staff={{ seats }} onClose={() => setChoosing(null)} onAdd={(chosen) => (onPick(choosing, chosen), setChoosing(null))} />
      )}
    </>
  );
}

// ---------------------------------------------------------------- what is picked

type Sums = { items_total: number; discount: number; gst_inside: number; gst: number; service_charge: number; rounding: number; total: number };

function Cart({
  draft,
  change,
  dishes,
  courses,
  total,
  noKitchen,
  sending,
  error,
  onSend,
  order,
  bills,
  onBill,
  onView,
  top,
  tables,
  isTable,
}: {
  draft: Draft;
  change: (values: Partial<Draft>) => void;
  dishes: Map<number, Dish>;
  courses: Named[];
  total: number;
  noKitchen: boolean;
  sending: boolean;
  error: ApiError | null;
  onSend: () => void;
  /** The bill that the dishes go on. */
  order: Order | null;
  bills: TableOrder[];
  onBill: (id: number) => void;
  onView?: () => void;
  top: ReactNode;
  tables: ReactNode;
  isTable: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const me = useMe();
  const { items } = draft;
  const wanted = useDeferredValue(JSON.stringify(items.map(({ id: _, ...item }) => item)));
  const { data: sums } = useQuery<Sums, ApiError>({
    queryKey: ["cart-sums", wanted],
    queryFn: () => post<Sums>("quick-orders/sum", { items: JSON.parse(wanted) }),
    enabled: wanted !== "[]",
    placeholderData: keepPreviousData,
    retry: false,
  });
  const paused = items.some((item) => !dishes.get(item.dish_id)?.is_available);
  useCustomerScreen(items.length ? { items: JSON.parse(wanted) } : null);
  const digits = draft.phone.replace(/\D/g, "");
  const phoneOk = !draft.phone.trim() || digits.length >= 6;
  const set = (id: string, values: Partial<Item> | null) =>
    change({ items: items.flatMap((item) => (item.id !== id ? [item] : values ? [{ ...item, ...values }] : [])) });
  const field = (id: string, label: string, props: Record<string, unknown>) => (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <input id={id} className="control" autoComplete="off" {...props} />
    </div>
  );
  const phone = (label: string) =>
    field("pos-phone", label, {
      type: "tel",
      inputMode: "tel",
      placeholder: t("Phone"),
      value: draft.phone,
      onChange: (event: { target: { value: string } }) => change({ phone: event.target.value, customer: null }),
    });
  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex shrink-0 flex-col gap-2 empty:hidden">{top}</div>
      <fieldset disabled={draft.unsure || sending} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div className="flex flex-col gap-4">
          <div className="flex shrink-0 flex-col gap-2 empty:hidden">
            {tables}
            {!order &&
              isTable &&
              field("pos-guests", t("Guests (optional)"), {
                inputMode: "numeric",
                maxLength: 3,
                value: draft.guests,
                onChange: (event: { target: { value: string } }) => change({ guests: event.target.value.replace(/\D/g, "") }),
              })}
            {!order && phone(isTable ? t("Phone (optional)") : t("Phone"))}
            {!order && me.permissions.includes("see_customers") && <WhoCalls draft={draft} change={change} />}
            {!order &&
              !isTable &&
              field("pos-name", t("Customer name"), {
                placeholder: t("Customer name"),
                maxLength: 120,
                value: draft.name,
                onChange: (event: { target: { value: string } }) => change({ name: event.target.value }),
              })}
            {!phoneOk && <p className="text-xs text-muted-foreground">{t("Add a valid phone number, or leave it blank.")}</p>}
          </div>
          {!isTable && <Later value={draft.due_at} onChange={(due_at) => change({ due_at })} />}
          {bills.length > 1 && (
            <div role="group" aria-label={t("Open bills on this table")} className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>{t("{count} open bills here. Add to:", { count: bills.length })}</span>
              {bills.map((one) => (
                <Button key={one.id} kind={one.id === order?.id ? "main" : "plain"} className="h-7! px-2! text-xs!" onClick={() => onBill(one.id)}>
                  #{one.number}
                </Button>
              ))}
            </div>
          )}
          {order && (
            <OnThisBill
              order={order}
              more={items.length > 0}
              onBack={onView}
              onEdit={order.can_change && !order.is_billed ? () => setEditing(true) : undefined}
            />
          )}
          {items.length === 0 ? (
            <div className="flex min-h-40 flex-col items-center justify-center gap-2 text-center text-muted-foreground">
              <ShoppingCart className="size-8 opacity-40" aria-hidden />
              <p className="text-sm">{t("Cart is empty")}</p>
              <p className="text-xs">{t("Tap a menu item or scan a barcode to add it")}</p>
            </div>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {items.map((item) => (
                <CartLine key={item.id} item={item} dish={dishes.get(item.dish_id)} courses={courses} onChange={(values) => set(item.id, values)} />
              ))}
            </ul>
          )}
        </div>
      </fieldset>
      <div className="flex shrink-0 flex-col gap-3 border-t border-border pt-4">
        {items.length > 0 && <CartSums total={total} sums={sums} />}
        {paused && (
          <p role="status" className="text-sm text-warning">
            {t("Remove paused items to send this order.")}
          </p>
        )}
        {draft.unsure ? (
          <Note kind="error">{t("The connection broke while sending. Send again: the kitchen never gets it twice.")}</Note>
        ) : (
          <Problem error={error} />
        )}
        <Button kind="main" size="tall" className="w-full" disabled={!items.length || paused || !phoneOk || sending} onClick={onSend}>
          {sending
            ? noKitchen
              ? t("Saving bill…")
              : t("Sending to kitchen…")
            : order
              ? noKitchen
                ? t("Add to order & save bill")
                : t("Add to order & send to kitchen")
              : noKitchen
                ? t("Save bill")
                : t("Send to kitchen")}
        </Button>
        {onView && order && (
          <Button size="tall" className="w-full" onClick={onView}>
            {me.permissions.includes("take_payments")
              ? t("View bill #{number} & take payment", { number: order.number })
              : t("View bill #{number}", { number: order.number })}
          </Button>
        )}
      </div>
      {editing && order && <EditBill orderId={order.id} onAdd={() => setEditing(false)} onClose={() => setEditing(false)} />}
    </div>
  );
}

/** What the picked dishes come to. With GST on top the server says how much; otherwise it is in the prices. */
function CartSums({ total, sums }: { total: number; sums?: Sums }) {
  const row = (label: string, amount: number, look = "") => (
    <div className={`flex items-center justify-between ${look}`}>
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{rupees(amount)}</span>
    </div>
  );
  if (!sums?.gst || sums.gst_inside) return row(t("Subtotal (incl. tax)"), total, "text-sm [&>:last-child]:font-semibold");
  const cgst = Math.round(sums.gst / 2);
  return (
    <div className="flex flex-col gap-1 text-sm">
      {row(t("Subtotal"), sums.items_total)}
      {sums.discount > 0 && row(t("Discount"), -sums.discount)}
      {row(t("CGST"), cgst, "text-xs")}
      {row(t("SGST"), sums.gst - cgst, "text-xs")}
      {sums.service_charge > 0 && row(t("Service charge"), sums.service_charge, "text-xs")}
      <div className="flex items-center justify-between border-t border-border/60 pt-1">
        <span className="font-medium">{t("Estimated total")}</span>
        <span className="font-semibold tabular-nums">{rupees(sums.total)}</span>
      </div>
    </div>
  );
}

const inputValue = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/** The kitchen gets it at this time, not now. */
function Later({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [open, setOpen] = useState(Boolean(value));
  const at = value && inputValue(new Date(value));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <Clock className="size-4 text-muted-foreground" aria-hidden /> {t("Schedule for later")}
        </span>
        <Switch
          on={open}
          label={t("Schedule for later")}
          onChange={(on) => (setOpen(on), onChange(on ? new Date(Date.now() + 3_600_000).toISOString() : ""))}
        />
      </div>
      {open && (
        <div className="flex items-center gap-2">
          <input
            type="datetime-local"
            className="control flex-1"
            aria-label={t("Schedule for later")}
            min={inputValue(new Date())}
            value={at}
            onChange={(event) => onChange(event.target.value ? new Date(event.target.value).toISOString() : "")}
          />
          {value && (
            <Button size="icon" kind="ghost" aria-label={t("Clear scheduled time")} onClick={() => (onChange(""), setOpen(false))}>
              <X />
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** Known guests with the typed number. One who fits is taken at once, and can be sent away again. */
function WhoCalls({ draft, change }: { draft: Draft; change: (values: Partial<Draft>) => void }) {
  const digits = draft.phone.replace(/\D/g, "");
  const { data } = useLive<{ customers: Customer[] }>(`customers/find?text=${encodeURIComponent(digits)}`, {
    on: digits.length >= 6 && !draft.customer,
    keep: true,
  });
  const take = (one: Customer) => change({ customer: one, phone: one.phone || draft.phone, name: one.name });
  const { customer } = draft;
  if (customer)
    return (
      <div role="group" className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
        <span className="flex flex-wrap items-center gap-2 text-sm">
          <UserRound className="size-4 text-muted-foreground" aria-hidden />
          <span className="font-medium">{customer.name || customer.phone}</span>
          <span className="text-xs text-muted-foreground">{t("{points} pts", { points: customer.points })}</span>
        </span>
        <button
          type="button"
          aria-label={t("Remove")}
          className="text-muted-foreground hover:text-destructive"
          onClick={() => change({ customer: null, name: "" })}
        >
          <X className="size-4" />
        </button>
      </div>
    );
  if (digits.length < 6 || !data?.customers.length) return null;
  return (
    <div role="group" aria-label={t("Known guests")} className="flex flex-col gap-1">
      {data.customers.length > 1 && <p className="text-xs text-muted-foreground">{t("Multiple customers use this number")}</p>}
      {data.customers.slice(0, 5).map((one) => (
        <button
          key={one.id}
          type="button"
          onClick={() => take(one)}
          className="flex w-full flex-col items-start rounded-md border border-border bg-card px-2.5 py-1.5 text-left text-xs transition-colors hover:border-primary/50 hover:bg-secondary"
        >
          <span className="font-medium">{one.name || t("Unnamed")}</span>
          <span className="text-muted-foreground">{one.phone}</span>
        </button>
      ))}
    </div>
  );
}

function OnThisBill({ order, more, onBack, onEdit }: { order: Order; more: boolean; onBack?: () => void; onEdit?: () => void }) {
  const lines = orderLines(order);
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">
      <div className="flex items-center justify-between gap-2">
        <span>
          {t("Adding to bill")} <span className="font-medium text-foreground">#{order.number}</span>
          {more && <> {t("New items go on this same bill and fire a new kitchen ticket.")}</>}
        </span>
        {onBack && (
          <Button size="small" onClick={onBack}>
            {t("Back to bill")}
          </Button>
        )}
      </div>
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="font-medium text-foreground">{order.customer?.name || order.guest_name || t("Walk-in guest")}</span>
        {order.guest_phone && <span>{order.guest_phone}</span>}
      </p>
      <ul className="flex flex-col gap-0.5">
        {lines.map((line) => (
          <li key={line.id} className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 truncate">
              {line.quantity}× {line.name}
              {line.options.length > 0 && ` (${line.options.map((one) => one.name).join(", ")})`}
            </span>
            <span className="shrink-0 tabular-nums">{rupees(line.amount)}</span>
          </li>
        ))}
      </ul>
      <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-1.5">
        <span>{t("Bill total so far")}</span>
        <span className="font-medium text-foreground tabular-nums">{rupees(order.total)}</span>
      </div>
      {onEdit && (
        <Button size="small" className="w-full" onClick={onEdit}>
          <Pencil aria-hidden /> {t("Edit bill")}
        </Button>
      )}
    </div>
  );
}

/** `plain`: only how many, for a sale the kitchen does not hear of. */
export function CartLine({
  item,
  dish,
  courses = [],
  plain,
  onChange,
}: {
  item: Item;
  dish?: Dish;
  courses?: Named[];
  plain?: boolean;
  onChange: (values: Partial<Item> | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const name = dish?.name ?? t("No longer on the menu");
  const about = choicesOf(dish, item);
  return (
    <li className="flex items-start justify-between gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{name}</p>
        <Paused text={pausedText(dish)} />
        {about && <p className="text-xs text-muted-foreground">{about}</p>}
        {item.allergy ? (
          <p className="text-xs font-semibold text-destructive">
            {item.seat
              ? t("ALLERGY, seat {seat}: {note}. Please confirm with the server", { seat: item.seat, note: item.allergy })
              : t("ALLERGY: {note}. Please confirm with the server", { note: item.allergy })}
          </p>
        ) : (
          item.seat && <p className="text-xs text-muted-foreground">{t("Seat {seat}", { seat: item.seat })}</p>
        )}
        {!plain && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="mt-0.5 min-h-0! text-xs font-medium text-primary hover:underline pointer-coarse:py-2"
          >
            {t("Seat & allergy")}
          </button>
        )}
        {open && (
          <Form
            className="mt-1 flex flex-col gap-1"
            onSubmit={(values) => (onChange({ seat: Number(values.seat) || undefined, allergy: values.allergy?.trim() || undefined }), setOpen(false))}
          >
            <div className="flex gap-1">
              <input
                name="seat"
                inputMode="numeric"
                maxLength={2}
                className="control h-9! w-24!"
                placeholder={t("Seat (optional)")}
                aria-label={t("Seat (optional)")}
                defaultValue={item.seat}
              />
              <Button type="submit" className="h-9!">
                {t("Done")}
              </Button>
            </div>
            <input
              name="allergy"
              maxLength={200}
              className="control h-9!"
              placeholder={t("Allergy note (optional)")}
              aria-label={t("Allergy note (optional)")}
              defaultValue={item.allergy}
            />
          </Form>
        )}
        {courses.length > 0 && !dish?.is_meal && (
          <select
            className="control mt-1 h-8! max-w-40 text-xs!"
            aria-label={t("Course")}
            value={item.course_id ?? dish?.course_id ?? 0}
            onChange={(event) => onChange({ course_id: Number(event.target.value) })}
          >
            <option value={0}>{t("No course")}</option>
            {courses.map((course) => (
              <option key={course.id} value={course.id}>
                {course.name}
              </option>
            ))}
          </select>
        )}
        <p className="mt-1 text-sm font-medium tabular-nums">{rupees(priceOf(dish, item))}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {!dish?.per_kilo && (
          <>
            <Button
              className="size-11! px-0!"
              aria-label={t("Remove one {name}", { name })}
              onClick={() => onChange(item.quantity > 1 ? { quantity: item.quantity - 1 } : null)}
            >
              <Minus />
            </Button>
            <span className="w-8 text-center text-sm tabular-nums" aria-label={t("Quantity")}>
              {item.quantity}
            </span>
            <Button
              className="size-11! px-0!"
              aria-label={t("Add one {name}", { name })}
              disabled={item.quantity >= 99}
              onClick={() => onChange({ quantity: item.quantity + 1 })}
            >
              <Plus />
            </Button>
          </>
        )}
        <Button
          kind="ghost"
          className="size-11! px-0! text-muted-foreground hover:text-destructive"
          aria-label={t("Delete {name} from cart", { name })}
          onClick={() => onChange(null)}
        >
          <Trash2 />
        </Button>
      </div>
    </li>
  );
}

// ---------------------------------------------------------------- after sending

function ActiveBill({
  bill,
  table,
  isNew,
  onTable,
  onMenu,
}: {
  bill: { id: number; sent: boolean };
  table: string;
  isNew: boolean;
  onTable?: () => void;
  onMenu: () => void;
}) {
  const { data: order } = useLive<Order>(`orders/${bill.id}`);
  return (
    <div className="mb-3 flex flex-col gap-2 rounded-xl border border-success/30 bg-success/10 p-3">
      <p className="text-sm font-medium">
        {bill.sent ? t("Order #{number} sent to kitchen", { number: order?.number ?? "…" }) : t("Bill #{number}", { number: order?.number ?? "…" })}
        {table && <span className="font-normal text-muted-foreground"> · {table}</span>}
      </p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {onTable && (
          <Button size="tall" onClick={onTable}>
            {t("Back to this table")}
          </Button>
        )}
        <Button size="tall" kind="main" className={onTable ? "" : "sm:col-span-2"} onClick={onMenu}>
          {isNew ? t("New order") : t("Back to POS menu")}
        </Button>
      </div>
    </div>
  );
}

/** In the dining room only UPI and card are taken, on the provider's page. Everything else happens at the till. */
function PayAtTable({ orderId, onDone }: { orderId: number; onDone: () => void }) {
  const takes = useMe().permissions.includes("take_payments");
  const { data: order, error } = useLive<Order>(`orders/${orderId}`);
  const { data: sums } = useLive<{ items_total: number; discount: number; tax: number; service_charge: number; total: number }>(`orders/${orderId}/sums`);
  const { data: online } = useLive<{ provider: string }>(`orders/${orderId}/online`, { on: takes });
  const ask = useAct(() => post(`orders/${orderId}/ask-bill`));
  if (!order) return <Loading error={error} />;
  if (order.is_paid || order.status !== "open") return <Checkout orderId={orderId} onDone={onDone} />;
  const row = (label: string, amount: number) => (
    <div className="flex justify-between gap-3 text-muted-foreground">
      <span>{label}</span>
      <span className="tabular-nums">{rupees(amount)}</span>
    </div>
  );
  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-x-hidden overflow-y-auto">
      <ul className="flex flex-col gap-1.5 text-sm">
        {orderLines(order).map((line) => (
          <li key={line.id} className="flex justify-between gap-3">
            <span className="min-w-0">
              {line.quantity}× {line.name}
            </span>
            <span className="shrink-0 text-muted-foreground tabular-nums">{rupees(line.amount)}</span>
          </li>
        ))}
      </ul>
      {sums ? (
        <div className="flex flex-col gap-1 border-t border-border pt-3 text-sm">
          {row(t("Subtotal"), sums.items_total)}
          {sums.discount > 0 && row(t("Discount"), -sums.discount)}
          {sums.tax > 0 && row(t("Tax"), sums.tax)}
          {sums.service_charge > 0 && row(t("Service charge"), sums.service_charge)}
          <div className="mt-1 flex items-baseline justify-between gap-3">
            <span className="font-medium">{t("Amount due")}</span>
            <span className="text-2xl font-semibold tabular-nums">{rupees(sums.total)}</span>
          </div>
        </div>
      ) : (
        <Skeleton className="h-24 rounded-xl!" />
      )}
      {!takes ? (
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-secondary/60 p-4 text-sm">
          <p className="text-muted-foreground">{t("A cashier takes payment for this bill.")}</p>
          {order.bill_asked ? (
            <p role="status" className="font-medium text-success">
              {t("Bill #{number} sent to the cashier.", { number: order.number })}
            </p>
          ) : (
            <Button size="tall" kind="main" disabled={ask.isPending} onClick={() => ask.mutate()}>
              {ask.isPending ? t("Sending…") : t("Send bill to cashier")}
            </Button>
          )}
          <Problem error={ask.error} />
        </div>
      ) : online?.provider ? (
        <PayOnline orderId={orderId} big />
      ) : (
        online && (
          <div role="note" className="flex flex-col gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">
            <p className="font-medium">{t("UPI and card payments are not set up yet")}</p>
            <p className="text-muted-foreground">
              {t("The Owner can connect a payment gateway in Settings, Payment methods. Until then this bill stays open and is settled at the till.")}
            </p>
            <a
              href={`/staff/pos?order=${orderId}`}
              className="inline-flex h-11 items-center justify-center rounded-lg border border-border bg-background px-4 font-medium hover:bg-muted"
            >
              {t("Open this bill in the POS")}
            </a>
          </div>
        )
      )}
    </div>
  );
}
