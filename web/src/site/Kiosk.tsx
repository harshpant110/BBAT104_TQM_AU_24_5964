import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router";
import type { Dish } from "../api";
import { CategoryBar, DishDialog, DishFacts, DishPhoto, hasChoices, priceOf, priceTag } from "../dishes";
import { Button, Dialog, FoodMark, Loading, Problem, rupees } from "../ui";
import { many, t } from "../words";
import { asSent, type GuestMenu, type Item, post, type Site, useAct, useBasket, useGet } from "./data";
import { FillScreen, LanguageChoice, useAwake, useNow } from "./device";
import { choose, useLanguage } from "./language";
import { BasketList, SoldOut, TaxNote, Unsure, useQuote, useShown } from "./Menu";
import { SumsTable } from "./Sums";

type Way = "dine_in" | "takeaway";
type KioskInfo = { name: string; logo: string | null; ways: Way[]; is_paused: boolean };
type Made = { number: number; total: number; waits: boolean };
const QUIET = 60; // seconds without a touch, then a warning
const WARNING = 15;
const NUMBER = 25; // the order number stays this long
const wayText = (way: Way) => (way === "dine_in" ? t("Eat here") : t("Take away"));

/** A touch screen in the restaurant. Nobody is signed in, so between two guests it forgets everything. */
export function KioskPage({ site }: { site: Site }) {
  const { code } = useParams();
  const info = useGet<KioskInfo>(`/kiosk/${code}`, 20);
  // Every guest gets a new page, so nothing of the last one is left.
  const [round, setRound] = useState(0);
  useAwake();
  if (!info.data || info.error?.code === "not_found") {
    return (
      <main className="grid min-h-dvh place-items-center p-8 text-2xl">
        <Loading error={info.error} />
      </main>
    );
  }
  return <Visit key={round} site={site} code={code!} info={info.data} isLost={info.isError} onEnd={() => setRound((n) => n + 1)} />;
}

function Visit({ site, code, info, isLost, onEnd }: { site: Site; code: string; info: KioskInfo; isLost: boolean; onEnd: () => void }) {
  const [begun, setBegun] = useState(false);
  const [way, setWay] = useState<Way | null>(null);
  const [made, setMade] = useState<Made | null>(null);
  const { clear } = useBasket("kiosk");
  const chosen = useLanguage();
  useEffect(() => {
    if (begun) return;
    const forget = setTimeout(() => void choose(undefined, false), QUIET * 1000); // somebody chose a language and went away
    return () => clearTimeout(forget);
  }, [begun, chosen]);
  const end = () => {
    clear();
    void choose(undefined, false); // the next guest starts in the language of the kiosk
    onEnd();
  };
  const begin = () => {
    clear(); // also after the screen was switched off halfway through an order
    setBegun(true);
    if (info.ways.length === 1) setWay(info.ways[0]!);
  };
  if (made) return <Number made={made} way={way!} onEnd={end} />;
  if (!begun) {
    const closed = isLost ? t("One moment, please. There is no connection. You can order at the counter.") : info.is_paused ? t("The kitchen is very busy. Please order at the counter.") : "";
    return (
      <main className="grid min-h-dvh place-content-center justify-items-center gap-8 p-8 text-center">
        {info.logo && <img src={info.logo} alt="" className="max-h-56 max-w-md object-contain" />}
        <h1 className="!text-6xl">{info.name}</h1>
        {closed ? (
          <p role="status" className="max-w-xl text-3xl">
            {closed}
          </p>
        ) : (
          <Button kind="main" className="!px-14 !py-8 !text-4xl" onClick={begin}>
            {t("Tap to order")}
          </Button>
        )}
        <LanguageChoice keep={false} className="!min-h-16 max-w-80 !text-2xl" />
        <div className="absolute end-4 bottom-4">
          <FillScreen />
        </div>
      </main>
    );
  }
  return (
    <>
      {way ? <Ordering site={site} code={code} name={info.name} way={way} onEnd={end} onMade={setMade} /> : <ChooseWay onChoose={setWay} onEnd={end} />}
      <StillThere onEnd={end} />
    </>
  );
}

