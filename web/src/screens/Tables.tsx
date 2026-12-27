import { BellRing, ClipboardList, Clock, LayoutGrid, Merge, Plus, QrCode, Receipt, Users } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { call, newKey, type Shape, type Table, type TableOrder, type Tables } from "../api";
import { useAct, useLive, useTick } from "../live";
import { useMe } from "../session";
import { say, sayWhy } from "../toast";
import {
  Button,
  Card,
  clock,
  Dialog,
  Field,
  Foot,
  Form,
  Loading,
  Menu,
  MenuItem,
  minutesAgo,
  minutesShort,
  Parts,
  Problem,
  post,
  rupees,
  Skeleton,
} from "../ui";
import { t } from "../words";
import { Checkout } from "./Checkout";
import { AddFloor, EditTile, EditTools, TableForm } from "./FloorEditor";

export const forHowLong = (since: string) => {
  const m = minutesAgo(since);
  if (m < 60) return t("{m} min", { m });
  return m < 1440 ? t("{m} h {m2} min", { m: Math.floor(m / 60), m2: m % 60 }) : t("{d} d {h} h", { d: Math.floor(m / 1440), h: Math.floor(m / 60) % 24 });
};

export const nameOf = (table: Pick<Table, "name" | "label">) => table.label || t("Table {name}", { name: table.name });
export const ordersOf = (table: Table) => (table.order ? [table.order, ...table.more_orders] : []);
export const byName = (a: Table, b: Table) => a.name.localeCompare(b.name, undefined, { numeric: true });

/** What a table can be, in the order of the menu: its name, its colours, and the dot in the legend. */
const STATES = {
  free: { name: t("Available"), look: "border-success/30 bg-success/10 text-success" },
  busy: { name: t("Occupied"), look: "border-primary/30 bg-primary/10 text-primary" },
  reserved: { name: t("Reserved"), look: "border-warning/30 bg-warning/10 text-warning" },
  cleaning: { name: t("Cleaning"), look: "border-border bg-muted text-muted-foreground" },
  blocked: { name: t("Out of service"), look: "border-border bg-muted text-muted-foreground opacity-60" },
};
type State = keyof typeof STATES;
/** A booking keeps its table, just as somebody does by hand. */
const stateOf = (table: Table): State => (table.state === "booked" ? "reserved" : table.state);

export function TablesScreen() {
  const can = useMe().permissions;
  const mayEdit = can.includes("manage_tables");
  const [editing, setEditing] = useState(false);
  const [chosen, setChosen] = useState("");
  const { data, error } = useLive<Tables>(editing ? "tables?hidden=true" : "tables", { keep: true });
  useTick(60_000);
  const floor = data && (data.floors.find((one) => one.name === chosen) ?? data.floors[0]);
  return (
    <div className="flex flex-col gap-6">
      {data && <GuestWishes tables={data.tables} />}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-[32px] leading-normal">{t("Tables")}</h1>
          <p className="text-sm text-muted-foreground">
            {editing ? t("Drag tables to match your floor — changes save automatically") : t("Live floor status — tap a table to update it")}
          </p>
        </div>
        {mayEdit && floor && (
          <Button kind={editing ? "main" : "plain"} size="small" className="h-11 w-full sm:h-8 sm:w-auto" onClick={() => setEditing(!editing)}>
            <LayoutGrid aria-hidden /> {editing ? t("Done editing") : t("Edit floor plan")}
          </Button>
        )}
      </div>
      {!data ? (
        error ? (
          <Loading error={error} />
        ) : (
          <Skeleton className="h-96 rounded-2xl" />
        )
      ) : !floor ? (
        <Card className="items-center p-16 text-center">
          <p className="font-medium">{t("No floors yet")}</p>
          <p className="text-muted-foreground">
            {mayEdit ? t("Add your first floor to start building the layout.") : t("Ask a manager to set up the floor plan.")}
          </p>
          {mayEdit && <AddFloor onDone={setChosen} />}
        </Card>
      ) : (
        <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
          <div className="flex min-w-0 flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2 max-sm:[&_button]:min-h-10">
              {(data.floors.length > 1 || editing) && (
                <Parts
                  label={t("Floor")}
                  value={floor.name}
                  onChange={setChosen}
                  options={data.floors.map(({ name }) => ({ value: name, name: name || t("Tables") }))}
                />
              )}
              {editing && <EditTools key={floor.name} floor={floor} tables={data.tables} onFloor={setChosen} />}
            </div>
            <Plan tables={data.tables.filter((table) => table.section === floor.name)} floor={floor.name} editing={editing} all={data.tables} />
            <ul className="flex flex-wrap gap-4 text-xs text-muted-foreground">
              {[
                ["bg-success", t("Available")],
                ["bg-primary", t("Occupied")],
                ["bg-warning", t("Reserved")],
                ["bg-muted-foreground", t("Cleaning / out of service")],
              ].map(([colour, name]) => (
                <li key={colour} className="flex items-center gap-1.5">
                  <span className={`size-2.5 rounded-full ${colour}`} /> {name}
                </li>
              ))}
            </ul>
          </div>
          <div className="flex min-w-0 flex-col gap-6">
            {(can.includes("take_orders") || can.includes("manage_bookings")) && <Waitlist free={data.tables.filter((table) => table.state === "free")} />}
            {!editing && (can.includes("handle_guest_orders") || can.includes("take_orders")) && <GuestCodes tables={data.tables} />}
          </div>
        </div>
      )}
    </div>
  );
}

