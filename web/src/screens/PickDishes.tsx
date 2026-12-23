import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import type { Dish, Menu, Order } from "../api";
import { useAct, useLive } from "../live";
import { Button, Check, Dialog, Field, FoodMark, Loading, PageHead, post, Problem, rupees, Stepper } from "../ui";
import { placeOf } from "./Orders";

type Item = { id: string; dish_id: number; quantity: number; options: number[]; note: string };
/* `unsure`: the connection broke while sending, so the kitchen may already have it. Until we know, nothing may change. */
type Cart = { key: string; items: Item[]; is_priority: boolean; unsure: boolean };
const empty = (): Cart => ({ key: crypto.randomUUID(), items: [], is_priority: false, unsure: false });

/** What the waiter has picked stays on this device until it is sent, also when the page reloads. */
function useCart(orderId: string) {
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
  const menu = useLive<Menu>("menu");
  const [cart, setCart] = useCart(orderId);
  const [text, setText] = useState("");
  const [choosing, setChoosing] = useState<Dish | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const send = useAct(
    () => post<Order>(`orders/${orderId}/send`, { key: cart.key, items: cart.items.map(({ id: _, ...item }) => item), is_priority: cart.is_priority }),
    () => {
      setCart(empty());
      go(`/orders/${orderId}`, { replace: true });
    },
  );
  function sendNow() {
    send.mutate(undefined, {
      onError: (error) => setCart({ ...cart, unsure: ["offline", "server"].includes(error.code) }),
    });
  }
  if (!menu.data || !order.data) return <Loading error={menu.error ?? order.error} />;

  const dishes = new Map(menu.data.categories.flatMap((category) => category.dishes).map((dish) => [dish.id, dish]));
  const priceOf = (item: Item) => {
    const dish = dishes.get(item.dish_id);
    if (!dish) return 0;
    const extras = dish.option_groups.flatMap((group) => group.options).filter((option) => item.options.includes(option.id));
    return (dish.price + extras.reduce((sum, option) => sum + option.price, 0)) * item.quantity;
  };
  const total = cart.items.reduce((sum, item) => sum + priceOf(item), 0);
  const count = cart.items.reduce((sum, item) => sum + item.quantity, 0);

  function add(dish: Dish, quantity: number, options: number[] = [], note = "") {
    const same = cart.items.find((item) => item.dish_id === dish.id && item.note === note && String(item.options) === String(options));
    setCart({
      ...cart,
      items: same
        ? cart.items.map((item) => (item === same ? { ...item, quantity: Math.min(99, item.quantity + quantity) } : item))
        : [...cart.items, { id: crypto.randomUUID(), dish_id: dish.id, quantity, options, note }],
    });
  }
  const setQuantity = (id: string, quantity: number) =>
    setCart({ ...cart, items: cart.items.flatMap((item) => (item.id !== id ? [item] : quantity ? [{ ...item, quantity }] : [])) });

  const wanted = text.trim().toLowerCase();
  const categories = menu.data.categories
    .map((category) => ({ ...category, dishes: category.dishes.filter((dish) => dish.name.toLowerCase().includes(wanted)) }))
    .filter((category) => category.dishes.length);

  const slip = (
    <div className="grid gap-3">
      {cart.items.length === 0 && <p className="text-quiet">Tap a dish to add it.</p>}
      <ul className="divide-y divide-line">
        {cart.items.map((item) => {
          const dish = dishes.get(item.dish_id);
          const gone = !dish?.is_available;
          return (
            <li key={item.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block font-medium">{dish?.name ?? "No longer on the menu"}</span>
                {gone && <span className="block text-base text-bad">{dish ? "Sold out" : "Remove it"}</span>}
                <span className="block text-base text-quiet">
                  {dish?.option_groups
                    .flatMap((group) => group.options)
                    .filter((option) => item.options.includes(option.id))
                    .map((option) => option.name)
                    .join(", ")}
                </span>
                {item.note && <span className="block text-base">“{item.note}”</span>}
                <span className="block text-base text-quiet tabular-nums">{rupees(priceOf(item))}</span>
              </span>
              <fieldset disabled={cart.unsure}>
                <Stepper label={dish?.name ?? "dish"} min={0} value={item.quantity} onChange={(n) => setQuantity(item.id, n)} />
              </fieldset>
            </li>
          );
        })}
      </ul>
      {cart.items.length > 0 && (
        <>
          <Check
            label="Priority"
            hint="Shown at the top of the kitchen screen."
            disabled={cart.unsure}
            checked={cart.is_priority}
            onChange={(event) => setCart({ ...cart, is_priority: event.target.checked })}
          />
          {cart.unsure ? (
            <p role="alert" className="rounded-md border border-bad px-3 py-2 text-bad">
              The connection broke while sending. Send again: the kitchen never gets it twice.
            </p>
          ) : (
            <Problem error={send.error} />
          )}
          <Button kind="main" className="text-lg" disabled={send.isPending} onClick={sendNow}>
            {send.isPending ? "Sending…" : `Send ${count} to the kitchen`}
          </Button>
        </>
      )}
    </div>
  );

  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_21rem] lg:gap-8">
      <div>
        <PageHead title={`Add to ${placeOf(order.data)}`}>
          <Button onClick={() => go(`/orders/${orderId}`)}>Back to the order</Button>
        </PageHead>
        <div className="sticky top-0 z-5 -mx-4 mb-4 border-b border-line bg-ground px-4 py-2 md:mx-0 md:px-0">
          <input type="search" className="control" aria-label="Search the menu" placeholder="Search the menu" value={text} onChange={(event) => setText(event.target.value)} />
          {!wanted && <CategoryBar categories={categories} />}
        </div>
        {categories.length === 0 && <p className="text-quiet">{wanted ? `Nothing on the menu matches “${text}”.` : "The menu is empty. A Manager adds dishes."}</p>}
        {categories.map((category) => (
          <section key={category.id} id={`category-${category.id}`} aria-label={category.name} className="mb-8 scroll-mt-32">
            <h2 className="mb-2">{category.name}</h2>
            <ul className="divide-y divide-line">
              {category.dishes.map((dish) => (
                <DishRow
                  key={dish.id}
                  dish={dish}
                  inCart={cart.items.filter((item) => item.dish_id === dish.id).reduce((sum, item) => sum + item.quantity, 0)}
                  busy={cart.unsure}
                  onAdd={() => (dish.option_groups.length ? setChoosing(dish) : add(dish, 1))}
                  onOpen={() => setChoosing(dish)}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>

      <aside aria-label="Picked dishes" className="max-lg:hidden">
        <div className="sticky top-8 max-h-[calc(100dvh-4rem)] overflow-y-auto rounded-lg border border-line bg-panel p-4">
          <h2 className="mb-2 flex justify-between">
            Picked <span className="tabular-nums">{rupees(total)}</span>
          </h2>
          {slip}
        </div>
      </aside>
      {count > 0 && (
        <div className="fixed inset-x-0 bottom-16 z-10 border-t border-line bg-panel p-3 lg:hidden md:bottom-0 md:left-54">
          <Button kind="main" className="flex w-full items-center justify-between text-lg" onClick={() => setReviewing(true)}>
            <span>
              {count} {count === 1 ? "dish" : "dishes"}, {rupees(total)}
            </span>
            <span>Check and send</span>
          </Button>
        </div>
      )}
      {reviewing && (
        <Dialog title={placeOf(order.data)} onClose={() => setReviewing(false)}>
          {slip}
          <div className="mt-3 grid">
            <Button onClick={() => setReviewing(false)}>Add more</Button>
          </div>
        </Dialog>
      )}
      {choosing && (
        <DishDialog
          dish={choosing}
          onClose={() => setChoosing(null)}
          onAdd={(quantity, options, note) => {
            add(choosing, quantity, options, note);
            setChoosing(null);
          }}
        />
      )}
    </div>
  );
}

function CategoryBar({ categories }: { categories: Menu["categories"] }) {
  const [current, setCurrent] = useState(categories[0]?.id);
  const bar = useRef<HTMLDivElement>(null);
  const tapped = useRef(0);
  useEffect(() => {
    // The category whose heading was the last to pass under the bar.
    const look = () => {
      // A category near the end cannot scroll all the way up. After a tap, the tapped one stays marked.
      if (Date.now() - tapped.current < 1000) return;
      const passed = categories.filter((category) => (document.getElementById(`category-${category.id}`)?.getBoundingClientRect().top ?? 1e9) < 160);
      setCurrent((passed.at(-1) ?? categories[0])?.id);
    };
    addEventListener("scroll", look, { passive: true });
    return () => removeEventListener("scroll", look);
  }, [categories]);
  useEffect(() => {
    const chip = bar.current?.querySelector<HTMLElement>("[aria-current]");
    if (chip && bar.current) bar.current.scrollTo({ left: chip.offsetLeft - 60, behavior: "smooth" });
  }, [current]);
  return (
    <div ref={bar} role="navigation" aria-label="Categories" className="relative mt-2 flex gap-1 overflow-x-auto">
      {categories.map((category) => (
        <button
          key={category.id}
          type="button"
          aria-current={category.id === current || undefined}
          onClick={() => {
            tapped.current = Date.now();
            setCurrent(category.id);
            document.getElementById(`category-${category.id}`)?.scrollIntoView({ behavior: "smooth" });
          }}
          className="min-h-10 rounded-md px-3 font-medium whitespace-nowrap text-quiet hover:bg-raised aria-[current]:bg-raised aria-[current]:text-accent"
        >
          {category.name}
        </button>
      ))}
    </div>
  );
}

export function DishPhoto({ dish, className = "size-16" }: { dish: { photo: string | null; name: string }; className?: string }) {
  if (!dish.photo) return null;
  return <img src={dish.photo} alt="" loading="lazy" className={`${className} aspect-square shrink-0 rounded-md object-cover`} />;
}

function DishRow({ dish, inCart, busy, onAdd, onOpen }: { dish: Dish; inCart: number; busy: boolean; onAdd: () => void; onOpen: () => void }) {
  const out = !dish.is_available;
  return (
    <li className="flex items-center gap-3 py-2.5">
      <button type="button" disabled={out || busy} onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label={`${dish.name}, options and note`}>
        <span className={out ? "opacity-40" : ""}>
          <DishPhoto dish={dish} />
        </span>
        <span className={`min-w-0 ${out ? "text-quiet" : ""}`}>
          <span className="flex items-center gap-2">
            <FoodMark type={dish.food_type} />
            <span className="font-medium">{dish.name}</span>
          </span>
          {dish.description && <span className="line-clamp-1 text-base text-quiet">{dish.description}</span>}
          <span className="block tabular-nums">
            {rupees(dish.price)}
            {dish.option_groups.length > 0 && <span className="text-quiet"> · choices</span>}
          </span>
        </span>
      </button>
      {out ? (
        <span className="text-quiet">Sold out</span>
      ) : (
        <Button disabled={busy} onClick={onAdd} aria-label={`Add ${dish.name}`} className={inCart ? "border-accent text-accent" : ""}>
          {inCart ? `${inCart} +` : "Add"}
        </Button>
      )}
    </li>
  );
}

function DishDialog({ dish, onClose, onAdd }: { dish: Dish; onClose: () => void; onAdd: (quantity: number, options: number[], note: string) => void }) {
  const [quantity, setQuantity] = useState(1);
  const [picked, setPicked] = useState<number[]>([]);
  const [note, setNote] = useState("");
  const extras = dish.option_groups.flatMap((group) => group.options).filter((option) => picked.includes(option.id));
  const price = (dish.price + extras.reduce((sum, option) => sum + option.price, 0)) * quantity;
  const missing = dish.option_groups.find((group) => group.options.filter((option) => picked.includes(option.id)).length < group.pick_min);
  return (
    <Dialog title={dish.name} onClose={onClose}>
      <div className="grid gap-5">
        {dish.description && <p className="text-quiet">{dish.description}</p>}
        {dish.option_groups.map((group) => {
          const mine = group.options.map((option) => option.id);
          const chosen = picked.filter((id) => mine.includes(id));
          const one = group.pick_max === 1 && group.pick_min === 1;
          return (
            <fieldset key={group.id}>
              <legend className="mb-1 font-semibold">
                {group.name} <span className="font-normal text-quiet">{howMany(group.pick_min, group.pick_max)}</span>
              </legend>
              {group.options.map((option) => (
                <Check
                  key={option.id}
                  type={one ? "radio" : "checkbox"}
                  name={one ? `group-${group.id}` : undefined}
                  label={
                    <>
                      {option.name}
                      {option.price > 0 && <span className="text-quiet"> +{rupees(option.price)}</span>}
                    </>
                  }
                  checked={picked.includes(option.id)}
                  disabled={!one && !picked.includes(option.id) && chosen.length >= group.pick_max}
                  onChange={() =>
                    setPicked(one ? [...picked.filter((id) => !mine.includes(id)), option.id] : picked.includes(option.id) ? picked.filter((id) => id !== option.id) : [...picked, option.id])
                  }
                />
              ))}
            </fieldset>
          );
        })}
        <Field label="Note for the kitchen (optional)" name="note" value={note} maxLength={200} autoComplete="off" onChange={(event) => setNote(event.target.value)} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Stepper label={dish.name} value={quantity} onChange={setQuantity} />
          <div className="flex gap-2">
            <Button onClick={onClose}>Close</Button>
            <Button kind="main" disabled={Boolean(missing)} onClick={() => onAdd(quantity, picked.toSorted((a, b) => a - b), note.trim())}>
              {missing ? `Choose ${missing.name}` : `Add, ${rupees(price)}`}
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

export function howMany(min: number, max: number) {
  if (min === max) return `choose ${min}`;
  return min ? `choose ${min} to ${max}` : max === 1 ? "optional" : `up to ${max}`;
}
