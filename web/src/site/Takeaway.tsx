import { useMutation } from "@tanstack/react-query";
import { ArrowLeft, CircleX, Leaf, Phone, Printer, ShoppingBag } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import type { ApiError } from "../api";
import { Field, rupees, Skeleton, when } from "../ui";
import { t } from "../words";
import { type Account, asSent, type GuestMenu, type GuestOrder, OVER, post, queries, type Site, useBasket, useGet, useQuote } from "./data";
import { Cancel, LOST, type Method, PaySign, payText, StageSign, stageText, stepOf, Trouble } from "./Order";
import { whyNoTakeaway } from "./OrderOnline";
import { phoneLink } from "./parts";
import { BasketRows, Big, Nothing, Notice, Ordering, useShelf } from "./Shop";
import { Bar } from "./SiteApp";
import { Bill, listed } from "./Sums";

const isPhone = (text: string) => /^\+?\d[\d -]{5,19}$/.test(text.trim());
const Home = () => (
  <Link to="/" className="text-sm underline">
    {t("Back to the restaurant website")}
  </Link>
);

export function TakeawayPage({ site }: { site: Site }) {
  document.title = t("Takeaway order");
  const { basket, count, add, setQuantity, save, clear } = useBasket("takeaway");
  const menu = useGet<GuestMenu>("/menu", 20);
  const account = useGet<Account>(site.signed_in ? "/account" : null).data;
  const shelf = useShelf(menu.data, basket, save);
  const quote = useQuote(basket);
  const go = useNavigate();
  const [step, setStep] = useState<"menu" | "details">("menu");
  const [veg, setVeg] = useState(false);
  const [typed, setTyped] = useState<{ name?: string; phone?: string; note?: string }>({});
  const name = typed.name ?? account?.name ?? "",
    phone = typed.phone ?? account?.phone ?? "";
  const order = useMutation<GuestOrder, ApiError, Method | void>({
    mutationFn: () =>
      post<GuestOrder>("/takeaway", {
        key: basket.key,
        items: asSent(basket.items),
        total: quote.data!.total,
        name: name.trim(),
        phone: phone.trim(),
        note: (typed.note ?? "").trim(),
      }),
    onError: (error) => {
      // When the connection broke it may have arrived. Then nothing changes until the same order is sent again.
      save({ ...basket, unsure: ["offline", "server"].includes(error.code) });
      void queries.invalidateQueries({ queryKey: ["get"] });
    },
    onSuccess: async (made, method) => {
      clear();
      const page = made.in_account ? `/account/orders/${made.id}` : `/takeaway/status/${made.id}`;
      if (!method || !made.can.pay) return go(page, { replace: true });
      const pay = await post<{ url: string }>(`/orders/${made.id}/pay`, { method }).catch(() => null);
      if (!pay) return go(`${page}?retry=1`, { replace: true });
      history.replaceState(null, "", page); // the way back from the payment page leads to the order, not to an empty basket
      location.assign(pay.url);
    },
  });
  if (site.takeaway !== "open" && !basket.unsure)
    return (
      <Nothing icon={ShoppingBag} title={t("Takeaway order")}>
        <p role="status" className="text-muted-foreground">
          {whyNoTakeaway(site)}
        </p>
        <Home />
      </Nothing>
    );
  if (site.pay_online && !site.signed_in) return <Navigate to="/account/login?next=%2Ftakeaway" replace />;
  if (!menu.data) {
    return menu.error ? (
      <Nothing icon={ShoppingBag} title={t("Takeaway order")}>
        <p role="alert" className="text-muted-foreground">
          {menu.error.message}
        </p>
        <Big look="plain" onClick={() => void menu.refetch()}>
          {t("Try again")}
        </Big>
        <Home />
      </Nothing>
    ) : (
      <Waiting />
    );
  }

  const header = (
    <Bar back={site.name!} icon={<ArrowLeft className="size-4 shrink-0" aria-hidden />}>
      {step === "menu" && <h1 className="sr-only">{t("Order online")}</h1>}
      <button
        type="button"
        aria-pressed={veg}
        title={t("Veg only")}
        onClick={() => setVeg(!veg)}
        className={`me-1 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium whitespace-nowrap ${veg ? "border-success bg-success/15" : "border-border text-muted-foreground"}`}
      >
        <Leaf className="size-4 text-success" aria-hidden /> <span className="max-[26rem]:sr-only">{t("Veg only")}</span>
      </button>
    </Bar>
  );
  if (step === "menu") {
    return (
      <div className="h-dvh">
        <Ordering
          {...{ site, shelf, count, header }}
          menu={menu.data}
          fits={veg ? (dish) => dish.food_type === "veg" : undefined}
          onAdd={add}
          onChange={setQuantity}
          onReview={() => setStep("details")}
        />
      </div>
    );
  }

  const missing = quote.data ? site.smallest_takeaway - quote.data.dishes : 0;
  const ready = Boolean(quote.data) && name.trim() !== "" && isPhone(phone) && missing <= 0 && !shelf.blocked && !order.isPending;
  const field = (what: keyof typeof typed) => ({
    name: what,
    error: order.error,
    onChange: (event: { target: { value: string } }) => setTyped({ ...typed, [what]: event.target.value }),
  });
  const card = "rounded-2xl border border-border bg-card p-4";
  return (
    <>
      {header}
      <main className="mx-auto grid max-w-4xl gap-6 p-4 md:grid-cols-[1fr_22rem] md:p-6">
        <section aria-labelledby="its-dishes" className={card}>
          <h1 id="its-dishes" className="text-lg font-semibold">
            {t("Your order")}
          </h1>
          {count ? (
            <BasketRows rows={shelf.rows} locked={order.isPending || basket.unsure} onChange={setQuantity} />
          ) : (
            <p className="py-8 text-center text-muted-foreground">{t("You haven't added anything yet")}</p>
          )}
          <button
            type="button"
            className="mt-2 inline-flex items-center gap-1 text-sm font-medium underline-offset-4 hover:underline"
            onClick={() => setStep("menu")}
          >
            <ArrowLeft className="size-4" aria-hidden /> {t("Add more items")}
          </button>
        </section>
        <form
          noValidate
          aria-labelledby="its-guest"
          className={`flex flex-col gap-4 ${card}`}
          onSubmit={(event) => {
            event.preventDefault();
            if (ready && !site.pay_online) order.mutate();
          }}
        >
          <h2 id="its-guest" className="text-lg font-semibold">
            {t("Your details")}
          </h2>
          <Field label={t("Name")} autoComplete="name" maxLength={60} value={name} {...field("name")} />
          <Field
            label={t("Phone number")}
            type="tel"
            autoComplete="tel"
            maxLength={20}
            value={phone}
            {...field("phone")}
            hint={phone && !isPhone(phone) ? t("Please enter a valid phone number.") : t("Only used to contact you about this order.")}
          />
          <Field label={t("Notes for the kitchen (optional)")} maxLength={200} value={typed.note ?? ""} {...field("note")} />
          <div className="border-t border-border pt-3 text-sm">
            {quote.data && (
              <Bill
                sums={quote.data}
                lines={shelf.rows.map((row) => ({ name: [row.name, row.chosen].filter(Boolean).join(", "), quantity: row.item.quantity, amount: row.amount }))}
                label={t("Estimated total")}
                untaxed={!site.tax.gst}
              />
            )}
            {!site.pay_online && <p className="mt-2 font-medium">{t("You pay when you collect your order.")}</p>}
          </div>
          {missing > 0 && count > 0 && <Notice kind="warning" title={t("The minimum online order is {amount}.", { amount: rupees(site.smallest_takeaway) })} />}
          {shelf.blocked && <Notice kind="warning" title={t("Remove paused items to send this order.")} />}
          {basket.unsure ? (
            <Notice kind="error" title={t("We could not reach the restaurant. Check your connection and try again.")} />
          ) : (
            (order.error ?? quote.error) &&
            !Object.keys(order.error?.fields ?? {}).length && <Notice kind="error" title={(order.error ?? quote.error)!.message} />
          )}
          {site.pay_online ? (
            <fieldset disabled={!ready} className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">{t("Pay now to send the order to the kitchen")}</legend>
              {(["upi", "card"] as const).map((method) => (
                <Big key={method} onClick={() => order.mutate(method)}>
                  <PaySign method={method} /> {payText(method)}
                </Big>
              ))}
              <p role="status" className="text-xs text-muted-foreground">
                {order.isPending
                  ? t("Opening the secure payment page…")
                  : site.test_payments
                    ? t("Test mode: no real money moves.")
                    : t("You pay on the payment provider's secure page. We never see your card details.")}
              </p>
            </fieldset>
          ) : (
            <>
              <Big type="submit" busy={order.isPending} disabled={!ready}>
                {order.isPending ? t("Placing your order…") : basket.unsure ? t("Try again") : t("Place order")}
              </Big>
              {!site.signed_in && (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Phone className="size-3.5" aria-hidden /> {t("No account needed.")}
                </p>
              )}
            </>
          )}
        </form>
      </main>
    </>
  );
}

