import { type ReactNode, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { LineStatus, Order, OrderLine, OrderRow, Table } from "../api";
import { useAct, useLive, useTick } from "../live";
import { useMe } from "../session";
import {
  Actions, Button, Choice, clock, Dialog, Field, FoodMark, Form, Loading, Mark, OnTheSpot, onTheSpot, PageHead, post, Problem, rupees, Segments,
  Stepper, type Tone, when,
} from "../ui";
import { forHowLong, type Waiters } from "./Tables";

export const placeOf = (order: { place: string; id: number; guest_name?: string }) =>
  order.place === "Takeaway" ? `Takeaway ${order.guest_name || order.id}` : order.place;

type Filters = { status: string; text: string; waiter: string; table: string; since: string; until: string };
const NO_FILTERS: Filters = { status: "open", text: "", waiter: "", table: "", since: "", until: "" };

export function OrdersScreen() {
  useTick(30_000);
  const me = useMe();
  const seesAll = me.permissions.includes("watch_service") || me.permissions.includes("manage_orders");
  const [filters, setFilters] = useState(NO_FILTERS);
  const [page, setPage] = useState(1);
  const query = new URLSearchParams(Object.entries({ ...filters, page: String(page) }).filter(([, value]) => value));
  const { data, error } = useLive<{ orders: OrderRow[]; more: boolean }>(`orders?${query}`, { keep: true });
  const waiters = useLive<Waiters>("waiters", { on: seesAll });
  const tables = useLive<{ tables: Table[] }>("tables", { on: seesAll });
  const change = (part: Partial<Filters>) => {
    setFilters({ ...filters, ...part });
    setPage(1);
  };
  return (
    <>
      <PageHead title="Orders" />
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Segments
          label="Which orders"
          value={filters.status}
          onChange={(status) => change({ status })}
          options={[
            { value: "open", name: "Open" },
            { value: "closed", name: "Completed" },
            { value: "cancelled", name: "Cancelled" },
            { value: "", name: "All" },
          ]}
        />
        <div className="min-w-48 flex-1">
          <Field label="Order number, table or guest" name="text" type="search" value={filters.text} onChange={(event) => change({ text: event.target.value })} />
        </div>
      </div>
      {seesAll && (
        <details className="mb-5" open={Boolean(filters.waiter || filters.table || filters.since || filters.until) || undefined}>
          <summary className="min-h-11 py-2 font-medium text-accent">Filter by waiter, table or date</summary>
          <div className="mt-2 grid gap-3 sm:grid-cols-4">
            <Choice label="Waiter" name="waiter" value={filters.waiter} onChange={(event) => change({ waiter: event.target.value })}>
              <option value="">Everyone</option>
              {waiters.data?.waiters.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </Choice>
            <Choice label="Table" name="table" value={filters.table} onChange={(event) => change({ table: event.target.value })}>
              <option value="">All tables</option>
              {tables.data?.tables.map((table) => (
                <option key={table.id} value={table.id}>
                  {table.name}
                </option>
              ))}
            </Choice>
            <Field label="From" name="since" type="date" value={filters.since} onChange={(event) => change({ since: event.target.value })} />
            <Field label="Until" name="until" type="date" value={filters.until} onChange={(event) => change({ until: event.target.value })} />
          </div>
        </details>
      )}
      {!data ? (
        <Loading error={error} />
      ) : data.orders.length === 0 ? (
        <p className="text-quiet">{filters.status === "open" ? "No open orders." : "No orders found."}</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
          {data.orders.map((order) => (
            <li key={order.id}>
              <Link to={`/orders/${order.id}`} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-raised sm:grid-cols-[12rem_1fr_auto]">
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{placeOf(order)}</span>
                  <span className="block text-base text-quiet">
                    #{order.id} · {order.waiter.name}
                  </span>
                </span>
                <span className="text-base max-sm:order-3 max-sm:col-span-2">
                  <Stage order={order} />
                  <span className="ml-2 text-quiet">{order.status === "open" ? forHowLong(order.opened_at) : when(order.opened_at)}</span>
                </span>
                <span className="text-right font-semibold tabular-nums">{rupees(order.total)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data && (page > 1 || data.more) && <Pages page={page} more={data.more} onChange={setPage} />}
    </>
  );
}

export function Pages({ page, more, onChange }: { page: number; more: boolean; onChange: (page: number) => void }) {
  return (
    <div className="mt-4 flex items-center justify-center gap-4">
      <Button disabled={page === 1} onClick={() => onChange(page - 1)}>
        Newer
      </Button>
      <span className="text-quiet">Page {page}</span>
      <Button disabled={!more} onClick={() => onChange(page + 1)}>
        Older
      </Button>
    </div>
  );
}

export function Stage({ order }: { order: OrderRow }) {
  if (order.status === "cancelled") return <Mark tone="bad">Cancelled</Mark>;
  if (order.status === "closed") return <Mark tone="quiet">Completed</Mark>;
  const { kitchen, ready, served } = order.progress;
  if (ready) return <Mark tone="accent">{ready} ready to serve</Mark>;
  if (order.is_paid) return <Mark tone="good">Paid</Mark>;
  if (order.is_billed) return <Mark>Billed</Mark>;
  if (order.bill_asked) return <Mark tone="accent">Waiting for the bill</Mark>;
  if (kitchen) return <Mark>{kitchen} in the kitchen</Mark>;
  return <Mark tone="quiet">{served ? "All served" : "Nothing ordered"}</Mark>;
}

export const STEP: Record<LineStatus, { name: string; tone: Tone }> = {
  new: { name: "Sent", tone: "quiet" },
  accepted: { name: "Accepted", tone: "quiet" },
  cooking: { name: "Cooking", tone: "plain" },
  ready: { name: "Ready", tone: "accent" },
  served: { name: "Served", tone: "good" },
  cancelled: { name: "Cancelled", tone: "bad" },
};

type Doing = "dishes" | "order" | "waiter" | "table" | null;

export function OrderScreen() {
  useTick(30_000);
  const { orderId } = useParams();
  const me = useMe();
  const go = useNavigate();
  const { data: order, error } = useLive<Order>(`orders/${orderId}`);
  const [doing, setDoing] = useState<Doing>(null);
  const [said, setSaid] = useState("");
  const serve = useAct((line_ids: number[] | null) => post(`orders/${orderId}/serve`, { line_ids }));
  const askBill = useAct(() => post(`orders/${orderId}/ask-bill`));
  if (error?.code === "not_found") {
    return (
      <>
        <PageHead title="Order not found" />
        <p className="mb-4 text-quiet">It does not exist, or it was given to someone else.</p>
        <Link to="/orders" className="text-accent underline">
          Your orders
        </Link>
      </>
    );
  }
  if (!order) return <Loading error={error} />;

  const manages = me.permissions.includes("manage_orders");
  const lines = order.tickets.flatMap((ticket) => ticket.lines);
  const live = lines.filter((line) => line.status !== "cancelled");
  const changing = order.can_change && order.status === "open";
  const close = () => setDoing(null);
  return (
    <>
      <PageHead title={placeOf(order)}>
        <Stage order={order} />
      </PageHead>
      <p className="mb-6 text-quiet">
        Order #{order.id} · {order.waiter.name}
        {order.guests && ` · ${order.guests} ${order.guests === 1 ? "guest" : "guests"}`}
        {order.guest_phone && ` · ${order.guest_phone}`} · {order.status === "open" ? `${forHowLong(order.opened_at)} ago` : when(order.opened_at)}
      </p>
      {order.cancel_reason && <p className="mb-6">Cancelled: {order.cancel_reason}</p>}
      {said && (
        <p role="status" className="mb-6 text-good">
          {said}
        </p>
      )}
      <Problem error={serve.error ?? askBill.error} />

      {order.tickets.length === 0 && order.status === "open" && <p className="mb-6">Nothing is sent to the kitchen yet.</p>}
      {order.tickets.map((ticket) => (
        <section key={ticket.id} aria-label={`KOT ${ticket.number}`} className="mb-6">
          <div className="mb-2 flex flex-wrap items-center gap-x-3">
            <h2>KOT {ticket.number}</h2>
            <span className="text-quiet">{clock(ticket.sent_at)}</span>
            {ticket.is_priority && <Mark tone="accent">Priority</Mark>}
            {manages && (
              <a href={`/api/kitchen/tickets/${ticket.id}/slip.pdf`} target="_blank" rel="noreferrer" className="ml-auto text-accent underline">
                Print
              </a>
            )}
          </div>
          <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
            {ticket.lines.map((line) => (
              <li key={line.id} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-2.5">
                <LineText line={line} />
                <span className="flex items-center gap-3">
                  {line.status === "ready" && changing ? (
                    <Button kind="main" disabled={serve.isPending} onClick={() => serve.mutate([line.id])} aria-label={`${line.name} served`}>
                      Served
                    </Button>
                  ) : (
                    <Mark tone={STEP[line.status].tone}>{STEP[line.status].name}</Mark>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {live.length > 0 && (
        <p className="mb-6 flex justify-between border-t border-line pt-3 text-lg font-semibold">
          <span>Dishes, before GST</span>
          <span className="tabular-nums">{rupees(order.total)}</span>
        </p>
      )}

      {changing && (
        <div className="sticky bottom-0 -mx-4 flex flex-wrap gap-2 border-t border-line bg-ground px-4 py-3 max-md:bottom-16 md:mx-0 md:px-0">
          {!order.is_billed && (
            <Button kind="main" onClick={() => go("add")}>
              Add dishes
            </Button>
          )}
          {order.progress.ready > 1 && (
            <Button disabled={serve.isPending} onClick={() => serve.mutate(null)}>
              All {order.progress.ready} served
            </Button>
          )}
          {live.length > 0 && !order.is_billed && !order.bill_asked && (
            <Button disabled={askBill.isPending} onClick={() => askBill.mutate()}>
              Ask for the bill
            </Button>
          )}
          {!order.is_billed && live.length > 0 && <Button onClick={() => setDoing("dishes")}>Cancel dishes</Button>}
          {manages && order.kind === "dine_in" && <Button onClick={() => setDoing("table")}>Move table</Button>}
          {manages && <Button onClick={() => setDoing("waiter")}>Change waiter</Button>}
          {!order.is_billed && (manages || live.length === 0) && (
            <Button kind="danger" onClick={() => setDoing("order")}>
              Cancel order
            </Button>
          )}
        </div>
      )}
      {doing === "dishes" && <CancelDishes order={order} lines={live} direct={manages} onClose={close} onAsked={() => setSaid("A Manager is asked. You see the answer here as soon as they decide.")} />}
      {doing === "order" && <CancelOrder order={order} needsReason={live.length > 0} onClose={close} />}
      {doing === "waiter" && <GiveAway order={order} onClose={close} />}
      {doing === "table" && <MoveTable order={order} onClose={close} />}
    </>
  );
}

export function LineText({ line, children }: { line: Pick<OrderLine, "quantity" | "name" | "options" | "status"> & Partial<OrderLine>; children?: ReactNode }) {
  const gone = line.status === "cancelled";
  return (
    <span className="min-w-0">
      <span className={`flex items-baseline gap-2 ${gone ? "text-quiet line-through" : ""}`}>
        {line.food_type && (
          <span className="translate-y-0.5">
            <FoodMark type={line.food_type} />
          </span>
        )}
        <span>
          <span className="font-semibold tabular-nums">{line.quantity} ×</span> {line.name}
          {line.amount !== undefined && <span className="ml-2 text-quiet tabular-nums">{rupees(line.amount)}</span>}
        </span>
      </span>
      {line.options.length > 0 && <span className="block text-base text-quiet">{line.options.map((option) => option.name).join(", ")}</span>}
      {line.note && <span className="block text-base">“{line.note}”</span>}
      {line.cancel_reason && <span className="block text-base text-quiet">{line.cancel_reason}</span>}
      {children}
    </span>
  );
}

function CancelDishes({ order, lines, direct, onClose, onAsked }: { order: Order; lines: OrderLine[]; direct: boolean; onClose: () => void; onAsked: () => void }) {
  const [counts, setCounts] = useState<Record<number, number>>({});
  const items = lines.filter((line) => counts[line.id]).map((line) => ({ line_id: line.id, quantity: counts[line.id] }));
  const cancel = useAct(
    (values: Record<string, string>) =>
      post<{ status?: string }>(`orders/${order.id}/${direct ? "cancel-dishes" : "ask-to-cancel"}`, { items, reason: values.reason, ...onTheSpot(values) }),
    (result) => {
      if (!direct && result.status === "waiting") onAsked();
      onClose();
    },
  );
  return (
    <Dialog title="Cancel dishes" onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => cancel.mutate(values)}>
        <ul className="divide-y divide-line">
          {lines.map((line) => (
            <li key={line.id} className="flex items-center justify-between gap-3 py-2">
              <LineText line={line} />
              <Stepper label={`${line.name} to cancel`} min={0} max={line.quantity} value={counts[line.id] ?? 0} onChange={(n) => setCounts({ ...counts, [line.id]: n })} />
            </li>
          ))}
        </ul>
        <Field label="Reason" name="reason" autoComplete="off" error={cancel.error} />
        {!direct && <OnTheSpot error={cancel.error} />}
        <Problem error={cancel.error} />
        <Actions onClose={onClose} busy={cancel.isPending || !items.length} label={direct ? "Cancel these dishes" : "Ask to cancel"} kind="danger" />
      </Form>
    </Dialog>
  );
}

function CancelOrder({ order, needsReason, onClose }: { order: Order; needsReason: boolean; onClose: () => void }) {
  const cancel = useAct((values: Record<string, string>) => post(`orders/${order.id}/cancel`, { reason: values.reason ?? "" }), onClose);
  return (
    <Dialog title={`Cancel the order of ${placeOf(order)}?`} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => cancel.mutate(values)}>
        <p className="text-quiet">{needsReason ? "The kitchen stops cooking it and the table is free again." : "Nothing was sent to the kitchen, so nothing is lost."}</p>
        {needsReason && <Field label="Reason" name="reason" autoComplete="off" error={cancel.error} />}
        <Problem error={cancel.error} />
        <Actions onClose={onClose} busy={cancel.isPending} label="Cancel the order" kind="danger" />
      </Form>
    </Dialog>
  );
}

function GiveAway({ order, onClose }: { order: Order; onClose: () => void }) {
  const { data } = useLive<Waiters>("waiters");
  const give = useAct((values: Record<string, string>) => post(`orders/${order.id}/waiter`, { waiter_id: Number(values.waiter_id) }), onClose);
  return (
    <Dialog title="Change waiter" onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => give.mutate(values)}>
        <Choice label="New waiter" name="waiter_id" error={give.error} hint={`${order.waiter.name} stops seeing this order at once.`}>
          {data?.waiters
            .filter((person) => person.id !== order.waiter.id)
            .map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
        </Choice>
        <Problem error={give.error} />
        <Actions onClose={onClose} busy={give.isPending} label="Change waiter" />
      </Form>
    </Dialog>
  );
}

function MoveTable({ order, onClose }: { order: Order; onClose: () => void }) {
  const { data } = useLive<{ tables: Table[] }>("tables");
  const free = data?.tables.filter((table) => table.state === "free") ?? [];
  const move = useAct((values: Record<string, string>) => post(`orders/${order.id}/table`, { table_id: Number(values.table_id) }), onClose);
  return (
    <Dialog title={`Move the guests of ${placeOf(order)}`} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => move.mutate(values)}>
        <Choice label="To table" name="table_id" error={move.error} hint={data && !free.length ? "No table is free." : undefined}>
          {free.map((table) => (
            <option key={table.id} value={table.id}>
              {table.name} ({table.seats} seats)
            </option>
          ))}
        </Choice>
        <Problem error={move.error} />
        <Actions onClose={onClose} busy={move.isPending || !free.length} label="Move" />
      </Form>
    </Dialog>
  );
}
