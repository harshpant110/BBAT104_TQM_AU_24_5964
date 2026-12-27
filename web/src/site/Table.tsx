/* What opens from the code on a table: the menu, the order of the whole table, and its bill. */
import { BellRing, ChevronDown, CircleCheck, Minus, Nfc, Plus, Receipt, ShieldAlert, UtensilsCrossed } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { ApiError, type LineStatus } from "../api";
import { Catalogue, SearchMenu } from "../catalogue";
import { hasChoices, PickDish } from "../dishes";
import { ring } from "../sound";
import { Button, Loading, rupees, Skeleton } from "../ui";
import { t } from "../words";
import { type Account, asSent, type GuestMenu, type GuestOrder, OVER, post, type Site, useAct, useBasket, useGet, useQuote } from "./data";
import { type Method, payText, Rate } from "./Order";
import { Allergens, ColourButton, LanguageChoice } from "./parts";
import { CARDS, DishCard, items, Nothing, useSearch, useShelf } from "./Shop";
import { Bill, listed } from "./Sums";

type Table = { table: string; state: "off" | "closed" | "open" | "joined"; needs_code: boolean; opens: boolean; order_id: number | null };
type Pay = Method | "register";

/** What this tab remembers about the table. Another tab, and so another visit, starts anew. */
function useKept(name: string) {
  const [value, setValue] = useState(() => sessionStorage.getItem(name) ?? "");
  return [value, (next: string) => (sessionStorage.setItem(name, next), setValue(next))] as const;
}

