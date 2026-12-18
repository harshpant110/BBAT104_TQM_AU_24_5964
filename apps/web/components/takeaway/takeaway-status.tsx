"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { CheckCircle2, ChefHat, Clock, Phone, Printer, ShoppingBag, XCircle } from "lucide-react";
import Link from "next/link";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api";
import { formatCurrency } from "@/lib/format";
import { useI18n } from "@/lib/i18n/context";
import { LOCALE_TAGS } from "@/lib/i18n/locales";
import { telHref } from "@/lib/restaurant-website";

type Stage = "AWAITING_CONFIRMATION" | "DECLINED" | "CANCELLED" | "RECEIVED" | "PREPARING" | "READY" | "COLLECTED";
interface TakeawayStatusView {
  orderNumber: string;
  name: string | null;
  stage: Stage;
  paid: boolean;
  /** RestroFlow: when it was paid (the receipt), and whether the guest may still cancel. */
  paidAt?: string | null;
  canCancel?: boolean;
  currency: string;
  restaurant: string;
  restaurantPhone: string | null;
  items: { name: string; quantity: number; lineTotal: number }[];
  subtotal: number;
  discount: number;
  tax: number;
  taxIncluded: boolean;
  serviceCharge: number;
  total: number;
}

const STEPS: Stage[] = ["AWAITING_CONFIRMATION", "RECEIVED", "PREPARING", "READY", "COLLECTED"];
const FINAL = new Set<Stage>(["COLLECTED", "DECLINED", "CANCELLED"]);

