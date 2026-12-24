import { useState } from "react";
import { useNavigate } from "react-router";
import { call, newKey, type Order } from "../api";
import { Reach } from "../customers";
import { useAct, useLive, useTick } from "../live";
import { NOT_THIS_BOOKING, Reason } from "../ready";
import { useMe } from "../session";
import { Actions, Button, Choice, clock, dayName, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, Section, Segments, type Tone } from "../ui";
import { dateOf, said, t, timeOf } from "../words";
import { type Deposit, DepositPart, depositText } from "./Deposit";

type Status = "asked" | "confirmed" | "seated" | "completed" | "no_show" | "cancelled" | "declined";
export type Booking = {
  id: number;
  status: Status;
  status_name: string;
  starts_at: string;
  guests: number;
  table: { id: number; name: string; seats: number };
  name: string;
  phone: string;
  email: string;
  note: string;
  made_by: string;
  order_id: number | null;
  end_reason: string;
  whatsapp: string;
  /** Made on the website, not by the staff. */
  by_guest: boolean;
  ended_by_guest: boolean;
  is_held: boolean;
  deposit: Deposit | null;
};
const TONES: Record<Status, Tone> = { asked: "accent", confirmed: "good", seated: "plain", completed: "quiet", no_show: "bad", cancelled: "quiet", declined: "quiet" };
const HOLDS = ["asked", "confirmed"];

export function BookingsScreen() {
  useTick(30_000);
  const today = dateOf(new Date().toISOString());
  const [day, setDay] = useState(today);
  const [which, setWhich] = useState<"day" | "month" | "asked">("day");
  const [text, setText] = useState("");
  const [of, setOf] = useState<"" | "online" | "staff">("");
  const me = useMe();
  const names = me.permissions.includes("manage_bookings") || me.permissions.includes("take_orders");
  const [open, setOpen] = useState<Booking | "new" | null>(null);
  const query = new URLSearchParams(text ? { text } : which === "asked" ? { asked: "true" } : { since: day || today });
  if (of) query.set("of", of);
  const { data, error } = useLive<{ bookings: Booking[]; asked: number; money_left: Booking[]; can_change: boolean }>(`bookings?${query}`, { keep: true });
  if (!data) return <Loading error={error} />;
  const coming = data.bookings.filter((booking) => HOLDS.includes(booking.status));
  const rest = data.bookings.filter((booking) => !HOLDS.includes(booking.status));
  const oneDay = which === "day" && !text;
  return (
    <>
      <PageHead title={t("Bookings")}>
        {data.can_change && (
          <Button kind="main" onClick={() => setOpen("new")}>
            {t("New booking")}
          </Button>
        )}
      </PageHead>
      {data.money_left.length > 0 && (
        <Section title={t("Deposits still here for bookings that are over")}>
          <Slots bookings={data.money_left} withDay onOpen={setOpen} />
        </Section>
      )}
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <Segments
          label={t("Which bookings")}
          value={which}
          onChange={setWhich}
          options={[
            { value: "day", name: t("One day") },
            { value: "month", name: t("Month") },
            ...(names ? [{ value: "asked" as const, name: t("To answer"), count: data.asked }] : []),
          ]}
        />
        {which === "day" && (
          <div className="flex items-end gap-2">
            <Field label={t("Day")} name="day" type="date" value={day} onChange={(event) => setDay(event.target.value)} />
            {day !== today && <Button onClick={() => setDay(today)}>{t("Today")}</Button>}
          </div>
        )}
        {which !== "month" && names && (
          <Choice label={t("Made")} name="of" value={of} onChange={(event) => setOf(event.target.value as typeof of)}>
            <option value="">{t("In any way")}</option>
            <option value="online">{t("On the website")}</option>
            <option value="staff">{t("By the staff")}</option>
          </Choice>
        )}
        <div className={names ? "min-w-48 flex-1" : "hidden"}>
          <Field label={t("Name, phone or table")} name="text" type="search" value={text} onChange={(event) => setText(event.target.value.trimStart())} />
        </div>
      </div>
      {oneDay && (
        <p className="mb-4 text-lg">
          {dayName(day || today, { weekday: "long", day: "numeric", month: "long" })}: <strong>{coming.reduce((sum, booking) => sum + booking.guests, 0)}</strong> {t("guests in {coming} {bookings} still to come", { coming: coming.length, bookings: coming.length === 1 ? t("booking") : t("bookings") })}
        </p>
      )}
      {which === "month" && !text ? (
        <Month
          start={day || today}
          today={today}
          onOpen={(chosen) => {
            setDay(chosen);
            setWhich("day");
          }}
        />
      ) : (
        <>
          <Slots bookings={coming} withDay={!oneDay} onOpen={names ? setOpen : undefined} empty={which === "asked" ? t("Nobody waits for an answer.") : oneDay ? "" : t("No bookings found.")} />
          {rest.length > 0 && (
            <div className="mt-8">
              <Section title={t("Seated, done or cancelled")}>
                <Slots bookings={rest} withDay={!oneDay} onOpen={names ? setOpen : undefined} />
              </Section>
            </div>
          )}
        </>
      )}
      {open && (open === "new" ? <BookingForm day={day || today} onClose={() => setOpen(null)} /> : <BookingDialog key={open.id} booking={[...data.bookings, ...data.money_left].find((one) => one.id === open.id) ?? open} mayChange={data.can_change} onClose={() => setOpen(null)} />)}
    </>
  );
}

