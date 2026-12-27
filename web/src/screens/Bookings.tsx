import { Check, TriangleAlert, Users, X } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { type ApiError, call, newKey } from "../api";
import { Matches } from "../customers";
import { useAct, useLive } from "../live";
import { say, sayWhy } from "../toast";
import { Button, Card, Choice, Dialog, dayTime, Field, Foot, Form, Loading, Menu, MenuItem, Pills, Problem, post, rupees, Skeleton, TextArea } from "../ui";
import { dateOf, t, timeOf, workingDay } from "../words";
import { BookingDialog } from "./BookingDialog";
import type { Deposit } from "./Deposit";
import { SourceMark } from "./OrderDialog";

type Status = "asked" | "confirmed" | "seated" | "completed" | "no_show" | "cancelled" | "declined";
export type Booking = {
  id: number;
  status: Status;
  starts_at: string;
  guests: number;
  table: { id: number; name: string; label: string; seats: number } | null;
  name: string;
  phone: string;
  email: string;
  note: string;
  made_by: string;
  order_id: number | null;
  order_number: string;
  end_reason: string;
  whatsapp: string;
  /** Made on the website, not by the staff. */
  by_guest: boolean;
  ended_by_guest: boolean;
  deposit: Deposit | null;
};

const bad = "bg-destructive/10 text-destructive";
/** Every state of a booking, and where it can go from there. A request we said no to is just cancelled for the staff. */
export const STATES: Record<Status, { name: string; look: string; next: Status[] }> = {
  asked: { name: t("Reserved"), look: "bg-secondary text-muted-foreground", next: ["confirmed", "seated", "cancelled", "no_show"] },
  confirmed: { name: t("Confirmed"), look: "bg-primary/10 text-primary", next: ["seated", "cancelled", "no_show"] },
  seated: { name: t("Arrived"), look: "bg-success/10 text-success", next: ["completed", "cancelled"] },
  completed: { name: t("Completed"), look: "bg-muted text-muted-foreground", next: [] },
  cancelled: { name: t("Cancelled"), look: bad, next: [] },
  no_show: { name: t("No show"), look: bad, next: [] },
  declined: { name: t("Cancelled"), look: bad, next: [] },
};
const CHOICES: Status[] = ["asked", "confirmed", "seated", "completed", "cancelled", "no_show"];

export const useStatus = (done?: (booking: Booking) => void) =>
  useAct(({ id, status }: { id: number; status: Status }) => post<Booking>(`bookings/${id}/status`, { status }), done);
export const tableOf = (table: NonNullable<Booking["table"]>) => table.label || t("Table {name}", { name: table.name });
export const guestName = (booking: Booking) => booking.name || t("Guest");
export const Way = ({ booking }: { booking: Booking }) => <SourceMark online={booking.by_guest} />;

/** Opens a booking over the page one is on. A message leads there as well. */
export function useBookingWindow() {
  const [asked, setAsked] = useSearchParams();
  return {
    id: Number(asked.get("booking")),
    open: (id?: number) => setAsked((now) => (id ? now.set("booking", String(id)) : now.delete("booking"), now), { replace: true }),
  };
}

const PROBLEMS = {
  no_hours: t("Guests cannot book on your website yet because no opening hours are set. Booking times come from them."),
  no_tables: t("Guests cannot book on your website yet because the floor plan has no tables in use."),
};
/** Why nobody can book on the website, although it is switched on. */
export const NoBookings = ({ why }: { why: keyof typeof PROBLEMS }) => (
  <p role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
    <TriangleAlert aria-hidden className="size-4 shrink-0 text-warning" />
    {PROBLEMS[why]}
    {why === "no_hours" && (
      <Link to="/website" className="font-medium underline underline-offset-4">
        {t("Set opening hours")}
      </Link>
    )}
  </p>
);

