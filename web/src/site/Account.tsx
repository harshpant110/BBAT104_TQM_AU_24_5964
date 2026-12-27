import { ChevronRight, CircleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router";
import { type ApiError, call } from "../api";
import { Check, Field, Form, PasswordField, rupees, when } from "../ui";
import { locale, many, t, zone } from "../words";
import { BOOKING_STATES } from "./Book";
import { type Account, post, queries, type Site, useAct, useGet } from "./data";
import { stageText } from "./Order";
import { Grey, More, mainLink, plainLink, Saffron, WIDE, wordLink } from "./parts";
import { items } from "./Shop";

type Values = Record<string, string>;
const FORM =
  "flex flex-col gap-5 [&_label]:text-base [&_label]:leading-6! [&_label[for]]:-mb-0.5 [&_label:has(input)]:gap-3 [&_[type=checkbox]]:size-5 [&_.control]:h-12 [&_.control]:bg-card [&_.control]:md:text-base [&_p]:text-sm";
const HEAD = "font-display text-2xl font-normal text-primary";
const EIGHT = () => t("At least 8 characters");

/** The narrow column of every page around signing in. */
function Narrow({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  document.title = title;
  return (
    <div className="mx-auto w-full max-w-md px-5 py-12 sm:py-20">
      <h1 className="font-display text-4xl leading-tight font-normal text-primary">{title}</h1>
      <Saffron className="mt-3" />
      {intro && <p className="mt-4 text-muted-foreground">{intro}</p>}
      <div className="mt-8">{children}</div>
    </div>
  );
}

/** What went wrong, unless it stands under its own field already. */
const Wrong = ({ error }: { error: ApiError | null }) =>
  error && !Object.keys(error.fields).length ? (
    <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-destructive">
      <CircleAlert className="mt-1 size-4 shrink-0" aria-hidden /> {error.message}
    </div>
  ) : null;

/** Where somebody was going before we asked them to sign in. Only pages of this website count. */
function useNext() {
  const [search] = useSearchParams();
  const wish = search.get("next") ?? "";
  const next = /^\/(?![/\\])/.test(wish) ? wish : "";
  return { next: next || "/account", query: next && `?next=${encodeURIComponent(next)}` };
}

export function SignInPage({ site }: { site: Site }) {
  const { next, query } = useNext();
  const enter = useAct((values: Values) => post("/account/sign-in", { ...values, keep: values.keep === "on" }));
  if (site.signed_in) return <Navigate to={next} replace />;
  return (
    <Narrow title={t("Sign in")} intro={t("Welcome back. Sign in to order and to see your orders.")}>
      <Form method="post" noValidate className={FORM} onSubmit={(values) => enter.mutate(values)}>
        <Field
          label={t("Mobile number or email")}
          name="login"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          error={enter.error}
        />
        <PasswordField label={t("Password")} name="password" autoComplete="current-password" maxLength={200} error={enter.error} />
        <Check name="keep" label={t("Keep me signed in on this device")} />
        <Wrong error={enter.error} />
        <button type="submit" className={mainLink} disabled={enter.isPending}>
          {enter.isPending ? t("Signing in…") : t("Sign in")}
        </button>
      </Form>
      <p className="mt-6 flex flex-col items-start">
        <Link to="/account/forgot" className={wordLink}>
          {t("Forgot your password?")}
        </Link>
        <Link to={`/account/register${query}`} className={wordLink}>
          {t("Create an account")}
        </Link>
      </p>
      <p className="mt-8 border-t border-border pt-4 text-sm text-muted-foreground">
        {t("Do you work here?")}{" "}
        <a href="/staff" className="underline">
          {t("Staff login")}
        </a>
      </p>
    </Narrow>
  );
}

export function SignUpPage({ site }: { site: Site }) {
  const { next, query } = useNext();
  const start = useAct((values: Values) => post("/account", { ...values, keep: false, agree: values.agree === "on" }));
  if (site.signed_in) return <Navigate to={next} replace />;
  const { error } = start;
  return (
    <Narrow title={t("Create an account")} intro={t("Give us a mobile number, an email address, or both. You sign in with either one.")}>
      <Form method="post" noValidate className={FORM} onSubmit={(values) => start.mutate(values)}>
        <Field label={t("Full name")} name="name" autoComplete="name" maxLength={60} error={error} />
        <Field label={t("Mobile number")} name="phone" type="tel" autoComplete="tel" maxLength={24} error={error} />
        <Field
          label={t("Email address")}
          name="email"
          type="email"
          autoComplete="email"
          maxLength={200}
          error={error}
          hint={t("Needed if you ever forget your password.")}
        />
        <PasswordField label={t("Password")} name="password" autoComplete="new-password" maxLength={200} error={error} hint={EIGHT()} />
        {site.friends_on && (
          <Field label={t("Code of a friend (optional)")} name="friend_code" autoComplete="off" autoCapitalize="characters" maxLength={12} error={error} />
        )}
        <div>
          <Check name="agree" label={t("I agree that {restaurant} keeps these details to run my account and handle my orders.", { restaurant: site.name! })} />
          {error?.fields.agree && <p className="mt-1 text-destructive">{t("Please tick this to create an account")}</p>}
          <Link to="/terms" className="text-sm text-muted-foreground underline">
            {t("Terms and privacy")}
          </Link>
        </div>
        <Wrong error={error} />
        <button type="submit" className={mainLink} disabled={start.isPending}>
          {start.isPending ? t("Creating your account…") : t("Create account")}
        </button>
      </Form>
      <p className="mt-6 text-muted-foreground">
        {t("Already have an account?")}{" "}
        <Link to={`/account/login${query}`} className={wordLink}>
          {t("Sign in")}
        </Link>
      </p>
    </Narrow>
  );
}

export function ForgotPage() {
  const ask = useAct((values: Values) => post("/account/forgot", values));
  return (
    <Narrow title={t("Reset your password")} intro={t("Enter the email address of your account and we will send you a link.")}>
      {ask.isSuccess ? (
        // The same words whether or not there is such an account, so nobody finds out here.
        <p role="status" className="rounded-md bg-secondary p-4">
          {t("If an account uses that address, a link is on its way. It works for 30 minutes.")}
        </p>
      ) : (
        <Form noValidate className={FORM} onSubmit={(values) => ask.mutate(values)}>
          <Field label={t("Email address")} name="email" type="email" autoComplete="email" error={ask.error} />
          <Wrong error={ask.error} />
          <button type="submit" className={mainLink} disabled={ask.isPending}>
            {ask.isPending ? t("Sending…") : t("Send the link")}
          </button>
        </Form>
      )}
      <Link to="/account/login" className={`${wordLink} mt-6`}>
        {t("Back to sign in")}
      </Link>
    </Narrow>
  );
}

export function ResetPage() {
  const { token } = useParams();
  const save = useAct((values: Values) => post("/account/reset", { token, ...values }));
  if (save.isSuccess) {
    return (
      <Narrow title={t("Your new password is saved")} intro={t("You were signed out everywhere. Sign in with the new password.")}>
        <Link to="/account/login" className={mainLink}>
          {t("Sign in")}
        </Link>
      </Narrow>
    );
  }
  if (save.error?.code === "bad_link") {
    return (
      <Narrow title={t("This link does not work")} intro={t("It may be incomplete or already used. Ask for a new one.")}>
        <Link to="/account/forgot" className={mainLink}>
          {t("Send a new link")}
        </Link>
      </Narrow>
    );
  }
  return (
    <Narrow title={t("Choose a new password")}>
      <Form method="post" noValidate className={FORM} onSubmit={(values) => save.mutate(values)}>
        <PasswordField label={t("New password")} name="new" autoComplete="new-password" maxLength={200} error={save.error} hint={EIGHT()} />
        <Wrong error={save.error} />
        <button type="submit" className={mainLink} disabled={save.isPending}>
          {save.isPending ? t("Saving…") : t("Save password")}
        </button>
      </Form>
    </Narrow>
  );
}

export function AccountPage({ site }: { site: Site }) {
  document.title = t("Your account");
  const { data: me, error, refetch } = useGet<Account>(site.signed_in ? "/account" : null, 30);
  const out = useAct(() => post("/account/sign-out"));
  if (!site.signed_in) return <Navigate to="/account/login" replace />;
  if (!me) {
    return (
      <div className={`${WIDE} py-12 sm:py-16`}>
        {error ? (
          <div className="flex flex-col items-start gap-4">
            <p role="alert">{error.message}</p>
            <button type="button" className={mainLink} onClick={() => void refetch()}>
              {t("Try again")}
            </button>
          </div>
        ) : (
          <Grey className="h-72" />
        )}
      </div>
    );
  }
  return (
    <div className={`${WIDE} py-12 sm:py-16`}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="font-display text-4xl leading-tight font-normal text-primary wrap-anywhere sm:text-5xl">
          {t("Hello, {name}", { name: me.name.split(" ")[0]! })}
        </h1>
        <button type="button" className={plainLink} disabled={out.isPending} onClick={() => out.mutate()}>
          {t("Sign out")}
        </button>
      </div>
      <div className="mt-4 empty:hidden">
        <Wrong error={out.error} />
      </div>
      <div className="mt-10 grid items-start gap-12 lg:grid-cols-[1fr_24rem]">
        <div className="flex min-w-0 flex-col gap-12">
          <Orders me={me} />
          {me.bookings.length > 0 && (
            <section aria-labelledby="your-bookings">
              <h2 id="your-bookings" className={HEAD}>
                {t("Your bookings")}
              </h2>
              <List
                rows={me.bookings.map((booking) => ({
                  key: booking.code,
                  to: `/booking/${booking.code}`,
                  title: when(booking.starts_at),
                  text: many(booking.guests, "{n} guest", "{n} guests"),
                  side: t(BOOKING_STATES[booking.status]),
                }))}
              />
            </section>
          )}
        </div>
        <div className="flex flex-col gap-10">
          <Details me={me} />
          <Password />
          <Points me={me} />
          <Leave />
        </div>
      </div>
    </div>
  );
}

function Orders({ me }: { me: Account }) {
  return (
    <section aria-labelledby="your-orders">
      <h2 id="your-orders" className={HEAD}>
        {t("Your orders")}
      </h2>
      {me.orders.length ? (
        <List
          rows={me.orders.map((order) => ({
            key: order.id,
            to: `/account/orders/${order.id}`,
            title: stageText(order),
            text: [
              order.kind === "takeaway" ? t("Takeaway") : t("Dine-in"),
              new Date(order.opened_at).toLocaleDateString(locale, { dateStyle: "medium", timeZone: zone }),
              items(order.count),
              order.number,
            ].join(" · "),
            side: order.is_paid ? t("Paid") : t("Not paid"),
            amount: rupees(order.total),
          }))}
        />
      ) : (
        <div className="mt-4">
          <p className="text-muted-foreground">{t("You have not ordered with this account yet.")}</p>
          <More to="/order-online">{t("Order online")}</More>
        </div>
      )}
    </section>
  );
}

function List({ rows }: { rows: { key: string | number; to: string; title: string; text: string; side: string; amount?: string }[] }) {
  return (
    <ul className="mt-4 divide-y divide-border border-y border-border">
      {rows.map(({ key, to, title, text, side, amount }) => (
        <li key={key}>
          <Link to={to} className="group flex items-center gap-4 py-4 focus-visible:ring-3 focus-visible:ring-ring focus-visible:outline-none">
            <span className="min-w-0 flex-1">
              <span className="block font-medium group-hover:text-primary">{title}</span>
              <span className="block text-sm text-muted-foreground">{text}</span>
            </span>
            <span className="shrink-0 text-end">
              {amount && <span className="block font-medium tabular-nums">{amount}</span>}
              <span className="block text-sm text-muted-foreground">{side}</span>
            </span>
            <ChevronRight className="size-5 shrink-0 text-muted-foreground rtl:-scale-x-100" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}

const thin = FORM.replace("gap-5", "gap-4");
function Details({ me }: { me: Account }) {
  const old = { name: me.name, phone: me.phone, email: me.email, no_adverts: me.no_adverts };
  const [now, setNow] = useState(old);
  const save = useAct(
    (values: Values) => call<Partial<Account>>("PUT", "site/account", { password: "", ...values, no_adverts: now.no_adverts }),
    (saved) => {
      setNow((typed) => ({
        name: saved.name ?? typed.name,
        phone: saved.phone ?? typed.phone,
        email: saved.email ?? typed.email,
        no_adverts: saved.no_adverts ?? typed.no_adverts,
      })); // as the server writes them
      queries.setQueryData<Account>(["get", "/account"], (before) => ({ ...before!, ...saved }));
    },
  );
  const changed = JSON.stringify(now) !== JSON.stringify(old);
  // What somebody signs in with changes only with the password: an unlocked phone is not enough to take the account.
  const signsIn = now.phone.trim() !== me.phone || now.email.trim().toLowerCase() !== me.email;
  const field = (name: "name" | "phone" | "email") => ({
    name,
    value: now[name],
    error: save.error,
    onChange: (event: { target: { value: string } }) => (save.reset(), setNow({ ...now, [name]: event.target.value })),
  });
  return (
    <section aria-labelledby="your-details">
      <h2 id="your-details" className={HEAD}>
        {t("Your details")}
      </h2>
      <Form method="post" noValidate className={`mt-4 ${thin}`} onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Full name")} autoComplete="name" maxLength={60} {...field("name")} />
        <Field label={t("Mobile number")} type="tel" autoComplete="tel" maxLength={24} {...field("phone")} />
        <Field label={t("Email address")} type="email" autoComplete="email" maxLength={200} {...field("email")} />
        <Check
          name="no_adverts"
          label={t("No messages about offers")}
          checked={now.no_adverts}
          onChange={(event) => setNow({ ...now, no_adverts: event.target.checked })}
        />
        {signsIn && (
          <PasswordField
            label={t("Current password")}
            name="password"
            autoComplete="current-password"
            maxLength={200}
            error={save.error}
            hint={t("Needed to change how you sign in.")}
          />
        )}
        <Wrong error={save.error} />
        {save.isSuccess && !changed && (
          <div role="status" className="text-success">
            {t("Your details are saved.")}
          </div>
        )}
        <button type="submit" className={`${plainLink} self-start`} disabled={save.isPending || !changed}>
          {save.isPending ? t("Saving…") : t("Save details")}
        </button>
      </Form>
    </section>
  );
}

function Password() {
  const [open, setOpen] = useState(false);
  const save = useAct(
    (values: Values) => post("/account/password", values),
    () => setOpen(false),
  );
  if (!open) {
    return (
      <div>
        {save.isSuccess && (
          <p role="status" className="text-success">
            {t("Your new password is saved. Other devices were signed out.")}
          </p>
        )}
        <button type="button" className={wordLink} onClick={() => (save.reset(), setOpen(true))}>
          {t("Change password")}
        </button>
      </div>
    );
  }
  return (
    <section aria-labelledby="your-password">
      <h2 id="your-password" className={HEAD}>
        {t("Change password")}
      </h2>
      <Form method="post" noValidate className={`mt-4 ${thin}`} onSubmit={(values) => save.mutate(values)}>
        <PasswordField label={t("Current password")} name="current" autoComplete="current-password" maxLength={200} error={save.error} />
        <PasswordField label={t("New password")} name="new" autoComplete="new-password" maxLength={200} error={save.error} hint={EIGHT()} />
        <Wrong error={save.error} />
        <div className="flex gap-3">
          <button type="submit" className={plainLink} disabled={save.isPending}>
            {save.isPending ? t("Saving…") : t("Save password")}
          </button>
          <button type="button" className="min-h-12 px-2 underline" onClick={() => setOpen(false)}>
            {t("Cancel")}
          </button>
        </div>
      </Form>
    </section>
  );
}

function Points({ me }: { me: Account }) {
  if (!me.points && !me.credit && !me.friend_rules) return null;
  return (
    <section aria-labelledby="your-points">
      <h2 id="your-points" className={HEAD}>
        {t("Your points")}
      </h2>
      <p className="mt-3">
        {many(me.points, "{n} point", "{n} points")}
        {me.points > 0 && `, ${t("worth {sum}", { sum: rupees(me.points_worth) })}`}
        {me.credit > 0 && `. ${t("Store credit: {sum}", { sum: rupees(me.credit) })}`}
      </p>
      <p className="text-sm text-muted-foreground">{t("Tell us your phone number when you pay here, and we use them for your bill.")}</p>
      {me.friend_rules && (
        <p className="mt-3 text-sm text-muted-foreground">
          {t("Your code for friends:")} <strong className="tracking-widest text-foreground">{me.friend_code}</strong>.{" "}
          {t("Their first order from {sum} brings you {yours} points and them {theirs}.", {
            sum: rupees(me.friend_rules.from),
            yours: String(me.friend_rules.for_you),
            theirs: String(me.friend_rules.for_them),
          })}
        </p>
      )}
    </section>
  );
}

function Leave() {
  const remove = useAct((values: Values) => post("/account/delete", values));
  return (
    <details>
      <summary className="cursor-pointer text-sm text-muted-foreground underline">{t("Delete my account")}</summary>
      <Form noValidate className={`mt-4 ${thin}`} onSubmit={(values) => remove.mutate(values)}>
        <p>{t("This cancels your bookings and removes your name and number from everything you ordered. It cannot be undone.")}</p>
        <PasswordField label={t("Current password")} name="password" autoComplete="current-password" maxLength={200} error={remove.error} />
        <Wrong error={remove.error} />
        <button type="submit" className={`${plainLink} self-start text-destructive`} disabled={remove.isPending}>
          {t("Delete it")}
        </button>
      </Form>
    </details>
  );
}

/** The link at the end of a message. A button, because mail programs open links by themselves. */
export function NoMorePage() {
  const { token } = useParams();
  const stop = useAct(() => post(`/no-more/${token}`));
  return (
    <Narrow title={t("Messages about offers")}>
      {stop.isSuccess ? (
        <p role="status">{t("Done. You will not get messages about offers any more.")}</p>
      ) : (
        <div className="grid justify-items-start gap-4">
          <p>{t("Messages about your own orders and bookings still arrive.")}</p>
          <Wrong error={stop.error} />
          <button type="button" className={mainLink} disabled={stop.isPending} onClick={() => stop.mutate()}>
            {t("Stop these messages")}
          </button>
        </div>
      )}
    </Narrow>
  );
}
