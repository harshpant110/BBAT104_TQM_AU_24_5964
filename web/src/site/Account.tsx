import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { call } from "../api";
import { Button, Check, clock, dayName, Dialog, Field, Form, Loading, Problem, rupees, Segments } from "../ui";
import { dateOf, many, t } from "../words";
import { type Account, type GuestBooking, post, queries, type Site, useAct, useGet } from "./data";
import { OrderList } from "./Order";
import { Page } from "./SiteApp";

type Values = Record<string, string>;
const PASSWORD = { type: "password", maxLength: 200 } as const;

export function AccountPage({ site }: { site: Site }) {
  return site.signed_in ? <Mine /> : <Entrance site={site} />;
}

function Entrance({ site }: { site: Site }) {
  const [way, setWay] = useState<"in" | "up">("in");
  const enter = useAct((values: Values) =>
    way === "in" ? post("/account/sign-in", { ...values, keep: values.keep === "on" }) : post("/account", { ...values, keep: values.keep === "on", agree: values.agree === "on" }),
  );
  const { error } = enter;
  return (
    <Page title={way === "in" ? t("Sign in") : t("Make an account")}>
      <div className="grid max-w-md gap-6">
        <Segments
          label={t("Sign in or make an account")}
          value={way}
          onChange={(next) => {
            setWay(next);
            enter.reset();
          }}
          options={[
            { value: "in", name: t("Sign in") },
            { value: "up", name: t("New here") },
          ]}
        />
        <p className="text-quiet">{t("You can book and order without an account. With one, you find everything again on any phone.")}</p>
        <Form key={way} className="grid gap-4" onSubmit={(values) => enter.mutate(values)}>
          {way === "in" ? (
            <Field label={t("Phone number or email")} name="login" autoComplete="username" error={error} />
          ) : (
            <>
              <Field label={t("Your name")} name="name" autoComplete="name" error={error} />
              <Field label={t("Phone number")} name="phone" type="tel" autoComplete="tel" error={error} hint={t("A phone number or an email address is enough.")} />
              <Field label={t("Email")} name="email" type="email" autoComplete="email" error={error} hint={site.email_works ? t("Needed only if you ever forget your password.") : undefined} />
              {site.friends_on && <Field label={t("Code of a friend (optional)")} name="friend_code" autoComplete="off" autoCapitalize="characters" maxLength={12} error={error} />}
            </>
          )}
          <Field label={t("Password")} name="password" {...PASSWORD} autoComplete={way === "in" ? "current-password" : "new-password"} error={error} hint={way === "up" ? t("At least 8 characters.") : undefined} />
          <Check name="keep" label={t("Keep me signed in on this phone")} hint={t("For 14 days. Not on a phone you share.")} />
          {way === "up" && (
            <Check
              name="agree"
              label={
                <>
                  {t("I agree to the")}{" "}
                  <Link to="/terms" className="text-accent underline">
                    {t("terms and privacy rules")}
                  </Link>
                </>
              }
              hint={error?.fields.agree && <span className="text-bad">{error.fields.agree}</span>}
            />
          )}
          <Problem error={error} />
          <Button type="submit" kind="main" className="justify-self-start" disabled={enter.isPending}>
            {way === "in" ? t("Sign in") : t("Make the account")}
          </Button>
        </Form>
        {way === "in" && site.email_works && (
          <Link to="/account/forgot" className="text-accent underline">
            {t("Forgot your password?")}
          </Link>
        )}
        <p className="border-t border-line pt-4 text-quiet">
          {t("Do you work here?")}{" "}
          <a href="/staff" className="text-accent underline">
            {t("Staff login")}
          </a>
        </p>
      </div>
    </Page>
  );
}