const Waiting = () => (
  <div className="mx-auto flex max-w-3xl flex-col gap-3 p-6">
    <Skeleton className="h-10 w-1/2" />
    <Skeleton className="h-40 w-full" />
    <Skeleton className="h-40 w-full" />
  </div>
);

/** Where a guest without an account follows the order. Only the phone it was made with can open it. */
export function TakeawayStatusPage({ site }: { site: Site }) {
  const { id } = useParams();
  const path = `/orders/${id}`;
  const { data: order, error } = useGet<GuestOrder>(path, 10);
  document.title = t("Your order");
  if (!order)
    return error ? (
      <Nothing icon={CircleX}>
        <p role="status">
          {["offline", "server"].includes(error.code)
            ? t("We could not reach the restaurant. Check your connection and try again.")
            : t("This order link has expired or is not valid.")}
        </p>
        <Home />
      </Nothing>
    ) : (
      <Waiting />
    );
  if (order.in_account || order.can.pay) return <Navigate to={`/account/orders/${id}${location.search}`} replace />;
  const lost = LOST.includes(order.stage),
    at = stepOf(order.stage);
  const card = (title: string, children: ReactNode) => (
    <section aria-label={title} className="rounded-2xl border border-border bg-card p-5">
      {children}
    </section>
  );
  const pill = "inline-flex items-center justify-center gap-2 rounded-full border border-border px-5 py-2.5 text-sm font-medium hover:bg-muted print:hidden";
  return (
    <>
      <Bar back={site.name!} />
      <main className="mx-auto flex max-w-lg flex-col gap-5 p-4 md:p-6">
        {card(
          t("Where your order is"),
          <>
            <p className="text-sm text-muted-foreground">{t("Order {number}", { number: order.number })}</p>
            <h1 role="status" className="mt-1 flex items-center gap-2 text-2xl font-semibold">
              <StageSign
                stage={order.stage}
                className={`size-7 ${lost ? "text-destructive" : at > 2 ? "text-success" : at === 2 ? "text-primary" : "text-muted-foreground"}`}
              />{" "}
              {stageText(order)}
            </h1>
            {order.reason && <p className="mt-2 text-sm">{t("They wrote: {text}", { text: order.reason })}</p>}
            {!lost && (
              <ol aria-hidden className="mt-4 grid grid-cols-5 gap-1">
                {[0, 1, 2, 3, 4].map((n) => (
                  <li key={n} className={`h-1.5 rounded-full ${n > at ? "bg-muted" : "bg-primary"}`} />
                ))}
              </ol>
            )}
            <p className="mt-3 text-sm text-muted-foreground">{order.is_paid ? t("Paid") : lost ? "" : t("You pay when you collect your order.")}</p>
            {order.paid_at && <p className="mt-1 text-xs text-muted-foreground">{t("Paid {when}", { when: when(order.paid_at) })}</p>}
            {!OVER.includes(order.stage) && (
              <p className="mt-1 text-xs text-muted-foreground">{t("Keep this page open or bookmark it to follow your order.")}</p>
            )}
          </>,
        )}
        {card(
          t("Your order"),
          <>
            <h2 className="font-semibold">{t("Your order")}</h2>
            {order.sums && <Bill sums={order.sums} lines={listed(order.lines)} className="mt-3 text-sm" />}
          </>,
        )}
        {order.is_paid && (
          <button type="button" className={pill} onClick={() => print()}>
            <Printer className="size-4" aria-hidden /> {t("Print receipt")}
          </button>
        )}
        {order.can.cancel && <Cancel path={path} look={`${pill} border-destructive/40! text-destructive`} plain={pill} />}
        {site.phone && (
          <a href={phoneLink(site.phone)} className={pill}>
            <Phone className="size-4" aria-hidden /> {t("Call the restaurant")}
          </a>
        )}
        <p className="text-center print:hidden">
          <Trouble order={order.id} />
        </p>
      </main>
    </>
  );
}
