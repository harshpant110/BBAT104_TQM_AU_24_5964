import { Clock3, Search, SearchX, UtensilsCrossed, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Category, Dish } from "./api";
import { FoodMark, when } from "./ui";
import { t } from "./words";

/* The menu as pictures under a row of categories: at the till, on the website, at a table and on the kiosk. */

const TABS = "shrink-0 rounded-full border px-4 font-medium whitespace-nowrap transition-colors";
const FINGER = "min-h-[max(48px,3rem)]"; // on a touch screen that stands in the restaurant

/** `inside`: it scrolls within its own box, otherwise with the page. `large`: for a touch screen. `top` stays above the categories. */
export function Catalogue({
  categories,
  inside,
  large,
  className = "",
  top,
  empty,
  grid = "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4",
  bar = "bg-background",
  card,
}: {
  categories: Pick<Category, "id" | "name" | "dishes">[];
  inside?: boolean;
  large?: boolean;
  className?: string;
  top?: ReactNode;
  empty?: ReactNode;
  grid?: string;
  bar?: string;
  card: (dish: Dish) => ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLElement>(null);
  const goingTo = useRef(0); // after a tap its category stays marked until the scrolling is over
  const [here, setHere] = useState<number>();
  const current = categories.some((one) => one.id === here) ? here : categories[0]?.id;
  const part = (id: number) => box.current?.querySelector<HTMLElement>(`[data-part="${id}"]`);

  useEffect(() => {
    const scrolls = inside ? box.current! : window;
    const look = () => {
      if (Date.now() < goingTo.current) return;
      const edge = head.current!.getBoundingClientRect().bottom + 24;
      const passed = categories.filter((one) => (part(one.id)?.getBoundingClientRect().top ?? Infinity) <= edge);
      setHere((passed.at(-1) ?? categories[0])?.id);
    };
    scrolls.addEventListener("scroll", look, { passive: true });
    return () => scrolls.removeEventListener("scroll", look);
  });
  useEffect(() => {
    const row = tabs.current,
      tab = row?.querySelector<HTMLElement>("[aria-current]");
    if (row && tab) row.scrollTo({ left: tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2, behavior: "smooth" });
  }, [current]);

  const jump = (id: number) => {
    goingTo.current = Date.now() + 900;
    setHere(id);
    const target = part(id)!,
      calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const by = target.getBoundingClientRect().top - head.current!.getBoundingClientRect().bottom;
    (inside ? box.current! : window).scrollBy({ top: by + 1, behavior: calm ? "auto" : "smooth" });
    target.querySelector("h2")!.focus({ preventScroll: true });
  };
  return (
    <div ref={box} className={inside ? `relative min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain ${className}` : `min-w-0 ${className}`}>
      <div ref={head} className={`sticky top-0 z-20 flex flex-col gap-2 border-b border-border pb-2 ${bar}`}>
        {top}
        {categories.length > 0 && (
          <nav
            ref={tabs}
            aria-label={t("Menu categories")}
            className="relative -mx-1 flex gap-2 overflow-x-auto overscroll-x-contain p-1 [scrollbar-width:none]"
          >
            {categories.map((one) => (
              <button
                key={one.id}
                type="button"
                aria-current={one.id === current || undefined}
                onClick={() => jump(one.id)}
                className={`${TABS} ${large ? `${FINGER} text-[1.1rem]` : "min-h-11 text-sm"} ${one.id === current ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground"}`}
              >
                {one.name}
              </button>
            ))}
          </nav>
        )}
      </div>
      {!categories.length && empty}
      {categories.map((one) => (
        <section key={one.id} data-part={one.id} aria-label={one.name} className="@container pt-4 last:pb-4">
          <h2 tabIndex={-1} className={`mb-3 font-semibold tracking-tight outline-none ${large ? "text-[1.5rem]" : "text-lg"}`}>
            {one.name} <span className="text-[0.8em] font-normal text-muted-foreground tabular-nums">{one.dishes.length}</span>
          </h2>
          <ul className={`grid gap-3 ${grid}`}>
            {one.dishes.map((dish) => (
              <li key={dish.id} className="min-w-0 scroll-mt-32">
                {card(dish)}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function SearchMenu({
  value,
  onChange,
  onEnter,
  label,
  more = "",
  large,
  className = "",
}: {
  more?: string;
  large?: boolean;
  value: string;
  onChange: (text: string) => void;
  onEnter?: () => void;
  label: string;
  className?: string;
}) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <div className={`relative ${className}`}>
      <Search className="pointer-events-none absolute start-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <input
        ref={field}
        type="search"
        aria-label={label}
        placeholder={label + more}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => event.key === "Enter" && onEnter?.()}
        className={`w-full rounded-xl border border-input bg-card ps-10 pe-11 outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-search-cancel-button]:hidden ${large ? `${FINGER} text-[1.15rem]` : "h-11 text-base md:text-sm"}`}
      />
      {value && (
        <button
          type="button"
          aria-label={t("Clear search")}
          onClick={() => (onChange(""), field.current?.focus())}
          className="absolute end-0 top-0 flex h-full w-11 items-center justify-center text-muted-foreground hover:text-foreground"
        >
          <X className="size-5" aria-hidden />
        </button>
      )}
    </div>
  );
}

export function NothingFound({ children, onClear }: { children: ReactNode; onClear?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-16 text-center text-muted-foreground">
      <SearchX className="size-8" aria-hidden />
      <p role="status" className="text-base break-words">
        {children}
      </p>
      {onClear && (
        <button
          type="button"
          onClick={onClear}
          className="min-h-11 rounded-full border border-border bg-card px-5 text-sm font-medium text-foreground hover:bg-muted"
        >
          {t("Clear search")}
        </button>
      )}
    </div>
  );
}

/** A dish that is off the menu for now, and when it comes back. */
export const pausedText = (dish: Pick<Dish, "is_available" | "returns_at"> | undefined) =>
  !dish || dish.is_available ? "" : dish.returns_at ? t("Paused until {time}", { time: when(dish.returns_at) }) : t("Sold out");

export const Paused = ({ text }: { text: string }) =>
  text ? (
    <span className="inline-flex w-fit items-center gap-1 rounded-md bg-warning/10 px-2 py-1 text-xs font-semibold text-warning">
      <Clock3 className="size-3.5 shrink-0" aria-hidden />
      {text}
    </span>
  ) : null;

/** The photo of a dish, or a fork and knife. */
export function DishPicture({
  src,
  thumb,
  sizes,
  className = "",
  icon = "size-6",
}: {
  src: string | null;
  thumb?: string | null;
  sizes?: string;
  className?: string;
  icon?: string;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const srcSet = thumb && src && thumb !== src ? `${thumb} 320w, ${src} 800w` : undefined;
  return (
    <span className={`flex shrink-0 items-center justify-center overflow-hidden bg-muted/60 text-muted-foreground/60 ${className}`}>
      {src && src !== broken ? (
        <img
          src={src}
          srcSet={srcSet}
          sizes={srcSet ? sizes : undefined}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setBroken(src)}
          className="size-full object-cover"
        />
      ) : (
        <UtensilsCrossed className={icon} aria-hidden />
      )}
    </span>
  );
}

export const CARD = "group flex h-full w-full flex-col overflow-hidden rounded-2xl border border-border bg-card text-start";

/** A dish to tap. */
export function DishTile({ dish, price, note, children, onPick }: { dish: Dish; price: string; note?: string; children?: ReactNode; onPick: () => void }) {
  const paused = pausedText(dish);
  return (
    <button
      type="button"
      disabled={Boolean(paused)}
      onClick={onPick}
      aria-label={[dish.name, price, paused].filter(Boolean).join(", ")}
      className={`${CARD} shadow-xs transition enabled:hover:-translate-y-0.5 enabled:hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none enabled:active:scale-[0.99] disabled:cursor-not-allowed`}
    >
      <span className="relative block aspect-square w-full">
        <DishPicture
          src={dish.photo}
          thumb={dish.photo_thumb}
          sizes="(max-width: 640px) 45vw, 220px"
          icon="size-8"
          className={`absolute inset-0 ${paused ? "opacity-50 grayscale" : ""}`}
        />
        <FoodMark type={dish.food_type} className="absolute start-2 top-2" />
        {paused && (
          <span className="absolute inset-x-2 bottom-2 flex rounded-md bg-card">
            <Paused text={paused} />
          </span>
        )}
      </span>
      <span className="flex w-full min-w-0 flex-1 flex-col gap-1 p-2.5">
        <span className="line-clamp-2 min-h-[2.75em] text-sm leading-snug font-medium break-words hyphens-auto">{dish.name}</span>
        <span className="mt-auto flex items-baseline justify-between gap-2">
          <span className="text-base font-semibold tabular-nums">{price}</span>
          {note && <span className="truncate text-[11px] text-muted-foreground tabular-nums">{note}</span>}
        </span>
        {children}
      </span>
    </button>
  );
}