function Mine() {
  const { data: me, error } = useGet<Account>("/account");
  const [open, setOpen] = useState<"" | "details" | "password" | "delete">("");
  const close = () => setOpen("");
  const out = useAct(() => post("/account/sign-out"));
  if (!me) return <Page title={t("My account")}><Loading error={error} /></Page>;
  const coming = me.bookings.filter((booking) => ["asked", "confirmed"].includes(booking.status)).reverse();
  const past = me.bookings.filter((booking) => !coming.includes(booking));
  return (
    <Page title={t("Hello {name}", { name: me.name })}>
      <div className="grid gap-10">
        {coming.length > 0 && (
          <section>
            <h2 className="mb-3">{t("Your next visits")}</h2>
            <BookingList bookings={coming} />
          </section>
        )}
        {(me.points > 0 || me.credit > 0 || me.friend_rules) && (
          <section>
            <h2 className="mb-3">{t("Your points")}</h2>
            <p>
              {many(me.points, "{n} point", "{n} points")}
              {me.points > 0 && `, ${t("worth {sum}", { sum: rupees(me.points_worth) })}`}
              {me.credit > 0 && `. ${t("Store credit: {sum}", { sum: rupees(me.credit) })}`}
            </p>
            <p className="text-quiet">{t("Tell us your phone number when you pay here, and we use them for your bill.")}</p>
            {me.friend_rules && (
              <p className="mt-3">
                {t("Your code for friends:")} <strong className="tracking-widest">{me.friend_code}</strong>
                <span className="block text-quiet">
                  {t("Their first order from {sum} brings you {yours} points and them {theirs}.", { sum: rupees(me.friend_rules.from), yours: String(me.friend_rules.for_you), theirs: String(me.friend_rules.for_them) })}
                </span>
              </p>
            )}
          </section>
        )}
        <section>
          <h2 className="mb-3">{t("Your orders")}</h2>
          {me.orders.length ? <OrderList orders={me.orders} /> : <p className="text-quiet">{t("No orders yet.")}</p>}
        </section>
        {past.length > 0 && (
          <section>
            <h2 className="mb-3">{t("Earlier bookings")}</h2>
            <BookingList bookings={past} />
          </section>
        )}
        <section>
          <h2 className="mb-1">{t("Your details")}</h2>
          <p className="mb-4 text-quiet">{[me.phone, me.email].filter(Boolean).join(", ")}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setOpen("details")}>{t("Change details")}</Button>
            <Button onClick={() => setOpen("password")}>{t("Change password")}</Button>
            <Button onClick={() => out.mutate()} disabled={out.isPending}>
              {t("Sign out")}
            </Button>
            <Button kind="danger" onClick={() => setOpen("delete")}>
              {t("Delete my account")}
            </Button>
          </div>
        </section>
      </div>
      {open === "details" && <Details me={me} onClose={close} />}
      {open === "password" && <NewPassword onClose={close} />}
      {open === "delete" && <Delete onClose={close} />}
    </Page>
  );
}

