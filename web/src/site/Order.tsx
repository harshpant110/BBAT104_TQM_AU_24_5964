import { useState } from "react";
import { Link, useParams } from "react-router";
import type { LineStatus } from "../api";
import { Button, clock, Dialog, Field, FoodMark, Form, Loading, Mark, PdfLink, Problem, rupees, type Tone, when } from "../ui";
import { many, said, t } from "../words";
import { type GuestLine, type GuestOrder, OVER, post, type ShortOrder, type Site, type Stage, useAct, useGet } from "./data";
import { Page } from "./SiteApp";
import { SumsTable } from "./Sums";

/** Where an order is, in words for the person who waits for it. */
export function stageText(stage: Stage, kind: GuestOrder["kind"]) {
  const table = kind === "dine_in";
  return t(
    {
      nothing: "Nothing ordered yet",
      waiting: table ? "Your waiter checks your order first" : "Waiting for the restaurant to accept",
      to_pay: "Pay now, then the kitchen starts",
      received: "The kitchen has your order",
      accepted: "The kitchen has accepted it",
      cooking: "Your food is being cooked",
      ready: table ? "Ready, on its way to you" : "Ready. Come and collect it",
      served: "Everything is served",
      finished: "Paid. Thank you for your visit",
      collected: "Collected. Enjoy your meal",
      declined: "Sorry, we cannot make this order",
      unpaid: "Cancelled, because it was not paid in time",
      cancelled: "This order is cancelled",
    }[stage],
  );
}
const LINE: Record<LineStatus, [text: string, tone: Tone]> = {
  waiting: ["Waiting", "quiet"],
  new: ["Sent", "quiet"],
  accepted: ["Accepted", "quiet"],
  cooking: ["Cooking", "accent"],
  ready: ["Ready", "good"],
  served: ["Served", "good"],
  cancelled: ["Cancelled", "bad"],
};
const stateOf = (line: GuestLine): [text: string, tone: Tone] => (["course", "hold", "time"].includes(line.waits_for) ? ["Comes later", "quiet"] : LINE[line.status]);

export function OrderPage({ site }: { site: Site }) {
  const { id } = useParams();
  const path = `/orders/${id}`;
  const { data: order, error } = useGet<GuestOrder>(path, 4);
  const act = useAct((what: string) => post(`${path}/${what}`, {}));
  if (!order) {
    return (
      <Page title={t("Your order")}>
        <Loading error={error} />
      </Page>
    );
  }
  const live = order.lines.filter((line) => line.status !== "cancelled" || OVER.includes(order.stage));
  const table = order.kind === "dine_in";
  const payFirst = !table || order.bill_asked || Boolean(order.bill);
  return (
    <Page title={stageText(order.stage, order.kind)}>
      <p className="-mt-4 mb-6 text-quiet">{table ? said(order.place) : t("Takeaway, order {id}", { id: order.id })}</p>
      <Steps order={order} />
      {order.reason && <p className="mb-6">{t("They wrote: {text}", { text: said(order.reason) })}</p>}
      {order.payment_problem && (
        <p role="alert" className="mb-6 rounded-md border border-bad p-4">
          {t("We received a payment that does not fit this order. Please do not pay again.")} {site.phone && t("Please call us: {phone}.", { phone: site.phone })}
        </p>
      )}
      {/* At a table the payment moves up once the guests want the bill. */}
      {order.can.pay && payFirst && <Pay order={order} />}

      <div className="my-6 flex flex-wrap gap-2 empty:hidden">
        {order.can.order && (
          <Link to="/menu" className="inline-flex min-h-12 items-center rounded-md bg-accent px-5 text-lg font-medium text-on-accent hover:brightness-110">
            {live.length ? t("Order more") : t("Choose from the menu")}
          </Link>
        )}
        {order.can.call && (
          <Button className="min-h-12" disabled={order.waiter_called || act.isPending} onClick={() => act.mutate("call")}>
            {order.waiter_called ? t("Your waiter is coming") : t("Call the waiter")}
          </Button>
        )}
        {(order.can.ask_bill || (order.bill_asked && !order.bill && !OVER.includes(order.stage))) && (
          <Button className="min-h-12" disabled={order.bill_asked || act.isPending} onClick={() => act.mutate("ask-bill")}>
            {order.bill_asked ? t("The bill is coming") : t("Ask for the bill")}
          </Button>
        )}
      </div>
      <Problem error={act.error} />

      {live.length > 0 && (
        <section aria-label={t("What you ordered")} className="mb-6 rounded-lg border border-line bg-panel px-4 pb-4">
          <ul className="divide-y divide-line">
            {live.map((line) => (
              <li key={line.id} className="flex items-start justify-between gap-4 py-3">
                <span className="min-w-0">
                  <span className="flex items-center gap-2 font-medium">
                    <FoodMark type={line.food_type} /> {line.quantity} × {line.name}
                  </span>
                  {line.options.length > 0 && <span className="block text-quiet">{line.options.map((option) => option.name).join(", ")}</span>}
                  {line.note && <span className="block">“{line.note}”</span>}
                </span>
                <span className="grid shrink-0 justify-items-end gap-1">
                  <span className="tabular-nums">{rupees(line.amount)}</span>
                  <Mark tone={stateOf(line)[1]}>{t(stateOf(line)[0])}</Mark>
                </span>
              </li>
            ))}
          </ul>
          {order.sums && !["cancelled", "declined", "unpaid"].includes(order.stage) && (
            <div className="border-t border-line pt-3">
              <SumsTable sums={order.sums} paid={order.paid} due={order.due} />
            </div>
          )}
        </section>
      )}
      {order.can.pay && !payFirst && (
        <div className="mb-6">
          <Pay order={order} />
        </div>
      )}
      {order.note && <p className="mb-6 text-quiet">{t("Your note: {text}", { text: order.note })}</p>}
      {order.refunds.map((refund) => (
        <p key={refund.id} className="mb-2">
          {refund.status === "failed"
            ? t("We could not send {amount} back the way it came. Please call us.", { amount: rupees(refund.amount) })
            : refund.status === "done"
              ? t("{amount} was given back to you.", { amount: rupees(refund.amount) })
              : t("{amount} is on its way back to you. Banks take a few days.", { amount: rupees(refund.amount) })}
        </p>
      ))}

      {table && !OVER.includes(order.stage) && <Friends order={order} />}
      {order.can.rate && <Rate path={path} />}
      {order.rating && <p className="mb-6">{t("You gave {stars} of 5. Thank you.", { stars: order.rating.stars })}</p>}
      <div className="flex flex-wrap items-center gap-3">
        {order.can.receipt && <PdfLink path={`site${path}/invoice.pdf`}>{t("Bill as a PDF")}</PdfLink>}
        {order.can.cancel && <Cancel path={path} />}
        {site.phone && (
          <a href={`tel:${site.phone.replace(/[^+\d]/g, "")}`} className="inline-flex min-h-11 items-center rounded-md border border-line px-4 font-medium hover:bg-raised">
            {t("Call {phone}", { phone: site.phone })}
          </a>
        )}
        <Link to={`/issue?order=${order.id}`} className="text-quiet underline">
          {t("Something went wrong?")}
        </Link>
      </div>
    </Page>
  );
}

