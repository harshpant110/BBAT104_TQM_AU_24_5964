"use client";

import { SearchX, Search, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type RefObject } from "react";
import { activeSectionIndex, type MenuSection } from "@/lib/category-menu";
import { useI18n } from "@/lib/i18n/context";
import { cn } from "@/lib/utils";

type ScrollMode = "self" | "page";
/** Kiosk-size controls: at least 48 CSS px whatever the kiosk's root font scale is. */
const LARGE = "min-h-[max(48px,3rem)]";

const motion = (): ScrollBehavior =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
const scrollerOf = (mode: ScrollMode, root: HTMLElement) =>
  mode === "page" ? (document.scrollingElement ?? document.documentElement) : root;

/**
 * The one menu browser behind every ordering screen: search and a category bar that stay in view,
 * then every category under its own heading. The bar and the scroll position follow each other.
 *
 * `scroll="self"` scrolls inside this element (POS, takeaway, kiosk); `"page"` uses the window (table QR).
 * Pass memoized `sections`; the bar re-measures whenever they change.
 */
export function CategoryMenu<T extends { id: string }>({
  sections,
  renderItem,
  toolbar,
  placeholder,
  resetKey,
  scroll = "self",
  large,
  className,
  barClassName,
  gridClassName,
}: {
  sections: MenuSection<T>[];
  renderItem: (item: T) => React.ReactNode;
  toolbar: React.ReactNode;
  /** Shown instead of the sections when there are none (loading, empty menu, no search result). */
  placeholder?: React.ReactNode;
  /** Changing it (the search text) returns to the start of the menu. */
  resetKey?: string;
  scroll?: ScrollMode;
  large?: boolean;
  className?: string;
  barClassName?: string;
  gridClassName: string;
}) {
  const uid = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  // Lets keyboard focus stop below the sticky bar instead of underneath it.
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      rootRef.current?.style.setProperty("--menu-bar", `${barRef.current?.offsetHeight ?? 0}px`);
    });
    observer.observe(barRef.current!);
    return () => observer.disconnect();
  }, []);

  const lastKey = useRef(resetKey);
  useEffect(() => {
    if (lastKey.current === resetKey) return;
    lastKey.current = resetKey;
    const root = rootRef.current!;
    const scroller = scrollerOf(scroll, root);
    const start = scroll === "page" ? root.getBoundingClientRect().top + scroller.scrollTop : 0;
    if (scroller.scrollTop > start) scroller.scrollTo({ top: start, behavior: "auto" });
  }, [resetKey, scroll]);

  return (
    <div
      ref={rootRef}
      className={cn("min-w-0", scroll === "self" && "relative min-h-0 flex-1 overflow-y-auto overscroll-contain", className)}
    >
      <div ref={barRef} className={cn("sticky top-0 z-20 flex flex-col gap-2 border-b border-border bg-background pb-2", barClassName)}>
        {toolbar}
        {sections.length > 0 && (
          <CategoryBar sections={sections} rootRef={rootRef} barRef={barRef} scroll={scroll} large={large} />
        )}
      </div>
      {sections.length === 0
        ? placeholder
        : sections.map((section) => (
            <section key={section.id} data-menu-section={section.id} aria-labelledby={`${uid}-${section.id}`} className="pt-4 last:pb-4">
              <h2
                id={`${uid}-${section.id}`}
                tabIndex={-1}
                className={cn("mb-3 rounded font-semibold tracking-tight text-foreground [overflow-wrap:anywhere]", large ? "text-[1.5rem]" : "text-lg")}
              >
                {section.name}{" "}
                <span className="text-[0.8em] font-normal tabular-nums text-muted-foreground">{section.items.length}</span>
              </h2>
              <ul className={cn("grid gap-3 [&_:is(button,a)]:scroll-mt-[calc(var(--menu-bar,0px)+0.75rem)]", gridClassName)}>
                {section.items.map((item) => (
                  <li key={item.id} className="min-w-0">
                    {renderItem(item)}
                  </li>
                ))}
              </ul>
            </section>
          ))}
    </div>
  );
}

