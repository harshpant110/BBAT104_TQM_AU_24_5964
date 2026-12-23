import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { call, type Order, type Person, type Table } from "../api";
import { useAct, useLive, useTick } from "../live";
import { useMe } from "../session";
import { Actions, Button, Check, Choice, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, Segments, Stepper } from "../ui";

type Tables = { tables: Table[] };
export type Waiters = { waiters: (Person & { role: string })[] };

const minutes = (since: string) => Math.max(0, Math.floor((Date.now() - Date.parse(since)) / 60_000));
export const forHowLong = (since: string) => {
  const m = minutes(since);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

export function TablesScreen() {
  const me = useMe();
  const can = (code: string) => me.permissions.includes(code);
  useTick(30_000);
  const { data, error } = useLive<Tables>("tables");
  const [which, setWhich] = useState<"mine" | "all" | null>(null);
  const [open, setOpen] = useState<Table | "takeaway" | null>(null);
  if (!data) return <Loading error={error} />;

  const mine = data.tables.filter((table) => table.is_mine || table.order);
  const showSwitch = me.role === "waiter" && mine.length > 0;
  const shown = showSwitch && which !== "all" ? mine : data.tables;
  const sections = [...new Set(shown.map((table) => table.section))];
  return (
    <>
      <PageHead title="Tables">
        <div className="flex flex-wrap gap-2">
          {can("manage_tables") && (
            <Link to="setup" className="inline-flex min-h-11 items-center rounded-md border border-line px-4 font-medium hover:bg-raised">
              Set up tables
            </Link>
          )}
          {can("take_orders") && (
            <Button kind="main" onClick={() => setOpen("takeaway")}>
              New takeaway
            </Button>
          )}
        </div>
      </PageHead>
      {me.role === "waiter" && <MyDay />}
      {showSwitch && (
        <div className="mb-5 max-w-sm">
          <Segments
            label="Which tables"
            value={which ?? "mine"}
            onChange={setWhich}
            options={[
              { value: "mine", name: "My tables", count: mine.length },
              { value: "all", name: "All tables", count: data.tables.length },
            ]}
          />
        </div>
      )}
      {data.tables.length === 0 && <p className="text-quiet">There are no tables yet. {can("manage_tables") ? "Add them under “Set up tables”." : "A Manager adds them."}</p>}
      {sections.map((section) => (
        <section key={section} aria-label={section || "Tables"} className="mb-7">
          {section && <h2 className="mb-3">{section}</h2>}
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]">
            {shown
              .filter((table) => table.section === section)
              .map((table) => (
                <li key={table.id}>
                  <Tile table={table} onOpen={() => setOpen(table)} />
                </li>
              ))}
          </ul>
        </section>
      ))}
      {open && <TableDialog key={open === "takeaway" ? 0 : open.id} table={open === "takeaway" ? null : open} onClose={() => setOpen(null)} />}
    </>
  );
}

function MyDay() {
  const { data } = useLive<{ orders: number; open: number; sales: number }>("reports/mine");
  if (!data?.orders) return null;
  return (
    <p className="mb-4 text-quiet">
      Your day: {data.orders} {data.orders === 1 ? "order" : "orders"}, ₹{Math.round(data.sales / 100).toLocaleString("en-IN")} of food and drinks.
    </p>
  );
}