/** How far it is, as a row of steps. */
function Steps({ order }: { order: GuestOrder }) {
  const table = order.kind === "dine_in";
  const steps = [t("Sent"), t("Accepted"), t("Cooking"), t("Ready"), table ? t("Served") : t("Collected")];
  const at = { waiting: 0, to_pay: 0, received: 0, accepted: 1, cooking: 2, ready: 3, served: 4, collected: 4 }[order.stage as string];
  if (at === undefined) return null;
  return (
    <ol aria-label={t("Steps")} className="mb-6 grid max-w-xl grid-cols-5 gap-1.5 text-center text-base">
      {steps.map((step, i) => (
        <li key={step} aria-current={i === at ? "step" : undefined} className={i <= at ? "" : "text-quiet"}>
          <span className={`mb-1.5 block h-2 rounded-full ${i <= at ? "bg-accent" : "bg-raised"} ${i === at ? "motion-safe:animate-pulse" : ""}`} />
          <span className={i === at ? "font-semibold" : ""}>{step}</span>
        </li>
      ))}
    </ol>
  );
}

/** The guest chooses UPI or card, and pays on the provider's own page. */
export function PayButtons({ path }: { path: string }) {
  const pay = useAct(
    (method: "upi" | "card") => post<{ url: string }>(`${path}/pay`, { method }),
    ({ url }) => location.assign(url),
  );
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button kind="main" className="min-h-12 px-6 text-lg" disabled={pay.isPending} onClick={() => pay.mutate("upi")}>
          {t("Pay by UPI")}
        </Button>
        <Button className="min-h-12 px-6 text-lg" disabled={pay.isPending} onClick={() => pay.mutate("card")}>
          {t("Pay by card")}
        </Button>
      </div>
      <Problem error={pay.error} />
    </>
  );
}

