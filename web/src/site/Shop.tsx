/* Choosing dishes on the takeaway page and on the kiosk: the menu as large cards, and beside it what was chosen. */
import { Check, LoaderCircle, Minus, Plus, ShoppingBag, Trash2, UtensilsCrossed } from "lucide-react";
import { type ComponentProps, type ReactNode, useDeferredValue, useEffect, useRef, useState } from "react";
import type { Dish } from "../api";
import { Catalogue, DishPicture, NothingFound, Paused, pausedText, SearchMenu } from "../catalogue";
import { type Chosen, choicesOf, hasChoices, priceOf, usePicks } from "../dishes";
import { FoodMark, rupees } from "../ui";
import { many, t } from "../words";
import type { Basket, GuestMenu, Item, Site } from "./data";
import { Allergens, priceNote } from "./parts";

// ---------------------------------------------------------------- controls for fingers

export const FINGER =
  "min-h-[max(48px,3rem)] min-w-[max(48px,3rem)] touch-manipulation select-none focus-visible:ring-4 focus-visible:ring-ring/40 focus-visible:outline-none motion-reduce:transition-none";
const LOOKS = {
  main: "bg-primary text-primary-foreground disabled:bg-primary/50 hover:bg-primary/90",
  plain: "border-2 border-border bg-card hover:bg-secondary",
  danger: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
};
export function Big({
  look = "main",
  large,
  busy,
  className = "",
  children,
  ...props
}: ComponentProps<"button"> & { look?: keyof typeof LOOKS; large?: boolean; busy?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      disabled={props.disabled || busy}
      aria-busy={busy || undefined}
      className={`inline-flex items-center justify-center gap-2 rounded-2xl px-5 font-semibold transition-colors active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60 ${FINGER} ${large ? "py-4 text-[1.35rem]" : "py-2 text-[1.1rem]"} ${LOOKS[look]} ${className}`}
    >
      <LoaderCircle className={`size-5 animate-spin motion-reduce:animate-none ${busy ? "" : "hidden"}`} aria-hidden />
      {children}
    </button>
  );
}
export const Round = ({ label, ...props }: ComponentProps<"button"> & { label: string }) => (
  <button
    type="button"
    aria-label={label}
    title={label}
    className={`inline-flex items-center justify-center rounded-full border-2 border-border bg-card hover:bg-secondary active:scale-95 disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-5 ${FINGER}`}
    {...props}
  />
);

const NOTICES = { error: "border-destructive/50 bg-destructive/10", warning: "border-warning/60 bg-warning/10", info: "border-border bg-secondary" };
export function Notice({ kind, title, action, children }: { kind: keyof typeof NOTICES; title: string; action?: ReactNode; children?: ReactNode }) {
  return (
    <div
      role={kind === "error" ? "alert" : "status"}
      className={`flex items-center justify-between gap-4 rounded-2xl border-2 p-4 leading-snug ${NOTICES[kind]}`}
    >
      <div className="min-w-0">
        <p className="text-[1.15rem] font-semibold">{title}</p>
        {children && <p className="mt-1 text-[1rem] text-muted-foreground">{children}</p>}
      </div>
      {action}
    </div>
  );
}

// ---------------------------------------------------------------- the basket and the menu as it is now

/** Whether a dish in the basket can still be had the way it was chosen, now or after a pause. */
function isThere(dish: Dish | undefined, item: Item) {
  if (!dish) return false;
  const options = dish.option_groups.flatMap((group) => group.options.map((option) => option.id));
  const parts = dish.parts.filter((part) => part.is_available).map((part) => part.dish_id);
  return (
    item.options.every((id) => options.includes(id)) &&
    (item.picks ?? []).every((id) => parts.includes(id)) &&
    (item.portion !== "half" || dish.half_price !== null)
  );
}

export type Shelf = ReturnType<typeof useShelf>;
/** Brings the basket together with the menu. What has left the menu leaves the basket too, and `gone` names it.
 *  A dish that is only paused stays, and the order waits until the guest takes it out. */