function Tile({ table, onOpen }: { table: Table; onOpen: () => void }) {
  const { order } = table;
  const look = {
    free: "border-line bg-panel",
    busy: "border-transparent bg-raised",
    blocked: "border-dashed border-line text-quiet",
  }[table.state];
  const content = (
    <>
      <span className="flex items-baseline justify-between gap-2">
        <span className="truncate text-2xl font-semibold">{table.name}</span>
        <span className="text-base whitespace-nowrap text-quiet">{table.seats} seats</span>
      </span>
      <span className="mt-auto block">
        {table.state === "free" && <span className="text-good">Free</span>}
        {table.state === "blocked" && <span>Blocked: {table.blocked_reason}</span>}
        {table.state === "busy" && !order && <span>Busy</span>}
        {order && <OrderStage order={order} />}
        <span className="block truncate text-base text-quiet">{table.waiter ? (table.is_mine ? "Yours" : table.waiter.name) : "No waiter"}</span>
      </span>
    </>
  );
  const box = `flex min-h-30 w-full flex-col gap-2 rounded-lg border p-3 text-left hover:border-accent ${look}`;
  return order ? (
    <Link to={`/orders/${order.id}`} className={box}>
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
  const { kitchen, ready, served } = order.progress;
  return (
    <span className="flex flex-wrap items-center gap-x-2">
      {ready > 0 ? (
        <Mark tone="accent">{ready} ready to serve</Mark>
      ) : order.is_billed ? (
        <span>Billed</span>
      ) : order.bill_asked ? (
        <span>Waiting for the bill</span>
      ) : kitchen > 0 ? (
        <span>{kitchen} in the kitchen</span>
      ) : served > 0 ? (
        <span>All served</span>
      ) : (
        <span>Nothing ordered</span>
      )}
      <span className="text-base text-quiet">{forHowLong(order.opened_at)}</span>
    </span>
  );
}

/** A free or blocked table, someone else's table, or a new takeaway. */
function TableDialog({ table, onClose }: { table: Table | null; onClose: () => void }) {
  const me = useMe();
  const go = useNavigate();
  const can = (code: string) => me.permissions.includes(code);
  const [key] = useState(() => crypto.randomUUID());
  const [guests, setGuests] = useState(2);
  const [blocking, setBlocking] = useState(false);
  const waiters = useLive<Waiters>("waiters", { on: can("manage_orders") });
  const open = useAct(
    (values: Record<string, string>) =>
      post<Order>("orders", {
        key,
        kind: table ? "dine_in" : "takeaway",
        table_id: table?.id,
        guests: table ? guests : null,
        waiter_id: values.waiter_id ? Number(values.waiter_id) : null,
        guest_name: values.guest_name,
        guest_phone: values.guest_phone,
      }),
    (order) => go(`/orders/${order.id}/add`),
  );
  const block = useAct((reason: string) => post(`tables/${table!.id}/block`, { reason }), onClose);
  const unblock = useAct(() => post(`tables/${table!.id}/unblock`), onClose);

  const title = table ? `Table ${table.name}` : "New takeaway";
  if (table && table.state !== "free") {
    return (
      <Dialog title={title} onClose={onClose}>
        <p className="mb-4">{table.state === "blocked" ? `Blocked: ${table.blocked_reason}` : "This table has an open order. Only its waiter and the Managers can see it."}</p>
        <Problem error={unblock.error} />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Close</Button>
          {table.state === "blocked" && can("manage_tables") && (
            <Button kind="main" disabled={unblock.isPending} onClick={() => unblock.mutate()}>
              Free this table
            </Button>
          )}
        </div>
      </Dialog>
    );
  }
  if (blocking && table) {
    return (
      <Dialog key="block" title={`Block table ${table.name}`} onClose={onClose}>
        <Form className="grid gap-4" onSubmit={(values) => block.mutate(values.reason ?? "")}>
          <Field label="Reason" name="reason" autoComplete="off" error={block.error} hint="For example: broken chair, or kept for a guest." />
          <Problem error={block.error} />
          <Actions onClose={onClose} busy={block.isPending} label="Block the table" />
        </Form>
      </Dialog>
    );
  }
  const notMine = table?.waiter && !table.is_mine && !can("manage_orders") && me.role === "waiter";
  return (
    <Dialog title={title} onClose={onClose}>
      {notMine ? (
        <>
          <p className="mb-4">This table is looked after by {table.waiter!.name}.</p>
          <div className="flex justify-end">
            <Button onClick={onClose}>Close</Button>
          </div>
        </>
      ) : can("take_orders") ? (
        <Form className="grid gap-4" onSubmit={(values) => open.mutate(values)}>
          {table ? (
            <div>
              <p className="mb-1 font-medium">Guests</p>
              <Stepper label="guests" value={guests} max={200} onChange={setGuests} />
              {guests > table.seats && <p className="mt-1 text-base text-quiet">This table has {table.seats} seats.</p>}
            </div>
          ) : (
            <>
              <Field label="Guest’s name (optional)" name="guest_name" autoComplete="off" error={open.error} />
              <Field label="Phone (optional)" name="guest_phone" type="tel" autoComplete="off" error={open.error} />
            </>
          )}
          {waiters.data && (
            <Choice label="Waiter" name="waiter_id" key={waiters.data.waiters.length} defaultValue={table?.waiter?.id ?? me.id} error={open.error}>
              {waiters.data.waiters.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </Choice>
          )}
          <Problem error={open.error} />
          <div className="flex flex-wrap justify-end gap-2">
            {table && can("manage_tables") && (
              <Button className="mr-auto" onClick={() => setBlocking(true)}>
                Block
              </Button>
            )}
            <Button onClick={onClose}>Close</Button>
            <Button type="submit" kind="main" disabled={open.isPending}>
              {table ? "Seat guests and order" : "Choose dishes"}
            </Button>
          </div>
        </Form>
      ) : (
        <>
          <p className="mb-4 text-quiet">
            Free. {table?.waiter ? `Looked after by ${table.waiter.name}.` : "No waiter yet."}
          </p>
          <div className="flex justify-end">
            <Button onClick={onClose}>Close</Button>
          </div>
        </>
      )}
    </Dialog>
  );
}

/** Adding, changing and removing tables, and who looks after them. */
export function TableSetup() {
  const me = useMe();
  const { data, error } = useLive<Tables>("tables");
  const waiters = useLive<Waiters>("waiters");
  const [picked, setPicked] = useState<number[]>([]);
  const [open, setOpen] = useState<Table | "new" | null>(null);
  const assign = useAct((waiter: string) => post("tables/assign", { table_ids: picked, waiter_id: waiter ? Number(waiter) : null }), () => setPicked([]));
  if (!me.permissions.includes("manage_tables")) return <p>Your role does not include setting up tables.</p>;
  if (!data) return <Loading error={error} />;
  const all = picked.length === data.tables.length && picked.length > 0;
  return (
    <>
      <PageHead title="Set up tables">
        <Button kind="main" onClick={() => setOpen("new")}>
          Add a table
        </Button>
      </PageHead>
      {data.tables.length > 0 && (
        <Form className="mb-4 flex flex-wrap items-end gap-3" onSubmit={(values) => assign.mutate(values.waiter ?? "")}>
          <div className="w-80 max-w-full">
            <Choice label="Who looks after the selected tables" name="waiter">
              <option value="">Nobody</option>
              {waiters.data?.waiters.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </Choice>
          </div>
          <Button type="submit" disabled={!picked.length || assign.isPending}>
            Assign {picked.length || ""} {picked.length === 1 ? "table" : "tables"}
          </Button>
          <Problem error={assign.error} />
        </Form>
      )}
      <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
        {data.tables.length > 0 && (
          <li className="px-4">
            <Check label="Select all" checked={all} onChange={() => setPicked(all ? [] : data.tables.map((table) => table.id))} />
          </li>
        )}
        {data.tables.map((table) => (
          <li key={table.id} className="flex flex-wrap items-center gap-x-4 px-4 py-1">
            <div className="min-w-48 flex-1">
              <Check
                label={`Table ${table.name}`}
                hint={`${table.seats} seats${table.section && `, ${table.section}`}, ${table.waiter?.name ?? "no waiter"}`}
                checked={picked.includes(table.id)}
                onChange={() => setPicked(picked.includes(table.id) ? picked.filter((id) => id !== table.id) : [...picked, table.id])}
              />
            </div>
            <Button onClick={() => setOpen(table)} aria-label={`Edit table ${table.name}`}>
              Edit
            </Button>
          </li>
        ))}
        {data.tables.length === 0 && <li className="px-4 py-6 text-quiet">No tables yet. Add the first one.</li>}
      </ul>
      {open && <TableForm table={open === "new" ? null : open} sections={[...new Set(data.tables.map((t) => t.section))]} onClose={() => setOpen(null)} />}
    </>
  );
}

function TableForm({ table, sections, onClose }: { table: Table | null; sections: string[]; onClose: () => void }) {
  const save = useAct(
    (values: Record<string, string>) => {
      const body = { name: values.name, section: values.section, seats: Number(values.seats) };
      return table ? call("PUT", `tables/${table.id}`, body) : post("tables", body);
    },
    onClose,
  );
  const remove = useAct(() => post(`tables/${table!.id}/remove`), onClose);
  return (
    <Dialog title={table ? `Table ${table.name}` : "Add a table"} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label="Name or number" name="name" defaultValue={table?.name} autoComplete="off" maxLength={20} error={save.error} />
        <Field label="Seats" name="seats" type="number" inputMode="numeric" min={1} max={100} defaultValue={table?.seats ?? 4} error={save.error} />
        <Field label="Section (optional)" name="section" defaultValue={table?.section} list="sections" maxLength={40} error={save.error} hint="For example: Garden, or First floor." />
        <datalist id="sections">
          {sections.filter(Boolean).map((section) => (
            <option key={section} value={section} />
          ))}
        </datalist>
        <Problem error={save.error ?? remove.error} />
        <div className="flex flex-wrap justify-end gap-2">
          {table && (
            <Button kind="danger" className="mr-auto" disabled={remove.isPending} onClick={() => remove.mutate()}>
              Remove
            </Button>
          )}
          <Button onClick={onClose}>Close</Button>
          <Button type="submit" kind="main" disabled={save.isPending}>
            {table ? "Save" : "Add"}
          </Button>
        </div>
      </Form>
    </Dialog>
  );
}