function Pay({ order }: { order: GuestOrder }) {
  return (
    <section aria-label={t("Payment")} className="grid gap-3 rounded-lg border border-accent bg-panel p-4">
      <p className="text-lg">
        <span className="font-semibold tabular-nums">{t("{amount} to pay", { amount: rupees(order.due) })}</span>
        {order.pay_until && <span className="text-quiet"> {t("until {time}, then the order is cancelled", { time: clock(order.pay_until) })}</span>}
      </p>
      {order.last_payment === "open" && <p role="status">{t("Did you just pay? This page changes as soon as the payment is confirmed.")}</p>}
      {order.last_payment === "closed" && <p>{order.kind === "dine_in" ? t("The last payment did not go through. Try again, or pay at the counter.") : t("The last payment did not go through. Please try again.")}</p>}
      <PayButtons path={`/orders/${order.id}`} />
      {order.kind === "dine_in" && !order.bill && <p className="text-quiet">{t("Paying closes the bill. After that you can order more only with your waiter.")}</p>}
    </section>
  );
}

function Friends({ order }: { order: GuestOrder }) {
  return (
    <section aria-label={t("Others at your table")} className="mb-6 rounded-lg border border-line p-4">
      <p>
        {t("Others at your table scan the same code and type")} <strong className="ms-1 text-2xl tracking-[0.2em]">{order.join_code}</strong>
      </p>
      {order.phones.length > 1 && <p className="mt-1 text-quiet">{t("Joined: {names}", { names: order.phones.join(", ") })}</p>}
    </section>
  );
}

function Rate({ path }: { path: string }) {
  const [stars, setStars] = useState(0);
  const rate = useAct((values: Record<string, string>) => post(`${path}/rate`, { stars, text: values.text }));
  return (
    <Form className="mb-8 grid gap-4 rounded-lg border border-line p-4" onSubmit={(values) => rate.mutate(values)}>
      <fieldset>
        <legend className="mb-2 text-lg font-semibold">{t("How was it?")}</legend>
        <div className="flex gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className="cursor-pointer rounded-md p-1 has-focus-visible:outline-2 has-focus-visible:outline-accent">
              <input type="radio" name="stars" className="sr-only" checked={stars === n} onChange={() => setStars(n)} />
              <span className="sr-only">{many(n, "{n} star", "{n} stars")}</span>
              <svg viewBox="0 0 24 24" aria-hidden="true" className={`size-9 ${n <= stars ? "fill-accent text-accent" : "fill-none text-quiet"}`} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
                <path d="m12 3 2.7 5.6 6.1.8-4.5 4.2 1.2 6.1L12 16.7l-5.5 3 1.2-6.1-4.5-4.2 6.1-.8z" />
              </svg>
            </label>
          ))}
        </div>
      </fieldset>
      {stars > 0 && (
        <>
          <Field label={t("Tell us more (optional)")} name="text" maxLength={500} />
          <Problem error={rate.error} />
          <Button type="submit" kind="main" className="justify-self-start" disabled={rate.isPending}>
            {t("Send")}
          </Button>
        </>
      )}
    </Form>
  );
}

function Cancel({ path }: { path: string }) {
  const [open, setOpen] = useState(false);
  const cancel = useAct((values: Record<string, string>) => post(`${path}/cancel`, values), () => setOpen(false));
  return (
    <>
      <Button onClick={() => setOpen(true)}>{t("Cancel the order")}</Button>
      {open && (
        <Dialog title={t("Cancel the order?")} onClose={() => setOpen(false)}>
          <Form className="grid gap-4" onSubmit={(values) => cancel.mutate(values)}>
            <Field label={t("Why? (optional)")} name="reason" maxLength={200} />
            <Problem error={cancel.error} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button onClick={() => setOpen(false)}>{t("Keep it")}</Button>
              <Button type="submit" kind="danger" disabled={cancel.isPending}>
                {t("Yes, cancel it")}
              </Button>
            </div>
          </Form>
        </Dialog>
      )}
    </>
  );
}

export function OrderList({ orders }: { orders: ShortOrder[] }) {
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
      {orders.map((order) => (
        <li key={order.id}>
          <Link to={`/orders/${order.id}`} className="flex flex-wrap items-baseline justify-between gap-x-4 px-4 py-3 hover:bg-raised">
            <span className="min-w-0">
              <span className="block font-medium">{stageText(order.stage, order.kind)}</span>
              <span className="block text-quiet">
                {order.kind === "dine_in" ? said(order.place) : t("Takeaway")}, {when(order.opened_at)}
              </span>
              <span className="line-clamp-1 text-quiet">{order.dishes}</span>
            </span>
            <span className="tabular-nums">{rupees(order.total)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function OrdersPage() {
  const { data, error } = useGet<{ orders: ShortOrder[] }>("/orders", 15);
  return (
    <Page title={t("My orders")}>
      {!data ? <Loading error={error} /> : data.orders.length ? <OrderList orders={data.orders} /> : <p>{t("This phone has no orders from the last hours. Older orders are in your account.")}</p>}
      <p className="mt-5">
        <Link to="/account" className="text-accent underline">
          {t("My account")}
        </Link>
      </p>
    </Page>
  );
}
