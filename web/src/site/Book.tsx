import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { type ApiError, newKey } from "../api";
import { Button, clock, dayName, Field, Form, Loading, Problem, rupees, Stepper, UpiCode } from "../ui";
import { dateOf, many, said, t } from "../words";
import { type Account, type GuestBooking, post, type Site, useAct, useGet } from "./data";
import { Page } from "./SiteApp";

const plus = (day: string, days: number) => {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

function whyNone(reason: string, site: Site) {
  const call = site.phone ? " " + t("Please call us: {phone}.", { phone: site.phone }) : "";
  return (
    {
      no_hours: t("We do not take bookings online yet.") + call,
      out_of_range: t("You can book up to {n} days ahead.", { n: site.days_ahead }),
      too_many: t("Online we can seat up to {n} at one table.", { n: site.largest_party }) + call,
      closed: t("We are closed on this day."),
      too_late: t("It is too late to book online for this day.") + call,
      full: t("Every table is taken on this day. Try another day or fewer guests."),
      off: t("We do not take bookings online at the moment.") + call,
    }[reason] ?? ""
  );
}

export function BookPage({ site }: { site: Site }) {
  const today = site.today.day;
  const [guests, setGuests] = useState(2);
  const [day, setDay] = useState(today);
  const [time, setTime] = useState("");
  const [key] = useState(newKey);
  const go = useNavigate();
  const times = useGet<{ times: string[]; reason: string }>(site.bookings && day ? `/booking-times?day=${day}&guests=${guests}` : null, 30);
  const account = useGet<Account>(site.signed_in ? "/account" : null);
  const book = useAct<Record<string, string>, GuestBooking>(
    (values) => post("/bookings", { key, starts_at: time, guests, ...values }),
    (made) => go(`/booking/${made.code}`),
  );
  if (!site.bookings) {
    return (
      <Page title={t("Book a table")}>
        <p>{whyNone("off", site)}</p>
      </Page>
    );
  }
  const found = times.data?.times ?? [];
  const chosen = found.includes(time) ? time : "";

  return (
    <Page title={t("Book a table")}>
      {site.booking_note && <p className="mb-6 text-quiet"><bdi>{site.booking_note}</bdi></p>}
      <div className="grid gap-7">
        <div className="flex flex-wrap items-end gap-x-8 gap-y-5">
          <div>
            <p className="mb-1 font-medium">{t("Guests")}</p>
            <Stepper label={t("Guests")} value={guests} max={Math.max(site.largest_party + 1, 2)} onChange={setGuests} />
          </div>
          <Field label={t("Day")} name="day" type="date" min={today} max={plus(today, site.days_ahead)} value={day} onChange={(event) => setDay(event.target.value)} />
        </div>
        <div role="group" aria-label={t("The next days")} className="-mt-3 flex gap-1.5 overflow-x-auto pb-1">
          {Array.from({ length: 7 }, (_, n) => plus(today, n)).map((next, n) => (
            <button
              key={next}
              type="button"
              aria-pressed={next === day}
              onClick={() => setDay(next)}
              className="min-h-11 shrink-0 rounded-md border border-line px-3 font-medium hover:bg-raised aria-pressed:border-accent aria-pressed:text-accent"
            >
              {n === 0 ? t("Today") : dayName(next, { weekday: "short", day: "numeric" })}
            </button>
          ))}
        </div>

        <fieldset>
          <legend className="mb-2 font-medium">{t("Time")}</legend>
          {times.isPending && day ? (
            <Loading />
          ) : times.error ? (
            <Problem error={times.error} />
          ) : found.length ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2">
              {found.map((start) => (
                <label
                  key={start}
                  className="grid min-h-11 cursor-pointer place-items-center rounded-md border border-line font-medium tabular-nums hover:bg-raised has-checked:border-accent has-checked:bg-accent has-checked:text-on-accent has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent"
                >
                  <input type="radio" name="time" className="sr-only" checked={start === chosen} onChange={() => setTime(start)} />
                  {clock(start)}
                </label>
              ))}
            </div>
          ) : (
            <p role="status">{day ? whyNone(times.data?.reason ?? "", site) : t("Choose a day.")}</p>
          )}
        </fieldset>

        {found.length > 0 && (
          <Form key={account.data?.phone} className="grid gap-4 border-t border-line pt-6" onSubmit={(values) => book.mutate(values)}>
            <Field label={t("Your name")} name="name" autoComplete="name" defaultValue={account.data?.name} error={book.error} />
            <Field label={t("Phone number")} name="phone" type="tel" autoComplete="tel" defaultValue={account.data?.phone} error={book.error} hint={t("Only in case we need to reach you about this booking.")} />
            <Field label={t("Email (optional)")} name="email" type="email" autoComplete="email" defaultValue={account.data?.email} error={book.error} hint={site.email_works ? t("For the confirmation and a reminder.") : undefined} />
            <Field label={t("Anything we should know? (optional)")} name="note" maxLength={300} error={book.error} />
            <Problem error={book.error} />
            <Button type="submit" kind="main" className="justify-self-start text-lg" disabled={!chosen || book.isPending}>
              {book.isPending
                ? t("Booking…")
                : chosen
                  ? t("Book for {guests}, {day} at {time}", { guests: many(guests, "{n} guest", "{n} guests"), day: dayName(dateOf(chosen), { weekday: "short", day: "numeric", month: "short" }), time: clock(chosen) })
                  : t("Choose a time first")}
            </Button>
          </Form>
        )}
      </div>
    </Page>
  );
}