function ChooseWay({ onChoose, onEnd }: { onChoose: (way: Way) => void; onEnd: () => void }) {
  return (
    <main className="grid min-h-dvh place-content-center justify-items-center gap-10 p-8 text-center">
      <h1 className="!text-5xl">{t("Where will you eat?")}</h1>
      <div className="grid gap-6 sm:grid-cols-2">
        {(["dine_in", "takeaway"] as const).map((way) => (
          <Button key={way} className="!px-14 !py-16 !text-4xl" onClick={() => onChoose(way)}>
            {wayText(way)}
          </Button>
        ))}
      </div>
      <Button className="!px-8 !text-xl" onClick={onEnd}>
        {t("Back to the start")}
      </Button>
    </main>
  );
}

/** Someone who walks away leaves nothing behind for the next guest. */
function StillThere({ onEnd }: { onEnd: () => void }) {
  const now = useNow();
  const touched = useRef(Date.now());
  const left = Math.ceil(QUIET + WARNING - (now - touched.current) / 1000);
  useEffect(() => {
    const touch = () => (touched.current = Date.now());
    const signs = ["pointerdown", "keydown", "wheel", "touchmove"] as const;
    for (const sign of signs) addEventListener(sign, touch, { passive: true, capture: true });
    return () => {
      for (const sign of signs) removeEventListener(sign, touch, { capture: true });
    };
  }, []);
  useEffect(() => {
    if (left <= 0) onEnd();
  }, [left <= 0]); // eslint-disable-line react-hooks/exhaustive-deps
  if (left > WARNING || left <= 0) return null;
  const stay = () => (touched.current = Date.now());
  return (
    <Dialog title={t("Are you still there?")} onClose={stay}>
      <p className="mb-6 text-xl">{t("We start again in {n} seconds, and your order is gone.", { n: left })}</p>
      <div className="flex flex-wrap justify-between gap-3">
        <Button className="!px-6 !py-4 !text-xl" onClick={onEnd}>
          {t("Start again")}
        </Button>
        <Button kind="main" className="!px-6 !py-4 !text-xl" onClick={stay}>
          {t("Go on with my order")}
        </Button>
      </div>
    </Dialog>
  );
}

/** Whether a dish in the basket can still be had the way it was chosen. */
function isThere(dish: Dish | undefined, item: Item) {
  if (!dish?.is_available) return false;
  const options = dish.option_groups.flatMap((group) => group.options.map((option) => option.id));
  const parts = new Set(dish.parts.filter((part) => part.is_available).map((part) => part.dish_id));
  return item.options.every((id) => options.includes(id)) && (item.picks ?? []).every((id) => parts.has(id)) && (item.portion !== "half" || dish.half_price !== null);
}

