import { type ReactNode, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { type ApiError, call, type LineStatus, newKey, type Order, type OrderLine, type OrderRow, type Table, type Talk } from "../api";
import { useAct, useLive, useTick } from "../live";
import { useMe } from "../session";
import { OnTheSpot, onTheSpot } from "../OnTheSpot";
import { Actions, Button, Choice, clock, Dialog, Field, FoodMark, Form, Loading, Mark, PageHead, post, Problem, rupees, Segments, Stepper, type Tone, when } from "../ui";
import { NoteIssue } from "./Feedback";
import { AnswerTicket, Phones } from "./GuestOrders";
import { Allergies } from "./PickDishes";
import { forHowLong, type Waiters } from "./Tables";

export const placeOf = (order: { place: string; id: number; guest_name?: string }) =>
  order.place === "Takeaway" ? `Takeaway ${order.guest_name || order.id}` : order.place;

type Filters = { status: string; text: string; waiter: string; table: string; since: string; until: string };
const NO_FILTERS: Filters = { status: "open", text: "", waiter: "", table: "", since: "", until: "" };

export function OrdersScreen() {
  useTick(30_000);
  const me = useMe();
  const go = useNavigate();
  const seesAll = me.permissions.includes("watch_service") || me.permissions.includes("manage_orders");
  const [filters, setFilters] = useState(NO_FILTERS);
  const [page, setPage] = useState(1);
  const query = new URLSearchParams(Object.entries({ ...filters, page: String(page) }).filter(([, value]) => value));
  const { data, error } = useLive<{ orders: OrderRow[]; more: boolean }>(`orders?${query}`, { keep: true });
  const waiters = useLive<Waiters>("waiters", { on: seesAll });
  const tables = useLive<{ tables: Table[] }>("tables", { on: seesAll });
  // A scanner reads "KOT 12" from a kitchen ticket and presses Enter. An order number does the same.
  const find = useAct((code: string) => call<{ order_id: number }>("GET", `orders/find?code=${encodeURIComponent(code)}`), ({ order_id }) => go(`/orders/${order_id}`));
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
          <Field
            label="Order number, KOT, table or guest"
            name="text"
            type="search"
            value={filters.text}
            onChange={(event) => change({ text: event.target.value })}
            onKeyDown={(event) => event.key === "Enter" && /^(kot|#)?\s*\d+$/i.test(filters.text.trim()) && find.mutate(filters.text.trim())}
          />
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
                    {WAYS[order.way]}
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

const WAYS = { "": "", phone: " · by phone", car: " · car outside" };

export function Stage({ order }: { order: OrderRow }) {
  if (order.status === "cancelled") return <Mark tone="bad">Cancelled</Mark>;
  if (order.status === "closed") return <Mark tone="quiet">Completed</Mark>;
  const { waiting, later, kitchen, ready, served } = order.progress;
  if (order.called_at) return <Mark tone="accent">Asks for a waiter</Mark>;
  if (waiting) return <Mark tone="accent">Guests ordered {waiting}</Mark>;
  if (ready) return <Mark tone="accent">{ready} ready to {order.kind === "takeaway" ? "hand over" : "serve"}</Mark>;
  if (order.is_paid) return <Mark tone="good">Paid</Mark>;
  if (order.is_billed) return <Mark>Billed</Mark>;
  if (order.bill_asked) return <Mark tone="accent">Waiting for the bill</Mark>;
  if (kitchen) return <Mark>{kitchen} in the kitchen</Mark>;
  if (later) return <Mark>{later} for later</Mark>;
  return <Mark tone="quiet">{served ? "All served" : "Nothing ordered"}</Mark>;
}

export const STEP: Record<LineStatus, { name: string; tone: Tone }> = {
  waiting: { name: "Waiting", tone: "accent" },
  new: { name: "Sent", tone: "quiet" },
  accepted: { name: "Accepted", tone: "quiet" },
  cooking: { name: "Cooking", tone: "plain" },
  ready: { name: "Ready", tone: "accent" },
  served: { name: "Served", tone: "good" },
  cancelled: { name: "Cancelled", tone: "bad" },
};

type Doing = "dishes" | "order" | "waiter" | "table" | "phones" | "issue" | "allergies" | "bills" | null;
type Ticket = Order["tickets"][number];
const HELD = ["course", "hold", "time"];
const nameOf = (ticket: Ticket) =>
  ticket.number
    ? `KOT ${ticket.number}${ticket.station && `, ${ticket.station}`}`
    : ticket.waits_for === "course"
      ? `${ticket.course}, not sent yet`
      : ticket.waits_for === "hold"
        ? "On hold"
        : ticket.waits_for === "time"
          ? `Planned for ${new Date(ticket.due_at!).toDateString() === new Date().toDateString() ? clock(ticket.due_at!) : when(ticket.due_at!)}`
          : "New from the guests";

export function OrderScreen() {
  useTick(30_000);
  const { orderId } = useParams();
  const me = useMe();
  const go = useNavigate();
  const { data: order, error } = useLive<Order>(`orders/${orderId}`);
  const [doing, setDoing] = useState<Doing>(null);
  const [said, setSaid] = useState("");
  const [more, setMore] = useState(false);
  const serve = useAct((line_ids: number[] | null) => post(`orders/${orderId}/serve`, { line_ids }));
  const askBill = useAct(() => post(`orders/${orderId}/ask-bill`));
  const called = useAct(() => post(`orders/${orderId}/called`));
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
  // The dishes inside a set meal belong to the meal. Only a whole meal is cancelled or put on another bill.
  const live = order.tickets.flatMap((ticket) => ticket.lines).filter((line) => line.status !== "cancelled" && !line.part_of);
  const changing = order.can_change && order.status === "open";
  const close = () => setDoing(null);
  const asked = () => setSaid("A Manager is asked. You see the answer here as soon as they decide.");
  const allergies = Object.entries(order.allergies);
  return (
    <>
      <PageHead title={placeOf(order)}>
        <Stage order={order} />
      </PageHead>
      <p className="mb-6 text-quiet">
        Order #{order.id} · {order.waiter.name}
        {WAYS[order.way]}
        {order.guests && ` · ${order.guests} ${order.guests === 1 ? "guest" : "guests"}`}
        {order.guest_phone && ` · ${order.guest_phone}`}
        {order.customer && (
          <>
            {" · "}
            <Link to={`/customers/${order.customer.id}`} className="text-accent underline">
              {order.customer.name}
            </Link>
          </>
        )}
        {" · "}
        {order.status === "open" ? `${forHowLong(order.opened_at)} ago` : when(order.opened_at)}
      </p>
      {order.joined_into ? (
        <p className="mb-6">
          Joined with{" "}
          <Link to={`/orders/${order.joined_into}`} className="text-accent underline">
            order #{order.joined_into}
          </Link>
          .
        </p>
      ) : (
        order.cancel_reason && <p className="mb-6">Cancelled: {order.cancel_reason}</p>
      )}
      {order.related.length > 0 && (
        <p className="mb-6">
          Other bills of these guests:{" "}
          {order.related.map((other, i) => (
            <span key={other.id}>
              {i > 0 && ", "}
              <Link to={`/orders/${other.id}`} className="text-accent underline">
                #{other.id}
              </Link>{" "}
              <span className="text-quiet">{other.is_paid ? "paid" : other.status}</span>
            </span>
          ))}
        </p>
      )}
      {order.note && <p className="mb-6">“{order.note}”</p>}
      {allergies.length > 0 && (
        <div className="mb-6 rounded-lg border border-bad bg-panel p-4">
          <h2 className="text-bad">Allergies</h2>
          {allergies.map(([seat, note]) => (
            <p key={seat}>
              {seat && <span className="font-semibold">Seat {seat}: </span>}
              {note}
            </p>
          ))}
        </div>
      )}
      {order.called_at && order.status === "open" && (
        <div role="status" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-accent bg-panel p-4">
          <p className="text-lg font-medium">The guests ask for a waiter, {forHowLong(order.called_at)} ago</p>
          {changing && (
            <Button kind="main" disabled={called.isPending} onClick={() => called.mutate()}>
              I am on my way
            </Button>
          )}
        </div>
      )}
      {said && (
        <p role="status" className="mb-6 text-good">
          {said}
        </p>
      )}
      <Problem error={serve.error ?? askBill.error ?? called.error} />

      {order.tickets.length === 0 && order.status === "open" && <p className="mb-6">Nothing is sent to the kitchen yet.</p>}
      {order.tickets.map((ticket) => (
        <section key={ticket.id} aria-label={nameOf(ticket)} className="mb-6">
          <div className="mb-2 flex flex-wrap items-center gap-x-3">
            <h2>{nameOf(ticket)}</h2>
            <span className="text-quiet">
              {clock(ticket.sent_at)}
              {ticket.by_guest && (ticket.number ? ", ordered by the guests" : !HELD.includes(ticket.waits_for) && ", not in the kitchen yet")}
            </span>
            {ticket.is_priority && <Mark tone="accent">Priority</Mark>}
            {manages && ticket.number && (
              <a href={`/api/kitchen/tickets/${ticket.id}/slip.pdf`} target="_blank" rel="noreferrer" className="ml-auto text-accent underline">
                Print
              </a>
            )}
          </div>
          <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
            {shown(ticket).map((line) => (
              <li key={line.id} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-2.5">
                <LineText line={line} />
                <span className="flex items-center gap-3">
                  {line.status === "ready" && changing ? (
                    <Button kind="main" disabled={serve.isPending} onClick={() => serve.mutate([line.id])} aria-label={`${line.name} served`}>
                      Served
                    </Button>
                  ) : (
                    <Mark tone={STEP[line.status].tone}>{HELD.includes(ticket.waits_for) && line.status === "waiting" ? "Later" : STEP[line.status].name}</Mark>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <Talks talks={ticket.talks} mine={changing} />
          {changing && (ticket.waits_for === "staff" || ticket.waits_for === "payment") && (
            <div className="mt-3 flex flex-wrap gap-2">
              <AnswerTicket ticketId={ticket.id} waitsFor={ticket.waits_for} />
            </div>
          )}
          {changing && HELD.includes(ticket.waits_for) && <SendLater ticket={ticket} />}
          {changing && ticket.number && ticket.lines.some((line) => ["new", "accepted", "cooking"].includes(line.status)) && <AskForChange ticket={ticket} />}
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
              All {order.progress.ready} {order.kind === "takeaway" ? "handed over" : "served"}
            </Button>
          )}
          {live.length > 0 && !order.is_billed && !order.bill_asked && (
            <Button disabled={askBill.isPending} onClick={() => askBill.mutate()}>
              Ask for the bill
            </Button>
          )}
          <Button aria-expanded={more} onClick={() => setMore(!more)}>
            Change the order
          </Button>
          {more && (
            <div className="flex basis-full flex-wrap gap-2">
              {!order.is_billed && <Button onClick={() => setDoing("allergies")}>Allergies</Button>}
              {order.guests_can_join && <Button onClick={() => setDoing("phones")}>Guests’ phones</Button>}
              {!order.is_billed && live.length > 0 && <Button onClick={() => setDoing("bills")}>Split or join bills</Button>}
              {order.kind === "dine_in" && <Button onClick={() => setDoing("table")}>Move table</Button>}
              <Button onClick={() => setDoing("waiter")}>Change waiter</Button>
              {!order.is_billed && live.length > 0 && <Button onClick={() => setDoing("dishes")}>Cancel dishes</Button>}
              {!order.is_billed && (manages || live.length === 0) && (
                <Button kind="danger" onClick={() => setDoing("order")}>
                  Cancel order
                </Button>
              )}
            </div>
          )}
        </div>
      )}
      <button type="button" className="mt-4 min-h-11 text-quiet underline" onClick={() => setDoing("issue")}>
        Note a complaint about this order
      </button>
      {doing === "phones" && <Phones orderId={order.id} onClose={close} />}
      {doing === "issue" && <NoteIssue orderId={order.id} onClose={close} />}
      {doing === "dishes" && <CancelDishes order={order} lines={live} direct={manages} onClose={close} onAsked={asked} />}
      {doing === "allergies" && <ChangeAllergies order={order} onClose={close} />}
      {doing === "bills" && <BillsDialog order={order} onClose={close} />}
      {doing === "order" && <CancelOrder order={order} needsReason={live.length > 0} onClose={close} />}
      {doing === "waiter" && <GiveAway order={order} direct={manages} onClose={close} onAsked={asked} />}
      {doing === "table" && <MoveTable order={order} direct={manages} onClose={close} onAsked={asked} />}
    </>
  );
}

/** The dishes of a set meal stand under the meal, and only while some are further than others. */
function shown(ticket: Ticket) {
  const meals = new Map(ticket.lines.filter((line) => !line.part_of).map((line) => [line.id, line]));
  return ticket.lines.filter((line) => !line.part_of || line.status !== (meals.get(line.part_of)?.status ?? ""));
}

/** What the kitchen and the waiters said to each other about a ticket. */
export function Talks({ talks, mine, kitchen = false }: { talks: Talk[]; mine: boolean; kitchen?: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  const answer = useAct(({ id, text }: { id: number; text: string }) => post(`talks/${id}/answer`, { text }), () => setOpen(null));
  if (!talks.length) return null;
  return (
    <ul className="mt-2 grid gap-2">
      {talks.map((talk) => {
        const waits = !talk.answered_at && mine && (talk.kind === "change") === kitchen && talk.kind !== "delay";
        return (
          <li key={talk.id} className={`rounded-md border px-3 py-2 ${waits ? "border-accent" : "border-line"}`}>
            <p>
              <span className="text-quiet">
                {talk.by}, {clock(talk.at)}
                {talk.kind === "delay" && ", takes longer"}
                {talk.kind === "change" && ", asks for a change"}:
              </span>{" "}
              {talk.text}
            </p>
            {talk.answer && (
              <p>
                <span className="text-quiet">{talk.answered_by}:</span> {talk.answer}
              </p>
            )}
            {waits &&
              (open === talk.id ? (
                <Form className="mt-2 grid gap-2" onSubmit={({ text }) => answer.mutate({ id: talk.id, text: text ?? "" })}>
                  <Field label="Your answer" name="text" maxLength={300} autoComplete="off" autoFocus error={answer.error} />
                  <Problem error={answer.error} />
                  <Actions onClose={() => setOpen(null)} busy={answer.isPending} label="Answer" />
                </Form>
              ) : (
                <span className="mt-2 flex flex-wrap gap-2">
                  {kitchen && (
                    <Button disabled={answer.isPending} onClick={() => answer.mutate({ id: talk.id, text: "Done" })}>
                      Done
                    </Button>
                  )}
                  <Button onClick={() => setOpen(talk.id)}>Answer</Button>
                </span>
              ))}
          </li>
        );
      })}
    </ul>
  );
}

/** One line that somebody writes to the kitchen, or the kitchen to the waiter. */
export function SayDialog({ ticketId, kind, title, label, hint, onClose }: { ticketId: number; kind: Talk["kind"]; title: string; label: string; hint: string; onClose: () => void }) {
  const say = useAct(({ text }: Record<string, string>) => post(`tickets/${ticketId}/talk`, { kind, text }), onClose);
  return (
    <Dialog title={title} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => say.mutate(values)}>
        <Field label={label} name="text" maxLength={300} autoComplete="off" hint={hint} error={say.error} />
        <Problem error={say.error} />
        <Actions onClose={onClose} busy={say.isPending} label="Send" />
      </Form>
    </Dialog>
  );
}

function AskForChange({ ticket }: { ticket: Ticket }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="mt-1 min-h-11 text-quiet underline" onClick={() => setOpen(true)}>
        Ask the kitchen for a change
      </button>
      {open && (
        <SayDialog ticketId={ticket.id} kind="change" title={`KOT ${ticket.number}`} label="What should be different?" hint="For example: no onions on the paneer tikka, if it is not too late." onClose={() => setOpen(false)} />
      )}
    </>
  );
}

/** A course, or something held back: send it now, or choose when. */
function SendLater({ ticket }: { ticket: Ticket }) {
  const [planning, setPlanning] = useState(false);
  const release = useAct(() => post(`tickets/${ticket.id}/release`));
  const plan = useAct((due_at: string | null) => post(`tickets/${ticket.id}/plan`, { due_at }), () => setPlanning(false));
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Button kind="main" disabled={release.isPending} onClick={() => release.mutate()}>
        Send to the kitchen now
      </Button>
      <Button onClick={() => setPlanning(true)}>{ticket.waits_for === "time" ? "Change the time" : "Send at a time"}</Button>
      <Problem error={release.error} />
      {planning && (
        <Dialog title="When does it go to the kitchen?" onClose={() => setPlanning(false)}>
          <Form className="grid gap-4" onSubmit={({ due_at }) => plan.mutate(due_at || "?")}>
            <Field label="Goes to the kitchen at" name="due_at" type="datetime-local" error={plan.error} />
            <Problem error={plan.error} />
            {ticket.waits_for === "time" && (
              <Button disabled={plan.isPending} onClick={() => plan.mutate(null)}>
                No time, I send it myself
              </Button>
            )}
            <Actions onClose={() => setPlanning(false)} busy={plan.isPending} label="Save" />
          </Form>
        </Dialog>
      )}
    </div>
  );
}

function ChangeAllergies({ order, onClose }: { order: Order; onClose: () => void }) {
  const [notes, setNotes] = useState(order.allergies);
  const [seat, setSeat] = useState("");
  const save = useAct(() => call("PUT", `orders/${order.id}/allergies`, { allergies: notes }), onClose);
  return (
    <Dialog title="Allergies" onClose={onClose}>
      <Form className="grid gap-4" onSubmit={() => save.mutate()}>
        <p className="text-quiet">The kitchen sees this at once, also for dishes it already has.</p>
        <Allergies notes={notes} seats={order.tickets.flatMap((ticket) => ticket.lines.flatMap((line) => line.seat ?? []))} onChange={setNotes} />
        <div className="flex items-end gap-2">
          <Field label="One seat only" name="seat" type="number" min={1} max={99} inputMode="numeric" value={seat} onChange={(event) => setSeat(event.target.value)} />
          <Button
            disabled={!/^[1-9]\d?$/.test(seat) || seat in notes}
            onClick={() => {
              setNotes({ ...notes, [seat]: "" });
              setSeat("");
            }}
          >
            Add seat
          </Button>
        </div>
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label="Save" />
      </Form>
    </Dialog>
  );
}

/** Several bills for the same guests: a new bill, dishes to another order, or two orders into one. */
export function BillsDialog({ order, onClose, to = (id) => `/orders/${id}` }: { order: Order; onClose: () => void; to?: (orderId: number) => string }) {
  const go = useNavigate();
  const [how, setHow] = useState<"split" | "move" | "join">("split");
  const [counts, setCounts] = useState<Record<number, number>>({});
  const [other, setOther] = useState("");
  const [key] = useState(newKey);
  const { data } = useLive<{ orders: OrderRow[] }>("orders?status=open");
  const others = (data?.orders.filter((one) => one.id !== order.id && !one.is_billed) ?? []).toSorted((a, b) => Number(b.table_id === order.table_id) - Number(a.table_id === order.table_id));
  const lines = order.tickets.flatMap((ticket) => ticket.lines).filter((line) => line.status !== "cancelled" && !line.part_of);
  const items = lines.filter((line) => counts[line.id]).map((line) => ({ line_id: line.id, quantity: counts[line.id] }));
  const act = useAct(
    () => post<Order>(`orders/${order.id}/${{ split: "split", move: "move-dishes", join: "join" }[how]}`, { ...(how === "split" ? { key } : { to: Number(other) }), ...(how !== "join" && { items }) }),
    (result) => {
      onClose();
      go(to(result.id));
    },
  );
  return (
    <Dialog title="Split or join bills" onClose={onClose}>
      <Form className="grid gap-4" onSubmit={() => act.mutate()}>
        <Segments
          label="What to do"
          value={how}
          onChange={setHow}
          options={[
            { value: "split", name: "New bill" },
            { value: "move", name: "Move dishes" },
            { value: "join", name: "Join orders" },
          ]}
        />
        {how !== "split" &&
          (data && !others.length ? (
            <p className="text-quiet">There is no other open order without a bill.</p>
          ) : (
            <Choice label={how === "join" ? "Join with" : "To which order"} name="to" value={other} onChange={(event) => setOther(event.target.value)}>
              <option value="">Choose an order</option>
              {others.map((one) => (
                <option key={one.id} value={one.id}>
                  {placeOf(one)}, #{one.id}, {rupees(one.total)}
                </option>
              ))}
            </Choice>
          ))}
        {how === "join" ? (
          <p className="text-quiet">Everything ordered goes on one bill, and the kitchen keeps cooking.</p>
        ) : (
          <>
            <p className="text-quiet">Choose what goes {how === "split" ? "on the new bill" : "to the other order"}.</p>
            <ul className="divide-y divide-line">
              {lines.map((line) => (
                <li key={line.id} className="flex items-center justify-between gap-3 py-2">
                  <LineText line={line} />
                  <Stepper label={`${line.name} to move`} min={0} max={line.quantity} value={counts[line.id] ?? 0} onChange={(n) => setCounts({ ...counts, [line.id]: n })} />
                </li>
              ))}
            </ul>
          </>
        )}
        <Problem error={act.error} />
        <Actions onClose={onClose} busy={act.isPending || (how !== "join" && !items.length) || (how !== "split" && !other)} label={{ split: "Make a new bill", move: "Move dishes", join: "Join orders" }[how]} />
      </Form>
    </Dialog>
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
          {line.amount !== undefined && !line.part_of && <span className="ml-2 text-quiet tabular-nums">{rupees(line.amount)}</span>}
        </span>
      </span>
      {line.options.length > 0 && <span className="block text-base text-quiet">{line.options.map((option) => option.name).join(", ")}</span>}
      {line.seat && <span className="block text-base text-quiet">Seat {line.seat}</span>}
      {line.note && <span className="block text-base">“{line.note}”</span>}
      {line.cancel_reason && (
        <span className="block text-base text-quiet">
          {line.refused && "The kitchen cannot make it: "}
          {line.cancel_reason}
        </span>
      )}
      {children}
    </span>
  );
}

function CancelDishes({ order, lines, direct, onClose, onAsked }: { order: Order; lines: OrderLine[]; direct: boolean; onClose: () => void; onAsked: () => void }) {
  const [counts, setCounts] = useState<Record<number, number>>({});
  const items = lines.filter((line) => counts[line.id]).map((line) => ({ line_id: line.id, quantity: counts[line.id] }));
  const cancel = useAct(
    (values: Record<string, string>) =>
      post<{ status?: string } | null>(`orders/${order.id}/${direct ? "cancel-dishes" : "ask-to-cancel"}`, { items, reason: values.reason, ...onTheSpot(values) }),
    (result) => {
      if (!direct && result?.status === "waiting") onAsked();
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

type AskProps = { order: Order; direct: boolean; onClose: () => void; onAsked: () => void };
/** What a Manager does at once, a waiter asks for. */
function useAsking({ order, direct, onClose, onAsked }: AskProps, path: string, ask: string) {
  return useAct(
    ({ id, body }: { id: Record<string, number>; body: Record<string, string> }) =>
      direct ? post<{ status?: string }>(`orders/${order.id}/${path}`, id) : post<{ status?: string }>(`orders/${order.id}/${ask}`, { ...id, reason: body.reason, ...onTheSpot(body) }),
    (result) => {
      if (!direct && result.status === "waiting") onAsked();
      onClose();
    },
  );
}
const Asking = ({ error }: { error: ApiError | null }) => (
  <>
    <Field label="Reason" name="reason" autoComplete="off" error={error} hint="A Manager decides." />
    <OnTheSpot error={error} />
  </>
);

function GiveAway(props: AskProps) {
  const { order, direct, onClose } = props;
  const { data } = useLive<Waiters>("waiters");
  const give = useAsking(props, "waiter", "ask-to-hand-over");
  return (
    <Dialog title="Change waiter" onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(body) => give.mutate({ id: { waiter_id: Number(body.waiter_id) }, body })}>
        <Choice label="New waiter" name="waiter_id" error={give.error} hint={direct ? `${order.waiter.name} stops seeing this order at once.` : undefined}>
          {data?.waiters
            .filter((person) => person.id !== order.waiter.id)
            .map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
        </Choice>
        {!direct && <Asking error={give.error} />}
        <Problem error={give.error} />
        <Actions onClose={onClose} busy={give.isPending} label={direct ? "Change waiter" : "Ask to change"} />
      </Form>
    </Dialog>
  );
}

function MoveTable(props: AskProps) {
  const { order, direct, onClose } = props;
  const { data } = useLive<{ tables: Table[] }>("tables");
  const free = data?.tables.filter((table) => table.state === "free") ?? [];
  const move = useAsking(props, "table", "ask-to-move");
  return (
    <Dialog title={`Move the guests of ${placeOf(order)}`} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(body) => move.mutate({ id: { table_id: Number(body.table_id) }, body })}>
        <Choice label="To table" name="table_id" error={move.error} hint={data && !free.length ? "No table is free." : undefined}>
          {free.map((table) => (
            <option key={table.id} value={table.id}>
              {table.name} ({table.seats} seats)
            </option>
          ))}
        </Choice>
        {!direct && <Asking error={move.error} />}
        <Problem error={move.error} />
        <Actions onClose={onClose} busy={move.isPending || !free.length} label={direct ? "Move" : "Ask to move"} />
      </Form>
    </Dialog>
  );
}
