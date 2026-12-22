"use client";

import type { OnlinePaymentMethod } from "@nodedr-restaurant/types";
import { ArrowLeft, CreditCard, Leaf, Phone, QrCode, ShoppingBag } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BasketLines } from "@/components/kiosk/basket-lines";
import { Banner, KButton } from "@/components/kiosk/kiosk-ui";
import { MenuScreen } from "@/components/kiosk/menu-screen";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { openCustomerPayment, placeCustomerTakeaway, useCustomer } from "@/hooks/use-customer";
import { useMenuPauseLabels } from "@/hooks/use-menu-pauses";
import { useTakeawayMenu, type TakeawayMenu } from "@/hooks/use-takeaway-menu";
import { api, ApiError } from "@/lib/api";
import { formatCurrency } from "@/lib/format";
import { useI18n } from "@/lib/i18n/context";
import { LOCALE_TAGS } from "@/lib/i18n/locales";
import { addToBasket, basketCount, basketTotal, changeQuantity, round2, toOrderItems, type BasketLine } from "@/lib/kiosk-basket";
import { uuid } from "@/lib/uuid";

// RestroFlow phase 6: guest takeaway on the restaurant website. Reuses the
// kiosk's menu, option picker and basket; the server prices everything.
// Once the restaurant can take UPI or cards online, an order belongs to a
// signed-in customer and is paid here; until then it is paid at pickup.
const BASKET_KEY = "takeaway-basket";
interface Placed {
  orderNumber: string;
  statusToken: string;
}

