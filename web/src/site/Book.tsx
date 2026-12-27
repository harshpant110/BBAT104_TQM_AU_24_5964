import { ArrowLeft, CalendarCheck, CalendarDays, Users } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { newKey } from "../api";
import { Button, clock, Field, Problem, rupees, Skeleton, UpiCode } from "../ui";
import { locale, many, said, t, zone } from "../words";
import { type Account, type GuestBooking, post, type Site, useAct, useGet } from "./data";
import { CopyLink } from "./Order";
import { ColourButton, LanguageChoice } from "./parts";
import { Nothing } from "./Shop";
import { Bar } from "./SiteApp";

const later = (day: string, days: number) => new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);
const fully = (at: string) => new Date(at).toLocaleString(locale, { dateStyle: "full", timeStyle: "short", timeZone: zone });
const summary = (at: string, guests: number) => t("{when}, {guests}", { when: fully(at), guests: many(guests, "{n} guest", "{n} guests") });
const CARD = "rounded-2xl border border-border bg-card p-4";

/** Why a day has nothing to offer, in words the guest can act on. */
const whyNone = (reason: string, site: Site) =>
  ({
    no_hours: t("Online booking times are not set up yet. Please call us to book."),
    closed: t("We are closed on this day. Please pick another date."),
    full: t("Every table is booked on this day. Please pick another date."),
    too_late: t("It is too late to book online for this day. Please pick another date or call us."),
    out_of_range: t("You can book up to {n} days ahead.", { n: site.days_ahead }),
  })[reason] ?? t("No times are available on this day. Please pick another date.");

