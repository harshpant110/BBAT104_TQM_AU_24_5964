import { useQuery } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { ApiError, Dish } from "../api";
import { CategoryBar, choicesOf, DishDialog, DishFacts, DishPhoto, hasChoices, priceOf, priceTag } from "../dishes";
import { Button, clock, Dialog, dayName, FoodMark, Loading, Problem, rupees, Stepper } from "../ui";
import { many, t } from "../words";
import { asSent, type Basket, type GuestMenu, type GuestOrder, post, type Site, type Sums, useAct, useBasket, useGet, useTableOrder } from "./data";
import { Page } from "./SiteApp";
import { SumsTable } from "./Sums";

export function MenuPage({ site }: { site: Site }) {
  const table = useTableOrder();
  const menu = useGet<GuestMenu>(table === undefined ? null : table ? "/menu?at_table=true" : "/menu", 20);
  // A phone that sits at a table orders for that table. Every other phone orders takeaway, when there is any.
  const target = table ? String(table.id) : site.takeaway === "open" ? "takeaway" : "";
  const { basket, count, add, setQuantity } = useBasket(target || "nothing");
  const [text, setText] = useState("");
  const [only, setOnly] = useState<"" | "veg" | "vegan">("");
  const [open, setOpen] = useState<Dish | null>(null);
  const [checking, setChecking] = useState(false);
  const wanted = useDeferredValue(text.trim().toLowerCase());
  if (!menu.data) return <Page title={t("Menu")}><Loading error={menu.error} /></Page>;

  const all = menu.data.categories.flatMap((category) => category.dishes);
  const dishes = new Map(all.map((dish) => [dish.id, dish]));
  const fits = (dish: Dish) =>
    `${dish.name} ${dish.description}`.toLowerCase().includes(wanted) && (!only || (only === "veg" ? dish.food_type === "veg" : dish.is_vegan));
  const categories = menu.data.categories.map((category) => ({ ...category, dishes: category.dishes.filter(fits) })).filter((category) => category.dishes.length);
  const inBasket = (dish: Dish) => basket.items.filter((item) => item.dish_id === dish.id).reduce((sum, item) => sum + item.quantity, 0);
  const total = basket.items.reduce((sum, item) => sum + priceOf(dishes.get(item.dish_id), item), 0);

  return (
    <Page title={t("Menu")} wide>
      <TaxNote site={site} />
      {!table && site.other_prices && <p className="mt-1 text-quiet">{t("These are the prices for ordering here. In the restaurant they can be different.")}</p>}
      {!table && (site.takeaway === "paused" || site.takeaway === "closed") && (
        <p className="mt-3 rounded-md border border-line px-3 py-2">
          {site.takeaway === "paused" ? t("The kitchen is very busy, so we take no takeaway orders at the moment.") : t("You can order takeaway here while we are open.")}
        </p>
      )}
      {all.length === 0 ? (
        <p className="mt-6">{t("The menu will follow.")}</p>
      ) : (
        <>
          <div className="sticky top-0 z-5 -mx-4 mt-5 mb-6 border-b border-line bg-ground px-4 py-2">
            <div className="flex flex-wrap gap-2">
              <input type="search" className="control min-w-48 flex-1" aria-label={t("Search the menu")} placeholder={t("Search the menu")} value={text} onChange={(event) => setText(event.target.value)} />
              <Filter on={only === "veg"} onClick={() => setOnly(only === "veg" ? "" : "veg")}>
                <FoodMark type="veg" /> {t("Veg only")}
              </Filter>
              {all.some((dish) => dish.is_vegan) && (
                <Filter on={only === "vegan"} onClick={() => setOnly(only === "vegan" ? "" : "vegan")}>
                  {t("Vegan")}
                </Filter>
              )}
            </div>
            {!wanted && categories.length > 1 && <CategoryBar categories={categories} />}
          </div>
          {categories.length === 0 && <p>{t("Nothing on the menu fits. Search for something else, or show everything.")}</p>}
          {categories.map((category) => (
            <section key={category.id} id={`category-${category.id}`} aria-label={category.name} className="mb-10 scroll-mt-36">
              <h2 className="mb-2 text-2xl">{category.name}</h2>
              <ul className="grid gap-x-10 md:grid-cols-2">
                {category.dishes.map((dish) => (
                  <Row
                    key={dish.id}
                    dish={dish}
                    n={inBasket(dish)}
                    canAdd={Boolean(target) && !basket.unsure && !dish.per_kilo}
                    onOpen={() => setOpen(dish)}
                    onAdd={() => (hasChoices(dish) ? setOpen(dish) : add(dish))}
                  />
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
      {count > 0 && (
        <div className="sticky bottom-0 z-10 -mx-4 border-t border-line bg-panel p-3">
          <Button kind="main" className="mx-auto flex w-full max-w-2xl items-center justify-between gap-4 text-lg" onClick={() => setChecking(true)}>
            <span>
              {many(count, "{n} dish", "{n} dishes")}, {rupees(total)}
            </span>
            <span>{t("See your order")}</span>
          </Button>
        </div>
      )}
      {open && (
        <DishDialog
          dish={open}
          most={20}
          note={t("Anything the kitchen should know? (optional)")}
          onClose={() => setOpen(null)}
          onAdd={
            target && open.is_available && !basket.unsure && !open.per_kilo
              ? (chosen) => {
                  add(open, chosen);
                  setOpen(null);
                }
              : undefined
          }
        />
      )}
      {checking && (
        <Dialog title={table ? table.place : t("Takeaway")} onClose={() => setChecking(false)}>
          <BasketList basket={basket} dishes={dishes} setQuantity={setQuantity} />
          {count > 0 ? (
            table ? <SendToTable orderId={table.id} onClose={() => setChecking(false)} /> : <ToCheckout />
          ) : null}
          <div className="mt-3 grid">
            <Button onClick={() => setChecking(false)}>{t("Add more")}</Button>
          </div>
        </Dialog>
      )}
    </Page>
  );
}

function Filter({ on, ...props }: React.ComponentProps<"button"> & { on: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      className="flex min-h-11 items-center gap-2 rounded-md border border-line px-3 font-medium hover:bg-raised aria-pressed:border-accent aria-pressed:text-accent"
      {...props}
    />
  );
}

export function TaxNote({ site }: { site: Site }) {
  const { gst, rate, composition, service_charge, service_amount } = site.tax;
  return (
    <p className="text-quiet">
      {gst && t("Prices are before GST. {rate}% GST is added, unless the dish says otherwise.", { rate: Number(rate) })}
      {composition && t("Composition taxable person. No tax is added to these prices.")}
      {Number(service_charge) > 0 && <> {t("A service charge of {rate}% is voluntary. We add it only if you agree.", { rate: Number(service_charge) })}</>}
      {service_amount > 0 && <> {t("A service charge of {amount} is voluntary. We add it only if you agree.", { amount: rupees(service_amount) })}</>}
    </p>
  );
}

/** "Sold out", or when it comes back. */
export function SoldOut({ dish }: { dish: Dish }) {
  if (!dish.returns_at) return <span className="text-quiet">{t("Sold out")}</span>;
  const back = new Date(dish.returns_at);
  const soon = back.getTime() - Date.now() < 12 * 3600_000;
  return (
    <span className="text-right text-quiet">
      {t("Back at {time}", { time: soon ? clock(dish.returns_at) : `${dayName(dish.returns_at.slice(0, 10), { day: "numeric", month: "short" })}, ${clock(dish.returns_at)}` })}
    </span>
  );
}

function Row({ dish, n, canAdd, onOpen, onAdd }: { dish: Dish; n: number; canAdd: boolean; onOpen: () => void; onAdd: () => void }) {
  const out = !dish.is_available;
  return (
    <li className="flex items-center gap-3 border-b border-line py-3">
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-start gap-3 text-left" aria-label={t("{dish}, more about it", { dish: dish.name })}>
        <span className={`shrink-0 ${out ? "opacity-40" : ""}`}>
          <DishPhoto dish={dish} className="size-20" />
        </span>
        <span className={`min-w-0 ${out ? "text-quiet" : ""}`}>
          <span className="flex items-start gap-2">
            <span className="flex h-[1.5em] shrink-0 items-center">
              <FoodMark type={dish.food_type} />
            </span>
            <span className="font-semibold">{dish.name}</span>
          </span>
          {dish.description && <span className="line-clamp-2 text-quiet">{dish.description}</span>}
          <span className="block">
            <span className="tabular-nums">{priceTag(dish)}</span>
            {dish.gst_rate && <span className="text-quiet"> {t("+ {rate}% GST", { rate: Number(dish.gst_rate) })}</span>} <DishFacts dish={dish} />
          </span>
        </span>
      </button>
      {out ? (
        <SoldOut dish={dish} />
      ) : (
        canAdd && (
          <Button onClick={onAdd} aria-label={t("Add {dish}", { dish: dish.name })} className={n ? "border-accent text-accent" : ""}>
            {n ? `${n} +` : t("Add")}
          </Button>
        )
      )}
    </li>
  );
}

export function BasketList({ basket, dishes, setQuantity }: { basket: Basket; dishes: Map<number, Dish>; setQuantity: (id: string, n: number) => void }) {
  if (!basket.items.length) return <p className="text-quiet">{t("Nothing chosen yet.")}</p>;
  return (
    <ul className="divide-y divide-line">
      {basket.items.map((item) => {
        const dish = dishes.get(item.dish_id);
        return (
          <li key={item.id} className="flex items-center justify-between gap-3 py-2.5">
            <span className="min-w-0">
              <span className="block font-medium">{dish?.name ?? t("No longer on the menu")}</span>
              {!dish?.is_available && <span className="block text-bad">{dish ? t("Sold out") : t("Please remove it")}</span>}
              <span className="block text-quiet">{choicesOf(dish, item)}</span>
              {item.note && <span className="block">“{item.note}”</span>}
              <span className="block text-quiet tabular-nums">{rupees(priceOf(dish, item))}</span>
            </span>
            <fieldset disabled={basket.unsure}>
              <Stepper label={dish?.name ?? t("this dish")} min={0} max={20} value={item.quantity} onChange={(n) => setQuantity(item.id, n)} />
            </fieldset>
          </li>
        );
      })}
    </ul>
  );
}

/** What the server says the basket comes to, with GST. */
export function useQuote({ items }: Basket) {
  const sent = asSent(items);
  return useQuery<Sums, ApiError>({ queryKey: ["get", "quote", sent], enabled: sent.length > 0, queryFn: () => post<Sums>("/quote", { items: sent }), retry: false });
}

function SendToTable({ orderId, onClose }: { orderId: number; onClose: () => void }) {
  const { basket, count, save, clear } = useBasket(String(orderId));
  const go = useNavigate();
  const quote = useQuote(basket);
  const send = useAct(
    () => post<GuestOrder>(`/orders/${orderId}/send`, { key: basket.key, items: asSent(basket.items) }),
    () => {
      clear();
      onClose();
      go(`/orders/${orderId}`);
    },
  );
  const sendNow = () => send.mutate(undefined, { onError: (error) => save({ ...basket, unsure: ["offline", "server"].includes(error.code) }) });
  return (
    <div className="mt-3 grid gap-3">
      {quote.data && <SumsTable sums={quote.data} />}
      {basket.unsure ? <Unsure /> : <Problem error={send.error ?? quote.error} />}
      <Button kind="main" className="text-lg" disabled={send.isPending} onClick={sendNow}>
        {send.isPending ? t("Sending…") : many(count, "Send {n} dish to the kitchen", "Send {n} dishes to the kitchen")}
      </Button>
    </div>
  );
}

export function Unsure() {
  return (
    <p role="alert" className="rounded-md border border-bad px-3 py-2 text-bad">
      {t("The connection broke while sending. Send it again: we never get it twice.")}
    </p>
  );
}

const ToCheckout = () => (
  <div className="mt-3 grid">
    <Link to="/takeaway" className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-lg font-medium text-on-accent hover:brightness-110">
      {t("Go on with takeaway")}
    </Link>
  </div>
);