function BookingList({ bookings }: { bookings: GuestBooking[] }) {
  const states = { asked: "Waiting for our answer", confirmed: "Booked", seated: "Here now", completed: "Visited", no_show: "Not used", cancelled: "Cancelled", declined: "Declined" };
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
      {bookings.map((booking) => (
        <li key={booking.code}>
          <Link to={`/booking/${booking.code}`} className="flex flex-wrap justify-between gap-x-4 px-4 py-3 hover:bg-raised">
            <span className="font-medium">
              {dayName(dateOf(booking.starts_at), { weekday: "short", day: "numeric", month: "short", year: "numeric" })}, {clock(booking.starts_at)}
            </span>
            <span className="text-quiet">
              {many(booking.guests, "{n} guest", "{n} guests")}, {t(states[booking.status])}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Save({ busy, label, onClose, kind = "main" }: { busy: boolean; label: string; onClose: () => void; kind?: "main" | "danger" }) {
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button onClick={onClose}>{t("Close")}</Button>
      <Button type="submit" kind={kind} disabled={busy}>
        {label}
      </Button>
    </div>
  );
}

function Details({ me, onClose }: { me: Account; onClose: () => void }) {
  const save = useAct((values: Values) => call<Partial<Account>>("PUT", "site/account", { ...values, no_adverts: "no_adverts" in values }), (saved) => {
    queries.setQueryData<Account>(["get", "/account"], (old) => ({ ...old!, ...saved })); // opened again at once, the form must not show the old details
    onClose();
  });
  return (
    <Dialog title={t("Change details")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Your name")} name="name" defaultValue={me.name} autoComplete="name" error={save.error} />
        <Field label={t("Phone number")} name="phone" type="tel" defaultValue={me.phone} autoComplete="tel" error={save.error} />
        <Field label={t("Email")} name="email" type="email" defaultValue={me.email} autoComplete="email" error={save.error} />
        <Check name="no_adverts" label={t("No messages about offers")} defaultChecked={me.no_adverts} />
        <Field label={t("Your password")} name="password" {...PASSWORD} autoComplete="current-password" error={save.error} hint={t("Needed for a new number or address.")} />
        <Problem error={save.error} />
        <Save busy={save.isPending} label={t("Save")} onClose={onClose} />
      </Form>
    </Dialog>
  );
}

function NewPassword({ onClose }: { onClose: () => void }) {
  const save = useAct((values: Values) => post("/account/password", values), onClose);
  return (
    <Dialog title={t("Change password")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Current password")} name="current" {...PASSWORD} autoComplete="current-password" error={save.error} />
        <Field label={t("New password")} name="new" {...PASSWORD} autoComplete="new-password" error={save.error} hint={t("At least 8 characters. Your other phones are signed out.")} />
        <Problem error={save.error} />
        <Save busy={save.isPending} label={t("Save")} onClose={onClose} />
      </Form>
    </Dialog>
  );
}

function Delete({ onClose }: { onClose: () => void }) {
  const remove = useAct((values: Values) => post("/account/delete", values));
  return (
    <Dialog title={t("Delete my account")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => remove.mutate(values)}>
        <p>{t("This cancels your bookings and removes your name and number from everything you ordered. It cannot be undone.")}</p>
        <Field label={t("Your password")} name="password" {...PASSWORD} autoComplete="current-password" error={remove.error} />
        <Problem error={remove.error} />
        <Save kind="danger" busy={remove.isPending} label={t("Delete it")} onClose={onClose} />
      </Form>
    </Dialog>
  );
}

/** The link at the end of a message. A button, because mail programs open links by themselves. */
export function NoMorePage() {
  const { token } = useParams();
  const stop = useAct(() => post(`/no-more/${token}`));
  return (
    <Page title={t("Messages about offers")}>
      {stop.isSuccess ? (
        <p role="status">{t("Done. You will not get messages about offers any more.")}</p>
      ) : (
        <div className="grid justify-items-start gap-4">
          <p>{t("Messages about your own orders and bookings still arrive.")}</p>
          <Problem error={stop.error} />
          <Button kind="main" disabled={stop.isPending} onClick={() => stop.mutate()}>
            {t("Stop these messages")}
          </Button>
        </div>
      )}
    </Page>
  );
}

export function ForgotPage() {
  const ask = useAct((values: Values) => post("/account/forgot", values));
  return (
    <Page title={t("Forgot your password?")}>
      {ask.isSuccess ? (
        <p role="status">{t("If there is an account with this address, an email with a link is on its way. The link works for 30 minutes.")}</p>
      ) : (
        <Form className="grid max-w-md gap-4" onSubmit={(values) => ask.mutate(values)}>
          <Field label={t("Your email address")} name="email" type="email" autoComplete="email" error={ask.error} />
          <Problem error={ask.error} />
          <Button type="submit" kind="main" className="justify-self-start" disabled={ask.isPending}>
            {t("Send me a link")}
          </Button>
        </Form>
      )}
    </Page>
  );
}

export function ResetPage() {
  const { token } = useParams();
  const go = useNavigate();
  const save = useAct((values: Values) => post("/account/reset", { token, ...values }), () => go("/account", { replace: true }));
  return (
    <Page title={t("Choose a new password")}>
      <Form className="grid max-w-md gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("New password")} name="new" {...PASSWORD} autoComplete="new-password" error={save.error} hint={t("At least 8 characters.")} />
        <Problem error={save.error} />
        <Button type="submit" kind="main" className="justify-self-start" disabled={save.isPending}>
          {t("Save and sign in")}
        </Button>
      </Form>
    </Page>
  );
}