type Times = { times: string[]; taken: string[]; reason: string };
export function BookPage({ site }: { site: Site }) {
  document.title = t("Book a table");
  const today = site.today.day;
  const [day, setDay] = useState(today);
  const [guests, setGuests] = useState(2);
  const [picked, setPicked] = useState("");
  const [key, setKey] = useState(newKey);
  const [typed, setTyped] = useState({ email: "", note: "" } as { name?: string; phone?: string; email: string; note: string });
  const { data, error } = useGet<Times>(site.bookings && day ? `/booking-times?day=${day}&guests=${guests}` : null, 30);
  const account = useGet<Account>(site.signed_in ? "/account" : null).data;
  const values = { ...typed, name: (typed.name ?? account?.name ?? "").trim(), phone: (typed.phone ?? account?.phone ?? "").trim() };
  const book = useAct(() => post<GuestBooking>("/bookings", { key, starts_at: picked, guests, ...values }));
  const place = () =>
    book.mutate(undefined, {
      onError: ({ code, fields }) => {
        if (["offline", "server"].includes(code)) return; // it may have arrived, so the same booking is sent again
        setKey(newKey());
        if (!Object.keys(fields).length) setPicked(""); // somebody else was faster
      },
    });
  const free = data?.times ?? [];
  const slots = [...free, ...(data?.taken ?? [])].sort((a, b) => Date.parse(a) - Date.parse(b));
  const chosen = free.includes(picked) ? picked : "";
  const phoneOk = /^\+?\d[\d -]{5,19}$/.test(values.phone);
  const bar = <Bar icon={<ArrowLeft className="size-4" aria-hidden />} />;

  if (book.data) {
    const isFixed = book.data.status === "confirmed";
    return (
      <>
        {bar}
        <main className="mx-auto max-w-lg p-4 md:p-6">
          <section role="status" className="rounded-2xl border border-border bg-card p-5">
            <CalendarCheck className="size-8 text-success" aria-hidden />
            <h1 className="mt-2 text-2xl font-semibold">{isFixed ? t("Your table is booked") : t("Booking request received")}</h1>
            <p className="mt-2 text-muted-foreground">{summary(book.data.starts_at, book.data.guests)}</p>
            {!isFixed && <p className="mt-2 text-sm">{t("The restaurant will confirm it shortly.")}</p>}
            {book.data.deposit && book.data.deposit.due > 0 && (
              <p className="mt-2 text-sm">{t("We ask for a deposit of {amount}. It comes off your bill.", { amount: rupees(book.data.deposit.due) })}</p>
            )}
            <p className="mt-3 text-sm text-muted-foreground">{t("Save the link below: it is the only way to view or cancel this booking online.")}</p>
            <Link to={`/booking/${book.data.code}`} className="mt-4 inline-flex rounded-full border border-border px-4 py-2 text-sm font-medium hover:bg-muted">
              {t("View or cancel this booking")}
            </Link>
          </section>
        </main>
      </>
    );
  }
  const input = (name: keyof typeof typed) => ({
    name,
    value: typed[name] ?? values[name],
    error: book.error,
    onChange: (event: { target: { value: string } }) => setTyped({ ...typed, [name]: event.target.value }),
  });
  return (
    <>
      {bar}
      <main className="mx-auto flex max-w-2xl flex-col gap-5 p-4 md:p-6">
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <CalendarDays className="size-6 text-primary" aria-hidden /> {t("Book a table")}
        </h1>
        {!site.bookings ? (
          <p role="status" className={`p-5! text-muted-foreground ${CARD}`}>
            {t("Online booking is not available. Please call us to book.")}
          </p>
        ) : (
          <>
            <section aria-label={t("Date and party")} className={`grid gap-4 sm:grid-cols-2 ${CARD}`}>
              <Field
                label={t("Date")}
                name="day"
                type="date"
                min={today}
                max={later(today, site.days_ahead)}
                value={day}
                onChange={(event) => setDay(event.target.value)}
              />
              <label className="flex flex-col gap-2 text-sm leading-none font-medium">
                {t("Guests")}
                <select className="control h-9!" value={guests} onChange={(event) => setGuests(Number(event.target.value))}>
                  {Array.from({ length: Math.max(site.largest_party, 1) }, (_, n) => (
                    <option key={n}>{n + 1}</option>
                  ))}
                </select>
                <span className="flex items-center gap-1 text-xs leading-normal font-normal text-muted-foreground">
                  <Users className="size-3.5" aria-hidden /> {t("For more than {count} guests, please call us.", { count: site.largest_party })}
                </span>
              </label>
            </section>
            <fieldset className={CARD}>
              <legend className="sr-only">{t("Time")}</legend>
              <h2 aria-hidden className="font-semibold">
                {t("Time")}
              </h2>
              {error ? (
                <div className="mt-3">
                  <Problem error={error} />
                </div>
              ) : !day ? (
                <p className="mt-2 text-sm">{t("Choose a day.")}</p>
              ) : !data ? (
                <Skeleton className="mt-3 h-10 w-full" />
              ) : !free.length ? (
                <p role="status" className="mt-2 text-sm text-muted-foreground">
                  {whyNone(data.reason, site)}
                </p>
              ) : (
                <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5">
                  {slots.map((at) => (
                    <label
                      key={at}
                      className="cursor-pointer rounded-lg border border-border px-2 py-2 text-center text-sm font-medium tabular-nums hover:bg-muted has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-disabled:pointer-events-none has-disabled:opacity-40"
                    >
                      <input
                        type="radio"
                        name="time"
                        className="sr-only"
                        disabled={!free.includes(at)}
                        checked={at === chosen}
                        onChange={() => setPicked(at)}
                      />
                      {clock(at)}
                    </label>
                  ))}
                </div>
              )}
            </fieldset>
            <form noValidate aria-labelledby="who-books" className={`flex flex-col gap-4 ${CARD}`} onSubmit={(event) => (event.preventDefault(), place())}>
              <h2 id="who-books" className="font-semibold">
                {t("Your details")}
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("Name")} autoComplete="name" maxLength={80} {...input("name")} />
                <Field
                  label={t("Phone number")}
                  type="tel"
                  autoComplete="tel"
                  maxLength={20}
                  {...input("phone")}
                  hint={values.phone && !phoneOk && <span className="text-destructive">{t("Please enter a valid phone number.")}</span>}
                />
                <Field label={t("Email (optional, for your confirmation)")} type="email" autoComplete="email" maxLength={200} {...input("email")} />
                <Field label={t("Special requests (optional)")} maxLength={300} {...input("note")} />
              </div>
              {chosen && <p className="text-sm font-medium">{summary(chosen, guests)}</p>}
              {book.error && !Object.keys(book.error.fields).length && (
                <p role="alert" className="text-sm text-destructive">
                  {book.error.message}
                </p>
              )}
              <Button type="submit" kind="main" className="h-9!" disabled={!chosen || !values.name || !phoneOk || book.isPending}>
                {book.isPending ? t("Booking…") : t("Book this table")}
              </Button>
              <p className="text-xs text-muted-foreground">{t("No account needed.")}</p>
            </form>
          </>
        )}
      </main>
    </>
  );
}

