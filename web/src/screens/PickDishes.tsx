import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { type ApiError, call, type Dish, type Menu, newKey, type Order } from "../api";
import { CategoryBar, choicesOf, type Chosen, DishDialog, DishPhoto, hasChoices, priceOf, priceTag, put } from "../dishes";
import { useAct, useLive } from "../live";
import { useScanner } from "../scanner";
import { useMe } from "../session";
import { Button, Check, Dialog, Field, FoodMark, Loading, PageHead, post, Problem, rupees, Segments, Stepper } from "../ui";
import { placeOf } from "./Orders";
import { t } from "../words";

export type Item = Chosen & { id: string; dish_id: number };
/* `unsure`: the connection broke while sending, so the kitchen may already have it. Until we know, nothing may change. */
export type Cart = { key: string; items: Item[]; is_priority: boolean; unsure: boolean; when: "now" | "hold" | "time"; due_at: string; allergies: Record<string, string> | null };
export const empty = (): Cart => ({ key: newKey(), items: [], is_priority: false, unsure: false, when: "now", due_at: "", allergies: null });

/** What the waiter has picked stays on this device until it is sent, also when the page reloads. */
export function useCart(orderId: string) {
  const name = `cart:${orderId}`;
  const [cart, setCart] = useState<Cart>(() => {
    try {
      return { ...empty(), ...JSON.parse(localStorage.getItem(name) ?? "{}") };
    } catch {
      return empty();
    }
  });
  const save = (next: Cart) => {
    setCart(next);
    if (next.items.length) localStorage.setItem(name, JSON.stringify(next));
    else localStorage.removeItem(name);
  };
  return [cart, save] as const;
}

export function PickDishes() {
  const { orderId = "" } = useParams();
  const go = useNavigate();
  const order = useLive<Order>(`orders/${orderId}`);
  const [cart, setCart] = useCart(orderId);
  const send = useAct(
    () =>
      post<Order>(`orders/${orderId}/send`, {
        key: cart.key,
        items: wanted(cart),
        is_priority: cart.is_priority,
        hold: cart.when === "hold",
        due_at: cart.when === "time" ? cart.due_at || "?" : null,
        allergies: cart.allergies,
      }),
    () => {
      setCart(empty());
      go(`/orders/${orderId}`, { replace: true });
    },
  );
  if (!order.data) return <Loading error={order.error} />;
  return (
    <Picker
      cart={cart}
      setCart={setCart}
      title={placeOf(order.data)}
      next={t("Check and send")}
      seats={order.data.kind === "dine_in"}
      head={
        <PageHead title={t("Add to {data}", { data: placeOf(order.data) })}>
          <Button onClick={() => go(`/orders/${orderId}`)}>{t("Back to the order")}</Button>
        </PageHead>
      }
      foot={({ count }) => (
        <>
          <details open={cart.when !== "now" || cart.allergies !== null || undefined}>
            <summary className="min-h-11 py-2 font-medium text-accent">{t("Allergies, or send it later")}</summary>
            <fieldset disabled={cart.unsure} className="grid gap-4 pt-2 pb-3">
              <Allergies notes={cart.allergies ?? order.data!.allergies} seats={cart.items.flatMap((item) => item.seat ?? [])} onChange={(allergies) => setCart({ ...cart, allergies })} />
              <Segments
                label={t("When it goes to the kitchen")}
                value={cart.when}
                onChange={(when) => setCart({ ...cart, when })}
                options={[
                  { value: "now", name: t("Now") },
                  { value: "hold", name: t("Hold") },
                  { value: "time", name: t("At a time") },
                ]}
              />
              {cart.when === "hold" && <p className="text-base text-quiet">{t("The kitchen gets it when you send it on from the order.")}</p>}
              {cart.when === "time" && (
                <Field label={t("Goes to the kitchen at")} name="due_at" type="datetime-local" value={cart.due_at} error={send.error} onChange={(event) => setCart({ ...cart, due_at: event.target.value })} />
              )}
            </fieldset>
          </details>
          <SendProblem cart={cart} error={send.error} />
          <Button kind="main" className="text-lg" disabled={send.isPending} onClick={() => send.mutate(undefined, { onError: (error) => setCart(unsure(cart, error)) })}>
            {send.isPending ? t("Sending…") : cart.when === "now" ? t("Send {count} to the kitchen", { count }) : t("Order {count} for later", { count })}
          </Button>
        </>
      )}
    />
  );
}

