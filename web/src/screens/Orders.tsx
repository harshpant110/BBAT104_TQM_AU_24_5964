import { type ReactNode, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { type ApiError, call, type LineStatus, newKey, type Order, type OrderLine, type OrderRow, type Table, type Talk } from "../api";
import { Reach } from "../customers";
import { useAct, useLive, useTick } from "../live";
import { useMe } from "../session";
import { OnTheSpot, onTheSpot } from "../OnTheSpot";
import { PrintSoFar } from "../printing";
import { Reason } from "../ready";
import { Actions, Button, Choice, clock, Dialog, Field, FoodMark, Form, Loading, Mark, PageHead, post, Problem, rupees, Segments, Stepper, type Tone, when } from "../ui";
import { NoteIssue } from "./Feedback";
import { AnswerTicket, Phones } from "./GuestOrders";
import { Allergies } from "./PickDishes";
import { forHowLong, type Waiters } from "./Tables";
import { said, t } from "../words";

export const placeOf = (order: { place: string; id: number; guest_name?: string }) =>
  order.place === "Takeaway" ? t("Takeaway {guest_name}", { guest_name: order.guest_name || order.id }) : said(order.place);

/** What an order is, to look for: at a table or to take away, and who took it. */
export const KINDS = [
  { value: "", name: t("Every kind") },
  { value: "dine_in", name: t("At a table") },
  { value: "takeaway", name: t("Takeaway") },
  { value: "online", name: t("Ordered by guests online") },
  { value: "staff", name: t("Taken by the staff") },
] as const;
export type Kind = (typeof KINDS)[number]["value"];
export const isKind = (kind: Kind, order: OrderRow) => !kind || order.kind === kind || (order.source === "staff" ? "staff" : "online") === kind;
export const KindChoice = ({ value, onChange }: { value: Kind; onChange: (kind: Kind) => void }) => (
  <Choice label={t("Kind of order")} name="of" value={value} onChange={(event) => onChange(event.target.value as Kind)}>
    {KINDS.map((kind) => (
      <option key={kind.value} value={kind.value}>
        {kind.name}
      </option>
    ))}
  </Choice>
);
/** Where an order came from, when it was not the staff. */
export const cameFrom = (order: Pick<OrderRow, "source"> & Partial<OrderRow>) => ({ staff: "", website: t(" · website"), kiosk: t(" · kiosk"), software: "", platform: "" })[order.source] || (order.came_from && ` · ${order.came_from}`);

type Filters = { status: string; of: Kind; text: string; waiter: string; table: string; since: string; until: string };
const NO_FILTERS: Filters = { status: "open", of: "", text: "", waiter: "", table: "", since: "", until: "" };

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
      <PageHead title={t("Orders")} />
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Segments
          label={t("Which orders")}
          value={filters.status}
          onChange={(status) => change({ status })}
          options={[
            { value: "open", name: t("Open") },
            { value: "closed", name: t("Completed") },
            { value: "cancelled", name: t("Cancelled") },
            { value: "", name: t("All") },
          ]}
        />
        <div className="min-w-48 flex-1">
          <Field
            label={t("Order number, KOT, table or guest")}
            name="text"
            type="search"
            value={filters.text}
            onChange={(event) => change({ text: event.target.value })}
            onKeyDown={(event) => event.key === "Enter" && /^(kot|#)?\s*\d+$/i.test(filters.text.trim()) && find.mutate(filters.text.trim())}
          />
        </div>
        <KindChoice value={filters.of} onChange={(of) => change({ of })} />
      </div>
      {seesAll && (
        <details className="mb-5" open={Boolean(filters.waiter || filters.table || filters.since || filters.until) || undefined}>
          <summary className="min-h-11 py-2 font-medium text-accent">{t("Filter by waiter, table or date")}</summary>
          <div className="mt-2 grid gap-3 sm:grid-cols-4">
            <Choice label={t("Waiter")} name="waiter" value={filters.waiter} onChange={(event) => change({ waiter: event.target.value })}>
              <option value="">{t("Everyone")}</option>
              {waiters.data?.waiters.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </Choice>
            <Choice label={t("Table")} name="table" value={filters.table} onChange={(event) => change({ table: event.target.value })}>
              <option value="">{t("All tables")}</option>
              {tables.data?.tables.map((table) => (
                <option key={table.id} value={table.id}>
                  {table.name}
                </option>
              ))}
            </Choice>
            <Field label={t("From")} name="since" type="date" value={filters.since} onChange={(event) => change({ since: event.target.value })} />
            <Field label={t("Until")} name="until" type="date" value={filters.until} onChange={(event) => change({ until: event.target.value })} />
          </div>
        </details>
      )}
      {!data ? (
        <Loading error={error} />
      ) : data.orders.length === 0 ? (
        <p className="text-quiet">{filters.status === "open" ? t("No open orders.") : t("No orders found.")}</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
          {data.orders.map((order) => (
            <li key={order.id}>
              <Link to={`/orders/${order.id}`} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-raised sm:grid-cols-[12rem_1fr_auto]">
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{placeOf(order)}</span>
                  <span className="block text-base text-quiet">
                    #{order.id} · {said(order.waiter.name)}
                    {WAYS[order.way]}
                    {cameFrom(order)}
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
        {t("Newer")}
      </Button>
      <span className="text-quiet">{t("Page {page}", { page })}</span>
      <Button disabled={!more} onClick={() => onChange(page + 1)}>
        {t("Older")}
      </Button>
    </div>
  );
}

const WAYS = { "": "", phone: t(" · by phone"), car: t(" · car outside") };

export function Stage({ order }: { order: OrderRow }) {
  if (order.status === "cancelled") return <Mark tone="bad">{t("Cancelled")}</Mark>;
  if (order.status === "closed") return <Mark tone="quiet">{t("Completed")}</Mark>;
  const { waiting, later, kitchen, ready, served } = order.progress;
  if (order.called_at) return <Mark tone="accent">{t("Asks for a waiter")}</Mark>;
  if (waiting) return <Mark tone="accent">{t("Guests ordered {waiting}", { waiting })}</Mark>;
  if (ready) return <Mark tone="accent">{t("{ready} ready to {serve}", { ready, serve: order.kind === "takeaway" ? t("hand over") : t("serve") })}</Mark>;
  if (order.is_paid) return <Mark tone="good">{t("Paid")}</Mark>;
  if (order.is_billed) return <Mark>{t("Billed")}</Mark>;
  if (order.bill_asked) return <Mark tone="accent">{t("Waiting for the bill")}</Mark>;
  if (kitchen) return <Mark>{t("{kitchen} in the kitchen", { kitchen })}</Mark>;
  if (later) return <Mark>{t("{later} for later", { later })}</Mark>;
  return <Mark tone="quiet">{served ? t("All served") : t("Nothing ordered")}</Mark>;
}

export const STEP: Record<LineStatus, { name: string; tone: Tone }> = {
  waiting: { name: t("Waiting"), tone: "accent" },
  new: { name: t("Sent"), tone: "quiet" },
  accepted: { name: t("Accepted"), tone: "quiet" },
  cooking: { name: t("Cooking"), tone: "plain" },
  ready: { name: t("Ready"), tone: "accent" },
  served: { name: t("Served"), tone: "good" },
  cancelled: { name: t("Cancelled"), tone: "bad" },
};

type Doing = "join" | "dishes" | "order" | "waiter" | "table" | "phones" | "issue" | "allergies" | "bills" | null;
type Ticket = Order["tickets"][number];
const HELD = ["course", "hold", "time"];
const nameOf = (ticket: Ticket) =>
  ticket.number
    ? t("KOT {number}{station}", { number: ticket.number, station: ticket.station && `, ${ticket.station}` })
    : ticket.waits_for === "course"
      ? t("{course}, not sent yet", { course: ticket.course })
      : ticket.waits_for === "hold"
        ? t("On hold")
        : ticket.waits_for === "time"
          ? t("Planned for {due_at}", { due_at: new Date(ticket.due_at!).toDateString() === new Date().toDateString() ? clock(ticket.due_at!) : when(ticket.due_at!) })
          : t("New from the guests");

export function OrderScreen() {
  useTick(30_000);
  const { orderId } = useParams();
  const me = useMe();
  const go = useNavigate();
  const { data: order, error } = useLive<Order>(`orders/${orderId}`);
  const [asks] = useSearchParams(); // the list of tables opens what somebody chose there
  const [doing, setDoing] = useState<Doing>((asks.get("do") as Doing) ?? null);
  const [key] = useState(newKey);
  const [notice, setNotice] = useState("");
  const [more, setMore] = useState(false);
  const serve = useAct((line_ids: number[] | null) => post(`orders/${orderId}/serve`, { line_ids }));
  const askBill = useAct(() => post(`orders/${orderId}/ask-bill`));
  const called = useAct(() => post(`orders/${orderId}/called`));
  const beside = useAct(() => post<Order>(`orders/${orderId}/beside`, { key }), (next) => go(`/orders/${next.id}/add`));
  if (error?.code === "not_found") {
    return (
      <>
        <PageHead title={t("Order not found")} />
        <p className="mb-4 text-quiet">{t("It does not exist, or it was given to someone else.")}</p>
        <Link to="/orders" className="text-accent underline">
          {t("Your orders")}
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
  const asked = () => setNotice(t("A Manager is asked. You see the answer here as soon as they decide."));
  const allergies = Object.entries(order.allergies);
  return (
    <>
      <PageHead title={placeOf(order)}>
        <Stage order={order} />
      </PageHead>
      <p className="mb-6 text-quiet">
        {t("Order #{id} · {name}{WAYS}{guests}", { id: order.id, name: said(order.waiter.name), WAYS: WAYS[order.way], guests: order.guests && ` · ${order.guests} ${order.guests === 1 ? t("guest") : t("guests")}`})}
        {order.guest_phone && (
          <>
            {" · "}
            <Reach phone={order.guest_phone} whatsapp={order.whatsapp} />
          </>
        )}
        {order.customer && (
          <>
            {" · "}
            <Link to={`/customers/${order.customer.id}`} className="text-accent underline">
              {order.customer.name}
            </Link>
          </>
        )}
        {" · "}
        {order.status === "open" ? t("{opened_at} ago", { opened_at: forHowLong(order.opened_at) }) : when(order.opened_at)}
      </p>
      {order.joined_into ? (
        <p className="mb-6">
          {t("Joined with ")}
          <Link to={`/orders/${order.joined_into}`} className="text-accent underline">
            {t("order #{joined_into}", { joined_into: order.joined_into })}
          </Link>
          .
        </p>
      ) : (
        order.cancel_reason && <p className="mb-6">{t("Cancelled: {cancel_reason}", { cancel_reason: order.cancel_reason })}</p>
      )}
      {order.related.length > 0 && (
        <p className="mb-6">
          {t("Other bills of these guests: ")}
          {order.related.map((other, i) => (
            <span key={other.id}>
              {i > 0 && ", "}
              <Link to={`/orders/${other.id}`} className="text-accent underline">
                #{other.id}
              </Link>{" "}
              <span className="text-quiet">{other.is_paid ? t("paid") : other.status}</span>
            </span>
          ))}
        </p>
      )}
      {order.note && <p className="mb-6">“{order.note}”</p>}
      {allergies.length > 0 && (
        <div className="mb-6 rounded-lg border border-bad bg-panel p-4">
          <h2 className="text-bad">{t("Allergies")}</h2>
          {allergies.map(([seat, note]) => (
            <p key={seat}>
              {seat && <span className="font-semibold">{t("Seat {seat}:", { seat })} </span>}
              {note}
            </p>
          ))}
        </div>
      )}
      {order.called_at && order.status === "open" && (
        <div role="status" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-accent bg-panel p-4">
          <p className="text-lg font-medium">{t("The guests ask for a waiter, {called_at} ago", { called_at: forHowLong(order.called_at) })}</p>
          {changing && (
            <Button kind="main" disabled={called.isPending} onClick={() => called.mutate()}>
              {t("I am on my way")}
            </Button>
          )}
        </div>
      )}
      {notice && (
        <p role="status" className="mb-6 text-good">
          {notice}
        </p>
      )}
      <Problem error={serve.error ?? askBill.error ?? called.error ?? beside.error} />

      {order.tickets.length === 0 && order.status === "open" && <p className="mb-6">{t("Nothing is sent to the kitchen yet.")}</p>}
      {order.tickets.map((ticket) => (
        <section key={ticket.id} aria-label={nameOf(ticket)} className="mb-6">
          <div className="mb-2 flex flex-wrap items-center gap-x-3">
            <h2>{nameOf(ticket)}</h2>
            <span className="text-quiet">
              {clock(ticket.sent_at)}
              {ticket.by_guest && (ticket.number ? t(", ordered by the guests") : !HELD.includes(ticket.waits_for) && t(", not in the kitchen yet"))}
            </span>
            {ticket.is_priority && <Mark tone="accent">{t("Priority")}</Mark>}
            {ticket.on_hold && <Mark>{t("Set aside by the kitchen")}</Mark>}
            {manages && ticket.number && (
              <a href={`/api/kitchen/tickets/${ticket.id}/slip.pdf`} target="_blank" rel="noreferrer" className="ml-auto text-accent underline">
                {t("Print")}
              </a>
            )}
          </div>
          <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
            {shown(ticket).map((line) => (
              <li key={line.id} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-2.5">
                <LineText line={line} />
                <span className="flex items-center gap-3">
                  {line.status === "ready" && changing ? (
                    <Button kind="main" disabled={serve.isPending} onClick={() => serve.mutate([line.id])} aria-label={t("{name} served", { name: line.name })}>
                      {t("Served")}
                    </Button>
                  ) : (
                    <Mark tone={STEP[line.status].tone}>{HELD.includes(ticket.waits_for) && line.status === "waiting" ? t("Later") : STEP[line.status].name}</Mark>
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
          <span>{t("Dishes at menu price")}</span>
          <span className="tabular-nums">{rupees(order.total)}</span>
        </p>
      )}

      {changing && (
        <div className="sticky bottom-0 -mx-4 flex flex-wrap gap-2 border-t border-line bg-ground px-4 py-3 max-md:bottom-16 md:mx-0 md:px-0">
          {!order.is_billed && (
            <Button kind="main" onClick={() => go("add")}>
              {t("Add dishes")}
            </Button>
          )}
          {order.is_billed && order.table_id && (
            <Button kind="main" disabled={beside.isPending} onClick={() => beside.mutate()}>
              {t("One more round, on a new bill")}
            </Button>
          )}
          {order.progress.ready > 1 && (
            <Button disabled={serve.isPending} onClick={() => serve.mutate(null)}>
              {t("All {ready} {served}", { ready: order.progress.ready, served: order.kind === "takeaway" ? t("handed over") : t("served") })}
            </Button>
          )}
          {live.length > 0 && !order.is_billed && !order.bill_asked && (
            <Button disabled={askBill.isPending} onClick={() => askBill.mutate()}>
              {t("Ask for the bill")}
            </Button>
          )}
          <Button aria-expanded={more} onClick={() => setMore(!more)}>
            {t("Change the order")}
          </Button>
          {more && (
            <div className="flex basis-full flex-wrap gap-2">
              {!order.is_billed && <Button onClick={() => setDoing("allergies")}>{t("Allergies")}</Button>}
              {order.guests_can_join && <Button onClick={() => setDoing("phones")}>{t("Guests’ phones")}</Button>}
              {!order.is_billed && live.length > 0 && <Button onClick={() => setDoing("bills")}>{t("Split or join bills")}</Button>}
              {!order.is_billed && order.table_id && (
                <Button disabled={beside.isPending} onClick={() => beside.mutate()}>
                  {t("One more bill at this table")}
                </Button>
              )}
              {!order.is_billed && live.length > 0 && <PrintSoFar orderId={order.id} />}
              {order.kind === "dine_in" && <Button onClick={() => setDoing("table")}>{t("Move table")}</Button>}
              <Button onClick={() => setDoing("waiter")}>{t("Change waiter")}</Button>
              {!order.is_billed && live.length > 0 && <Button onClick={() => setDoing("dishes")}>{t("Cancel dishes")}</Button>}
              {!order.is_billed && (manages || live.length === 0) && (
                <Button kind="danger" onClick={() => setDoing("order")}>
                  {t("Cancel order")}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
      <button type="button" className="mt-4 min-h-11 text-quiet underline" onClick={() => setDoing("issue")}>
        {t("Note a complaint about this order")}
      </button>
      {doing === "phones" && <Phones orderId={order.id} onClose={close} />}
      {doing === "issue" && <NoteIssue orderId={order.id} onClose={close} />}
      {doing === "dishes" && <CancelDishes order={order} lines={live} direct={manages} onClose={close} onAsked={asked} />}
      {doing === "allergies" && <ChangeAllergies order={order} onClose={close} />}
      {(doing === "bills" || doing === "join") && <BillsDialog order={order} start={doing === "join" ? "join" : "split"} onClose={close} />}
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
                {talk.kind === "delay" && t(", takes longer")}
                {talk.kind === "change" && t(", asks for a change")}:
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
                  <Field label={t("Your answer")} name="text" maxLength={300} autoComplete="off" autoFocus error={answer.error} />
                  <Problem error={answer.error} />
                  <Actions onClose={() => setOpen(null)} busy={answer.isPending} label={t("Answer")} />
                </Form>
              ) : (
                <span className="mt-2 flex flex-wrap gap-2">
                  {kitchen && (
                    <Button disabled={answer.isPending} onClick={() => answer.mutate({ id: talk.id, text: t("Done") })}>
                      {t("Done")}
                    </Button>
                  )}
                  <Button onClick={() => setOpen(talk.id)}>{t("Answer")}</Button>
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
        <Actions onClose={onClose} busy={say.isPending} label={t("Send")} />
      </Form>
    </Dialog>
  );
}

function AskForChange({ ticket }: { ticket: Ticket }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="mt-1 min-h-11 text-quiet underline" onClick={() => setOpen(true)}>
        {t("Ask the kitchen for a change")}
      </button>
      {open && (
        <SayDialog ticketId={ticket.id} kind="change" title={t("KOT {number}", { number: ticket.number })} label={t("What should be different?")} hint={t("For example: no onions on the paneer tikka, if it is not too late.")} onClose={() => setOpen(false)} />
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
        {t("Send to the kitchen now")}
      </Button>
      <Button onClick={() => setPlanning(true)}>{ticket.waits_for === "time" ? t("Change the time") : t("Send at a time")}</Button>
      <Problem error={release.error} />
      {planning && (
        <Dialog title={t("When does it go to the kitchen?")} onClose={() => setPlanning(false)}>
          <Form className="grid gap-4" onSubmit={({ due_at }) => plan.mutate(due_at || "?")}>
            <Field label={t("Goes to the kitchen at")} name="due_at" type="datetime-local" error={plan.error} />
            <Problem error={plan.error} />
            {ticket.waits_for === "time" && (
              <Button disabled={plan.isPending} onClick={() => plan.mutate(null)}>
                {t("No time, I send it myself")}
              </Button>
            )}
            <Actions onClose={() => setPlanning(false)} busy={plan.isPending} label={t("Save")} />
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
    <Dialog title={t("Allergies")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={() => save.mutate()}>
        <p className="text-quiet">{t("The kitchen sees this at once, also for dishes it already has.")}</p>
        <Allergies notes={notes} seats={order.tickets.flatMap((ticket) => ticket.lines.flatMap((line) => line.seat ?? []))} onChange={setNotes} />
        <div className="flex items-end gap-2">
          <Field label={t("One seat only")} name="seat" type="number" min={1} max={99} inputMode="numeric" value={seat} onChange={(event) => setSeat(event.target.value)} />
          <Button
            disabled={!/^[1-9]\d?$/.test(seat) || seat in notes}
            onClick={() => {
              setNotes({ ...notes, [seat]: "" });
              setSeat("");
            }}
          >
            {t("Add seat")}
          </Button>
        </div>
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

/** Several bills for the same guests: a new bill, dishes to another order, or two orders into one. */
export function BillsDialog({ order, onClose, start = "split", to = (id) => `/orders/${id}` }: { order: Order; onClose: () => void; start?: "split" | "join"; to?: (orderId: number) => string }) {
  const go = useNavigate();
  const [how, setHow] = useState<"split" | "move" | "join">(start);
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
    <Dialog title={t("Split or join bills")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={() => act.mutate()}>
        <Segments
          label={t("What to do")}
          value={how}
          onChange={setHow}
          options={[
            { value: "split", name: t("New bill") },
            { value: "move", name: t("Move dishes") },
            { value: "join", name: t("Join orders") },
          ]}
        />
        {how !== "split" &&
          (data && !others.length ? (
            <p className="text-quiet">{t("There is no other open order without a bill.")}</p>
          ) : (
            <Choice label={how === "join" ? t("Join with") : t("To which order")} name="to" value={other} onChange={(event) => setOther(event.target.value)}>
              <option value="">{t("Choose an order")}</option>
              {others.map((one) => (
                <option key={one.id} value={one.id}>
                  {placeOf(one)}, #{one.id}, {rupees(one.total)}
                </option>
              ))}
            </Choice>
          ))}
        {how === "join" ? (
          <p className="text-quiet">{t("Everything ordered goes on one bill, and the kitchen keeps cooking.")}</p>
        ) : (
          <>
            <p className="text-quiet">{t("Choose what goes {to}.", { to: how === "split" ? t("on the new bill") : t("to the other order") })}</p>
            <ul className="divide-y divide-line">
              {lines.map((line) => (
                <li key={line.id} className="flex items-center justify-between gap-3 py-2">
                  <LineText line={line} />
                  <Stepper label={t("{name} to move", { name: line.name })} min={0} max={line.quantity} value={counts[line.id] ?? 0} onChange={(n) => setCounts({ ...counts, [line.id]: n })} />
                </li>
              ))}
            </ul>
          </>
        )}
        <Problem error={act.error} />
        <Actions onClose={onClose} busy={act.isPending || (how !== "join" && !items.length) || (how !== "split" && !other)} label={{ split: t("Make a new bill"), move: t("Move dishes"), join: t("Join orders") }[how]} />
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
      {line.seat && <span className="block text-base text-quiet">{t("Seat {seat}", { seat: line.seat })}</span>}
      {line.note && <span className="block text-base">“{line.note}”</span>}
      {line.cancel_reason && (
        <span className="block text-base text-quiet">
          {line.refused && t("The kitchen cannot make it: ")}
          {line.cancel_reason}
        </span>
      )}
      {children}
    </span>
  );
}

const NOT_WANTED = [t("The guest changed their mind"), t("Ordered by mistake"), t("Sold out"), t("It took too long")];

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
    <Dialog title={t("Cancel dishes")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => cancel.mutate(values)}>
        <ul className="divide-y divide-line">
          {lines.map((line) => (
            <li key={line.id} className="flex items-center justify-between gap-3 py-2">
              <LineText line={line} />
              <Stepper label={t("{name} to cancel", { name: line.name })} min={0} max={line.quantity} value={counts[line.id] ?? 0} onChange={(n) => setCounts({ ...counts, [line.id]: n })} />
            </li>
          ))}
        </ul>
        <Reason usual={NOT_WANTED} error={cancel.error} />
        {!direct && <OnTheSpot error={cancel.error} />}
        <Problem error={cancel.error} />
        <Actions onClose={onClose} busy={cancel.isPending || !items.length} label={direct ? t("Cancel these dishes") : t("Ask to cancel")} kind="danger" />
      </Form>
    </Dialog>
  );
}

function CancelOrder({ order, needsReason, onClose }: { order: Order; needsReason: boolean; onClose: () => void }) {
  const cancel = useAct((values: Record<string, string>) => post(`orders/${order.id}/cancel`, { reason: values.reason ?? "" }), onClose);
  return (
    <Dialog title={t("Cancel the order of {order}?", { order: placeOf(order) })} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => cancel.mutate(values)}>
        <p className="text-quiet">{needsReason ? t("The kitchen stops cooking it and the table is free again.") : t("Nothing was sent to the kitchen, so nothing is lost.")}</p>
        {needsReason && <Reason usual={[t("The guests left"), ...NOT_WANTED]} error={cancel.error} />}
        <Problem error={cancel.error} />
        <Actions onClose={onClose} busy={cancel.isPending} label={t("Cancel the order")} kind="danger" />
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
    <Field label={t("Reason")} name="reason" autoComplete="off" error={error} hint={t("A Manager decides.")} />
    <OnTheSpot error={error} />
  </>
);

function GiveAway(props: AskProps) {
  const { order, direct, onClose } = props;
  const { data } = useLive<Waiters>("waiters");
  const give = useAsking(props, "waiter", "ask-to-hand-over");
  return (
    <Dialog title={t("Change waiter")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(body) => give.mutate({ id: { waiter_id: Number(body.waiter_id) }, body })}>
        <Choice label={t("New waiter")} name="waiter_id" error={give.error} hint={direct ? t("{name} stops seeing this order at once.", { name: order.waiter.name }) : undefined}>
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
        <Actions onClose={onClose} busy={give.isPending} label={direct ? t("Change waiter") : t("Ask to change")} />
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
    <Dialog title={t("Move the guests of {order}", { order: placeOf(order) })} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(body) => move.mutate({ id: { table_id: Number(body.table_id) }, body })}>
        <Choice label={t("To table")} name="table_id" error={move.error} hint={data && !free.length ? t("No table is free.") : undefined}>
          {free.map((table) => (
            <option key={table.id} value={table.id}>
              {t("{name} ({seats} seats)", { name: table.name, seats: table.seats })}
            </option>
          ))}
        </Choice>
        {!direct && <Asking error={move.error} />}
        <Problem error={move.error} />
        <Actions onClose={onClose} busy={move.isPending || !free.length} label={direct ? t("Move") : t("Ask to move")} />
      </Form>
    </Dialog>
  );
}