// RestroFlow phase 6: the guest's takeaway status, read with the signed link only.
export function TakeawayStatus({ token }: { token: string }) {
  const { t, locale } = useI18n();
  const q = useQuery({
    queryKey: ["public-takeaway-status", token],
    queryFn: () => api.get<TakeawayStatusView>(`/public/takeaway/status/${encodeURIComponent(token)}`),
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
    // Polling keeps the page live without a socket for anonymous guests.
    refetchInterval: (query) => (query.state.data && FINAL.has(query.state.data.stage) ? false : 15_000),
  });
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const cancel = useMutation({
    mutationFn: () => api.post<TakeawayStatusView>(`/public/takeaway/status/${encodeURIComponent(token)}/cancel`, {}),
    onSuccess: (view) => {
      qc.setQueryData(["public-takeaway-status", token], view);
      setConfirming(false);
    },
    onError: () => void qc.invalidateQueries({ queryKey: ["public-takeaway-status", token] }),
  });
  const o = q.data;
  const fmt = (n: number) => formatCurrency(n, o?.currency, LOCALE_TAGS[locale]);

  if (q.isPending)
    return (
      <div className="mx-auto flex max-w-lg flex-col gap-3 p-6" aria-busy="true">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  if (!o)
    return (
      <main className="mx-auto flex min-h-dvh max-w-lg flex-col items-center justify-center gap-4 p-6 text-center">
        <XCircle className="h-10 w-10 text-muted-foreground" aria-hidden />
        <p role="status">{q.error instanceof ApiError && q.error.status < 500 ? t("takeaway.linkInvalid") : t("takeaway.unreachable")}</p>
        <Link href="/" className="text-sm underline">{t("takeaway.backToSite")}</Link>
      </main>
    );

  const bad = o.stage === "DECLINED" || o.stage === "CANCELLED";
  const at = STEPS.indexOf(o.stage);
  const tel = o.restaurantPhone ? telHref(o.restaurantPhone) : null;
  return (
    <div className="min-h-dvh bg-background">
      <header className="flex items-center justify-between gap-3 border-b border-border bg-card px-4 py-3">
        <Link href="/" className="truncate text-sm font-medium">{o.restaurant}</Link>
        <LanguageSwitcher />
      </header>
      <main className="mx-auto flex max-w-lg flex-col gap-5 p-4 md:p-6">
        <section className="rounded-2xl border border-border bg-card p-5" aria-labelledby="tw-status">
          <p className="text-sm text-muted-foreground">{t("takeaway.status.title", { number: o.orderNumber })}</p>
          <h1 id="tw-status" className="mt-1 flex items-center gap-2 text-2xl font-semibold" role="status" aria-live="polite" data-testid="takeaway-stage">
            {bad ? <XCircle className="h-7 w-7 text-destructive" aria-hidden /> : o.stage === "READY" ? <ShoppingBag className="h-7 w-7 text-success" aria-hidden /> : o.stage === "PREPARING" ? <ChefHat className="h-7 w-7 text-primary" aria-hidden /> : o.stage === "COLLECTED" ? <CheckCircle2 className="h-7 w-7 text-success" aria-hidden /> : <Clock className="h-7 w-7 text-muted-foreground" aria-hidden />}
            {t(`takeaway.stage.${o.stage}`)}
          </h1>
          {!bad && (
            <ol className="mt-4 grid grid-cols-5 gap-1" aria-hidden>
              {STEPS.map((s, i) => (
                <li key={s} className={`h-1.5 rounded-full ${i <= at ? "bg-primary" : "bg-muted"}`} />
              ))}
            </ol>
          )}
          <p className="mt-3 text-sm text-muted-foreground">{o.paid ? t("takeaway.paid") : bad ? "" : t("takeaway.payAtPickup")}</p>
          {o.paid && o.paidAt && (
            <p className="mt-1 text-xs text-muted-foreground">
              {t("takeaway.paidAt", { when: new Date(o.paidAt).toLocaleString(LOCALE_TAGS[locale], { dateStyle: "medium", timeStyle: "short" }) })}
            </p>
          )}
          {!FINAL.has(o.stage) && <p className="mt-1 text-xs text-muted-foreground">{t("takeaway.keepLink")}</p>}
        </section>

        <section className="rounded-2xl border border-border bg-card p-5" aria-labelledby="tw-items">
          <h2 id="tw-items" className="font-semibold">{t("takeaway.yourOrder")}</h2>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {o.items.map((i, n) => (
              <li key={n} className="flex justify-between gap-3">
                <span>{i.quantity} × {i.name}</span>
                <span className="tabular-nums">{fmt(i.lineTotal)}</span>
              </li>
            ))}
          </ul>
          <dl className="mt-3 flex flex-col gap-1 border-t border-border pt-3 text-sm">
            {(
              [
                ["order.bill.discount", -o.discount],
                ["order.serviceCharge", o.serviceCharge],
                [o.taxIncluded ? "order.bill.taxIncluded" : "order.bill.tax", o.tax],
              ] as const
            )
              .filter(([, v]) => v !== 0)
              .map(([k, v]) => (
                <div key={k} className="flex justify-between text-muted-foreground"><dt>{t(k)}</dt><dd className="tabular-nums">{fmt(v)}</dd></div>
              ))}
            <div className="flex justify-between font-semibold"><dt>{t("order.bill.total")}</dt><dd className="tabular-nums">{fmt(o.total)}</dd></div>
          </dl>
        </section>

        {o.paid && (
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center justify-center gap-2 rounded-full border border-border px-5 py-2.5 text-sm font-medium hover:bg-muted print:hidden"
          >
            <Printer className="h-4 w-4" aria-hidden /> {t("takeaway.printReceipt")}
          </button>
        )}

        {o.canCancel && !confirming && (
          <button
            type="button"
            onClick={() => { cancel.reset(); setConfirming(true); }}
            className="inline-flex items-center justify-center rounded-full border border-destructive/40 px-5 py-2.5 text-sm font-medium text-destructive hover:bg-destructive/5 print:hidden"
          >
            {t("takeaway.cancel")}
          </button>
        )}
        {(confirming || cancel.isError) && (
          <section className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 print:hidden" aria-live="polite">
            {cancel.isError ? (
              <p role="alert" className="text-sm text-destructive">{t("takeaway.cancelFailed")}</p>
            ) : (
              <>
                <p className="text-sm">{t("takeaway.cancelConfirm")}</p>
                <div className="flex gap-2">
                  <button type="button" disabled={cancel.isPending} onClick={() => cancel.mutate()} className="rounded-full bg-destructive px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
                    {cancel.isPending ? t("guest.cancelling") : t("guest.yesCancel")}
                  </button>
                  <button type="button" disabled={cancel.isPending} onClick={() => setConfirming(false)} className="rounded-full border border-border px-4 py-2 text-sm font-medium">
                    {t("takeaway.cancelKeep")}
                  </button>
                </div>
              </>
            )}
          </section>
        )}

        {tel && (
          <a href={tel} className="inline-flex items-center justify-center gap-2 rounded-full border border-border px-5 py-2.5 text-sm font-medium hover:bg-muted">
            <Phone className="h-4 w-4" aria-hidden /> {t("takeaway.call")}
          </a>
        )}
      </main>
    </div>
  );
}