export function BookingsScreen() {
  const { data, error } = useLive<{ bookings: Booking[]; setup: "" | keyof typeof PROBLEMS }>("bookings?all_days=true");
  const [way, setWay] = useState<"all" | "online" | "staff">("all");
  const [adding, setAdding] = useState(false);
  const shown = data?.bookings.filter((one) => way === "all" || one.by_guest === (way === "online")) ?? [];
  const isAhead = (one: Booking) => dateOf(one.starts_at) >= workingDay();
  const parts = [
    { name: "", rows: shown.filter(isAhead) },
    { name: t("Earlier reservations"), rows: shown.filter((one) => !isAhead(one)).reverse() },
  ].filter(({ rows }) => rows.length);
  return (
    <div className="flex flex-col gap-6">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-[32px] leading-normal">{t("Reservations")}</h1>
          <p className="text-sm text-muted-foreground">{t("Upcoming bookings across all floors")}</p>
        </div>
        <Button kind="main" size="small" onClick={() => setAdding(true)}>
          {t("New reservation")}
        </Button>
      </header>
      {data?.setup && <NoBookings why={data.setup} />}
      <Pills
        label={t("Which reservations")}
        value={way}
        onChange={setWay}
        options={[
          { value: "all", name: t("All") },
          { value: "online", name: t("Online") },
          { value: "staff", name: t("Offline / walk-in") },
        ]}
      />
      <Card className="gap-4! divide-y divide-border px-2!">
        {!data ? (
          error ? (
            <Loading error={error} />
          ) : (
            <div className="flex flex-col gap-2 p-4">
              {[1, 2, 3, 4].map((n) => (
                <Skeleton key={n} className="h-14 rounded-lg" />
              ))}
            </div>
          )
        ) : shown.length ? (
          parts.map(({ name, rows }) => (
            <section key={name} aria-label={name || t("Upcoming reservations")} className="divide-y divide-border">
              {name && <h2 className="px-4 pt-3 pb-2 text-sm font-medium text-muted-foreground">{name}</h2>}
              {rows.map((booking) => (
                <BookingRow key={booking.id} booking={booking} />
              ))}
            </section>
          ))
        ) : (
          <div className="flex flex-col items-center gap-2 py-16 text-center text-sm">
            <p className="font-medium">{t("No reservations yet")}</p>
            <p className="text-muted-foreground">{t("Add a booking to hold a table for a guest.")}</p>
          </div>
        )}
      </Card>
      {adding && <BookingForm onClose={() => setAdding(false)} />}
    </div>
  );
}