/** One note for everybody at the table, and one for each seat that has dishes. */
export function Allergies({ notes, seats, onChange }: { notes: Record<string, string>; seats: number[]; onChange: (notes: Record<string, string>) => void }) {
  const known = new Set([...Object.keys(notes).filter(Boolean).map(Number), ...seats]);
  return ["", ...[...known].toSorted((a, b) => a - b).map(String)].map((seat) => (
    <Field
      key={seat}
      label={seat ? t("Allergies at seat {seat}", { seat }) : t("Allergies, for everybody")}
      name={`allergy_${seat}`}
      autoComplete="off"
      maxLength={500}
      value={notes[seat] ?? ""}
      hint={seat ? undefined : t("The kitchen sees it highlighted on every dish.")}
      onChange={(event) => onChange({ ...notes, [seat]: event.target.value })}
    />
  ));
}

/** What goes to the server. */
export const wanted = (cart: Cart) => cart.items.map(({ id: _, ...item }) => item);
/** After a broken connection the kitchen may already have it. Until we know, nothing may change. */
export const unsure = (cart: Cart, error: ApiError): Cart => ({ ...cart, unsure: ["offline", "server"].includes(error.code) });

export function SendProblem({ cart, error }: { cart: Cart; error: ApiError | null }) {
  if (!cart.unsure) return <Problem error={error} />;
  return (
    <p role="alert" className="rounded-md border border-bad px-3 py-2 text-bad">
      {t("The connection broke while sending. Send again: the kitchen never gets it twice.")}
    </p>
  );
}

/** How busy the kitchen is, so that nobody promises too much. */
function KitchenNow() {
  const { data } = useLive<{ new: number; cooking: number; ready: number; late: number }>("kitchen/now");
  if (!data || !(data.new + data.cooking + data.ready)) return null;
  return (
    <p className="mb-3 text-base text-quiet">
      {t("Kitchen: {new} new, {cooking} cooking, {ready} ready", data)}
      {data.late > 0 && <span className="text-bad">{t(", {late} late", { late: data.late })}</span>}
    </p>
  );
}

/** What each dish costs to make, for who runs the stock. */
function useCosts(on: boolean) {
  const { data } = useQuery({ queryKey: ["costs"], queryFn: () => call<{ dishes: { id: number; cost?: string | null }[] }>("GET", "stock/recipes", undefined, true), enabled: on, staleTime: 300_000 });
  return new Map(data?.dishes.map((dish) => [dish.id, Number(dish.cost ?? 0)]));
}