export function TablePage({ site }: { site: Site }) {
  const { code } = useParams();
  const [search] = useSearchParams();
  const table = useGet<Table>(`/tables/${code}`, 8);
  const menu = useGet<GuestMenu>("/menu?at_table=true", 15);
  const account = useGet<Account>(site.signed_in ? "/account" : null);
  const [typed, setTyped] = useKept("guest-name");
  const [mine, setMine] = useKept(`order:${code}`); // still there once the table is closed, to rate the visit
  const name = typed || account.data?.name || "";
  const at = table.data;
  const orderId = at?.order_id ? String(at.order_id) : mine;
  const order = useGet<GuestOrder>(orderId ? `/orders/${orderId}` : null, 8).data;
  const { basket, count, add, setQuantity, save, clear } = useBasket(`table:${code}`, sessionStorage);
  const shelf = useShelf(menu.data, basket, save);
  const { text, setText, categories, nothing } = useSearch(menu.data);
  const [picking, setPicking] = useState(0);
  const [placed, setPlaced] = useState("");
  const [payProblem, setPayProblem] = useState("");
  const key = search.get("k") ?? "";
  document.title = at ? `${at.table} · ${site.name}` : site.name!;

  const join = useAct(
    (typedCode: string) => post<{ order_id: number }>(`/tables/${code}/join`, { name, key, code: typedCode }),
    ({ order_id }) => setMine(String(order_id)),
  );
  const tried = useRef(false);
  const waits = at?.state === "open";
  const { mutate: joinNow } = join;
  useEffect(() => {
    // The code on a staff screen lets the phone in by itself.
    if (!key || !name || !waits || tried.current) return;
    tried.current = true;
    joinNow("");
  }, [key, name, waits, joinNow]);
  useEffect(() => {
    if (!placed) return;
    navigator.vibrate?.([40, 60, 80]);
    ring();
  }, [placed]);

  const pay = async (id: number, method: Method) => {
    setPayProblem("");
    try {
      location.assign((await post<{ url: string }>(`/orders/${id}/pay`, { method })).url);
    } catch (error) {
      setPayProblem(
        error instanceof ApiError && !["offline", "server"].includes(error.code)
          ? error.message
          : t("We could not open the payment page. You can try again or pay at the register."),
      );
    }
  };
  const send = useAct((way: Pay) => {
    const body = { key: basket.key, items: asSent(basket.items), pay_now: way !== "register" };
    return post<GuestOrder>(at!.opens ? `/tables/${code}/order` : `/orders/${at!.order_id}/send`, at!.opens ? { ...body, name } : body);
  });
  const place = (way: Pay) =>
    send.mutate(way, {
      onSuccess: (made) => {
        clear();
        setMine(String(made.id));
        setPlaced(made.number);
        if (way !== "register" && made.can.pay) void pay(made.id, way);
      },
      onError: (error) => save({ ...basket, unsure: ["offline", "server"].includes(error.code) }),
    });

  if (!at && table.error) {
    const unknown = !["offline", "server"].includes(table.error.code);
    return (
      <Nothing>
        <p className="text-lg font-medium">{unknown ? t("This QR code isn't recognized") : table.error.message}</p>
        <p className="text-sm text-muted-foreground">{t("Please ask a staff member for help.")}</p>
      </Nothing>
    );
  }
  const title = at ? (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">{site.name}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{t("Table {name}", { name: at.table })}</p>
    </div>
  ) : (
    <Skeleton className="mx-auto h-7 w-40" />
  );
  const settings = (
    <div className="absolute end-4 top-4 flex items-center gap-1">
      <ColourButton />
      <LanguageChoice short />
    </div>
  );

  if (placed) return <ThankYou site={site} name={name} number={placed} problem={payProblem} onMore={() => setPlaced("")} />;
  if (!name) {
    return (
      <main className="relative flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
        {settings}
        <UtensilsCrossed className="size-8 text-primary" aria-hidden />
        {title}
        {site.signed_in && !account.data ? <Skeleton className="h-28 w-full max-w-xs" /> : <AskName next={`/order/${code}`} onName={setTyped} />}
      </main>
    );
  }

  const outside = at && at.state !== "joined" && !at.opens;
  const picked = shelf.dishes.get(picking);
  return (
    <div className="relative min-h-dvh pb-24">
      <header className="border-b border-border px-5 py-6 text-center max-sm:pt-16">
        {settings}
        {title}
      </header>
      <main className="mx-auto max-w-6xl px-4 pb-6">
        {menu.data ? (
          <Catalogue
            categories={categories}
            empty={nothing}
            bar="-mx-4 bg-background px-4 pt-3"
            grid={CARDS}
            top={<SearchMenu label={t("Search the menu")} value={text} onChange={setText} />}
            card={(dish) => (
              <DishCard dish={dish}>
                {(() => {
                  const n = shelf.countOf(dish);
                  const more = () => (hasChoices(dish) ? setPicking(dish.id) : add(dish));
                  const locked = !dish.is_available || basket.unsure;
                  if (!n)
                    return (
                      <Button className="h-11 shrink-0 px-5" aria-label={t("Add {dish}", { dish: dish.name })} disabled={locked} onClick={more}>
                        {t("Add")}
                      </Button>
                    );
                  const last = basket.items.findLast((item) => item.dish_id === dish.id)!;
                  return (
                    <span className="flex shrink-0 items-center gap-1">
                      <Button
                        className="size-11! px-0!"
                        aria-label={t("Remove one {name}", { name: dish.name })}
                        disabled={basket.unsure}
                        onClick={() => setQuantity(last.id, last.quantity - 1)}
                      >
                        <Minus />
                      </Button>
                      <output className="w-6 text-center text-sm font-semibold tabular-nums">{n}</output>
                      <Button className="size-11! px-0!" aria-label={t("Add one {name}", { name: dish.name })} disabled={locked} onClick={more}>
                        <Plus />
                      </Button>
                    </span>
                  );
                })()}
              </DishCard>
            )}
          />
        ) : menu.error ? (
          <p role="alert" className="py-12 text-center">
            {menu.error.message}
          </p>
        ) : (
          <div className="grid gap-4 pt-6">
            {[1, 2, 3, 4].map((n) => (
              <Skeleton key={n} className="h-20 rounded-2xl" />
            ))}
          </div>
        )}
      </main>
      <div className="mx-auto flex max-w-lg flex-col gap-4 px-5 pt-4 pb-6">
        {at?.opens && <p className="text-sm text-muted-foreground">{t("Your table is verified. Your first order opens the table.")}</p>}
        {outside &&
          (at.state === "off" ? (
            <p className="text-sm">{t("Please order with your waiter.")}</p>
          ) : (
            <JoinBox busy={join.isPending} problem={join.error?.message} onJoin={(typedCode) => join.mutate(typedCode)} />
          ))}
        {order && <TableOrder site={site} order={order} problem={payProblem} onPay={(method) => void pay(order.id, method)} onProblem={setPayProblem} />}
        {at && at.state !== "off" && <Wishes order={order && !OVER.includes(order.stage) ? order : undefined} onAlone={() => join.mutate("")} />}
      </div>
      <footer className="border-t border-border px-5 py-6 text-center text-xs text-muted-foreground">
        {!site.tax.gst
          ? t("No GST charged on this order")
          : site.tax.inside
            ? t("Prices include tax. A staff member will confirm your order shortly.")
            : t("Tax is added on your bill. A staff member will confirm your order shortly.")}
      </footer>
      {count > 0 && <CartBar {...{ site, basket, count, shelf }} busy={send.isPending} problem={send.error} closed={Boolean(!at || outside)} onPlace={place} />}
      {picked && (
        <PickDish
          dish={picked}
          Contents={Allergens}
          onClose={() => setPicking(0)}
          onAdd={(chosen) => {
            add(picked, chosen);
            setPicking(0);
          }}
        />
      )}
    </div>
  );
}

