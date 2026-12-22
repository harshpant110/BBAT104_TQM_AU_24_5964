"use client";

import type { OnlinePaymentMethod } from "@nodedr-restaurant/types";
import { useMutation } from "@tanstack/react-query";
import { CheckCircle2, ChefHat, Clock, CreditCard, Phone, Printer, QrCode, ShoppingBag, XCircle } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { FINAL_STAGES, openCustomerPayment, useCancelCustomerOrder, useCustomerOrder, type CustomerOrder, type OrderStage } from "@/hooks/use-customer";
import { ApiError } from "@/lib/api";
import { formatCurrency } from "@/lib/format";
import { useI18n } from "@/lib/i18n/context";
import { LOCALE_TAGS } from "@/lib/i18n/locales";
import { telHref } from "@/lib/restaurant-website";
import { cn } from "@/lib/utils";
import { CTA_LINE, CTA_WINE, MoreLink } from "../parts";
import { FormError } from "./auth-shell";
import { AccountGate } from "./account-page";

const STAGE_ICON: Record<OrderStage, typeof Clock> = {
  AWAITING_CONFIRMATION: Clock,
  AWAITING_PAYMENT: CreditCard,
  RECEIVED: Clock,
  PREPARING: ChefHat,
  READY: ShoppingBag,
  COLLECTED: CheckCircle2,
  DECLINED: XCircle,
  CANCELLED: XCircle,
};

/** The order's state in words; a table order is served, a takeaway order is collected. */
export function useStageLabel() {
  const { t } = useI18n();
  return (o: { stage: OrderStage; type: "TAKEAWAY" | "DINE_IN" }) => {
    if (o.stage === "AWAITING_PAYMENT") return t("Waiting for your payment");
    if (o.type === "DINE_IN" && o.stage === "COLLECTED") return t("Served. Enjoy your meal!");
    if (o.type === "DINE_IN" && o.stage === "READY") return t("Ready, coming to your table");
    return t(`takeaway.stage.${o.stage}`);
  };
}

export function CustomerOrderPage({ id }: { id: string }) {
  return (
    <AccountGate>
      <Order id={id} />
    </AccountGate>
  );
}

function Order({ id }: { id: string }) {
  const { t, locale } = useI18n();
  const params = useSearchParams();
  const stageLabel = useStageLabel();
  const { data: o, isPending, error, refetch } = useCustomerOrder(id);

  if (isPending) return <div className="h-72 animate-pulse rounded-md bg-muted" aria-busy="true" />;
  if (!o)
    return (
      <div className="flex flex-col items-start gap-4 py-10">
        <p role="alert" className="text-lg">{error instanceof ApiError && error.status < 500 ? t("We could not find this order in your account.") : t("takeaway.unreachable")}</p>
        {error instanceof ApiError && error.status < 500 ? <MoreLink href="/account">{t("Your orders")}</MoreLink> : <button type="button" className={CTA_WINE} onClick={() => void refetch()}>{t("takeaway.retry")}</button>}
      </div>
    );

  const money = (n: number) => formatCurrency(n, o.currency, LOCALE_TAGS[locale]);
  const bad = o.stage === "DECLINED" || o.stage === "CANCELLED";
  const Icon = STAGE_ICON[o.stage];
  const tel = telHref(o.restaurantPhone);
  return (
    <div className="grid items-start gap-10 lg:grid-cols-[1fr_22rem]">
      <div className="flex min-w-0 flex-col gap-8">
        <header>
          <p className="text-muted-foreground">
            {t("Order {number}", { number: o.orderNumber })} · {o.type === "TAKEAWAY" ? t("Takeaway") : (o.table ?? t("Dine-in"))} · {new Date(o.placedAt).toLocaleString(LOCALE_TAGS[locale], { dateStyle: "medium", timeStyle: "short" })}
          </p>
          <h1 role="status" aria-live="polite" data-testid="order-stage" className={cn("mt-2 flex items-center gap-3 font-display text-3xl leading-tight sm:text-4xl", bad ? "text-destructive" : "text-primary")}>
            <Icon className="h-8 w-8 shrink-0" strokeWidth={1.75} aria-hidden /> {stageLabel(o)}
          </h1>
          {!bad && <Steps o={o} />}
        </header>
        <Payment o={o} money={money} came={{ back: params.has("gp"), changed: params.has("changed"), retry: params.has("retry") }} />
        <div className="flex flex-wrap gap-3 empty:hidden print:hidden">
          {o.paid && <button type="button" className={CTA_LINE} onClick={() => window.print()}><Printer className="h-4 w-4" aria-hidden /> {t("takeaway.printReceipt")}</button>}
          {tel && <a href={tel} className={CTA_LINE}><Phone className="h-4 w-4" aria-hidden /> {t("takeaway.call")}</a>}
          {o.canCancel && <Cancel id={o.id} />}
        </div>
      </div>

      <section aria-labelledby="order-items" className="rounded-md border border-border bg-card p-5">
        <h2 id="order-items" className="font-display text-2xl text-primary">{t("takeaway.yourOrder")}</h2>
        <ul className="mt-3 flex flex-col gap-2">
          {o.items.map((i, n) => (
            <li key={n} className="flex justify-between gap-3"><span className="min-w-0">{i.quantity} × {i.name}</span><span className="shrink-0 tabular-nums">{money(i.lineTotal)}</span></li>
          ))}
        </ul>
        <dl className="mt-4 flex flex-col gap-1 border-t border-border pt-3">
          {(
            [
              ["order.bill.discount", -o.discount],
              ["order.serviceCharge", o.serviceCharge],
              [o.taxIncluded ? "order.bill.taxIncluded" : "order.bill.tax", o.tax],
            ] as const
          )
            .filter(([, v]) => v !== 0)
            .map(([k, v]) => <div key={k} className="flex justify-between text-muted-foreground"><dt>{t(k)}</dt><dd className="tabular-nums">{money(v)}</dd></div>)}
          <div className="flex justify-between text-lg font-semibold"><dt>{t("order.bill.total")}</dt><dd className="tabular-nums" data-testid="order-total">{money(o.total)}</dd></div>
        </dl>
        {(o.name || o.phone || o.notes) && (
          <div className="mt-4 border-t border-border pt-3 text-muted-foreground">
            {[o.name, o.phone, o.notes].filter(Boolean).map((v) => <p key={v} className="[overflow-wrap:anywhere]">{v}</p>)}
          </div>
        )}
      </section>
    </div>
  );
}