type DayCount = { day: string; count: number; guests: number; asked: number };
const pad = (number: number) => String(number).padStart(2, "0");

/** A month at a glance: how many come on each day. A tap opens the day. */
function Month({ start, today, onOpen }: { start: string; today: string; onOpen: (day: string) => void }) {
  const [[year, month], setMonth] = useState(() => start.split("-").map(Number) as [number, number]);
  const { data, error } = useLive<{ days: DayCount[] }>(`bookings/month?month=${year}-${pad(month)}-01`, { keep: true });
  const step = (by: number) => {
    const next = new Date(Date.UTC(year, month - 1 + by, 1));
    setMonth([next.getUTCFullYear(), next.getUTCMonth() + 1]);
  };
  const before = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7; // the week begins on Monday
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (!data) return <Loading error={error} />;
  const counts = new Map(data.days.map((row) => [row.day, row]));
  return (
    <section aria-label={t("Bookings of the month")}>
      <div className="mb-3 flex items-center gap-2">
        <Button onClick={() => step(-1)} aria-label={t("The month before")}>
          ←
        </Button>
        <h2 className="min-w-44 text-center text-xl font-semibold" aria-live="polite">
          {dayName(`${year}-${pad(month)}-01`, { month: "long", year: "numeric" })}
        </h2>
        <Button onClick={() => step(1)} aria-label={t("The month after")}>
          →
        </Button>
      </div>
      <ul className="grid grid-cols-7 gap-1">
        {/* 1 January 2024 was a Monday. */}
        {[1, 2, 3, 4, 5, 6, 7].map((number) => (
          <li key={`name${number}`} aria-hidden className="px-1 pb-1 text-center text-base text-quiet">
            {dayName(`2024-01-0${number}`, { weekday: "short" })}
          </li>
        ))}
        {Array.from({ length: before }, (_, i) => (
          <li key={`before${i}`} aria-hidden />
        ))}
        {Array.from({ length }, (_, i) => {
          const day = `${year}-${pad(month)}-${pad(i + 1)}`;
          const found = counts.get(day);
          const says = found ? t("{count} {bookings}, {guests} {guests2}", { count: found.count, bookings: found.count === 1 ? t("booking") : t("bookings"), guests: found.guests, guests2: found.guests === 1 ? t("guest") : t("guests") }) : t("no bookings");
          return (
            <li key={day}>
              <button
                type="button"
                aria-label={`${dayName(day, { weekday: "long", day: "numeric", month: "long" })}: ${says}${found?.asked ? `, ${t("{count} to answer", { count: found.asked })}` : ""}`}
                aria-current={day === today ? "date" : undefined}
                onClick={() => onOpen(day)}
                className={`flex h-full min-h-16 w-full flex-col items-start rounded-md border px-1.5 py-1 text-left hover:bg-raised sm:min-h-20 sm:px-3 sm:py-2 ${found ? "bg-panel" : "text-quiet"} ${day === today ? "border-accent" : "border-line"}`}
              >
                <span className="tabular-nums">{i + 1}</span>
                {found && (
                  <span className="mt-auto leading-tight">
                    <strong className="text-xl tabular-nums">{found.count}</strong>
                    <span className="block text-base text-quiet max-sm:hidden">
                      {found.guests} {found.guests === 1 ? t("guest") : t("guests")}
                    </span>
                    {found.asked > 0 && <span className="block text-base text-accent max-sm:hidden">{t("{count} to answer", { count: found.asked })}</span>}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-quiet">{t("Each number is the bookings of that day. Cancelled ones do not count.")}</p>
    </section>
  );
}

function Slots({ bookings, withDay, empty, onOpen }: { bookings: Booking[]; withDay: boolean; empty?: string; onOpen?: (booking: Booking) => void }) {
  if (!bookings.length) return empty ? <p className="text-quiet">{empty}</p> : null;
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
      {bookings.map((booking) => (
        <li key={booking.id}>
          <button type="button" disabled={!onOpen} onClick={() => onOpen!(booking)} className="grid w-full grid-cols-[6.5rem_1fr_auto] items-center gap-x-4 px-4 py-3 text-left enabled:hover:bg-raised">
            <span>
              <span className="block text-xl font-semibold tabular-nums">{clock(booking.starts_at)}</span>
              {withDay && <span className="block text-base text-quiet">{dayName(dateOf(booking.starts_at), { weekday: "short", day: "numeric", month: "short" })}</span>}
            </span>
            <span className="min-w-0">
              <span className="block truncate font-medium">{booking.name || t("Guest")}</span>
              <span className="block truncate text-base text-quiet">
                {t("Table {name}, {guests} {guests2}{deposit}{note}", { name: booking.table.name, guests: booking.guests, guests2: booking.guests === 1 ? t("guest") : t("guests"), deposit: booking.deposit && ` · ${depositText(booking.deposit)}`, note: booking.note && ` · “${booking.note}”` })}
              </span>
            </span>
            <Mark tone={TONES[booking.status]}>{said(booking.status_name)}</Mark>
          </button>
        </li>
      ))}
    </ul>
  );
}

function BookingDialog({ booking, mayChange, onClose }: { booking: Booking; mayChange: boolean; onClose: () => void }) {
  const me = useMe();
  const go = useNavigate();
  const [key] = useState(newKey);
  const [doing, setDoing] = useState<"" | "change" | "decline" | "cancelled" | "no_show">("");
  const accept = useAct(() => post(`bookings/${booking.id}/answer`, { yes: true }), onClose);
  const seat = useAct(() => post<Order>(`bookings/${booking.id}/seat`, { key }), (order) => go(`/orders/${order.id}`));
  const end = useAct(
    ({ reason = "" }: Record<string, string>) => (doing === "decline" ? post(`bookings/${booking.id}/answer`, { yes: false, reason }) : post(`bookings/${booking.id}/end`, { how: doing, reason })),
    onClose,
  );
  if (doing === "change") return <BookingForm booking={booking} onClose={onClose} />;
  const holds = HOLDS.includes(booking.status);
  const started = Date.parse(booking.starts_at) <= Date.now();
  if (doing) {
    const words = { decline: [t("Decline this request?"), t("Decline")], cancelled: [t("Cancel this booking?"), t("Cancel the booking")], no_show: [t("The guests did not come?"), t("They did not come")] }[doing];
    return (
      <Dialog key={doing} title={words[0]!} onClose={onClose}>
        <Form className="grid gap-4" onSubmit={(values) => end.mutate(values)}>
          <p>
            {t("{name}, {starts_at}, table {name2}. The table is free again.", { name: booking.name || t("Guest"), starts_at: clock(booking.starts_at), name2: booking.table.name })}
          </p>
          {doing !== "no_show" && <Reason label={t("Reason (optional)")} forGuests={NOT_THIS_BOOKING} maxLength={200} hint={t("The guest reads it on the booking page.")} error={end.error} />}
          <Problem error={end.error} />
          <Actions onClose={onClose} busy={end.isPending} label={words[1]!} kind="danger" />
        </Form>
      </Dialog>
    );
  }
  return (
    <Dialog title={booking.name || t("Booking")} onClose={onClose}>
      <p className="text-3xl font-semibold">{clock(booking.starts_at)}</p>
      <p className="mb-4">
        {t("{starts_at}, table {name}, {guests} {guests2}", { starts_at: dayName(dateOf(booking.starts_at), { weekday: "long", day: "numeric", month: "long" }), name: booking.table.name, guests: booking.guests, guests2: booking.guests === 1 ? t("guest") : t("guests") })}
      </p>
      <div className="mb-5 grid gap-1">
        <p>
          <Mark tone={TONES[booking.status]}>{said(booking.status_name)}</Mark>
        </p>
        {booking.phone && (
          <span className="text-accent">
            <Reach phone={booking.phone} whatsapp={booking.whatsapp} />
          </span>
        )}
        {booking.email && (
          <a href={`mailto:${booking.email}`} className="break-all text-accent underline">
            {booking.email}
          </a>
        )}
        {booking.note && <p>“{booking.note}”</p>}
        <p className="text-quiet">{t("Booked by: {made_by}", { made_by: booking.made_by })}</p>
        {booking.end_reason && <p className="text-quiet">{t("Reason: {end_reason}", { end_reason: booking.end_reason })}</p>}
        {booking.ended_by_guest && <p className="text-quiet">{t("Cancelled by the guest.")}</p>}
      </div>
      {mayChange && <DepositPart booking={booking} />}
      <Problem error={accept.error ?? seat.error} />
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button className="mr-auto" onClick={onClose}>
          {t("Close")}
        </Button>
        {holds && mayChange && (
          <>
            {booking.status === "asked" ? <Button onClick={() => setDoing("decline")}>{t("Decline")}</Button> : <Button onClick={() => setDoing("cancelled")}>{t("Cancel")}</Button>}
            {started && booking.status === "confirmed" && <Button onClick={() => setDoing("no_show")}>{t("Did not come")}</Button>}
            <Button onClick={() => setDoing("change")}>{t("Change")}</Button>
            {booking.status === "asked" && (
              <Button kind="main" disabled={accept.isPending} onClick={() => accept.mutate()}>
                {t("Accept")}
              </Button>
            )}
          </>
        )}
        {booking.status === "confirmed" && booking.is_held && me.permissions.includes("take_orders") && (
          <Button kind="main" disabled={seat.isPending} onClick={() => seat.mutate()}>
            {t("They are here")}
          </Button>
        )}
        {booking.order_id && (
          <Button kind="main" onClick={() => go(`/orders/${booking.order_id}`)}>
            {t("Open the order")}
          </Button>
        )}
      </div>
    </Dialog>
  );
}

type FreeTable = { id: number; name: string; section: string; seats: number };
function BookingForm({ booking, day: firstDay, onClose }: { booking?: Booking; day?: string; onClose: () => void }) {
  const [key] = useState(newKey);
  const [day, setDay] = useState(booking ? dateOf(booking.starts_at) : firstDay!);
  const [time, setTime] = useState(booking ? timeOf(booking.starts_at) : "");
  const [guests, setGuests] = useState(String(booking?.guests ?? 2));
  // Without a zone the server reads it as the time at the restaurant.
  const starts_at = day && time ? `${day}T${time}` : "";
  const free = useLive<{ tables: FreeTable[] }>(`bookings/free-tables?${new URLSearchParams({ starts_at, ...(booking && { booking: String(booking.id) }) })}`, { on: Boolean(starts_at), keep: true });
  const save = useAct(({ name, phone, email, note, table_id }: Record<string, string>) => {
    const body = { starts_at: starts_at || null, guests: Number(guests), table_id: Number(table_id) || null, name, phone, email, note };
    return booking ? call("PUT", `bookings/${booking.id}`, body) : post("bookings", { key, ...body });
  }, onClose);
  const { error } = save;
  const tables = (starts_at && free.data?.tables) || [];
  return (
    <Dialog key="form" title={booking ? t("Change the booking") : t("New booking")} onClose={onClose} wide>
      <Form className="grid gap-4 sm:grid-cols-3" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Day")} name="day" type="date" value={day} onChange={(event) => setDay(event.target.value)} error={error} />
        <Field label={t("Time")} name="starts_at" type="time" step={900} value={time} onChange={(event) => setTime(event.target.value)} error={error} />
        <Field label={t("Guests")} name="guests" type="number" min={1} max={500} value={guests} onChange={(event) => setGuests(event.target.value)} error={error} />
        <div className="sm:col-span-3">
          <Choice
            key={String(tables.length > 0)}
            label={t("Table")}
            name="table_id"
            defaultValue={booking?.table.id ?? ""}
            error={error}
            hint={!starts_at ? t("Choose a day and a time to see which tables are free.") : tables.length ? t("Free for the visit, with an hour before and after it.") : t("No table is free at this time.")}
          >
            <option value="">{t("The smallest that fits")}</option>
            {tables.map((table) => (
              <option key={table.id} value={table.id}>
                {t("{name}, {seats} seats{section}{seats2}", { name: table.name, seats: table.seats, section: table.section && `, ${table.section}`, seats2: table.seats < Number(guests) && t(" (too small)") })}
              </option>
            ))}
          </Choice>
        </div>
        <div className="sm:col-span-2">
          <Field label={t("Name")} name="name" defaultValue={booking?.name} autoComplete="off" maxLength={120} error={error} />
        </div>
        <Field label={t("Phone (optional)")} name="phone" type="tel" defaultValue={booking?.phone} autoComplete="off" error={error} />
        <div className="sm:col-span-3">
          <Field label={t("Email (optional)")} name="email" type="email" defaultValue={booking?.email} autoComplete="off" error={error} />
        </div>
        <div className="sm:col-span-3">
          <Field label={t("Note (optional)")} name="note" defaultValue={booking?.note} autoComplete="off" maxLength={300} error={error} hint={t("For example: high chair, or birthday.")} />
        </div>
        <div className="grid gap-4 sm:col-span-3">
          <Problem error={error} />
          <Actions onClose={onClose} busy={save.isPending} label={booking ? t("Save") : t("Book")} />
        </div>
      </Form>
    </Dialog>
  );
}