export function TakeawayApp() {
  const { t, locale } = useI18n();
  const router = useRouter();
  // Kept for this tab, so signing in again or reloading does not empty the basket. (The first paint is a skeleton,
  // so reading it here cannot disagree with the server's HTML.)
  const [basket, setBasket] = useState<BasketLine[]>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(BASKET_KEY) ?? "[]") as BasketLine[];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(BASKET_KEY, JSON.stringify(basket));
    } catch {
      // storage blocked: the basket lives in memory only
    }
  }, [basket]);
  const [step, setStep] = useState<"menu" | "details">("menu");
  const [vegOnly, setVegOnly] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [prefilledFor, setPrefilledFor] = useState<string | null>(null);
  const [error, setError] = useState<{ kind: "network" | "message"; text: string } | null>(null);
  const [sending, setSending] = useState(false);
  // Kept across retries so a lost response can never create a second order.
  const requestId = useRef<string | null>(null);

  const menuQuery = useTakeawayMenu();
  const menu = menuQuery.data;
  const customerQuery = useCustomer();
  const customer = customerQuery.data;
  const methods = menu?.payment.methods ?? [];
  const paysOnline = methods.length > 0;
  useEffect(() => {
    // Some browsers show the page exactly as it was left; the address already says "order", so load that.
    const restored = (e: PageTransitionEvent) => { if (e.persisted) window.location.reload(); };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);
  const mustSignIn = !!menu?.open && paysOnline && customer === null;
  useEffect(() => {
    if (mustSignIn) router.replace("/account/login?next=%2Ftakeaway");
  }, [mustSignIn, router]);
  // The account's own details, until the customer types something else for this order.
  if (customer && prefilledFor !== customer.memberSince) {
    setPrefilledFor(customer.memberSince);
    if (!name) setName(customer.name);
    if (!phone && customer.phone) setPhone(customer.phone);
  }
  const shownMenu = useMemo<TakeawayMenu | undefined>(
    () =>
      menu && vegOnly
        ? {
            ...menu,
            categories: menu.categories
              .map((c) => ({ ...c, items: c.items.filter((i) => i.isVeg) }))
              .filter((c) => c.items.length > 0),
          }
        : menu,
    [menu, vegOnly],
  );
  const menuItems = useMemo(() => menu?.categories.flatMap((c) => c.items), [menu]);
  const pauseLabels = useMenuPauseLabels(menuItems, menu?.timezone);
  const fmt = useCallback((n: number | string) => formatCurrency(n, menu?.currency, LOCALE_TAGS[locale]), [menu?.currency, locale]);

  const subtotal = basketTotal(basket);
  const serviceCharge =
    subtotal > 0 && menu
      ? round2((subtotal * Number(menu.serviceChargePercent ?? 0)) / 100) + round2(Number(menu.serviceChargeFlat ?? 0))
      : 0;
  const belowMinimum = !!menu && menu.minOrderAmount > 0 && subtotal < menu.minOrderAmount;
  const blockedByPause = basket.some((l) => pauseLabels.has(l.menuItemId));
  const phoneOk = /^\+?[0-9][0-9 -]{5,19}$/.test(phone.trim());
  const canSend = basket.length > 0 && name.trim().length > 0 && phoneOk && !belowMinimum && !blockedByPause && !sending;

  const change = (key: string, delta: number) => {
    requestId.current = null;
    setBasket((b) => changeQuantity(b, key, delta));
  };

  const estimate = round2(subtotal + serviceCharge);
  const submit = async (method?: OnlinePaymentMethod) => {
    if (!canSend) return;
    setSending(true);
    setError(null);
    requestId.current ??= uuid();
    const order = {
      requestId: requestId.current,
      customerName: name.trim(),
      customerPhone: phone.trim(),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      items: toOrderItems(basket),
    };
    try {
      if (method) {
        const placed = await placeCustomerTakeaway(order);
        sessionStorage.removeItem(BASKET_KEY);
        const page = `/account/orders/${placed.id}`;
        // The server's bill decides. If a price changed meanwhile, the customer sees the new total before paying.
        if (Math.abs(placed.total - estimate) > 0.009) return router.push(`${page}?changed=1`);
        if (!placed.payment.options.includes(method)) return router.push(page);
        // The order exists now, so any trouble opening the payment page continues on the order's own page.
        const pay = await openCustomerPayment(placed.id, method).catch(() => null);
        if (!pay?.checkoutUrl) return router.push(`${page}?retry=1`);
        // Back from the payment page leads to the order, not to a basket that was already sent.
        window.history.replaceState(null, "", page);
        window.location.assign(pay.checkoutUrl);
        return;
      }
      const placed = await api.post<Placed>("/public/takeaway/order", order);
      sessionStorage.removeItem(BASKET_KEY);
      router.push(`/takeaway/status/${encodeURIComponent(placed.statusToken)}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) void customerQuery.refetch();
      if (e instanceof ApiError && e.status < 500) {
        requestId.current = null;
        setError({ kind: "message", text: e.message });
        void menuQuery.refetch();
      } else setError({ kind: "network", text: "" });
      setSending(false);
    }
  };

  const header = (
    <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-card px-4 py-3">
      <Link href="/" className="flex min-w-0 items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden />
        <span className="truncate">{menu?.restaurantName ?? t("takeaway.title")}</span>
      </Link>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-pressed={vegOnly}
          onClick={() => setVegOnly((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium ${vegOnly ? "border-success bg-success/15 text-foreground" : "border-border text-muted-foreground"}`}
        >
          <Leaf className="h-4 w-4 text-success" aria-hidden />
          {t("takeaway.vegOnly")}
        </button>
        <LanguageSwitcher />
      </div>
    </header>
  );

  if (menuQuery.isPending || (paysOnline && !customer && !customerQuery.isError))
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-3 p-6" aria-busy="true">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );

  if (!menu || !menu.open)
    return (
      <main className="mx-auto flex min-h-dvh max-w-lg flex-col items-center justify-center gap-4 p-6 text-center">
        <ShoppingBag className="h-10 w-10 text-muted-foreground" aria-hidden />
        <h1 className="text-xl font-semibold">{t("takeaway.title")}</h1>
        <p className="text-muted-foreground" role="status">
          {menuQuery.isError ? t("takeaway.unreachable") : t(menu?.reason === "PAUSED" ? "takeaway.closed.PAUSED" : "takeaway.closed.DISABLED")}
        </p>
        {menuQuery.isError && (
          <KButton variant="secondary" onClick={() => void menuQuery.refetch()}>
            {t("takeaway.retry")}
          </KButton>
        )}
        <Link href="/" className="text-sm underline">
          {t("takeaway.backToSite")}
        </Link>
      </main>
    );

  if (step === "menu")
    return (
      <div className="flex h-dvh flex-col">
        <MenuScreen
          menu={shownMenu!}
          pauseLabels={pauseLabels}
          basket={basket}
          unavailableNames={[]}
          fmt={fmt}
          onAdd={(line) => {
            requestId.current = null;
            setBasket((b) => addToBasket(b, line));
          }}
          onChange={change}
          onReview={() => setStep("details")}
          header={header}
        />
      </div>
    );

  return (
    <div className="min-h-dvh bg-background">
      {header}
      <main className="mx-auto grid max-w-4xl gap-6 p-4 md:grid-cols-[1fr_22rem] md:p-6">
        <section className="rounded-2xl border border-border bg-card p-4" aria-labelledby="takeaway-basket">
          <h1 id="takeaway-basket" className="text-lg font-semibold">
            {t("takeaway.yourOrder")}
          </h1>
          {basket.length === 0 ? (
            <p className="py-8 text-center text-muted-foreground">{t("kiosk.basket.empty")}</p>
          ) : (
            <BasketLines lines={basket} pauseLabels={pauseLabels} fmt={fmt} locked={sending} onChange={change} />
          )}
          <button type="button" onClick={() => setStep("menu")} className="mt-2 inline-flex items-center gap-1 text-sm font-medium underline-offset-4 hover:underline">
            <ArrowLeft className="h-4 w-4" aria-hidden /> {t("takeaway.addMore")}
          </button>
        </section>

        <form
          className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!paysOnline) void submit();
          }}
          aria-labelledby="takeaway-details"
        >
          <h2 id="takeaway-details" className="text-lg font-semibold">
            {t("takeaway.details")}
          </h2>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tw-name">{t("takeaway.name")}</Label>
            <Input id="tw-name" autoComplete="name" maxLength={60} required value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tw-phone">{t("takeaway.phone")}</Label>
            <Input
              id="tw-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              maxLength={20}
              required
              aria-invalid={phone.length > 0 && !phoneOk}
              aria-describedby="tw-phone-hint"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
            <p id="tw-phone-hint" className="text-xs text-muted-foreground">
              {phone.length > 0 && !phoneOk ? t("takeaway.phoneInvalid") : t("takeaway.phoneHint")}
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tw-notes">{t("takeaway.notes")}</Label>
            <Input id="tw-notes" maxLength={200} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>

          <dl className="flex flex-col gap-1 border-t border-border pt-3 text-sm">
            <div className="flex justify-between text-muted-foreground">
              <dt>{t("order.bill.subtotal")}</dt>
              <dd className="tabular-nums">{fmt(subtotal)}</dd>
            </div>
            {serviceCharge > 0 && (
              <div className="flex justify-between text-muted-foreground">
                <dt>{t("order.serviceCharge")}</dt>
                <dd className="tabular-nums">{fmt(serviceCharge)}</dd>
              </div>
            )}
            <div className="flex justify-between text-muted-foreground">
              <dt>{menu.taxLabel}</dt>
              <dd className="text-xs">
                {menu.collectsGst === false
                  ? t("Not charged ({amount})", { amount: fmt(0) })
                  : menu.taxMode === "INCLUSIVE"
                    ? t("kiosk.review.taxIncluded", { tax: menu.taxLabel })
                    : t("kiosk.review.taxAdded", { tax: menu.taxLabel })}
              </dd>
            </div>
            <div className="flex justify-between border-t border-border/60 pt-1 text-base font-semibold">
              <dt>{t("takeaway.estimate")}</dt>
              <dd className="tabular-nums">{fmt(estimate)}</dd>
            </div>
            <p className="text-xs text-muted-foreground">
              {basketCount(basket) === 1 ? t("kiosk.basket.item") : t("kiosk.basket.items", { count: basketCount(basket) })}
              {menu.collectsGst === false
                ? ` · ${t("No GST charged on this order")}`
                : ""}
            </p>
            {!paysOnline && <p className="text-sm font-medium">{t("takeaway.payAtPickup")}</p>}
          </dl>

          {belowMinimum && <Banner tone="warning" title={t("takeaway.minOrder", { amount: fmt(menu.minOrderAmount) })} />}
          {blockedByPause && <Banner tone="warning" title={t("menu.removePaused")} />}
          {error && (
            <Banner tone="error" title={error.kind === "network" ? t("takeaway.unreachable") : t(error.text)} />
          )}

          {paysOnline ? (
            <fieldset className="flex flex-col gap-2" disabled={sending}>
              <legend className="mb-2 text-sm font-medium">{t("Pay now to send the order to the kitchen")}</legend>
              <div className="grid gap-2">
                {methods.map((m) => (
                  <KButton key={m} className="w-full" disabled={!canSend} onClick={() => void submit(m)}>
                    {m === "UPI" ? <QrCode className="h-5 w-5" aria-hidden /> : <CreditCard className="h-5 w-5" aria-hidden />}
                    {m === "UPI" ? t("Pay by UPI") : t("Pay by card")}
                  </KButton>
                ))}
              </div>
              <p role="status" className="text-xs text-muted-foreground">
                {sending
                  ? t("Opening the secure payment page…")
                  : menu.payment.test
                    ? t("Test mode: no real money moves, and a test payment does not pay for the order.")
                    : t("You pay on the payment provider's secure page. We never see your card details.")}
              </p>
            </fieldset>
          ) : (
            <>
              <KButton type="submit" className="w-full" loading={sending} disabled={!canSend}>
                {sending ? t("takeaway.placing") : error?.kind === "network" ? t("takeaway.retry") : t("takeaway.place")}
              </KButton>
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Phone className="h-3.5 w-3.5" aria-hidden /> {t("takeaway.noAccount")}
              </p>
            </>
          )}
        </form>
      </main>
    </div>
  );
}