function AskName({ next, onName }: { next: string; onName: (name: string) => void }) {
  const [draft, setDraft] = useState("");
  return (
    <form className="flex w-full max-w-xs flex-col gap-3" onSubmit={(event) => (event.preventDefault(), draft.trim() && onName(draft.trim()))}>
      <label className="flex flex-col gap-2 text-start text-sm font-medium">
        {t("What's your name?")}
        <input
          autoFocus
          maxLength={60}
          autoComplete="given-name"
          placeholder={t("e.g. Priya")}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          className="control"
        />
      </label>
      <Button type="submit" kind="main" className="h-11!" disabled={!draft.trim()}>
        {t("Continue to menu")}
      </Button>
      <Link to={`/account/login?next=${encodeURIComponent(next)}`} className="text-sm text-muted-foreground underline">
        {t("Have an account? Sign in")}
      </Link>
    </form>
  );
}

function JoinBox({ busy, problem, onJoin }: { busy: boolean; problem?: string; onJoin: (code: string) => void }) {
  const [code, setCode] = useState("");
  return (
    <section aria-label={t("Table code")} className="rounded-2xl border border-primary/40 bg-primary/5 p-4">
      <h2 className="text-base font-semibold">{t("Scan the code on your table to order")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {t(
          "You can look at the menu now. Tap below to start ordering at this table. No code is needed while you are seated here. Next visit, scan the QR again.",
        )}
      </p>
      <Button kind="main" className="mt-3 h-12! w-full text-base!" disabled={busy} onClick={() => onJoin("")}>
        {busy ? t("Checking…") : t("Start ordering")}
      </Button>
      <p className="mt-2 text-center text-xs text-muted-foreground">{t("or enter the table code")}</p>
      <form className="mt-2 flex gap-2" onSubmit={(event) => (event.preventDefault(), code.length > 5 && onJoin(code))}>
        <input
          aria-label={t("Table code")}
          placeholder="ACD346"
          maxLength={8}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          value={code}
          onChange={(event) => setCode(event.target.value.toUpperCase().trim())}
          className="h-12 min-w-0 flex-1 rounded-xl border border-input bg-background px-3 text-center text-xl font-semibold tracking-[0.3em] uppercase"
        />
        <Button type="submit" kind="main" className="h-12!" disabled={busy || code.length < 6}>
          {t("Join table")}
        </Button>
      </form>
      {problem && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {problem}
        </p>
      )}
    </section>
  );
}

