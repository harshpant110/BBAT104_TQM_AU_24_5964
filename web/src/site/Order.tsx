import { useMutation } from "@tanstack/react-query";
import { ChefHat, CircleCheck, CircleX, Clock, CreditCard, FileText, type LucideIcon, Phone, Printer, QrCode, ShoppingBag } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router";
import { ApiError } from "../api";
import { Button, METHODS, Problem, rupees, when } from "../ui";
import { many, said, t } from "../words";
import { type GuestOrder, OVER, post, type Site, type Stage, useAct, useGet } from "./data";
import { Grey, More, mainLink, phoneLink, plainLink, WIDE } from "./parts";
import { Bill, listed } from "./Sums";

const STAGES: Record<Stage, [icon: LucideIcon, takeaway: string, table?: string]> = {
  nothing: [Clock, "Nothing ordered yet"],
  waiting: [Clock, "Waiting for the restaurant to confirm"],
  to_pay: [CreditCard, "Waiting for your payment"],
  received: [Clock, "Confirmed and waiting for the kitchen"],
  accepted: [Clock, "Confirmed and waiting for the kitchen"],
  cooking: [ChefHat, "Being prepared"],
  ready: [ShoppingBag, "Ready for pickup", "Ready, coming to your table"],
  served: [CircleCheck, "Served. Enjoy your meal!"],
  finished: [CircleCheck, "Served. Enjoy your meal!"],
  collected: [CircleCheck, "Collected. Enjoy your meal!"],
  declined: [CircleX, "The restaurant could not accept this order. Please call us."],
  unpaid: [CircleX, "Cancelled, because it was not paid in time"],
  cancelled: [CircleX, "Cancelled"],
};
export const LOST: Stage[] = ["declined", "unpaid", "cancelled"];
/** Where an order is, in words for the person who waits for it. */
export function stageText({ stage, kind }: Pick<GuestOrder, "stage" | "kind">) {
  const [, text, atTable = text] = STAGES[stage];
  const words = kind === "dine_in" ? atTable : text;
  return t(words);
}
export const StageSign = ({ stage, className }: { stage: Stage; className: string }) => {
  const Icon = STAGES[stage][0];
  return <Icon className={`shrink-0 ${className}`} strokeWidth={1.75} aria-hidden />;
};
/** 0 before the kitchen has it, 4 once it is with the guest. */
export const stepOf = (stage: Stage) => ({ received: 1, accepted: 1, cooking: 2, ready: 3, served: 4, finished: 4, collected: 4 })[stage as string] ?? 0;

export type Method = "upi" | "card";
/** Opens the page of the payment provider. What it reports back is what counts, not that somebody returns from there. */
export const usePay = (path: string) =>
  useAct(
    (method: Method) => post<{ url: string }>(`${path}/pay`, { method }),
    ({ url }) => location.assign(url),
  );
export const payText = (method: Method) => (method === "upi" ? t("Pay by UPI") : t("Pay by card"));
export const PaySign = ({ method }: { method: Method }) =>
  method === "upi" ? <QrCode className="size-5" aria-hidden /> : <CreditCard className="size-5" aria-hidden />;

export function PayButtons({ path, look = mainLink }: { path: string; look?: string }) {
  const pay = usePay(path);
  return (
    <>
      <div className="mt-4 flex flex-wrap gap-3">
        {(["upi", "card"] as const).map((method) => (
          <button key={method} type="button" className={look} disabled={pay.isPending} onClick={() => pay.mutate(method)}>
            <PaySign method={method} /> {payText(method)}
          </button>
        ))}
      </div>
      <div className="mt-3 empty:hidden">
        <Problem error={pay.error} />
      </div>
    </>
  );
}