/** What guests asked for from their phones, on top of the page until somebody goes there. */
function GuestWishes({ tables }: { tables: Table[] }) {
  const done = useAct(({ order, what }: { order: number; what: string }) => post(`orders/${order}/called?what=${what}`));
  const wishes = tables.flatMap((table) =>
    ordersOf(table).flatMap((order) => [
      ...(order.called_at ? [{ table, order, what: "waiter" }] : []),
      ...(order.bill_asked && !order.is_billed && table.guests ? [{ table, order, what: "bill" }] : []),
    ]),
  );
  if (!wishes.length) return null;
  return (
    <ul className="flex flex-col gap-2 rounded-xl border border-primary/30 bg-primary/5 p-3 text-sm">
      {wishes.map(({ table, order, what }) => (
        <li key={`${order.id} ${what}`} className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 [&_svg]:size-4">
            {what === "bill" ? <Receipt aria-hidden /> : <BellRing aria-hidden />}
            {what === "bill" ? t("{table} — wants the bill", { table: nameOf(table) }) : t("{table} — needs a waiter", { table: nameOf(table) })}
          </span>
          <Button size="small" disabled={done.isPending} onClick={() => done.mutate({ order: order.id, what }, { onError: sayWhy })}>
            {t("Done")}
          </Button>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- the floor plan

const EDGE = 40; // free space to the right of the last table and below it

/** The floor as it was drawn. Where it does not fit it gets smaller, and on a phone, where nobody could read it any more, the tables stand in rows. */
function Plan({ tables, all, floor, editing }: { tables: Table[]; all: Table[]; floor: string; editing: boolean }) {
  const [change, setChange] = useState<Table | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const watch = new ResizeObserver(([entry]) => setRoom(entry!.contentRect.width));
    watch.observe(frame.current!);
    return () => watch.disconnect();
  }, []);
  const right = Math.max(0, ...tables.map(({ place }) => place.x + place.width));
  const below = Math.max(0, ...tables.map(({ place }) => place.y + place.height));
  const width = Math.max(600, right + EDGE);
  const height = Math.max(320, below + EDGE);
  const shrink = !editing && room > 0 ? Math.min(1, room / (right + 16)) : 1;
  const inRows = shrink < 0.6;
  return (
    <Card className="block overflow-auto max-sm:p-3! sm:p-6!">
      <div ref={frame}>
        {inRows ? (
          <div className="grid grid-cols-3 gap-6 p-3">
            {tables.map((table) => (
              <Tile key={table.id} table={table} all={all} inRow />
            ))}
          </div>
        ) : (
          <div className="relative min-w-full" style={shrink < 1 ? { height: (height - EDGE) * shrink + 24 } : { width, height }}>
            <div className="absolute top-0 left-0 origin-top-left" style={{ width, height, transform: shrink < 1 ? `scale(${shrink})` : undefined }}>
              {tables.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">{t("No tables on this floor yet.")}</p>}
              {tables.map((table) =>
                editing ? <EditTile key={table.id} table={table} onChange={() => setChange(table)} /> : <Tile key={table.id} table={table} all={all} />,
              )}
            </div>
          </div>
        )}
      </div>
      {change && <TableForm floor={floor} table={change} onClose={() => setChange(null)} />}
    </Card>
  );
}

export const tileLook = "absolute flex flex-col items-center justify-center gap-1 rounded-2xl border-2 text-xs font-medium shadow-sm";

/** What stands on every tile: the seats around the table, its name, and how many can sit there. */
export function TileFace({ table, children }: { table: Table; children?: ReactNode }) {
  return (
    <>
      <Seats shape={table.place.shape} seats={table.seats} />
      <span className="text-sm font-semibold">{table.label || (/^\d+$/.test(table.name) ? `T${table.name}` : table.name)}</span>
      <span className="flex items-center gap-1 text-[11px] opacity-80">
        <Users aria-hidden className="size-3" /> {table.seats}
      </span>
      {children}
    </>
  );
}

function Tile({ table, all, inRow }: { table: Table; all: Table[]; inRow?: boolean }) {
  const go = useNavigate();
  const serves = useMe().permissions.includes("take_orders");
  const [open, setOpen] = useState<"code" | "bill" | "merge" | "">("");
  const close = () => setOpen("");
  const mark = useAct((state: State) => post(`tables/${table.id}/state`, { state }));
  const now = stateOf(table);
  const minutes = table.since && (now === "busy" || now === "reserved") ? minutesAgo(table.since) : null;
  const { x, y, width, height } = table.place;
  return (
    <>
      <Menu
        label={t("{table}, {state}", { table: nameOf(table), state: STATES[now].name })}
        className="min-w-32"
        look={`${tileLook} ${inRow ? "relative! h-24" : ""} ${STATES[now].look} transition-transform hover:scale-[1.03]`}
        style={inRow ? undefined : { left: x, top: y, width, height }}
        button={
          <TileFace table={table}>
            {minutes !== null && (
              <span className="flex items-center gap-1 text-[10px] opacity-70">
                <Clock aria-hidden className="size-3" /> {minutesShort(minutes)}
              </span>
            )}
          </TileFace>
        }
      >
        {(shut) => {
          const pick = (run: () => void) => () => (shut(), run());
          return (
            <div className="w-min min-w-full [&_button]:min-w-30">
              <p className="px-1.5 py-1.5 text-xs font-medium text-muted-foreground">
                {t("{state} · {seats} guests", { state: STATES[now].name, seats: table.seats })}
              </p>
              {(Object.keys(STATES) as State[]).map((state) => (
                <MenuItem key={state} disabled={state === now} onClick={pick(() => mark.mutate(state, { onError: sayWhy }))}>
                  {STATES[state].name}
                </MenuItem>
              ))}
              <hr className="-mx-1 my-1 border-border" />
              <MenuItem onClick={pick(() => setOpen("code"))}>
                <QrCode aria-hidden /> {t("View QR code")}
              </MenuItem>
              {serves && (now === "free" || now === "reserved") && (
                <MenuItem onClick={pick(() => void go(`/pos?table=${table.id}`))}>
                  <Plus aria-hidden /> {t("New order")}
                </MenuItem>
              )}
              {now === "busy" && (
                <>
                  {serves && (
                    <MenuItem onClick={pick(() => void go(`/pos?table=${table.id}`))}>
                      <Plus aria-hidden /> {t("Add another round")}
                    </MenuItem>
                  )}
                  <MenuItem onClick={pick(() => setOpen("bill"))}>
                    <ClipboardList aria-hidden /> {t("Bill this table")}
                  </MenuItem>
                  <MenuItem onClick={pick(() => setOpen("merge"))}>
                    <Merge aria-hidden /> {t("Merge another table’s bill here")}
                  </MenuItem>
                </>
              )}
            </div>
          );
        }}
      </Menu>
      {open === "code" && <TableCode table={table} onClose={close} />}
      {open === "bill" && <BillTable table={table} onClose={close} />}
      {open === "merge" && <MergeHere table={table} all={all} onClose={close} />}
    </>
  );
}

/** On which side the next chair goes: 0 above, 1 right, 2 below, 3 left. A long table has most of them on its long sides. */
const FILL = { square: [0, 2, 3, 1, 0, 2, 3, 1], long: [0, 2, 3, 0, 2, 1, 0, 2] };

/** A small drawing of the table from above, with up to eight chairs. */
export function Seats({ shape, seats }: { shape: Shape; seats: number }) {
  const count = Math.min(8, Math.max(1, seats));
  const chairs: { x: number; y: number; turn: number }[] = [];
  const form = shape === "round" ? "round" : shape === "square" || shape === "other" ? "square" : "long";
  const [width, height] = form === "long" ? [30, 18] : [22, 22];
  if (form === "round") {
    for (let i = 0; i < count; i++) {
      const turn = (360 / count) * i;
      chairs.push({ x: 20 + 15 * Math.sin((turn * Math.PI) / 180), y: 20 - 15 * Math.cos((turn * Math.PI) / 180), turn });
    }
  } else {
    const sides = FILL[form].slice(0, count);
    [0, 1, 2, 3].forEach((side) => {
      const many = sides.filter((one) => one === side).length;
      for (let i = 1; i <= many; i++) {
        const along = i / (many + 1) - 0.5;
        const away = side === 0 || side === 3 ? -1 : 1;
        chairs.push(
          side % 2 ? { x: 20 + away * (width / 2 + 4), y: 20 + along * height, turn: 90 } : { x: 20 + along * width, y: 20 + away * (height / 2 + 4), turn: 0 },
        );
      }
    });
  }
  return (
    <svg viewBox="0 0 40 40" aria-hidden className="size-6" fill="currentColor">
      {chairs.map(({ x, y, turn }, i) => (
        <rect key={i} x={x - 3} y={y - 2} width={6} height={4} rx={1.5} opacity={0.65} transform={`rotate(${turn} ${x} ${y})`} />
      ))}
      <rect
        x={20 - width / 2}
        y={20 - height / 2}
        width={width}
        height={height}
        rx={form === "round" ? 11 : 4}
        fillOpacity={0.12}
        stroke="currentColor"
        strokeWidth={2}
      />
    </svg>
  );
}

// ---------------------------------------------------------------- what the menu of a table opens

type Printed = { id: number; link: string; qr: string };
function TableCode({ table, onClose }: { table: Table; onClose: () => void }) {
  const mayChange = useMe().permissions.includes("manage_tables");
  const { data, error } = useLive<Printed>(`tables/${table.id}/card`);
  const renew = useAct(() => post(`tables/${table.id}/new-code`));
  return (
    <Dialog size="small" title={t("{table} — QR code", { table: nameOf(table) })} onClose={onClose}>
      {!data ? (
        <Loading error={error} />
      ) : (
        <div className="flex flex-col items-center gap-4 py-2 text-center text-xs text-muted-foreground">
          <img src={data.qr} alt={t("Code for table {name}", { name: table.name })} className="size-58 rounded-2xl border border-border bg-white" />
          <p className="max-w-xs break-all">{data.link}</p>
          <div className="flex gap-2">
            <Button onClick={() => print()}>{t("Print")}</Button>
            {mayChange && (
              <Button disabled={renew.isPending} onClick={() => renew.mutate(undefined, { onError: sayWhy })}>
                {t("Generate new code")}
              </Button>
            )}
          </div>
          {mayChange && <p>{t("Generating a new code invalidates this one — reprint any table tents using it.")}</p>}
        </div>
      )}
    </Dialog>
  );
}

const Sum = ({ order }: { order: TableOrder }) => <span className="font-semibold tabular-nums">{rupees(order.total)}</span>;

function BillTable({ table, onClose }: { table: Table; onClose: () => void }) {
  const orders = ordersOf(table);
  // Kept from the moment it opened: after the payment the table is free, and the receipt is still on the screen.
  const [chosen, setChosen] = useState(orders.length === 1 ? orders[0]!.id : 0);
  return (
    <Dialog title={t("Bill {table}", { table: nameOf(table) })} onClose={onClose}>
      {chosen ? (
        <Checkout orderId={chosen} onDone={onClose} />
      ) : orders.length === 0 ? (
        <p className="py-6 text-center text-muted-foreground">{t("No open order found for this table.")}</p>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-muted-foreground">{t("This table has {count} open bills. Choose the one to settle.", { count: orders.length })}</p>
          {orders.map((order) => (
            <Button key={order.id} className="h-auto justify-between gap-3 py-3" onClick={() => setChosen(order.id)}>
              <span>{t("Order #{number}", { number: order.number })}</span>
              <Sum order={order} />
            </Button>
          ))}
        </div>
      )}
    </Dialog>
  );
}

function MergeHere({ table, all, onClose }: { table: Table; all: Table[]; onClose: () => void }) {
  const here = table.order;
  const others = all.filter((one) => one.id !== table.id && one.order);
  const merge = useAct(
    (from: number) => post(`orders/${from}/join`, { to: here!.id }),
    () => {
      say(t("Merged into {table}", { table: nameOf(table) }));
      onClose();
    },
  );
  return (
    <Dialog size="small" title={t("Merge into {table}", { table: nameOf(table) })} onClose={onClose}>
      {!here || !others.length ? (
        <p className="py-4 text-muted-foreground">
          {here ? t("No other tables have an open order right now.") : t("This table has no open order to merge into.")}
        </p>
      ) : (
        <div className="flex flex-col gap-2 py-2">
          {others.map((one) => (
            <Button key={one.id} className="justify-between" disabled={merge.isPending} onClick={() => merge.mutate(one.order!.id, { onError: sayWhy })}>
              <span>{nameOf(one)}</span>
              <span className="text-muted-foreground tabular-nums">{rupees(one.order!.total)}</span>
            </Button>
          ))}
        </div>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------- the waitlist

type Party = { id: number; name: string; phone: string; guests: number; promised_minutes: number | null };

function Waitlist({ free }: { free: Table[] }) {
  const { data, error } = useLive<{ waiting: Party[] }>("waiting");
  const serves = useMe().permissions.includes("take_orders");
  const [adding, setAdding] = useState(false);
  const seat = useAct(({ party, table }: { party: number; table: number }) => post(`waiting/${party}/seat`, { key: newKey(), table_id: table }));
  const remove = useAct((party: number) => post(`waiting/${party}/left`));
  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[18px] font-medium">{t("Waitlist")}</h2>
        <Button size="small" onClick={() => setAdding(true)}>
          {t("Add to waitlist")}
        </Button>
      </div>
      {!data ? (
        error ? (
          <Loading error={error} />
        ) : (
          <p className="text-muted-foreground">{t("Loading…")}</p>
        )
      ) : !data.waiting.length ? (
        <p className="py-4 text-muted-foreground">{t("No one waiting.")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {data.waiting.map((party) => (
            <li key={party.id} className="flex items-center justify-between gap-3 py-2.5">
              <span className="min-w-0">
                <span className="block font-medium">{party.name || t("Guest")}</span>
                <span className="text-xs text-muted-foreground">
                  {party.promised_minutes
                    ? t("{guests} guests · ~{minutes} min", { guests: party.guests, minutes: party.promised_minutes })
                    : t("{guests} guests", { guests: party.guests })}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1">
                {serves && (
                  <Menu
                    className="min-w-32"
                    disabled={!free.length || seat.isPending}
                    look="rounded-lg px-2 py-1 text-xs font-medium text-primary hover:bg-accent disabled:opacity-50"
                    button={t("Seat")}
                  >
                    {(shut) =>
                      free.toSorted(byName).map((table) => (
                        <MenuItem key={table.id} onClick={() => (shut(), seat.mutate({ party: party.id, table: table.id }, { onError: sayWhy }))}>
                          {nameOf(table)}
                        </MenuItem>
                      ))
                    }
                  </Menu>
                )}
                <Button
                  kind="ghost"
                  size="small"
                  className="text-muted-foreground hover:text-destructive"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(party.id, { onError: sayWhy })}
                >
                  {t("Remove")}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {adding && <AddParty onClose={() => setAdding(false)} />}
    </Card>
  );
}

function AddParty({ onClose }: { onClose: () => void }) {
  const add = useAct(
    (values: Record<string, string>) =>
      call("POST", "waiting", {
        name: values.name,
        phone: values.phone,
        guests: Number(values.guests),
        promised_minutes: values.minutes ? Number(values.minutes) : null,
      }).then(() => values.name),
    (name) => {
      say(t("{name} added to waitlist", { name: name! }));
      onClose();
    },
  );
  return (
    <Dialog size="small" title={t("Add to waitlist")} onClose={onClose}>
      <Form className="flex flex-col gap-4" onSubmit={(values) => add.mutate(values)}>
        <Field label={t("Name")} name="name" maxLength={120} autoFocus autoComplete="off" error={add.error} />
        <div className="grid grid-cols-2 gap-4">
          <Field label={t("Party size")} name="guests" type="number" min={1} max={200} defaultValue={2} error={add.error} />
          <Field label={t("Quoted wait (min)")} name="minutes" type="number" min={0} max={600} defaultValue={15} error={add.error} />
        </div>
        <Field label={t("Phone")} name="phone" type="tel" autoComplete="off" error={add.error} />
        <Problem error={add.error} />
        <Foot>
          <Button kind="main" type="submit" disabled={add.isPending}>
            {add.isPending ? t("Adding…") : t("Add")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- phones of the guests

type Visit = { qr: string; code: string; open_until: string; locked: boolean };

function GuestCodes({ tables }: { tables: Table[] }) {
  const [shown, setShown] = useState<{ table: Table; code: string } | null>(null);
  const open = useAct((table: Table) => post<Visit>(`tables/${table.id}/guests/open`).then(({ code }) => ({ table, code })), setShown);
  const close = useAct((table: Table) => post(`tables/${table.id}/guests/close`));
  return (
    <section aria-label={t("Guest ordering codes")} className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">{t("Guest ordering codes")}</h2>
      <Card>
        <p className="text-muted-foreground">
          {t(
            "Guests can look at the menu from the table QR or NFC card, but they can only order after you open the table. Open it once, then guests scan the rotating QR on your screen: nothing to read out. Paying the bill closes it.",
          )}
        </p>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-2">
          {tables.toSorted(byName).map((table) => (
            <li key={table.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2">
              <span>
                <b>{t("Table {name}", { name: table.name })}</b>
                <span className="block text-xs text-muted-foreground">
                  {!table.guests
                    ? t("Closed")
                    : table.guests.locked
                      ? t("Locked after wrong codes")
                      : t("Open until {time}", { time: clock(table.guests.open_until) })}
                </span>
              </span>
              <span className="flex flex-wrap gap-1.5">
                <Button kind="main" size="small" className="h-10" disabled={open.isPending} onClick={() => open.mutate(table, { onError: sayWhy })}>
                  {table.guests ? t("Restart") : t("Open table")}
                </Button>
                {table.guests && (
                  <>
                    <Button size="small" className="h-10" onClick={() => setShown({ table, code: "" })}>
                      {t("Show QR")}
                    </Button>
                    <Button
                      size="small"
                      className="h-10"
                      disabled={close.isPending}
                      onClick={() =>
                        confirm(t("Close table {name}? Guests there can no longer order until you open it again.", { name: table.name })) &&
                        close.mutate(table, { onError: sayWhy })
                      }
                    >
                      {t("Close")}
                    </Button>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      </Card>
      {shown && <ShowCode {...shown} onClose={() => setShown(null)} />}
    </section>
  );
}

function ShowCode({ table, code, onClose }: { table: Table; code: string; onClose: () => void }) {
  const { data, error } = useLive<Visit>(`tables/${table.id}/guests`, { every: 20 }); // the picture is good for 30 to 60 seconds
  return (
    <Dialog
      size="small"
      title={t("Table {name} is open", { name: table.name })}
      about={t("Let guests scan this QR. Nobody needs to be told a code.")}
      onClose={onClose}
    >
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          <div className="flex flex-col items-center gap-4 text-center text-xs text-muted-foreground">
            <img src={data.qr} alt={t("Code for table {name}", { name: table.name })} className="size-61 rounded-xl bg-white" />
            <p>{t("Guests scan this with their phone camera. It refreshes by itself every 30 seconds.")}</p>
            <p>{t("Open until {time}. Paying the bill or closing the table stops every guest phone from ordering.", { time: clock(data.open_until) })}</p>
            {code && (
              <p>
                {t("Fallback if a phone cannot scan: code")}{" "}
                <b className="font-mono tracking-widest" aria-label={t("Code {letters}", { letters: [...code].join(" ") })}>
                  {code}
                </b>{" "}
                {t("(shown only now).")}
              </p>
            )}
          </div>
          <Foot>
            <Button kind="main" size="tall" className="w-full" onClick={onClose}>
              {t("Done")}
            </Button>
          </Foot>
        </>
      )}
    </Dialog>
  );
}
