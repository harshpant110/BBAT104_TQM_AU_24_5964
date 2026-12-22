"use client";

import { ShoppingBag, UtensilsCrossed } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState, useSyncExternalStore } from "react";
import { useCustomer } from "@/hooks/use-customer";
import { useTakeawayMenu } from "@/hooks/use-takeaway-menu";
import { useI18n } from "@/lib/i18n/context";
import { telHref } from "@/lib/restaurant-website";
import { cn } from "@/lib/utils";
import { CTA_LINE, CTA_WINE, MoreLink, PageTitle } from "./parts";
import { useSite } from "./site-layout";
import { canScanHere, TableScanner } from "./table-scanner";

type Way = "dine-in" | "takeaway";

export function OrderOnlinePage() {
  const { t } = useI18n();
  return (
    <>
      <PageTitle title={t("Order online")}><p>{t("Choose how you would like to eat.")}</p></PageTitle>
      <div className="mx-auto max-w-6xl px-5 pb-24 sm:px-8">
        <Suspense><Choice /></Suspense>
      </div>
    </>
  );
}

function Choice() {
  const { t } = useI18n();
  const router = useRouter();
  const asked = useSearchParams().get("type");
  const way: Way | null = asked === "dine-in" || asked === "takeaway" ? asked : null;
  const customer = useCustomer();
  const options = [
    { id: "dine-in" as const, title: t("Dine-in"), text: t("Order from your table and pay from your phone."), icon: UtensilsCrossed },
    { id: "takeaway" as const, title: t("Takeaway"), text: t("Order ahead, pay online and collect it from us."), icon: ShoppingBag },
  ];
  return (
    <>
      <div role="radiogroup" aria-label={t("How would you like to eat?")} className="grid gap-4 sm:grid-cols-2">
        {options.map((o) => (
          <label
            key={o.id}
            className={cn(
              "flex cursor-pointer items-center gap-5 rounded-md border-2 p-6 transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring",
              way === o.id ? "border-primary bg-card" : "border-border hover:border-input hover:bg-card",
            )}
          >
            <input type="radio" name="way" className="sr-only" checked={way === o.id} onChange={() => router.replace(`/order-online?type=${o.id}`, { scroll: false })} />
            <o.icon className="h-9 w-9 shrink-0 text-primary" strokeWidth={1.5} aria-hidden />
            <span>
              <span className="block font-display text-2xl text-primary">{o.title}</span>
              <span className="mt-1 block text-muted-foreground">{o.text}</span>
            </span>
          </label>
        ))}
      </div>
      {way && (
        <section aria-live="polite" className="mt-10 max-w-2xl" data-testid={`order-${way}`}>
          {customer.isPending ? (
            <div className="h-24 animate-pulse rounded-md bg-muted" aria-busy="true" />
          ) : !customer.data ? (
            <SignInFirst way={way} />
          ) : way === "dine-in" ? (
            <DineIn />
          ) : (
            <Takeaway />
          )}
        </section>
      )}
    </>
  );
}

function SignInFirst({ way }: { way: Way }) {
  const { t } = useI18n();
  const next = encodeURIComponent(way === "takeaway" ? "/takeaway" : "/order-online?type=dine-in");
  return (
    <>
      <h2 className="font-display text-2xl text-primary">{t("Sign in to order")}</h2>
      <p className="mt-2 text-muted-foreground">{t("With an account you can follow your order, pay safely and find your earlier orders again.")}</p>
      <div className="mt-5 flex flex-wrap gap-3">
        <Link href={`/account/login?next=${next}`} className={CTA_WINE}>{t("Sign in")}</Link>
        <Link href={`/account/register?next=${next}`} className={CTA_LINE}>{t("Create an account")}</Link>
      </div>
      {way === "takeaway" && <PayAtPickup />}
    </>
  );
}

/** Only while no payment gateway is connected: the restaurant's existing pay-at-pickup ordering, which needs no account. */
function PayAtPickup() {
  const { t } = useI18n();
  const { data: menu } = useTakeawayMenu();
  if (!menu?.open || menu.payment.methods.length > 0) return null;
  return (
    <div className="mt-6">
      <p className="text-muted-foreground">{t("Online payment is not set up yet. You can order now and pay when you collect.")}</p>
      <MoreLink href="/takeaway">{t("Order and pay at pickup")}</MoreLink>
    </div>
  );
}

function DineIn() {
  const { t } = useI18n();
  const r = useSite();
  const [scanning, setScanning] = useState(false);
  const canScan = useSyncExternalStore(() => () => undefined, canScanHere, () => false);
  return (
    <>
      <h2 className="font-display text-2xl text-primary">{t("Scan the code on your table")}</h2>
      <p className="mt-2 text-muted-foreground">
        {t("Every table has its own QR code. It tells us where you are sitting, so your food comes to the right place. The menu of your table opens next.")}
      </p>
      {canScan ? (
        <button type="button" className={`${CTA_WINE} mt-5`} onClick={() => setScanning(true)}>{t("Scan table code")}</button>
      ) : (
        <p className="mt-4 font-medium">{t("Open your phone's camera, point it at the code and tap the link that appears.")}</p>
      )}
      <p className="mt-5 text-muted-foreground">{t("No table yet, or no code on it? Please ask our staff.")}</p>
      {r.onlineBooking && <MoreLink href="/book">{t("site.bookTable")}</MoreLink>}
      <TableScanner open={scanning} onClose={() => setScanning(false)} />
    </>
  );
}

function Takeaway() {
  const { t } = useI18n();
  const r = useSite();
  const { data: menu, isPending, isError, refetch } = useTakeawayMenu();
  if (isPending) return <div className="h-24 animate-pulse rounded-md bg-muted" aria-busy="true" />;
  if (isError)
    return (
      <>
        <p role="alert">{t("takeaway.unreachable")}</p>
        <button type="button" className={`${CTA_WINE} mt-4`} onClick={() => void refetch()}>{t("takeaway.retry")}</button>
      </>
    );
  if (!menu.open)
    return (
      <>
        <p role="status">{t(menu.reason === "PAUSED" ? "takeaway.closed.PAUSED" : "takeaway.closed.DISABLED")}</p>
        {r.phone && <a href={telHref(r.phone) ?? undefined} className={`${CTA_LINE} mt-4`}>{t("site.call", { phone: r.phone })}</a>}
      </>
    );
  if (menu.payment.methods.length === 0) return <PayAtPickup />;
  return (
    <>
      <h2 className="font-display text-2xl text-primary">{t("Takeaway")}</h2>
      <p className="mt-2 text-muted-foreground">
        {t("Choose your dishes, check your order and pay by UPI or card. The kitchen starts once the payment has arrived.")}
      </p>
      <Link href="/takeaway" className={`${CTA_WINE} mt-5`}>{t("Choose your dishes")}</Link>
    </>
  );
}