// Owns the active category, so scrolling re-renders this row and never the dishes.
function CategoryBar({
  sections,
  rootRef,
  barRef,
  scroll,
  large,
}: {
  sections: MenuSection<unknown>[];
  rootRef: RefObject<HTMLDivElement | null>;
  barRef: RefObject<HTMLDivElement | null>;
  scroll: ScrollMode;
  large?: boolean;
}) {
  const { t } = useI18n();
  const navRef = useRef<HTMLElement>(null);
  const [active, setActive] = useState<string>();
  const activeId = sections.some((s) => s.id === active) ? active : sections[0].id;
  // A tapped category stays highlighted while the page travels to it, and afterwards until the reader
  // scrolls again: a short last category may never reach the bar.
  const target = useRef<"moving" | "arrived" | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  const settleAfter = (ms: number) => {
    clearTimeout(settle.current);
    settle.current = setTimeout(() => { if (target.current) target.current = "arrived"; }, ms);
  };

  const measure = useCallback(() => {
    const root = rootRef.current!;
    const scroller = scrollerOf(scroll, root);
    // Distance from the scroller's content start to just under the sticky bar.
    const origin = (scroll === "page" ? 0 : root.getBoundingClientRect().top) + barRef.current!.offsetHeight - scroller.scrollTop;
    const headings = [...root.querySelectorAll<HTMLElement>("[data-menu-section]")];
    return {
      scroller,
      maxScroll: scroller.scrollHeight - scroller.clientHeight,
      ids: headings.map((el) => el.dataset.menuSection!),
      tops: headings.map((el) => el.getBoundingClientRect().top - origin),
    };
  }, [rootRef, barRef, scroll]);

  useEffect(() => {
    const root = rootRef.current!;
    const source = scroll === "page" ? window : root;
    const update = () => {
      if (target.current) return;
      const { scroller, maxScroll, ids, tops } = measure();
      setActive(ids[activeSectionIndex(tops, scroller.scrollTop, maxScroll)]);
    };
    const onScroll = () => {
      if (target.current === "moving") return settleAfter(150);
      target.current = null;
      update();
    };
    const takeOver = () => { target.current = null; };
    target.current = null;
    update();
    const resize = new ResizeObserver(update);
    resize.observe(root);
    source.addEventListener("scroll", onScroll, { passive: true });
    root.addEventListener("wheel", takeOver, { passive: true });
    root.addEventListener("touchmove", takeOver, { passive: true });
    return () => {
      clearTimeout(settle.current);
      resize.disconnect();
      source.removeEventListener("scroll", onScroll);
      root.removeEventListener("wheel", takeOver);
      root.removeEventListener("touchmove", takeOver);
    };
  }, [sections, measure, rootRef, scroll]);

  // Rect differences rather than offsetLeft, so it also works right-to-left.
  useEffect(() => {
    const nav = navRef.current!;
    const chip = nav.querySelector('[aria-current="true"]')!.getBoundingClientRect();
    const box = nav.getBoundingClientRect();
    nav.scrollBy({ left: chip.left + chip.width / 2 - box.left - box.width / 2, behavior: motion() });
  }, [activeId, sections]);

  const goTo = (id: string, fromKeyboard: boolean) => {
    const { scroller, ids, tops } = measure();
    const index = ids.indexOf(id);
    if (index < 0) return;
    target.current = "moving";
    settleAfter(600);
    setActive(id);
    scroller.scrollTo({ top: tops[index], behavior: motion() });
    // Keyboard users continue from the category they picked, not from the next category button.
    if (fromKeyboard) {
      rootRef.current!.querySelectorAll<HTMLElement>("[data-menu-section]")[index].querySelector("h2")!.focus({ preventScroll: true });
    }
  };

  return (
    <nav ref={navRef} aria-label={t("kiosk.menu.categories")} className="-mx-1 flex gap-2 overflow-x-auto overscroll-x-contain p-1 [scrollbar-width:thin]">
      {sections.map((s) => (
        <button
          key={s.id}
          type="button"
          title={s.name}
          aria-current={s.id === activeId ? "true" : undefined}
          onClick={(e) => goTo(s.id, e.detail === 0)}
          className={cn(
            "max-w-[16rem] shrink-0 touch-manipulation select-none truncate rounded-full border px-4 font-medium transition-colors",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            large ? cn(LARGE, "text-[1.1rem]") : "min-h-11 text-sm",
            s.id === activeId
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          {s.name}
        </button>
      ))}
    </nav>
  );
}

export function MenuSearch({
  value,
  onChange,
  label,
  placeholder = label,
  large,
  className,
  onKeyDown,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  large?: boolean;
  className?: string;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={cn("relative", className)}>
      <Search className="pointer-events-none absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <input
        ref={input}
        type="search"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        className={cn(
          "w-full select-text rounded-xl border border-input bg-card ps-10 pe-12 text-foreground placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden",
          "focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
          large ? cn(LARGE, "text-[1.15rem]") : "h-11 text-base md:text-sm",
        )}
      />
      {value && (
        <button
          type="button"
          aria-label={t("kiosk.menu.clearSearch")}
          onClick={() => {
            onChange("");
            input.current?.focus();
          }}
          className="absolute end-0 top-0 flex h-full w-11 items-center justify-center rounded-xl text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-5 w-5" aria-hidden />
        </button>
      )}
    </div>
  );
}

export function MenuEmpty({ message, onClear }: { message: string; onClear?: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-16 text-center text-muted-foreground">
      <SearchX className="h-8 w-8" aria-hidden />
      <p role="status" className="max-w-full text-base [overflow-wrap:anywhere]">{message}</p>
      {onClear && (
        <button type="button" onClick={onClear} className="min-h-11 rounded-full border border-border bg-card px-5 text-sm font-medium text-foreground hover:bg-muted">
          {t("kiosk.menu.clearSearch")}
        </button>
      )}
    </div>
  );
}