export function useShelf(menu: GuestMenu | undefined, basket: Basket, save: (basket: Basket) => void) {
  const dishes = new Map((menu?.categories ?? []).flatMap((category) => category.dishes).map((dish) => [dish.id, dish]));
  const names = useRef(new Map<number, string>());
  const [gone, setGone] = useState<string[]>([]);
  for (const [id, dish] of dishes) names.current.set(id, dish.name);
  // While an order may be on its way, nothing in it may change.
  const lost = menu && !basket.unsure ? basket.items.filter((item) => !isThere(dishes.get(item.dish_id), item)) : [];
  useEffect(() => {
    if (!lost.length) return;
    setGone((before) => [...new Set([...before, ...lost.map((item) => names.current.get(item.dish_id) ?? t("One dish"))])]);
    save({ ...basket, items: basket.items.filter((item) => !lost.includes(item)) });
  }, [lost.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = basket.items.map((item) => {
    const dish = dishes.get(item.dish_id);
    const amount = priceOf(dish, item);
    return {
      item,
      dish,
      amount,
      paused: pausedText(dish),
      name: dish?.name ?? names.current.get(item.dish_id) ?? "",
      chosen: choicesOf(dish, item),
      each: amount / item.quantity,
      declared: [dish, ...(dish?.option_groups.flatMap((group) => group.options.filter((option) => item.options.includes(option.id))) ?? [])],
    };
  });
  return {
    dishes,
    rows,
    gone,
    total: rows.reduce((sum, row) => sum + row.amount, 0),
    blocked: !basket.unsure && rows.some((row) => row.paused),
    countOf: (dish: Dish) => basket.items.filter((item) => item.dish_id === dish.id).reduce((sum, item) => sum + item.quantity, 0),
  };
}

export function BasketRows({ rows, locked, onChange }: { rows: Shelf["rows"]; locked?: boolean; onChange: (id: string, quantity: number) => void }) {
  return (
    <ul className="divide-y divide-border">
      {rows.map(({ item: { id, quantity, gross_grams }, name, chosen, amount, each, paused, declared }) => (
        <li key={id} className="grid gap-1.5 py-3.5">
          <p className="flex items-start justify-between gap-4 text-[1.15rem] leading-snug font-semibold">
            <span className="min-w-0 wrap-anywhere">
              <bdi>{name}</bdi>
            </span>
            <span className="shrink-0 font-bold tabular-nums">{rupees(amount)}</span>
          </p>
          {chosen && <p className="text-[0.95rem] leading-snug text-muted-foreground">{chosen}</p>}
          <Allergens of={declared} />
          <Paused text={paused} />
          <div className="flex items-center justify-between gap-3">
            <span className="text-[1rem] text-muted-foreground tabular-nums">
              {quantity} × {rupees(each)}
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <Round
                label={quantity > 1 ? t("Less {name}", { name }) : t("Remove {name}", { name })}
                disabled={locked}
                onClick={() => onChange(id, quantity - 1)}
              >
                {quantity > 1 ? <Minus /> : <Trash2 />}
              </Round>
              <output className="w-8 text-center text-[1.35rem] font-bold tabular-nums">{quantity}</output>
              <Round
                label={t("More {name}", { name })}
                disabled={locked || Boolean(gross_grams || paused) || quantity >= 20}
                onClick={() => onChange(id, quantity + 1)}
              >
                <Plus />
              </Round>
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}
export const items = (n: number) => many(n, "{n} item", "{n} items");

// ---------------------------------------------------------------- the menu

/** A dish as a card with its own button. On a phone it lies on its side. */
export function DishCard({ dish, large, children }: { dish: Dish; large?: boolean; children: ReactNode }) {
  const [whole, setWhole] = useState(false);
  const paused = pausedText(dish);
  const about = `text-start text-sm leading-snug text-muted-foreground ${whole ? "" : "line-clamp-2"}`;
  return (
    <article className="flex size-full min-w-0 overflow-hidden rounded-2xl border border-border bg-card p-2.5 shadow-sm sm:flex-col sm:p-0">
      <div className="relative aspect-square w-28 shrink-0 self-start overflow-hidden rounded-xl sm:w-full sm:rounded-none">
        <DishPicture
          src={dish.photo}
          thumb={dish.photo_thumb}
          sizes="(max-width: 640px) 112px, 260px"
          icon="size-8"
          className={`size-full ${paused ? "opacity-50 grayscale" : ""}`}
        />
        <FoodMark type={dish.food_type} className="absolute start-2 top-2" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5 ps-3 sm:p-3">
        <h3 title={dish.name} className="text-base leading-snug font-semibold wrap-anywhere sm:line-clamp-2">
          <bdi>{dish.name}</bdi>
        </h3>
        <Paused text={paused} />
        {dish.description.length > 60 ? (
          <button type="button" aria-expanded={whole} onClick={() => setWhole(!whole)} className={about}>
            <bdi>{dish.description}</bdi>
          </button>
        ) : (
          dish.description && (
            <p className={about}>
              <bdi>{dish.description}</bdi>
            </p>
          )
        )}
        <Allergens of={[dish]} />
        <div className={`mt-auto flex w-full flex-wrap items-center justify-between gap-2 pt-1 ${large ? "" : "text-base"}`}>
          <span className="text-lg font-bold tabular-nums">{dish.per_kilo ? t("{price} / kg", { price: rupees(dish.price) }) : rupees(dish.price)}</span>
          {children}
        </div>
      </div>
    </article>
  );
}
export const CARDS = "sm:grid-cols-[repeat(auto-fill,minmax(13rem,1fr))]";

/** The dishes that fit what somebody typed, and what to say when there are none. `showAll` takes back a choice such as "Veg only". */
export function useSearch(menu: GuestMenu | undefined, fits?: (dish: Dish) => boolean, showAll?: () => void) {
  const [text, setText] = useState("");
  const wanted = useDeferredValue(text.trim().toLowerCase());
  return {
    text,
    setText: (next: string) => setText(next.slice(0, 40)),
    categories: (menu?.categories ?? [])
      .map((one) => ({
        ...one,
        dishes: one.dishes.filter((dish) => (!fits || fits(dish)) && `${dish.name} ${dish.description}`.toLowerCase().includes(wanted)),
      }))
      .filter((one) => one.dishes.length),
    nothing:
      wanted || (fits && showAll) ? (
        <NothingFound onClear={() => (setText(""), showAll?.())}>{t("No results for “{text}”", { text: wanted ? text.trim() : t("Veg only") })}</NothingFound>
      ) : (
        <NothingFound>{showAll ? t("Our menu will appear here soon.") : t("Nothing is available right now")}</NothingFound>
      ),
  };
}

/** Tells the guest what left the menu, and with it their order. */
export const Gone = ({ names }: { names: string[] }) =>
  names.length > 0 && (
    <div className="px-4 pt-3">
      <Notice kind="warning" title={t("No longer available: {names}. We removed it from your order.", { names: names.join(", ") })} />
    </div>
  );

type OrderingProps = {
  site: Site;
  menu: GuestMenu;
  shelf: Shelf;
  count: number;
  header: ReactNode;
  fits?: (dish: Dish) => boolean;
  onAdd: (dish: Dish, chosen?: Chosen) => void;
  onChange: (id: string, quantity: number) => void;
  onReview: () => void;
};
/** The whole screen: the menu, and what was chosen in a column beside it or, on a phone, in a bar below. */
export function Ordering({ site, menu, shelf, count, header, fits, onAdd, onChange, onReview }: OrderingProps) {
  const { text, setText, categories, nothing } = useSearch(menu, fits);
  const [picking, setPicking] = useState(0);
  const dish = shelf.dishes.get(picking);
  const later = site.tax.gst && !site.tax.inside && shelf.total > 0;
  const review = (className = "") => (
    <Big large className={className} disabled={!count} onClick={onReview}>
      {t("Review order")}
    </Big>
  );
  return (
    <div className="flex h-full flex-col">
      {header}
      <Gone names={shelf.gone} />
      <h1 className="sr-only">{t("Menu")}</h1>
      <div className="flex min-h-0 flex-1">
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          <Catalogue
            inside
            large
            className="px-3"
            bar="-mx-3 bg-background px-3 pt-3"
            grid={CARDS}
            categories={categories}
            empty={nothing}
            top={<SearchMenu large label={t("Search the menu")} value={text} onChange={setText} />}
            card={(one) => (
              <DishCard dish={one} large>
                <Big
                  disabled={!one.is_available}
                  aria-label={t("Add {dish}", { dish: one.name })}
                  onClick={() => (hasChoices(one) ? setPicking(one.id) : onAdd(one))}
                >
                  <Plus className="size-5" aria-hidden /> {t("Add")}
                  {shelf.countOf(one) > 0 && (
                    <span className="ms-1 rounded-full bg-primary-foreground/25 px-2 text-[0.95rem] tabular-nums">×{shelf.countOf(one)}</span>
                  )}
                </Big>
              </DishCard>
            )}
          />
        </main>
        <aside aria-label={t("Your order")} className="hidden w-[26rem] shrink-0 flex-col border-s border-border bg-card lg:flex">
          <h2 className="flex items-center gap-3 border-b border-border p-4 text-[1.5rem] font-bold">
            <ShoppingBag className="size-6 text-primary" aria-hidden /> {t("Your order")}
          </h2>
          <div className="min-h-0 flex-1 overflow-y-auto px-4">
            {count ? (
              <BasketRows rows={shelf.rows} onChange={onChange} />
            ) : (
              <p className="py-12 text-center text-[1.15rem] text-muted-foreground">{t("You haven't added anything yet")}</p>
            )}
          </div>
          <div className="grid gap-3 border-t border-border p-4">
            <div>
              <p className="flex items-baseline justify-between gap-3 text-[1.5rem] font-bold">
                <span className={later ? "text-[1.15rem]" : ""}>{later ? t("Subtotal before tax") : t("Subtotal")}</span>
                <span className="tabular-nums">{rupees(shelf.total)}</span>
              </p>
              {later && <p className="text-[0.95rem] text-muted-foreground">{priceNote(site)}</p>}
            </div>
            {review()}
          </div>
        </aside>
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-border bg-card p-3 lg:hidden">
        <p className="min-w-0 text-[1.5rem] font-bold tabular-nums">
          <span className="block text-[1rem] font-normal text-muted-foreground">{items(count)}</span>
          {rupees(shelf.total)}
          {later && <span className="text-[0.9rem] font-normal text-muted-foreground"> + GST</span>}
        </p>
        {review()}
      </div>
      {dish && (
        <PickLarge
          key={dish.id}
          dish={dish}
          onClose={() => setPicking(0)}
          onAdd={(chosen) => {
            onAdd(dish, chosen);
            setPicking(0);
          }}
        />
      )}
    </div>
  );
}

/** What a dish still needs to know, asked on a sheet with large tiles. */
function PickLarge({ dish, onClose, onAdd }: { dish: Dish; onClose: () => void; onAdd: (chosen: Chosen) => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const { portion, setPortion, picks, setPicks, options, flip, chosen, missing, said } = usePicks(dish);
  const [grams, setGrams] = useState("");
  const [problem, setProblem] = useState("");
  useEffect(() => box.current?.showModal(), []);
  const paused = pausedText(dish);
  const at = (next: () => void) => () => (setProblem(""), next());
  const confirm = () => {
    if (dish.per_kilo && !(Number(grams) > 0)) return setProblem(t("Enter a weight in grams"));
    if (missing) return setProblem(t("Choose at least {min} in “{name}”", missing));
    onAdd({ ...chosen, ...(dish.per_kilo && { gross_grams: Number(grams) }) });
  };
  const tile = (key: string | number, on: boolean, one: boolean, name: string, price: string, pick: () => void) => (
    <button
      key={key}
      type="button"
      role={one ? "radio" : "checkbox"}
      aria-checked={on}
      onClick={at(pick)}
      className={`flex items-center gap-3 rounded-2xl border-2 px-4 py-3 text-start text-[1.1rem] font-medium ${FINGER} ${on ? "border-primary bg-accent" : "border-border bg-card hover:bg-secondary"}`}
    >
      <span
        aria-hidden
        className={`flex size-6 shrink-0 items-center justify-center rounded-full border-2 ${on ? "border-primary bg-primary text-primary-foreground" : "border-input"}`}
      >
        {on && <Check className="size-4" />}
      </span>
      <span className="flex-1">{name}</span>
      {price && <span className="text-muted-foreground tabular-nums">{price}</span>}
    </button>
  );
  return (
    <dialog
      ref={box}
      aria-label={dish.name}
      onClose={onClose}
      className="m-auto w-full max-w-[min(44rem,calc(100%-3rem))] overflow-hidden rounded-3xl bg-card text-foreground shadow-2xl outline-none backdrop:bg-black/55"
    >
      <div className="flex max-h-[calc(100dvh-3rem)] flex-col">
        <div className="border-b border-border p-6">
          <h2 className="text-[1.75rem] leading-tight font-bold">{dish.name}</h2>
          <Paused text={paused} />
          <p className="text-[1.1rem] text-muted-foreground">{t("Choose your options")}</p>
        </div>
        <div className="grid min-h-0 flex-1 content-start gap-6 overflow-y-auto p-6">
          <Allergens of={said} className="text-[1rem]" />
          {dish.half_price !== null && (
            <Question title={t("Portion")}>
              {tile("half", portion === "half", true, t("Half"), rupees(dish.half_price), () => setPortion("half"))}
              {tile("full", portion === "", true, t("Full"), rupees(dish.price), () => setPortion(""))}
            </Question>
          )}
          {dish.per_kilo && (
            <Question title={t("Weight (grams)")}>
              <input
                inputMode="numeric"
                aria-label={t("Weight (grams)")}
                placeholder="250"
                value={grams}
                onChange={(event) => (setProblem(""), setGrams(event.target.value.replace(/\D/g, "").slice(0, 5)))}
                className="min-h-14 rounded-2xl border-2 border-input bg-background px-4 text-[1.25rem] tabular-nums focus-visible:ring-4 focus-visible:ring-ring focus-visible:outline-none"
              />
              {Number(grams) > 0 && (
                <span className="self-center text-[1.25rem] tabular-nums">{rupees(priceOf(dish, { ...chosen, gross_grams: Number(grams) }))}</span>
              )}
            </Question>
          )}
          {dish.picks_max !== null && (
            <Question title={dish.name} side={`${picks.length} · ${t("Up to {n}", { n: dish.picks_max })}`} one>
              {dish.parts.map(({ dish_id, name, is_available }) => {
                const n = picks.filter((id) => id === dish_id).length;
                return (
                  <div key={dish_id} className="flex items-center justify-between gap-3 rounded-2xl border-2 border-border px-4 py-3 text-[1.1rem] font-medium">
                    <span>
                      {name}
                      {!is_available && <span className="block text-sm text-warning">{t("Sold out")}</span>}
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <Big
                        look="plain"
                        aria-label={t("Less {name}", { name })}
                        disabled={!n}
                        onClick={at(() => setPicks(picks.toSpliced(picks.indexOf(dish_id), 1)))}
                      >
                        <Minus className="size-6" aria-hidden />
                      </Big>
                      <output className="w-10 text-center text-[1.25rem] font-semibold tabular-nums">{n}</output>
                      <Big
                        look="plain"
                        aria-label={t("More {name}", { name })}
                        disabled={!is_available || picks.length >= dish.picks_max!}
                        onClick={at(() => setPicks([...picks, dish_id]))}
                      >
                        <Plus className="size-6" aria-hidden />
                      </Big>
                    </span>
                  </div>
                );
              })}
            </Question>
          )}
          {dish.option_groups.map((group) => (
            <Question key={group.id} title={group.name} side={group.pick_min ? t("Required") : group.pick_max > 1 ? t("Up to {n}", { n: group.pick_max }) : ""}>
              {group.options.map(({ id, name, price }) =>
                tile(id, options.includes(id), group.pick_max === 1, name, price ? `+${rupees(price)}` : "", () => flip(group, id)),
              )}
            </Question>
          ))}
          {problem && (
            <p role="alert" className="text-[1.1rem] font-semibold text-destructive">
              {problem}
            </p>
          )}
        </div>
        <div className="flex gap-3 border-t border-border p-4">
          <Big look="plain" large className="flex-1" onClick={() => box.current?.close()}>
            {t("Cancel")}
          </Big>
          <Big large className="flex-2" disabled={Boolean(paused)} onClick={confirm}>
            {t("Add to order")}
          </Big>
        </div>
      </div>
    </dialog>
  );
}
const Question = ({ title, side, one, children }: { title: string; side?: string; one?: boolean; children: ReactNode }) => (
  <fieldset>
    <legend className="mb-3 text-[1.25rem] font-semibold">
      {title} <span className="ms-2 text-[1rem] font-normal text-muted-foreground">{side}</span>
    </legend>
    <div className={`grid gap-3 ${one ? "" : "sm:grid-cols-2"}`}>{children}</div>
  </fieldset>
);

/** Where nothing can be shown: a sign and a line in the middle of the page. */
export const Nothing = ({ icon: Icon = UtensilsCrossed, title, children }: { icon?: typeof UtensilsCrossed; title?: string; children: ReactNode }) => (
  <main className="mx-auto flex min-h-dvh max-w-lg flex-col items-center justify-center gap-4 p-6 text-center">
    <Icon className="size-10 text-muted-foreground" aria-hidden />
    {title && <h1 className="text-xl font-semibold">{title}</h1>}
    {children}
  </main>
);
