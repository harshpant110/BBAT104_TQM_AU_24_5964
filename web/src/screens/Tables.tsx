import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { call, newKey, type Order, type Person, type Table, type TableOrder, type Tables } from "../api";
import { NameAndPhone } from "../customers";
import { useAct, useLive, useTick } from "../live";
import { useMe } from "../session";
import { Actions, Button, Choice, clock, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, rupees, Segments, Stepper } from "../ui";
import { linkLook } from "../sheet";
import { PlanView } from "./FloorPlan";
import { t } from "../words";

export type Waiters = { waiters: (Person & { role: string })[] };

const minutes = (since: string) => Math.max(0, Math.floor((Date.now() - Date.parse(since)) / 60_000));
export const forHowLong = (since: string) => {
  const m = minutes(since);
  if (m < 60) return t("{m} min", { m });
  return m < 1440 ? t("{m} h {m2} min", { m: Math.floor(m / 60), m2: m % 60 }) : t("{d} d {h} h", { d: Math.floor(m / 1440), h: Math.floor(m / 60) % 24 });
};

const ordersOf = (table: Table) => (table.order ? [table.order, ...table.more_orders] : []);
/** What cannot wait, the most urgent first. */
const isUrgent = ({ called_at, progress, bill_asked, is_billed }: TableOrder) => (called_at ? 4 : progress.waiting ? 3 : progress.ready ? 2 : bill_asked && !is_billed ? 1 : 0);
const urgency = (table: Table) => Math.max(0, ...ordersOf(table).map(isUrgent));
const amountOf = (table: Table) => ordersOf(table).reduce((sum, order) => sum + order.total, 0);
const lastAt = (table: Table) => ordersOf(table).map((order) => order.last_at).toSorted().at(-1) ?? "";

/** Which tables, when somebody looks for one. */
const SHOW: Record<string, (table: Table) => boolean> = {
  all: () => true,
  urgent: (table) => urgency(table) > 0,
  busy: (table) => table.state === "busy",
  unbilled: (table) => ordersOf(table).some((order) => !order.is_billed && order.total > 0),
  billed: (table) => ordersOf(table).some((order) => order.is_billed && !order.is_paid),
  free: (table) => table.state === "free",
  kept: (table) => ["booked", "reserved", "cleaning", "blocked"].includes(table.state),
};
const byName = (a: Table, b: Table) => a.name.localeCompare(b.name, undefined, { numeric: true });
/** Other orders than by room, with what needs attention on top. */
const SORT: Record<string, (a: Table, b: Table) => number> = {
  name: byName,
  last: (a, b) => lastAt(b).localeCompare(lastAt(a)) || byName(a, b),
  amount: (a, b) => amountOf(b) - amountOf(a) || byName(a, b),
};