const KITCHEN: Partial<Record<GuestOrder["stage"], string>> = {
  waiting: "Sent to the kitchen.",
  to_pay: "The kitchen will start as soon as the payment is confirmed.",
  received: "The kitchen has your order.",
  accepted: "The kitchen has your order.",
  cooking: "Being prepared.",
  ready: "Ready, please collect it.",
  served: "Served. Enjoy!",
  finished: "Served. Enjoy!",
};
const PLATES: Record<LineStatus, string> = {
  waiting: "Received",
  new: "Received",
  accepted: "Received",
  cooking: "Being prepared",
  ready: "Ready",
  served: "Served",
  cancelled: "Cancelled",
};

function TableOrder({
  site,
  order,
  problem,
  onPay,
  onProblem,
}: {
  site: Site;
  order: GuestOrder;
  problem: string;
  onPay: (method: Method) => void;
  onProblem: (text: string) => void;
}) {
  const path = `/orders/${order.id}`;
  const register = useAct(
    () => post(`${path}/pay-at-register`),
    () => onProblem(""),
  );
  if (order.stage === "nothing" || order.stage === "cancelled") return null;
  const held = order.stage === "to_pay";
  const failed = order.last_payment === "closed";
  const row = "flex justify-between gap-3";
  const money = order.is_paid
    ? t("Paid.")
    : held
      ? t("Waiting for your payment.")
      : order.stage === "waiting"
        ? ""
        : t("Not paid yet: please pay at the register and tell them your order number.");
  return (
    <section aria-label={t("Your order")} className="rounded-2xl border border-border p-4">
      <p className="text-sm font-medium">
        {t("Your order #{number}", { number: order.number })}
        {order.stage === "waiting" && ` · ${t("waiting for the restaurant to confirm")}`}
      </p>
      <p role="status" className="mt-2 text-sm">
        {money} {KITCHEN[order.stage] && t(KITCHEN[order.stage]!)}
      </p>
      {(order.can.rate || order.rating) && (
        <div className="mt-3">{order.can.rate ? <Rate path={path} /> : <p className="text-sm">{t("Thank you for your feedback.")}</p>}</div>
      )}
      {order.payment_problem && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {t("We received a payment but could not match it to your order. Please ask the staff.")}
        </p>
      )}
      {held && (
        <div className="mt-3 flex flex-col gap-2">
          {failed && (
            <p role="alert" className="text-sm text-destructive">
              {t("Your payment did not go through. You have not been charged for it.")}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {order.can.pay &&
              (["upi", "card"] as const).map((method) => (
                <Button key={method} kind="main" className="h-11!" onClick={() => onPay(method)}>
                  {payText(method)}
                </Button>
              ))}
            {!site.signed_in && (
              <Button className="h-11!" disabled={register.isPending} onClick={() => register.mutate()}>
                {t("Pay at the register instead")}
              </Button>
            )}
          </div>
          {(problem || register.error) && (
            <p role="alert" className="text-sm text-destructive">
              {problem || register.error!.message}
            </p>
          )}
        </div>
      )}
      <ul className="mt-2 flex flex-col gap-1 text-sm text-muted-foreground">
        {order.lines.map((line) => (
          <li key={line.id} className={row}>
            <span>
              {line.quantity} × <bdi>{line.name}</bdi>
            </span>
            <span className="shrink-0">{t(PLATES[line.status])}</span>
          </li>
        ))}
      </ul>
      {order.sums && order.sums.total > 0 && (
        <section aria-labelledby="table-bill" className="mt-3 border-t border-border pt-3 text-sm">
          <h3 id="table-bill" className="mb-2 font-medium">
            {t("Your table's bill")}
          </h3>
          <Bill sums={order.sums} lines={listed(order.lines)} untaxed={!site.tax.gst}>
            {order.paid > 0 && (
              <>
                <div className={row}>
                  <dt>{t("Paid so far")}</dt>
                  <dd>{rupees(order.paid)}</dd>
                </div>
                <div className={`font-semibold text-foreground ${row}`}>
                  <dt>{t("Still to pay")}</dt>
                  <dd>{rupees(order.due)}</dd>
                </div>
              </>
            )}
          </Bill>
        </section>
      )}
    </section>
  );
}

/** Calling the waiter, and the bill. A phone that has not joined the table does that first. */
function Wishes({ order, onAlone }: { order?: GuestOrder; onAlone: () => void }) {
  const ask = useAct((what: "call" | "ask-bill") => post(`/orders/${order!.id}/${what}`));
  const look = "h-11! flex-1";
  return (
    <div>
      <div className="flex gap-3">
        <Button className={look} disabled={ask.isPending || order?.waiter_called} onClick={() => (order ? ask.mutate("call") : onAlone())}>
          <BellRing className="me-1" /> {order?.waiter_called ? t("Waiter is coming") : t("Call waiter")}
        </Button>
        {order && order.stage !== "nothing" && (
          <Button className={look} disabled={ask.isPending || !order.can.ask_bill} onClick={() => ask.mutate("ask-bill")}>
            <Receipt className="me-1" /> {order.bill_asked ? t("Bill requested") : t("Request bill")}
          </Button>
        )}
      </div>
      {ask.error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {ask.error.message}
        </p>
      )}
    </div>
  );
}