function BookingRow({ booking }: { booking: Booking }) {
  const { open } = useBookingWindow();
  const move = useStatus();
  const set = (status: Status) => move.mutate({ id: booking.id, status }, { onError: sayWhy });
  const { name, look, next } = STATES[booking.status];
  const who = guestName(booking);
  const over = !next.length && (booking.deposit?.held ?? 0) > 0; // or nobody ever gives it back
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3 max-sm:flex-col max-sm:items-stretch max-sm:gap-2">
      <button type="button" title={t("Manage booking")} onClick={() => open(booking.id)} className="flex flex-col text-left transition hover:opacity-80">
        <span className="flex items-center gap-2 text-sm font-medium">
          {who} <Way booking={booking} />
        </span>
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          <Users aria-hidden className="size-3" />
          {[
            t("{guestCount} guests", { guestCount: booking.guests }),
            booking.table && tableOf(booking.table),
            booking.phone,
            over && t("{held} deposit still held", { held: rupees(booking.deposit!.held) }),
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </button>
      <div className="flex items-center gap-3 max-sm:justify-between">
        <time dateTime={booking.starts_at} className="text-sm text-muted-foreground tabular-nums">
          {dayTime(booking.starts_at)}
        </time>
        {booking.status === "asked" && (
          <div className="flex items-center gap-1">
            <Button
              kind="soft"
              size="small-icon"
              className="text-success! hover:bg-success/10!"
              title={t("Accept reservation")}
              aria-label={t("Accept reservation for {name}", { name: who })}
              disabled={move.isPending}
              onClick={() => set("confirmed")}
            >
              <Check aria-hidden />
            </Button>
            <Button
              kind="soft"
              size="small-icon"
              className="text-destructive! hover:bg-destructive/10!"
              title={t("Reject reservation")}
              aria-label={t("Reject reservation for {name}", { name: who })}
              disabled={move.isPending}
              onClick={() => set("cancelled")}
            >
              <X aria-hidden />
            </Button>
          </div>
        )}
        <Menu
          label={t("{name}: {state}", { name: who, state: name })}
          button={name}
          look={`rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap ${look}`}
          className="min-w-32"
        >
          {(shut) =>
            CHOICES.map((status) => (
              <MenuItem key={status} disabled={!next.includes(status)} onClick={() => (shut(), set(status))}>
                {STATES[status].name}
              </MenuItem>
            ))
          }
        </Menu>
      </div>
    </div>
  );
}

type FreeTable = NonNullable<Booking["table"]> & { taken: boolean };
/** The next quarter of an hour that is at least an hour away. */
const soon = () => {
  const quarter = 900_000;
  const at = new Date(Math.ceil((Date.now() + 4 * quarter) / quarter) * quarter).toISOString();
  return `${dateOf(at)}T${timeOf(at)}`;
};

/** Writes a booking down, or changes one whose guests have not come yet. */
export function BookingForm({ booking, onClose }: { booking?: Booking; onClose: (saved?: boolean) => void }) {
  const [key] = useState(newKey);
  const was = booking && `${dateOf(booking.starts_at)}T${timeOf(booking.starts_at)}`;
  const [at, setAt] = useState(was ?? soon);
  const [who, setWho] = useState({ name: booking?.name ?? "", phone: booking?.phone ?? "", email: booking?.email ?? "" });
  const [known, setKnown] = useState(booking?.phone ?? "");
  const [tableId, setTableId] = useState(String(booking?.table?.id ?? ""));
  const asks = new URLSearchParams({ starts_at: at, ...(booking && { booking: String(booking.id) }) });
  const { data } = useLive<{ tables: FreeTable[] }>(`bookings/free-tables?${asks}`, { on: Boolean(at), keep: true });
  const save = useAct<Record<string, string>, unknown>(
    ({ guests, note }) => {
      const body = { ...who, note, guests: Number(guests), starts_at: at === was ? booking!.starts_at : at || null, table_id: Number(tableId) || null };
      return booking ? call("PUT", `bookings/${booking.id}`, body) : post("bookings", { key, ...body });
    },
    () => {
      say(booking ? t("Booking changed") : t("Reservation added for {customerName}", { customerName: who.name }));
      onClose(true);
    },
  );
  const error: ApiError | null = save.error;
  // What it already has stays possible, even if somebody put two bookings closer together than an hour.
  const tables = (data?.tables ?? []).map((table) => ({ ...table, taken: table.taken && !(at === was && table.id === booking?.table?.id) }));
  const taken = tables.some((table) => String(table.id) === tableId && table.taken);
  const digits = who.phone.replace(/\D/g, "");
  return (
    <Dialog title={booking ? t("Change booking") : t("New reservation")} onClose={() => onClose()}>
      <Form className="flex flex-col gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field
          label={t("Customer name")}
          name="name"
          value={who.name}
          onChange={(event) => setWho({ ...who, name: event.target.value })}
          autoComplete="off"
          maxLength={120}
          autoFocus
          error={error}
        />
        <div className="grid grid-cols-2 items-start gap-4">
          <div className="flex flex-col gap-2">
            <Field
              label={t("Phone")}
              name="phone"
              type="tel"
              value={who.phone}
              onChange={(event) => setWho({ ...who, phone: event.target.value })}
              autoComplete="off"
              error={error}
            />
            {digits.length >= 4 && who.phone !== known && (
              <Matches
                text={digits}
                onPick={(guest) => {
                  setWho({ name: guest.name, phone: guest.phone, email: guest.email });
                  setKnown(guest.phone);
                }}
              />
            )}
          </div>
          <Field label={t("Guests")} name="guests" type="number" min={1} max={500} defaultValue={booking?.guests ?? 2} error={error} />
        </div>
        <Field label={t("Date & time")} name="starts_at" type="datetime-local" value={at} onChange={(event) => setAt(event.target.value)} error={error} />
        <div className="flex flex-col gap-2">
          <Choice
            label={t("Table (optional)")}
            name="table_id"
            value={tableId}
            onChange={(event) => setTableId(event.target.value)}
            aria-invalid={taken || undefined}
            error={error}
          >
            <option value="">{t("No table assigned yet")}</option>
            {tables.map((table) => (
              <option key={table.id} value={table.id} disabled={table.taken}>
                {table.taken
                  ? t("{table} · {capacity} seats · taken", { table: tableOf(table), capacity: table.seats })
                  : t("{table} · {capacity} seats", { table: tableOf(table), capacity: table.seats })}
              </option>
            ))}
          </Choice>
          {taken && (
            <p role="alert" className="text-xs text-destructive">
              {t("This table is already taken at that time. Bookings need an hour free before and after.")}
            </p>
          )}
        </div>
        <TextArea label={t("Special requests")} name="note" defaultValue={booking?.note} maxLength={300} error={error} />
        <Problem error={error} />
        <Foot>
          <Button type="submit" kind="main" disabled={save.isPending || taken || !who.name.trim() || !at}>
            {save.isPending ? t("Saving…") : booking ? t("Save changes") : t("Save reservation")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

/** The booking a message or a tap asked for, over whatever page is open. */
export function BookingWindow() {
  const { id, open } = useBookingWindow();
  return id > 0 ? <BookingDialog key={id} bookingId={id} onClose={() => open()} /> : null;
}