export function TablesScreen() {
  const me = useMe();
  const can = (code: string) => me.permissions.includes(code);
  useTick(30_000);
  const { data, error } = useLive<Tables>("tables");
  const [which, setWhich] = useState<"mine" | "all" | null>(null);
  const [view, setView] = useState<"list" | "plan">(localStorage.getItem("tables") === "plan" ? "plan" : "list");
  const [open, setOpen] = useState<Table | "takeaway" | null>(null);
  const [look, setLook] = useState({ text: "", show: "all", sort: "" });
  if (!data) return <Loading error={error} />;

  const mine = data.tables.filter((table) => table.is_mine || table.order);
  const showSwitch = me.role === "waiter" && mine.length > 0;
  const looked = look.text.trim().toLowerCase();
  const shown = (showSwitch && which !== "all" ? mine : data.tables).filter(
    (table) => SHOW[look.show]!(table) && [table.name, table.section, table.waiter?.name, ...ordersOf(table).flatMap((order) => [`#${order.id}`, order.opened_by])].join(" ").toLowerCase().includes(looked),
  );
  const hasPlan = Object.keys(data.plans).length > 0;
  const onPlan = hasPlan && view === "plan";
  const sorted = !onPlan && SORT[look.sort];
  const urgent = onPlan || sorted ? [] : shown.filter(urgency).toSorted((a, b) => urgency(b) - urgency(a));
  const rest = shown.filter((table) => !urgent.includes(table));
  const groups = sorted ? [{ name: "", tables: shown.toSorted(sorted) }] : [
    ...(urgent.length ? [{ name: t("Needs attention"), tables: urgent }] : []),
    ...[...new Set(rest.map((table) => table.section))].map((name) => ({ name, tables: rest.filter((table) => table.section === name) })),
  ];
  const change = (to: "list" | "plan") => {
    localStorage.setItem("tables", to);
    setView(to);
  };
  return (
    <>
      <PageHead title={t("Tables")}>
        <div className="flex flex-wrap gap-2">
          {can("manage_tables") && (
            <Link to="setup" className="inline-flex min-h-11 items-center rounded-md border border-line px-4 font-medium hover:bg-raised">
              {t("Set up tables")}
            </Link>
          )}
          {(can("take_orders") || can("manage_bookings")) && (
            <Link to="waiting" className="inline-flex min-h-11 items-center rounded-md border border-line px-4 font-medium hover:bg-raised">
              {t("Waiting list{waiting}", { waiting: data.waiting > 0 && ` (${data.waiting})` })}
            </Link>
          )}
          {can("take_orders") && (
            <Button kind="main" onClick={() => setOpen("takeaway")}>
              {t("New takeaway")}
            </Button>
          )}
        </div>
      </PageHead>
      <div className="mb-5 flex flex-wrap gap-3 empty:hidden">
        {showSwitch && (
          <Segments
            label={t("Which tables")}
            value={which ?? "mine"}
            onChange={setWhich}
            options={[
              { value: "mine", name: t("My tables"), count: mine.length },
              { value: "all", name: t("All tables"), count: data.tables.length },
            ]}
          />
        )}
        {hasPlan && (
          <Segments
            label={t("How to show them")}
            value={view}
            onChange={change}
            options={[
              { value: "list", name: t("List") },
              { value: "plan", name: t("Floor plan") },
            ]}
          />
        )}
      </div>
      <details className="mb-5">
        <summary className="min-h-11 py-2 font-medium text-accent">{t("Search, filter and sort")}</summary>
        <div className="mt-2 grid gap-3 sm:grid-cols-3">
          <Field label={t("Table, room, waiter or order number")} name="text" type="search" value={look.text} onChange={(event) => setLook({ ...look, text: event.target.value })} />
          <Choice label={t("Show")} name="show" value={look.show} onChange={(event) => setLook({ ...look, show: event.target.value })}>
            <option value="all">{t("All tables")}</option>
            <option value="urgent">{t("Needs attention")}</option>
            <option value="busy">{t("Busy")}</option>
            <option value="unbilled">{t("No bill yet")}</option>
            <option value="billed">{t("Billed, not paid")}</option>
            <option value="free">{t("Free")}</option>
            <option value="kept">{t("Booked, kept or blocked")}</option>
          </Choice>
          {!onPlan && (
            <Choice label={t("Sort by")} name="sort" value={look.sort} onChange={(event) => setLook({ ...look, sort: event.target.value })}>
              <option value="">{t("Most urgent first, then by room")}</option>
              <option value="name">{t("Table number")}</option>
              <option value="last">{t("Last activity")}</option>
              <option value="amount">{t("Biggest bill")}</option>
            </Choice>
          )}
        </div>
      </details>
      {data.tables.length > 0 && !shown.length && <p className="text-quiet">{t("No table fits.")}</p>}
      {data.tables.length === 0 && <p className="text-quiet">{t("There are no tables yet. {a}", { a: can("manage_tables") ? t("Add them under “Set up tables”.") : t("A Manager adds them.") })}</p>}
      {groups.map((group) => {
        const plan = onPlan ? data.plans[group.name]?.places : undefined;
        const at = new Map(group.tables.map((table) => [String(table.id), table]));
        const places = plan && Object.fromEntries(Object.entries(plan).filter(([id]) => at.has(id)));
        const loose = places ? group.tables.filter((table) => !places[table.id]) : group.tables;
        return (
          <section key={group.name} aria-label={group.name || t("Tables")} className="mb-7">
            {group.name && <h2 className="mb-3">{group.name}</h2>}
            {places && (
              <PlanView places={places} look={(id) => (urgency(at.get(id)!) ? "border-accent bg-raised" : LOOK[at.get(id)!.state])} tile={(id) => <Tile table={at.get(id)!} small onOpen={() => setOpen(at.get(id)!)} />} />
            )}
            <ul className="grid grid-cols-2 gap-3 empty:hidden sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]">
              {loose.map((table) => (
                <li key={table.id} className="relative">
                  <Tile table={table} onOpen={() => setOpen(table)} />
                  {table.order && (
                    <button type="button" aria-label={t("More for table {name}", { name: table.name })} className="absolute end-1 bottom-1 size-11 rounded-md text-2xl leading-none text-quiet hover:bg-panel hover:text-ink" onClick={() => setOpen(table)}>
                      ⋯
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {open && <TableDialog key={open === "takeaway" ? 0 : open.id} table={open === "takeaway" ? null : open} onClose={() => setOpen(null)} />}
    </>
  );
}

const LOOK: Record<Table["state"], string> = {
  free: "border-line bg-panel",
  busy: "border-transparent bg-raised",
  blocked: "border-dashed border-line text-quiet",
  cleaning: "border-dashed border-line bg-panel",
  reserved: "border-accent border-dashed bg-panel",
  booked: "border-accent border-dashed bg-panel",
};
const HOLD = { cleaning: t("Needs cleaning"), reserved: t("Kept"), blocked: t("Blocked") };
const isHeld = (state: Table["state"]): state is keyof typeof HOLD => state in HOLD;

function Tile({ table, small = false, onOpen }: { table: Table; small?: boolean; onOpen: () => void }) {
  const orders = ordersOf(table);
  const first = orders.toSorted((a, b) => isUrgent(b) - isUrgent(a))[0];
  const content = (
    <>
      <span className={`flex items-baseline gap-2 ${small ? "justify-center" : "justify-between"}`}>
        <span className={`truncate font-semibold ${small ? "text-lg" : "text-2xl"}`}>{table.name}</span>
        <span className="text-base whitespace-nowrap text-quiet">{small ? table.seats : t("{seats} seats", { seats: table.seats })}</span>
      </span>
      <span className={small ? "block [&>span]:justify-center" : "mt-auto block"}>
        {table.state === "free" && (
          <span className="text-good">
            {t("Free")} {table.since && <span className="text-base text-quiet">{forHowLong(table.since)}</span>}
          </span>
        )}
        {table.booking && table.state !== "blocked" && (
          <span className={`block ${table.state === "booked" ? "font-semibold" : "text-base text-quiet"}`}>
            {t("Booked {starts_at}, {guests}", { starts_at: clock(table.booking.starts_at), guests: table.booking.guests })}
          </span>
        )}
        {isHeld(table.state) && (
          <span className="block">
            {HOLD[table.state]}
            {table.hold_note && `: ${table.hold_note}`} {table.since && <span className="text-base text-quiet">{forHowLong(table.since)}</span>}
          </span>
        )}
        {table.state === "busy" && !first && <span>{t("Busy")}</span>}
        {first && <OrderStage order={first} />}
        {orders.length > 1 && <span className="block text-base">{t("{orders} bills", { orders: orders.length })}</span>}
        {!small && first && amountOf(table) > 0 && (
          <span className="block text-base">
            <span className="tabular-nums">{rupees(amountOf(table))}</span> <span className="text-quiet">{t("last {last_at} ago", { last_at: forHowLong(lastAt(table)) })}</span>
          </span>
        )}
        {!small && <span className={`block truncate text-base text-quiet ${first ? "pe-10" : ""}`}>{table.waiter ? (table.is_mine ? t("Yours") : table.waiter.name) : t("No waiter")}</span>}
      </span>
    </>
  );
  const box = small
    ? "flex h-full w-full flex-col justify-center overflow-hidden rounded-md px-2 py-1 text-center text-base leading-tight hover:text-accent"
    : `flex min-h-30 w-full flex-col gap-2 rounded-lg border p-3 text-left hover:border-accent ${LOOK[table.state]}`;
  return orders.length === 1 ? (
    <Link to={`/orders/${orders[0]!.id}`} className={box}>
      {content}
    </Link>
  ) : (
    <button type="button" onClick={onOpen} className={box}>
      {content}
    </button>
  );
}

/** Where a table stands, the most urgent thing first. */
function OrderStage({ order }: { order: NonNullable<Table["order"]> }) {
  const { waiting, later, kitchen, ready, served } = order.progress;
  return (
    <span className="flex flex-wrap items-center gap-x-2">
      {order.called_at ? (
        <Mark tone="accent">{t("Asks for you")}</Mark>
      ) : waiting > 0 ? (
        <Mark tone="accent">{t("Guests ordered")}</Mark>
      ) : ready > 0 ? (
        <Mark tone="accent">{t("{ready} ready to serve", { ready })}</Mark>
      ) : order.is_billed ? (
        <span>{t("Billed")}</span>
      ) : order.bill_asked ? (
        <span>{t("Waiting for the bill")}</span>
      ) : kitchen > 0 ? (
        <span>{t("{kitchen} in the kitchen", { kitchen })}</span>
      ) : later > 0 ? (
        <span>{t("{later} for later", { later })}</span>
      ) : served > 0 ? (
        <span>{t("All served")}</span>
      ) : (
        <span>{t("Nothing ordered")}</span>
      )}
      <span className="text-base text-quiet">{forHowLong(order.opened_at)}</span>
    </span>
  );
}

/** What people do most for a table, without opening its order first. */
function TableActions({ order }: { order: TableOrder }) {
  const { permissions } = useMe();
  const takes = permissions.includes("take_payments");
  const serves = permissions.includes("take_orders");
  const ask = useAct(() => post(`orders/${order.id}/ask-bill`));
  const to = `/orders/${order.id}`;
  return (
    <div className="flex flex-wrap gap-2 px-4 pt-2 pb-3">
      {serves && !order.is_billed && (
        <Link to={`${to}/add`} className={linkLook}>
          {t("Add dishes")}
        </Link>
      )}
      {takes && order.total > 0 ? (
        <Link to={`/billing/${order.id}`} className={linkLook}>
          {t("Bill and payment")}
        </Link>
      ) : (
        serves && order.total > 0 && !order.is_billed && !order.bill_asked && (
          <Button disabled={ask.isPending} onClick={() => ask.mutate()}>
            {t("Ask for the bill")}
          </Button>
        )
      )}
      {serves && (
        <>
          {!order.is_billed && (
            <Link to={`${to}?do=join`} className={linkLook}>
              {t("Join with another table")}
            </Link>
          )}
          <Link to={`${to}?do=table`} className={linkLook}>
            {t("Move table")}
          </Link>
          {!order.is_billed && (
            <Link to={`${to}?do=phones`} className={linkLook}>
              {t("Guests’ phones")}
            </Link>
          )}
        </>
      )}
      <Problem error={ask.error} />
    </div>
  );
}

/** Which waiter looks after a table, from now on. An open order stays with who has it. */
export function LooksAfter({ table, waiters, label = t("Who looks after this table") }: { table: Table; waiters?: Waiters["waiters"]; label?: string }) {
  const assign = useAct((waiter: string) => post("tables/assign", { table_ids: [table.id], waiter_id: waiter ? Number(waiter) : null }));
  if (!waiters) return null;
  return (
    <div className="w-full">
      <Choice label={label} name="looks_after" value={assign.variables ?? table.waiter?.id ?? ""} disabled={assign.isPending} error={assign.error} onChange={(event) => assign.mutate(event.target.value)}>
        <option value="">{t("Nobody")}</option>
        {waiters.map((person) => (
          <option key={person.id} value={person.id}>
            {person.name}
          </option>
        ))}
      </Choice>
      <Problem error={assign.error} />
    </div>
  );
}

/** A table: what stands on it, or how to use it. And a new takeaway. */
function TableDialog({ table, onClose }: { table: Table | null; onClose: () => void }) {
  const me = useMe();
  const go = useNavigate();
  const can = (code: string) => me.permissions.includes(code);
  const [key] = useState(newKey);
  const [guests, setGuests] = useState(2);
  const [way, setWay] = useState<Order["way"]>("");
  const [customer, setCustomer] = useState<number | null>(null);
  const [holding, setHolding] = useState<keyof typeof HOLD | null>(null);
  const waiters = useLive<Waiters>("waiters", { on: can("manage_orders") || can("manage_tables") });
  const open = useAct(
    (values: Record<string, string>) =>
      post<Order>("orders", {
        key,
        kind: table ? "dine_in" : "takeaway",
        way,
        table_id: table?.id,
        guests: table ? guests : null,
        waiter_id: values.waiter_id ? Number(values.waiter_id) : null,
        guest_name: values.guest_name,
        guest_phone: values.guest_phone,
      }).then((order) => (customer ? call<Order>("PUT", `orders/${order.id}/customer`, { customer_id: customer }) : order)),
    (order) => go(`/orders/${order.id}/add`),
  );
  const hold = useAct((body: { hold: string; note?: string }) => post(`tables/${table!.id}/hold`, body), onClose);
  const seat = useAct(() => post<Order>(`bookings/${table!.booking!.id}/seat`, { key }), (order) => go(`/orders/${order.id}`));

  const title = table ? t("Table {name}", { name: table.name }) : t("New takeaway");
  const orders = table ? ordersOf(table) : [];
  const about = table?.notes && <p className="mb-4 text-quiet">{table.notes}</p>;
  if (table && orders.length) {
    return (
      <Dialog title={title} onClose={onClose}>
        {about}
        <ul className="mb-4 divide-y divide-line rounded-lg border border-line">
          {orders.map((order, i) => (
            <li key={order.id}>
              <Link to={`/orders/${order.id}`} className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 pb-2 hover:bg-raised">
                <span className="font-semibold">
                  {orders.length > 1 ? t("Bill {i}", { i: i + 1 }) : t("Open the order")} <span className="font-normal text-quiet">#{order.id}</span>
                </span>
                <OrderStage order={order} />
              </Link>
              <p className="px-4 text-base text-quiet">
                {t("{total}, last {last_at} ago", { total: rupees(order.total), last_at: forHowLong(order.last_at) })}
                {order.opened_by && t(", opened by {name}", { name: order.opened_by })}
              </p>
              <TableActions order={order} />
            </li>
          ))}
        </ul>
        {can("manage_tables") && <LooksAfter table={table} waiters={waiters.data?.waiters} />}
        <div className="mt-4 flex justify-end">
          <Button onClick={onClose}>{t("Close")}</Button>
        </div>
      </Dialog>
    );
  }
  if (table?.state === "booked" && table.booking) {
    return (
      <Dialog title={title} onClose={onClose}>
        <p className="mb-1 text-3xl font-semibold">{clock(table.booking.starts_at)}</p>
        <p className="mb-4">
          {t("Booked for {guests}. The table is kept free from an hour before.{status}", { guests: table.booking.guests, status: table.booking.status === "asked" && t(" This request still needs an answer.") })}
        </p>
        <Problem error={seat.error} />
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>{t("Close")}</Button>
          <Button onClick={() => go("/bookings")}>{t("Bookings")}</Button>
          {table.booking.status === "confirmed" && can("take_orders") && (
            <Button kind="main" disabled={seat.isPending} onClick={() => seat.mutate()}>
              {t("They are here")}
            </Button>
          )}
        </div>
      </Dialog>
    );
  }
  if (table && isHeld(table.state)) {
    const mayFree = can("manage_tables") || (table.state === "cleaning" && can("take_orders"));
    return (
      <Dialog title={title} onClose={onClose}>
        <p className="mb-4">
          {HOLD[table.state]}
          {table.hold_note && `: ${table.hold_note}`}
          {table.since && <span className="text-quiet">{t(", since {since}", { since: forHowLong(table.since) })}</span>}
        </p>
        {about}
        <Problem error={hold.error} />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>{t("Close")}</Button>
          {mayFree && (
            <Button kind="main" disabled={hold.isPending} onClick={() => hold.mutate({ hold: "" })}>
              {table.state === "cleaning" ? t("It is clean") : t("Free this table")}
            </Button>
          )}
        </div>
      </Dialog>
    );
  }
  if (table?.state === "busy") {
    return (
      <Dialog title={title} onClose={onClose}>
        <p className="mb-4">{t("This table has an open order. Only its waiter and the Managers can see it.")}</p>
        <div className="flex justify-end">
          <Button onClick={onClose}>{t("Close")}</Button>
        </div>
      </Dialog>
    );
  }
  if (holding && table) {
    const [name, hint, label] = {
      cleaning: [t("Needs cleaning"), "", t("Set to cleaning")],
      reserved: [t("Keep"), t("For example: kept for a regular guest at eight."), t("Keep the table")],
      blocked: [t("Block"), t("For example: broken chair."), t("Block the table")],
    }[holding] as [string, string, string];
    return (
      <Dialog key="hold" title={t("{name} table {name2}", { name, name2: table.name })} onClose={onClose}>
        <Form className="grid gap-4" onSubmit={(values) => hold.mutate({ hold: holding, note: values.note })}>
          <Field label={holding === "blocked" ? t("Reason") : t("Note (optional)")} name="note" autoComplete="off" maxLength={300} error={hold.error} hint={hint} />
          <p className="text-quiet">{t("It stays like this until someone frees the table.")}</p>
          <Problem error={hold.error} />
          <Actions onClose={onClose} busy={hold.isPending} label={label} />
        </Form>
      </Dialog>
    );
  }
  const notMine = table?.waiter && !table.is_mine && !can("manage_orders") && me.role === "waiter";
  const byHand = table && (can("manage_tables") || can("take_orders")) && (
    <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-line pt-4">
      <Button disabled={hold.isPending} onClick={() => hold.mutate({ hold: "cleaning" })}>
        {t("Needs cleaning")}
      </Button>
      {can("manage_tables") && (
        <>
          <Button onClick={() => setHolding("reserved")}>{t("Keep")}</Button>
          <Button onClick={() => setHolding("blocked")}>{t("Block")}</Button>
          <LooksAfter table={table} waiters={waiters.data?.waiters} />
        </>
      )}
      <Problem error={hold.error} />
    </div>
  );
  return (
    <Dialog title={title} onClose={onClose}>
      {about}
      {notMine ? (
        <>
          <p className="mb-4">{t("This table is looked after by {name}.", { name: table.waiter!.name })}</p>
          <div className="flex justify-end">
            <Button onClick={onClose}>{t("Close")}</Button>
          </div>
        </>
      ) : can("take_orders") ? (
        <Form className="grid gap-4" onSubmit={(values) => open.mutate(values)}>
          {table ? (
            <div>
              <p className="mb-1 font-medium">{t("Guests")}</p>
              <Stepper label={t("guests")} value={guests} max={200} onChange={setGuests} />
              {guests > table.seats && <p className="mt-1 text-base text-quiet">{t("This table has {seats} seats.", { seats: table.seats })}</p>}
            </div>
          ) : (
            <>
              <Segments
                label={t("How the guest orders")}
                value={way}
                onChange={setWay}
                options={[
                  { value: "", name: t("At the counter") },
                  { value: "phone", name: t("By phone") },
                  { value: "car", name: t("Car outside") },
                ]}
              />
              <NameAndPhone
                labels={[way === "car" ? t("Name, or the car (optional)") : t("Guest’s name (optional)"), way === "phone" ? t("Phone") : t("Phone (optional)")]}
                looks={can("see_customers")}
                error={open.error}
                onPick={setCustomer}
              />
            </>
          )}
          {waiters.data && can("manage_orders") && (
            <Choice label={t("Waiter")} name="waiter_id" key={waiters.data.waiters.length} defaultValue={table?.waiter?.id ?? me.id} error={open.error}>
              {waiters.data.waiters.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </Choice>
          )}
          <Problem error={open.error} />
          <Actions onClose={onClose} busy={open.isPending} label={table ? t("Seat guests and order") : t("Choose dishes")} />
        </Form>
      ) : (
        <>
          <p className="mb-4 text-quiet">
            {t("Free. {no}", { no: table?.waiter ? t("Looked after by {name}.", { name: table.waiter.name }) : t("No waiter yet.") })}
          </p>
          <div className="flex justify-end">
            <Button onClick={onClose}>{t("Close")}</Button>
          </div>
        </>
      )}
      {byHand}
    </Dialog>
  );
}