/** One order in full: for its customer, or on the phone it was made with. */
export function AccountOrderPage({ site }: { site: Site }) {
  const { id } = useParams();
  const path = `/orders/${id}`;
  const { data: order, error, refetch } = useGet<GuestOrder>(path, 5);
  document.title = t("Your order");
  if (!order) {
    if (error?.code === "not_found" && !site.signed_in) return <Navigate to={`/account/login?next=${encodeURIComponent(location.pathname)}`} replace />;
    const isLost = error instanceof ApiError && !["offline", "server"].includes(error.code);
    return (
      <div className={`${WIDE} py-12 sm:py-16`}>
        {!error ? (
          <Grey className="h-72" />
        ) : (
          <div className="flex flex-col items-start gap-4 py-10">
            <p role="alert" className="text-lg">
              {isLost ? t("We could not find this order in your account.") : t("We could not reach the restaurant. Check your connection and try again.")}
            </p>
            {isLost ? (
              <More to="/account">{t("Your orders")}</More>
            ) : (
              <button type="button" className={mainLink} onClick={() => void refetch()}>
                {t("Try again")}
              </button>
            )}
          </div>
        )}
      </div>
    );
  }
  const lost = LOST.includes(order.stage),
    table = order.kind === "dine_in",
    at = stepOf(order.stage);
  const steps = [t("Payment"), t("Received"), t("In the kitchen"), t("Ready"), table ? t("Served") : t("Collected")];
  return (
    <div className={`${WIDE} grid items-start gap-10 py-12 sm:py-16 lg:grid-cols-[1fr_22rem]`}>
      <div className="flex min-w-0 flex-col gap-8">
        <header>
          <p className="text-muted-foreground">
            {[t("Order {number}", { number: order.number }), table ? said(order.place) : t("Takeaway"), when(order.opened_at)].join(" · ")}
          </p>
          <h1
            role="status"
            className={`mt-2 flex items-center gap-3 font-display text-3xl leading-tight font-normal sm:text-4xl ${lost ? "text-destructive" : "text-primary"}`}
          >
            <StageSign stage={order.stage} className="size-8" /> {stageText(order)}
          </h1>
          {order.reason && <p className="mt-2">{t("They wrote: {text}", { text: said(order.reason) })}</p>}
          {!lost && (
            <ol aria-label={t("Progress of your order")} className="mt-6 grid grid-cols-5 gap-1.5 text-xs sm:text-sm">
              {steps.map((step, n) => (
                <li
                  key={step}
                  aria-current={n === at ? "step" : undefined}
                  className={`min-w-0 leading-tight ${n === at ? "font-semibold" : "text-muted-foreground"}`}
                >
                  <span className={`mb-1.5 block h-1.5 rounded-full ${n > at ? "bg-muted" : "bg-saffron"}`} />
                  {step}
                </li>
              ))}
            </ol>
          )}
        </header>
        <Payment site={site} order={order} />
        {order.can.rate && <Rate path={path} />}
        {order.rating && <Rated />}
        <div className="flex flex-wrap gap-3 empty:hidden print:hidden">
          {order.is_paid && (
            <button type="button" className={plainLink} onClick={() => print()}>
              <Printer className="size-4" aria-hidden /> {t("Print receipt")}
            </button>
          )}
          {order.can.receipt && (
            <a href={`/api/site${path}/invoice.pdf`} className={plainLink}>
              <FileText className="size-4" aria-hidden /> {t("Bill as a PDF")}
            </a>
          )}
          {site.phone && (
            <a href={phoneLink(site.phone)} className={plainLink}>
              <Phone className="size-4" aria-hidden /> {t("Call the restaurant")}
            </a>
          )}
          {order.can.cancel && <Cancel path={path} look={`${plainLink} text-destructive`} plain={plainLink} />}
        </div>
      </div>
      <section aria-labelledby="its-dishes" className="rounded-md border border-border bg-card p-5">
        <h2 id="its-dishes" className="font-display text-2xl font-normal text-primary">
          {t("Your order")}
        </h2>
        {order.sums && <Bill sums={order.sums} lines={listed(order.lines)} className="mt-3" />}
        {(order.name || order.phone || order.note) && (
          <div className="mt-4 border-t border-border pt-3 text-muted-foreground">
            {[order.name, order.phone, order.note].filter(Boolean).map((one) => (
              <p key={one} className="wrap-anywhere">
                <bdi>{one}</bdi>
              </p>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/** What the server knows about the money. Coming back from the payment page proves nothing by itself. */
function Payment({ site, order }: { site: Site; order: GuestOrder }) {
  const [search] = useSearchParams();
  const box = (look: string, children: ReactNode) => (
    <section aria-label={t("Payment")} className={`rounded-md border p-5 ${look}`}>
      {children}
    </section>
  );
  const loud = "text-lg font-semibold";
  const given = order.refunds.filter((one) => one.status !== "failed").reduce((sum, one) => sum + one.amount, 0);
  const back = given > 0 && t("Refunded: {amount}", { amount: rupees(given) });
  if (order.payment_problem) {
    return box(
      "border-warning/50 bg-warning/5",
      <div role="alert">
        <p className={loud}>{t("Your payment needs a quick check")}</p>
        <p className="mt-1">{t("Money may have reached us, but it does not match this order. Please call the restaurant and do not pay again.")}</p>
      </div>,
    );
  }
  if (order.is_paid) {
    return box(
      "border-success/40 bg-success/5",
      <>
        <p className={`flex items-center gap-2 ${loud}`}>
          <CircleCheck className="size-6 text-success" aria-hidden /> {t("Payment received: {amount}", { amount: rupees(order.paid) })}
        </p>
        <p className="mt-1 text-muted-foreground">{order.paid_by.map((method) => t(METHODS[method])).join(", ")}</p>
        {back && <p className="mt-1">{back}</p>}
      </>,
    );
  }
  if (OVER.includes(order.stage))
    return (
      <p className="text-muted-foreground">
        {back || (order.paid_by.length ? t("Please call the restaurant about your payment.") : t("Nothing was charged for this order."))}
      </p>
    );
  if (order.stage === "waiting")
    return <p className="text-lg">{t("The restaurant is checking your order. You can pay as soon as it is confirmed; this page updates by itself.")}</p>;
  if (!order.can.pay)
    return order.kind === "dine_in" ? (
      <p className="text-lg">{t("Not paid yet. Scan the QR code on your table to pay, or ask our staff.")}</p>
    ) : (
      <p className="text-lg">{t("You pay when you collect your order.")}</p>
    );
  const checking = order.last_payment === "open" && search.has("back");
  const failed = order.last_payment === "closed";
  return box(
    "border-border bg-card",
    <>
      <p role={failed || search.has("retry") ? "alert" : undefined} className={`${loud} ${!checking && failed ? "text-destructive" : ""}`}>
        {checking
          ? t("We are waiting for the payment provider to confirm your payment.")
          : failed
            ? t("The payment did not go through. You have not been charged.")
            : search.has("retry")
              ? t("Your order is saved, but the payment page did not open. Please try again.")
              : order.stage === "to_pay"
                ? t("Pay {amount} to send your order to the kitchen", { amount: rupees(order.due) })
                : t("{amount} to pay", { amount: rupees(order.due) })}
      </p>
      {checking && (
        <p className="mt-1 text-muted-foreground">
          {t("This page updates by itself. If you closed the payment page without paying, you can start again below.")}
        </p>
      )}
      <PayButtons path={`/orders/${order.id}`} look={checking ? plainLink : mainLink} />
      {site.test_payments && (
        <p role="note" className="mt-3 text-sm text-muted-foreground">
          {t("Test mode: no real money moves.")}
        </p>
      )}
      {order.pay_until && <p className="mt-3 text-sm text-muted-foreground">{t("Unpaid orders are cancelled automatically after {n} minutes.", { n: 30 })}</p>}
    </>,
  );
}

const Rated = () => <p className="rounded-2xl border border-border p-4 text-sm">{t("Thank you for your feedback.")}</p>;
/** Only on the phone that ordered, once it is paid. */
export function Rate({ path }: { path: string }) {
  const [stars, setStars] = useState(0);
  const [text, setText] = useState("");
  const rate = useAct(() => post(`${path}/rate`, { stars, text }));
  if (rate.isSuccess) return <Rated />;
  return (
    <section aria-label={t("Rate your visit")} className="rounded-2xl border border-border p-4">
      <h3 className="text-sm font-semibold">{t("How was your visit?")}</h3>
      <div role="radiogroup" aria-label={t("Stars")} className="mt-2 flex gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={n === stars}
            aria-label={many(n, "{n} star", "{n} stars")}
            onClick={() => setStars(n)}
            className={`size-12 rounded-xl border text-2xl ${n > stars ? "border-border text-muted-foreground" : "border-primary bg-primary/10 text-primary"}`}
          >
            ★
          </button>
        ))}
      </div>
      <label className="mt-3 block text-xs text-muted-foreground">
        {t("Comment (optional)")}
        <textarea
          rows={3}
          maxLength={500}
          value={text}
          onChange={(event) => setText(event.target.value)}
          className="mt-1 w-full rounded-xl border border-input bg-background p-2 text-base text-foreground"
        />
      </label>
      <Problem error={rate.error} />
      <Button kind="main" className="mt-3 h-12! w-full" disabled={!stars || rate.isPending} onClick={() => rate.mutate()}>
        {rate.isPending ? t("Sending…") : t("Send rating")}
      </Button>
    </section>
  );
}

/** Asks once more. `plain` is the look of the button that keeps the order. */
export function Cancel({ path, look, plain }: { path: string; look: string; plain: string }) {
  const [asking, setAsking] = useState(false);
  const cancel = useAct(
    () => post(`${path}/cancel`, {}),
    () => setAsking(false),
  );
  if (!asking)
    return (
      <button type="button" className={look} onClick={() => (cancel.reset(), setAsking(true))}>
        {t("Cancel my order")}
      </button>
    );
  return (
    <div role="group" aria-label={t("Cancel my order")} className="flex w-full flex-col gap-3 rounded-md border border-border bg-card p-4 print:hidden">
      <p>{t("Cancel this order? The kitchen has not started it yet.")}</p>
      <Problem error={cancel.error} />
      <div className="flex flex-wrap gap-3">
        <button type="button" className={look} disabled={cancel.isPending} onClick={() => cancel.mutate()}>
          {cancel.isPending ? t("Cancelling…") : t("Yes, cancel")}
        </button>
        <button type="button" className={plain} disabled={cancel.isPending} onClick={() => setAsking(false)}>
          {t("Keep my order")}
        </button>
      </div>
    </div>
  );
}

/** A link that copies itself, on pages that are the only way back to something. */
export function CopyLink({ className }: { className: string }) {
  const copy = useMutation<void, Error>({ mutationFn: () => navigator.clipboard.writeText(location.href) });
  if (!navigator.clipboard) return null; // only pages with https may use it
  return (
    <button type="button" className={className} onClick={() => copy.mutate()}>
      {copy.isSuccess ? t("Copied") : t("Copy the link")}
    </button>
  );
}
export const Trouble = ({ order }: { order: number }) => (
  <Link to={`/issue?order=${order}`} className="text-sm text-muted-foreground underline">
    {t("Something went wrong?")}
  </Link>
);