type PickerProps = {
  cart: Cart;
  setCart: (cart: Cart) => void;
  head: ReactNode;
  /** The heading over the picked dishes on a phone, and the button that opens them. */
  title: string;
  next: string;
  /** Dishes can be given to a seat at the table. */
  seats?: boolean;
  /** The menu this device took along, for selling without a connection. The kitchen gets nothing then. */
  own?: Menu;
  foot: (picked: { count: number; total: number }) => ReactNode;
};
/** The menu on one side and what is picked on the other. */
export function Picker({ cart, setCart, head, title, next, seats = false, own, foot }: PickerProps) {
  const live = useLive<Menu>("menu", { on: !own });
  const menu = own ? { data: own, error: null } : live;
  const costs = useCosts(!own && useMe().permissions.includes("manage_stock"));
  const [text, setText] = useState("");
  const [choosing, setChoosing] = useState<Dish | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const dishes = new Map((menu.data?.categories ?? []).flatMap((category) => category.dishes).map((dish) => [dish.id, dish]));
  useScanner((code) => !choosing && addByCode(code));
  if (!menu.data) return <Loading error={menu.error} />;
  if (reviewing && !cart.items.length) setReviewing(false); // it was sent, or the last dish was taken off

  const total = cart.items.reduce((sum, item) => sum + priceOf(dishes.get(item.dish_id), item), 0);
  const count = cart.items.reduce((sum, item) => sum + item.quantity, 0);

  const add = (dish: Dish, chosen: Chosen = { quantity: 1, options: [], note: "" }) => setCart({ ...cart, items: put(cart.items, dish, chosen, 99) });
  const tap = (dish: Dish) => (hasChoices(dish) ? setChoosing(dish) : add(dish));
  const setQuantity = (id: string, quantity: number) =>
    setCart({ ...cart, items: cart.items.flatMap((item) => (item.id !== id ? [item] : quantity ? [{ ...item, quantity }] : [])) });

  const looked = text.trim().toLowerCase();
  const { courses } = menu.data;
  const categories = menu.data.categories
    .map((category) => ({ ...category, dishes: category.dishes.filter((dish) => `${dish.name} ${dish.code}`.toLowerCase().includes(looked)) }))
    .filter((category) => category.dishes.length);

  /** Scanned with a barcode scanner, or typed and Enter pressed. */
  function addByCode(typed: string) {
    const code = typed.trim().toLowerCase();
    const found = [...dishes.values()].find((dish) => code && [dish.barcode, dish.code].some((own) => own?.toLowerCase() === code));
    if (!found?.is_available || cart.unsure) return false;
    tap(found);
    return true;
  }
  const about = (dish: Dish | undefined, item: Item) =>
    [choicesOf(dish, item), item.seat && t("seat {seat}", { seat: item.seat }), item.course_id !== undefined && (courses.find((one) => one.id === item.course_id)?.name ?? t("at once"))].filter(Boolean).join(", ");

  const slip = (
    <div className="grid gap-3">
      {cart.items.length === 0 && <p className="text-quiet">{t("Tap a dish to add it.")}</p>}
      <ul className="divide-y divide-line">
        {cart.items.map((item) => {
          const dish = dishes.get(item.dish_id);
          const gone = !dish?.is_available;
          return (
            <li key={item.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block font-medium">{dish?.name ?? t("No longer on the menu")}</span>
                {gone && <span className="block text-base text-bad">{dish ? t("Sold out") : t("Remove it")}</span>}
                <span className="block text-base text-quiet">{about(dish, item)}</span>
                {item.note && <span className="block text-base">“{item.note}”</span>}
                <span className="block text-base text-quiet tabular-nums">{rupees(priceOf(dish, item))}</span>
              </span>
              <fieldset disabled={cart.unsure}>
                <Stepper label={dish?.name ?? t("dish")} min={0} max={dish?.per_kilo ? 1 : 99} value={item.quantity} onChange={(n) => setQuantity(item.id, n)} />
              </fieldset>
            </li>
          );
        })}
      </ul>
      {cart.items.length > 0 && (
        <>
          {!own && (
            <Check
              label={t("Priority")}
              hint={t("Shown at the top of the kitchen screen.")}
              disabled={cart.unsure}
              checked={cart.is_priority}
              onChange={(event) => setCart({ ...cart, is_priority: event.target.checked })}
            />
          )}
          {foot({ count, total })}
        </>
      )}
    </div>
  );

  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_21rem] lg:gap-8">
      <div>
        {head}
        {!own && <KitchenNow />}
        <div className="sticky top-0 z-5 -mx-4 mb-4 border-b border-line bg-ground px-4 py-2 md:mx-0 md:px-0">
          <input
            type="search"
            className="control"
            aria-label={t("Search the menu")}
            placeholder={t("Search the menu, or scan a barcode")}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => event.key === "Enter" && addByCode(text) && setText("")}
          />
          {!looked && <CategoryBar categories={categories} />}
        </div>
        {categories.length === 0 && <p className="text-quiet">{looked ? t("Nothing on the menu matches “{text}”.", { text }) : t("The menu is empty. A Manager adds dishes.")}</p>}
        {categories.map((category) => (
          <section key={category.id} id={`category-${category.id}`} aria-label={category.name} className="mb-8 scroll-mt-32">
            <h2 className="mb-2">{category.name}</h2>
            <ul className="divide-y divide-line">
              {category.dishes.map((dish) => (
                <DishRow
                  key={dish.id}
                  dish={dish}
                  cost={costs.get(dish.id)}
                  inCart={cart.items.filter((item) => item.dish_id === dish.id).reduce((sum, item) => sum + item.quantity, 0)}
                  busy={cart.unsure}
                  onAdd={() => tap(dish)}
                  onOpen={() => setChoosing(dish)}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>

      <aside aria-label={t("Picked dishes")} className="max-lg:hidden">
        <div className="sticky top-8 max-h-[calc(100dvh-4rem)] overflow-y-auto rounded-lg border border-line bg-panel p-4">
          <h2 className="mb-2 flex justify-between">
            {t("Picked")} <span className="tabular-nums">{rupees(total)}</span>
          </h2>
          {slip}
        </div>
      </aside>
      {count > 0 && (
        <div className="fixed inset-x-0 bottom-16 z-10 border-t border-line bg-panel p-3 lg:hidden md:bottom-0 md:left-54">
          <Button kind="main" className="flex w-full items-center justify-between text-lg" onClick={() => setReviewing(true)}>
            <span>
              {count} {count === 1 ? t("dish") : t("dishes")}, {rupees(total)}
            </span>
            <span>{next}</span>
          </Button>
        </div>
      )}
      {reviewing && (
        <Dialog title={title} onClose={() => setReviewing(false)}>
          {slip}
          <div className="mt-3 grid">
            <Button onClick={() => setReviewing(false)}>{t("Add more")}</Button>
          </div>
        </Dialog>
      )}
      {choosing && (
        <DishDialog
          dish={choosing}
          onClose={() => setChoosing(null)}
          staff={{ courses: own ? [] : courses, seats }}
          onAdd={(chosen) => {
            add(choosing, chosen);
            setChoosing(null);
          }}
        />
      )}
    </div>
  );
}

function DishRow({ dish, cost, inCart, busy, onAdd, onOpen }: { dish: Dish; cost?: number; inCart: number; busy: boolean; onAdd: () => void; onOpen: () => void }) {
  const out = !dish.is_available;
  return (
    <li className="flex items-center gap-3 py-2.5">
      <button type="button" disabled={out || busy} onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label={t("{name}, options and note", { name: dish.name })}>
        <span className={`shrink-0 ${out ? "opacity-40" : ""}`}>
          <DishPhoto dish={dish} />
        </span>
        <span className={`min-w-0 ${out ? "text-quiet" : ""}`}>
          <span className="flex items-center gap-2">
            <FoodMark type={dish.food_type} />
            <span className="font-medium">{dish.name}</span>
          </span>
          {dish.description && <span className="line-clamp-1 text-base text-quiet">{dish.description}</span>}
          <span className="block tabular-nums">
            {priceTag(dish)}
            {(dish.option_groups.length > 0 || dish.picks_max !== null) && <span className="text-quiet"> {t("· choices")}</span>}
            {cost ? <span className="text-base text-quiet"> · {t("costs {cost}", { cost: rupees(Math.round(cost)) })}</span> : null}
          </span>
        </span>
      </button>
      {out ? (
        <span className="text-quiet">{t("Sold out")}</span>
      ) : (
        <Button disabled={busy} onClick={onAdd} aria-label={t("Add {name}", { name: dish.name })} className={inCart ? "border-accent text-accent" : ""}>
          {inCart ? `${inCart} +` : t("Add")}
        </Button>
      )}
    </li>
  );
}