const STATES: Record<GuestBooking["status"], string> = {
  asked: "We received your request and will answer soon",
  confirmed: "Your table is booked",
  seated: "Enjoy your meal",
  completed: "Thank you for your visit",
  no_show: "This booking is over",
  cancelled: "This booking is cancelled",
  declined: "Sorry, we cannot take this booking",
};

export function BookingPage({ site }: { site: Site }) {
  const { code } = useParams();
  const { data: booking, error } = useGet<GuestBooking>(`/bookings/${code}`, 30);
  const [sure, setSure] = useState(false);
  const cancel = useAct(() => post(`/bookings/${code}/cancel`), () => setSure(false));
  if (!booking) return <Page title={t("Your booking")}><Loading error={error} /></Page>;
  return (
    <Page title={t(STATES[booking.status])}>
      <BookingSlip booking={booking} name={site.name!} address={site.address} />
      {booking.reason && <p className="mt-5">{t("They wrote: {text}", { text: said(booking.reason) })}</p>}
      {booking.deposit && (
        <div className="mt-6 grid max-w-md gap-3 rounded-lg border border-line p-4">
          <p>
            {booking.deposit.due > 0 && <>{t("We ask for a deposit of {amount}. It comes off your bill.", { amount: rupees(booking.deposit.due) })} </>}
            {booking.deposit.held > 0 && t("We received {amount}. Thank you.", { amount: rupees(booking.deposit.held) })}
          </p>
          {booking.deposit.upi ? (
            <>
              <UpiCode upi={booking.deposit.upi} onPhone />
              <p className="text-center text-quiet">{t("We look at our bank account and then confirm it here.")}</p>
            </>
          ) : (
            booking.deposit.due > 0 && site.phone && <p className="text-quiet">{t("Call us to pay it: {phone}.", { phone: site.phone })}</p>
          )}
        </div>
      )}
      {booking.can_cancel && (
        <div className="mt-6 grid max-w-md gap-4">
          <p className="text-quiet">{t("Keep this page, for example as a bookmark: it is the way to see or cancel your booking.")}</p>
          <CopyLink />
          {sure ? (
            <div className="grid gap-3 rounded-md border border-bad p-4">
              <p className="font-medium">{t("Cancel this booking? Someone else can then have the table.")}</p>
              <Problem error={cancel.error} />
              <div className="flex flex-wrap gap-2">
                <Button kind="danger" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
                  {t("Yes, cancel it")}
                </Button>
                <Button onClick={() => setSure(false)}>{t("Keep it")}</Button>
              </div>
            </div>
          ) : (
            <Button className="justify-self-start" onClick={() => setSure(true)}>
              {t("Cancel the booking")}
            </Button>
          )}
        </div>
      )}
    </Page>
  );
}

function BookingSlip({ booking, name, address }: { booking: GuestBooking; name: string; address: string }) {
  const over = ["cancelled", "declined", "no_show"].includes(booking.status);
  return (
    <div className={`ticket max-w-md ${over ? "opacity-60" : ""}`}>
      <p className="font-semibold">{name}</p>
      <p className="mt-3 text-4xl leading-tight font-bold tracking-tight">
        {clock(booking.starts_at)}
        <span className="block text-2xl font-semibold">{dayName(dateOf(booking.starts_at), { weekday: "long", day: "numeric", month: "long" })}</span>
      </p>
      <p className="mt-3 text-lg">
        {many(booking.guests, "{n} guest", "{n} guests")}, {booking.name}
      </p>
      {booking.note && <p className="mt-1">“<bdi>{booking.note}</bdi>”</p>}
      {address && <p className="mt-3 opacity-75">{address}</p>}
    </div>
  );
}

export function CopyLink() {
  const copy = useMutation<void, ApiError>({ mutationFn: () => navigator.clipboard.writeText(location.href) });
  if (!navigator.clipboard) return null; // only pages with https may use it
  return (
    <Button className="justify-self-start" onClick={() => copy.mutate()}>
      {copy.isSuccess ? t("Copied") : t("Copy the link")}
    </Button>
  );
}