type CartProps = { site: Site; count: number; busy: boolean; closed: boolean; problem: ApiError | null; onPlace: (way: Pay) => void } & Pick<
  ReturnType<typeof useBasket>,
  "basket"
> & { shelf: ReturnType<typeof useShelf> };
function CartBar({ site, basket, count, shelf, busy, closed, problem, onPlace }: CartProps) {
  const quote = useQuote(basket, true);
  const ways: Pay[] = !site.pay_online ? ["register"] : site.signed_in ? ["upi", "card"] : ["register", "upi", "card"];
  const [wish, setWish] = useState<Pay>("register");
  const way = ways.includes(wish) ? wish : ways[0]!;
  const sums = quote.data;
  const tax = sums && sums.taxable === null ? sums.taxes.reduce((all, one) => all + one.cgst + one.sgst + one.igst, 0) : 0;
  const error = problem ?? quote.error;
  const inner = "mx-auto max-w-lg";
  return (
    <aside aria-label={t("Your order")} className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-background px-5 py-4 shadow-[0_-4px_16px_#0000000f]">
      {site.pay_online ? (
        <div role="radiogroup" aria-label={t("How will you pay?")} className={`mb-3 flex gap-2 ${inner}`}>
          {ways.map((one) => (
            <label
              key={one}
              className={`flex-1 cursor-pointer rounded-xl border px-3 py-2 text-center text-sm has-focus-visible:ring-3 has-focus-visible:ring-ring/50 ${way === one ? "border-primary bg-primary/10 font-medium" : "border-border"}`}
            >
              <input type="radio" name="pay" className="sr-only" checked={way === one} onChange={() => setWish(one)} />
              {one === "register" ? t("Pay at the register") : payText(one)}
            </label>
          ))}
        </div>
      ) : (
        <p className={`mb-2 text-center text-xs text-muted-foreground ${inner}`}>{t("You will pay at the register.")}</p>
      )}
      <div className={`mb-3 ${inner}`}>
        <Allergens of={shelf.rows.flatMap((row) => row.declared)} />
      </div>
      {shelf.blocked && (
        <p role="status" className={`mb-2 text-center text-sm text-warning ${inner}`}>
          {t("Remove paused items to send this order.")}
        </p>
      )}
      {sums && (
        <details className={`group mb-3 text-sm ${inner}`}>
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-muted-foreground [&::-webkit-details-marker]:hidden">
            <span className="inline-flex items-center gap-1">
              {t("Bill details")} <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
            </span>
            <span className="text-end tabular-nums">
              {[rupees(sums.dishes), tax > 0 && `GST ${rupees(tax)}`, sums.service_charge > 0 && `${t("Service charge")} ${rupees(sums.service_charge)}`]
                .filter(Boolean)
                .join(" + ")}
            </span>
          </summary>
          <Bill
            sums={sums}
            untaxed={!site.tax.gst}
            className="mt-2 max-h-[45dvh] overflow-y-auto border-t border-border pt-2"
            lines={shelf.rows.map((row) => ({ name: [row.name, row.chosen].filter(Boolean).join(", "), quantity: row.item.quantity, amount: row.amount }))}
          />
        </details>
      )}
      <div className={inner}>
        <Button kind="main" className="h-12! w-full" disabled={busy || closed || shelf.blocked} onClick={() => onPlace(way)}>
          {busy ? t("Placing order…") : `${basket.unsure ? t("Try again") : t("Place order")} — ${items(count)} · ${rupees(sums?.total ?? shelf.total)}`}
        </Button>
        {error && (
          <p role="alert" className="mt-2 text-center text-xs text-destructive">
            {basket.unsure ? t("We could not reach the restaurant. Check your connection and try again.") : error.message}
          </p>
        )}
      </div>
    </aside>
  );
}

const SPARKS = ["bg-success", "bg-primary", "bg-warning"];
function ThankYou({ site, name, number, problem, onMore }: { site: Site; name: string; number: string; problem: string; onMore: () => void }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
      <span className="relative grid size-10 place-items-center">
        {Array.from({ length: 8 }, (_, n) => (
          <i
            key={n}
            aria-hidden
            className={`spark ${SPARKS[n % 3]}`}
            style={{ "--turn": `${n * 45}deg`, animationDelay: `${(n * 13) % 40}ms` } as CSSProperties}
          />
        ))}
        <CircleCheck className="size-10 text-success" aria-hidden />
      </span>
      <div role="status" className="grid gap-3">
        <h1 className="text-lg font-medium">{t("Thank you, {name}!", { name })}</h1>
        <p className="text-sm text-muted-foreground">{t("{name} says thanks for your order 🎉", { name: site.name! })}</p>
        <p className="text-xs text-muted-foreground">{t("Order #{number} · sent to the kitchen", { number })}</p>
      </div>
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
      <Button className="mt-2" onClick={onMore}>
        {t("Order more")}
      </Button>
      {site.signed_in && (
        <Link to="/account" className="text-sm underline">
          {t("Your orders")}
        </Link>
      )}
    </main>
  );
}

/** Where a tag on the table leads. Every tap has its own proof in the address, which is good once. */
export function TagPage() {
  const { code } = useParams();
  const [search] = useSearchParams();
  const go = useNavigate();
  const { mutate, error } = useAct<void, { table_code: string }>(
    () => post(`/tags/${code}/tap`, { who: search.get("e") ?? "", proof: search.get("c") ?? "" }),
    (found) => go(`/order/${found.table_code}`, { replace: true }),
  );
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    mutate();
  }, [mutate]);
  const show = (children: ReactNode) => <Nothing icon={error ? ShieldAlert : Nfc}>{children}</Nothing>;
  if (!error)
    return show(
      <>
        <h1 className="text-lg font-medium">{t("Checking your table…")}</h1>
        <Loading />
      </>,
    );
  return show(
    <>
      <h1 className="text-lg font-medium">{["offline", "server"].includes(error.code) ? t("We could not verify this tag") : t("Tap again")}</h1>
      <p role="alert" className="text-sm text-muted-foreground">
        {error.message}
      </p>
      <Link to="/our-menu" className="text-sm underline">
        {t("Look at the menu")}
      </Link>
    </>,
  );
}