export const BOOKING_STATES: Record<GuestBooking["status"], string> = {
  asked: "Waiting for confirmation",
  confirmed: "Confirmed",
  seated: "Arrived",
  completed: "Completed",
  no_show: "Missed",
  cancelled: "Cancelled",
  declined: "Declined",
};

/** Whoever has the link sees this one booking and can cancel it. Opening the link alone never does. */
export function BookingPage({ site }: { site: Site }) {
  document.title = t("Your reservation");
  const { code } = useParams();
  const { data: booking, error } = useGet<GuestBooking>(`/bookings/${code}`, 30);
  const [asking, setAsking] = useState(false);
  const cancel = useAct(
    () => post(`/bookings/${code}/cancel`),
    () => setAsking(false),
  );
  if (!booking) {
    if (!error)
      return (
        <main className="mx-auto max-w-md p-6">
          <Skeleton className="h-64 rounded-2xl!" />
        </main>
      );
    const isLost = !["offline", "server"].includes(error.code);
    return (
      <Nothing icon={CalendarDays} title={isLost ? t("Reservation not found") : undefined}>
        <p className="text-sm text-muted-foreground">
          {isLost ? t("We could not find this reservation. Please check the link, or contact the restaurant.") : error.message}
        </p>
      </Nothing>
    );
  }
  const card = "flex flex-col gap-2 rounded-2xl bg-card p-4 text-sm ring-1 ring-foreground/10";
  const facts: [string, string][] = [
    [t("Name"), booking.name],
    [t("Party"), many(booking.guests, "{n} guest", "{n} guests")],
    [t("When"), new Date(booking.starts_at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short", timeZone: zone })],
    [t("Status"), t(BOOKING_STATES[booking.status])],
    ...(booking.note ? [[t("Special requests"), booking.note] as [string, string]] : []),
  ];
  const { deposit } = booking;
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-5 p-5">
      <header className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm text-muted-foreground">{site.name}</p>
          <h1 className="text-2xl font-semibold tracking-tight">{t("Your reservation")}</h1>
        </div>
        <div className="flex items-center gap-1">
          <ColourButton />
          <LanguageChoice />
        </div>
      </header>
      <dl className={card}>
        {facts.map(([name, value]) => (
          <div key={name}>
            <dt className="inline text-muted-foreground">{name}: </dt>
            <dd className="inline">
              <bdi>{value}</bdi>
            </dd>
          </div>
        ))}
      </dl>
      {booking.reason && <p className="text-sm">{t("They wrote: {text}", { text: said(booking.reason) })}</p>}
      {deposit && (deposit.due > 0 || deposit.held > 0) && (
        <section aria-label={t("Deposit")} className={card}>
          {deposit.held > 0 && <p>{t("We received {amount}. Thank you.", { amount: rupees(deposit.held) })}</p>}
          {deposit.due > 0 && <p>{t("We ask for a deposit of {amount}. It comes off your bill.", { amount: rupees(deposit.due) })}</p>}
          {deposit.upi && <UpiCode upi={deposit.upi} onPhone />}
          {deposit.due > 0 && (
            <p className="text-muted-foreground">
              {deposit.upi ? t("We look at our bank account and then confirm it here.") : site.phone && t("Call us to pay it: {phone}.", { phone: site.phone })}
            </p>
          )}
        </section>
      )}
      {booking.status === "cancelled" ? (
        <p role="status" className="rounded-2xl bg-secondary/50 p-4 text-sm font-medium">
          {t("This reservation has been cancelled.")}
        </p>
      ) : !booking.can_cancel ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("This reservation can no longer be changed online. Please contact the restaurant.")}
        </p>
      ) : asking ? (
        <section aria-label={t("Cancel this reservation")} className={`gap-3! ${card}`}>
          <p>{t("Cancel this reservation? This cannot be undone online.")}</p>
          <Problem error={cancel.error} />
          <div className="flex gap-2">
            <Button kind="danger" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
              {cancel.isPending ? t("Cancelling…") : t("Yes, cancel")}
            </Button>
            <Button disabled={cancel.isPending} onClick={() => setAsking(false)}>
              {t("Keep my reservation")}
            </Button>
          </div>
        </section>
      ) : (
        <Button onClick={() => setAsking(true)}>{t("Cancel this reservation")}</Button>
      )}
      <CopyLink className="text-sm text-muted-foreground underline" />
    </main>
  );
}