function Ordering({ site, code, name, way, onEnd, onMade }: { site: Site; code: string; name: string; way: Way; onEnd: () => void; onMade: (made: Made) => void }) {
  const menu = useGet<GuestMenu>("/menu?at_table=true", 15);
  const { basket, count, add, setQuantity, save } = useBasket("kiosk");
  const shown = useShown(menu.data?.categories ?? []);
  const [open, setOpen] = useState<Dish | null>(null);
  const [checking, setChecking] = useState(false);
  const [gone, setGone] = useState<string[]>([]);
  const names = useRef(new Map<number, string>());
  const dishes = new Map((menu.data?.categories ?? []).flatMap((category) => category.dishes).map((dish) => [dish.id, dish]));
  for (const [id, dish] of dishes) names.current.set(id, dish.name);

  // What sold out since the guest chose it leaves the basket, and the guest is told. Not while an order may be on its way.
  const lost = menu.data && !basket.unsure ? basket.items.filter((item) => !isThere(dishes.get(item.dish_id), item)) : [];
  useEffect(() => {
    if (!lost.length) return;
    setGone((before) => [...new Set([...before, ...lost.map((item) => names.current.get(item.dish_id) ?? t("One dish"))])]);
    save({ ...basket, items: basket.items.filter((item) => !lost.includes(item)) });
  }, [lost.length]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!menu.data) {
    return (
      <main className="p-8 text-xl">
        <Loading error={menu.error} />
      </main>
    );
  }
  const total = basket.items.reduce((sum, item) => sum + priceOf(dishes.get(item.dish_id), item), 0);
  const inBasket = (dish: Dish) => basket.items.filter((item) => item.dish_id === dish.id).reduce((sum, item) => sum + item.quantity, 0);
  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col px-5 text-lg">
      <header className="flex flex-wrap items-center justify-between gap-3 py-4">
        <h1>{checking ? t("Your order") : t("Menu")}</h1>
        <p className="me-auto text-xl text-quiet">
          {name}, {wayText(way).toLowerCase()}
        </p>
        <Button className="!px-6 !text-lg" onClick={onEnd}>
          {t("Start again")}
        </Button>
      </header>
      {checking ? (
        <Check code={code} way={way} dishes={dishes} setQuantity={setQuantity} onBack={() => setChecking(false)} onMade={onMade} onEnd={onEnd} />
      ) : (
        <main className="flex-1">
          <TaxNote site={site} />
          <div className="sticky top-0 z-5 -mx-5 mt-3 mb-5 border-b border-line bg-ground px-5 py-3">
            {shown.bar}
            {!shown.isSearching && shown.categories.length > 1 && <CategoryBar categories={shown.categories} />}
          </div>
          {shown.categories.length === 0 && <p>{t("Nothing on the menu fits. Search for something else, or show everything.")}</p>}
          {shown.categories.map((category) => (
            <section key={category.id} id={`category-${category.id}`} aria-label={category.name} className="mb-10 scroll-mt-40">
              <h2 className="mb-3 text-3xl">{category.name}</h2>
              <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {category.dishes.map((dish) => (
                  <Card key={dish.id} dish={dish} n={inBasket(dish)} onOpen={() => setOpen(dish)} onAdd={() => (hasChoices(dish) ? setOpen(dish) : add(dish))} />
                ))}
              </ul>
            </section>
          ))}
        </main>
      )}
      {!checking && count > 0 && (
        <div className="sticky bottom-0 z-10 -mx-5 border-t border-line bg-panel p-4">
          <Button kind="main" className="flex w-full items-center justify-between gap-4 !py-5 !text-2xl" onClick={() => setChecking(true)}>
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
            open.is_available && !open.per_kilo
              ? (chosen) => {
                  add(open, chosen);
                  setOpen(null);
                }
              : undefined
          }
        />
      )}
      {gone.length > 0 && !open && (
        <Dialog title={t("Just sold out")} onClose={() => setGone([])}>
          <p className="mb-6 text-xl">{t("{dishes}. We took it out of your order.", { dishes: gone.join(", ") })}</p>
          <div className="grid">
            <Button kind="main" className="!py-4 !text-xl" onClick={() => setGone([])}>
              {t("All right")}
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function Card({ dish, n, onOpen, onAdd }: { dish: Dish; n: number; onOpen: () => void; onAdd: () => void }) {
  const out = !dish.is_available;
  return (
    <li className={`flex flex-col overflow-hidden rounded-lg border bg-panel ${n ? "border-accent" : "border-line"}`}>
      <button type="button" onClick={onOpen} className={`flex flex-1 flex-col text-start ${out ? "opacity-60" : ""}`} aria-label={t("{dish}, more about it", { dish: dish.name })}>
        <DishPhoto dish={dish} className="!aspect-[3/2] w-full !rounded-none" />
        <span className="block p-4 pb-0">
          <span className="flex items-start gap-2 text-xl font-semibold">
            <span className="flex h-[1.5em] shrink-0 items-center">
              <FoodMark type={dish.food_type} />
            </span>
            {dish.name}
          </span>
          {dish.description && <span className="line-clamp-2 text-quiet"><bdi>{dish.description}</bdi></span>}
          <DishFacts dish={dish} />
        </span>
      </button>
      <div className="mt-auto flex items-center justify-between gap-3 p-4">
        <span className="font-semibold tabular-nums">{priceTag(dish)}</span>
        {out ? (
          <SoldOut dish={dish} />
        ) : dish.per_kilo ? (
          <span className="text-end text-quiet">{t("Order it at the counter")}</span>
        ) : (
          <Button onClick={onAdd} aria-label={t("Add {dish}", { dish: dish.name })} className={`!min-h-14 !px-6 !text-xl ${n ? "border-accent text-accent" : ""}`}>
            {n ? `${n} +` : t("Add")}
          </Button>
        )}
      </div>
    </li>
  );
}

type CheckProps = {
  code: string;
  way: Way;
  dishes: Map<number, Dish>;
  setQuantity: (id: string, n: number) => void;
  onBack: () => void;
  onMade: (made: Made) => void;
  onEnd: () => void;
};
/** The last look before it is sent. Sent again after a broken connection, it is still one order. */
function Check({ code, way, dishes, setQuantity, onBack, onMade, onEnd }: CheckProps) {
  const { basket, count, save, clear } = useBasket("kiosk");
  const quote = useQuote(basket, true);
  const send = useAct(
    () => post<Made>(`/kiosk/${code}/orders`, { key: basket.key, kind: way, items: asSent(basket.items), total: quote.data?.total ?? 0 }),
    (made) => {
      clear();
      onMade(made);
    },
  );
  const sendNow = () => send.mutate(undefined, { onError: (error) => save({ ...basket, unsure: ["offline", "server"].includes(error.code) }) });
  return (
    <main className="grid flex-1 content-start gap-8 pb-8 md:grid-cols-[1.3fr_1fr]">
      <section aria-label={t("Dishes")}>
        <BasketList basket={basket} dishes={dishes} setQuantity={setQuantity} />
        <Button className="mt-5 !px-6 !py-3 !text-lg" disabled={basket.unsure} onClick={onBack}>
          {t("Add more")}
        </Button>
      </section>
      <section aria-label={t("Total")} className="grid content-start gap-5">
        {count > 0 && (quote.data ? <SumsTable sums={quote.data} /> : <Loading error={quote.error} />)}
        <p className="text-xl">{t("You get a number and pay at the counter.")}</p>
        {basket.unsure ? <Unsure /> : <Problem error={send.error} />}
        <Button kind="main" className="!py-6 !text-2xl" disabled={send.isPending || !count || !quote.data} onClick={sendNow}>
          {send.isPending ? t("Sending…") : basket.unsure ? t("Send it again") : t("Send the order")}
        </Button>
        {basket.unsure && (
          <Button className="!py-3 !text-lg" disabled={send.isPending} onClick={onEnd}>
            {t("Start again")}
          </Button>
        )}
      </section>
    </main>
  );
}

function Number({ made, way, onEnd }: { made: Made; way: Way; onEnd: () => void }) {
  const [since] = useState(() => Date.now());
  const isOver = useNow() - since > NUMBER * 1000;
  useEffect(() => {
    if (isOver) onEnd();
  }, [isOver]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <main className="grid min-h-dvh place-content-center justify-items-center gap-6 p-8 text-center">
      <p className="text-3xl text-quiet">{wayText(way)}</p>
      <h1 className="grid gap-2 !text-4xl">
        {t("Your order number")} <strong className="text-[min(14rem,30vw)] leading-none font-bold tracking-tight text-accent tabular-nums">{made.number}</strong>
      </h1>
      <p className="max-w-2xl text-3xl">{t("Please pay {total} at the counter.", { total: rupees(made.total) })}</p>
      {made.waits && <p className="max-w-2xl text-2xl text-quiet">{t("We start cooking once somebody there has seen it.")}</p>}
      <Button className="mt-4 !px-12 !py-5 !text-2xl" onClick={onEnd}>
        {t("Done")}
      </Button>
    </main>
  );
}