function Steps({ o }: { o: CustomerOrder }) {
  const { t } = useI18n();
  const stages: { id: OrderStage; label: string }[] = [
    { id: "AWAITING_PAYMENT", label: t("Payment") },
    { id: "RECEIVED", label: t("Received") },
    { id: "PREPARING", label: t("In the kitchen") },
    { id: "READY", label: t("Ready") },
    { id: "COLLECTED", label: o.type === "TAKEAWAY" ? t("Collected") : t("Served") },
  ];
  const at = o.stage === "AWAITING_CONFIRMATION" ? 0 : stages.findIndex((s) => s.id === o.stage);
  return (
    <ol className="mt-6 grid grid-cols-5 gap-1.5" aria-label={t("Progress of your order")}>
      {stages.map((s, i) => (
        <li key={s.id} aria-current={i === at ? "step" : undefined} className="min-w-0">
          <span className={cn("block h-1.5 rounded-full", i <= at ? "bg-saffron" : "bg-muted")} aria-hidden />
          <span className={cn("mt-1.5 block text-xs leading-tight sm:text-sm", i === at ? "font-semibold" : "text-muted-foreground")}>{s.label}</span>
        </li>
      ))}
    </ol>
  );
}

/** What the server knows about the money. Coming back from the payment page proves nothing by itself. */
function Payment({ o, money, came }: { o: CustomerOrder; money: (n: number) => string; came: { back: boolean; changed: boolean; retry: boolean } }) {
  const { t } = useI18n();
  const p = o.payment;
  const pay = useMutation({
    mutationFn: async (method: OnlinePaymentMethod) => {
      const { checkoutUrl } = await openCustomerPayment(o.id, method);
      if (!checkoutUrl) throw new Error("no payment page");
      window.location.assign(checkoutUrl);
    },
  });
  const box = "rounded-md border p-5";

  if (p.state === "PAID")
    return (
      <section className={`${box} border-success/40 bg-success/5`} data-testid="payment-state">
        <p className="flex items-center gap-2 text-lg font-semibold"><CheckCircle2 className="h-6 w-6 text-success" aria-hidden /> {t("Payment received: {amount}", { amount: money(o.total) })}</p>
        {p.methods.length > 0 && <p className="mt-1 text-muted-foreground">{p.methods.map((m) => (m === "UPI" ? "UPI" : m === "CARD" ? t("Card") : m === "CASH" ? t("Cash") : t("Online"))).join(", ")}</p>}
        {p.test && <p className="mt-1" role="note">{t("Test mode: no real money moves.")}</p>}
        {p.refunded > 0 && <p className="mt-1">{t("Refunded: {amount}", { amount: money(p.refunded) })}</p>}
      </section>
    );
  if (p.state === "REVIEW")
    return (
      <section role="alert" className={`${box} border-warning/50 bg-warning/5`} data-testid="payment-state">
        <p className="text-lg font-semibold">{t("Your payment needs a quick check")}</p>
        <p className="mt-1">{t("Money may have reached us, but it does not match this order. Please call the restaurant and do not pay again.")}</p>
      </section>
    );
  if (FINAL_STAGES.has(o.stage) && o.stage !== "COLLECTED")
    return (
      <p className="text-muted-foreground" data-testid="payment-state">
        {p.refunded > 0 ? t("Refunded: {amount}", { amount: money(p.refunded) }) : p.methods.length > 0 ? t("Please call the restaurant about your payment.") : t("Nothing was charged for this order.")}
      </p>
    );
  if (o.stage === "AWAITING_CONFIRMATION")
    return <p className="text-lg" data-testid="payment-state">{t("The restaurant is checking your order. You can pay as soon as it is confirmed; this page updates by itself.")}</p>;
  if (o.type === "DINE_IN" && p.options.length === 0)
    return <p className="text-lg" data-testid="payment-state">{t("Not paid yet. Scan the QR code on your table to pay, or ask our staff.")}</p>;

  const checking = p.lastAttempt === "CREATED" && came.back;
  const failed = p.lastAttempt === "FAILED" || p.lastAttempt === "EXPIRED";
  return (
    <section className={`${box} border-border bg-card`} data-testid="payment-state">
      {checking ? (
        <p className="text-lg font-semibold">{t("We are waiting for the payment provider to confirm your payment.")}</p>
      ) : failed ? (
        <p role="alert" className="text-lg font-semibold text-destructive">{t("The payment did not go through. You have not been charged.")}</p>
      ) : came.retry ? (
        <p role="alert" className="text-lg font-semibold">{t("Your order is saved, but the payment page did not open. Please try again.")}</p>
      ) : came.changed ? (
        <p role="alert" className="text-lg font-semibold">{t("A price changed while you were choosing. Please check the new total: {amount}.", { amount: money(o.total) })}</p>
      ) : (
        <p className="text-lg font-semibold">{t("Pay {amount} to send your order to the kitchen", { amount: money(o.total) })}</p>
      )}
      {p.test && p.lastAttempt === "SUCCEEDED" && <p className="mt-1" role="status">{t("The test payment worked. Test mode moves no money, so this order stays unpaid.")}</p>}
      {checking && <p className="mt-1 text-muted-foreground">{t("This page updates by itself. If you closed the payment page without paying, you can start again below.")}</p>}
      {p.options.length > 0 ? (
        <div className="mt-4 flex flex-wrap gap-3">
          {p.options.map((m) => (
            <button key={m} type="button" className={checking ? CTA_LINE : CTA_WINE} disabled={pay.isPending} onClick={() => pay.mutate(m)}>
              {m === "UPI" ? <QrCode className="h-5 w-5" aria-hidden /> : <CreditCard className="h-5 w-5" aria-hidden />}
              {m === "UPI" ? t("Pay by UPI") : t("Pay by card")}
            </button>
          ))}
        </div>
      ) : (
        <p className="mt-2 text-muted-foreground">{t("Online payment is not available right now. Please call the restaurant.")}</p>
      )}
      {o.type === "TAKEAWAY" && <p className="mt-3 text-sm text-muted-foreground">{t("Unpaid orders are cancelled automatically after 30 minutes.")}</p>}
      {pay.isError && <div className="mt-3"><FormError error={pay.error} /></div>}
    </section>
  );
}

function Cancel({ id }: { id: string }) {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  const cancel = useCancelCustomerOrder(id);
  if (!asking) return <button type="button" className={`${CTA_LINE} text-destructive`} onClick={() => { cancel.reset(); setAsking(true); }}>{t("takeaway.cancel")}</button>;
  return (
    <div role="group" aria-label={t("takeaway.cancel")} className="flex w-full flex-col gap-3 rounded-md border border-border bg-card p-4">
      <p>{t("takeaway.cancelConfirm")}</p>
      {cancel.isError && <FormError error={cancel.error} />}
      <div className="flex flex-wrap gap-3">
        <button type="button" className={`${CTA_LINE} text-destructive`} disabled={cancel.isPending} onClick={() => cancel.mutate()}>{cancel.isPending ? t("guest.cancelling") : t("guest.yesCancel")}</button>
        <button type="button" className={CTA_LINE} disabled={cancel.isPending} onClick={() => setAsking(false)}>{t("takeaway.cancelKeep")}</button>
      </div>
    </div>
  );
}
