"use client";

import type { PublicMenuItem } from "@nodedr-restaurant/types";
import { Leaf } from "lucide-react";
import Link from "next/link";
import { useDeferredValue, useMemo, useState } from "react";
import { CategoryMenu, MenuEmpty, MenuSearch } from "@/components/menu/category-menu";
import { VegMark } from "@/components/menu/menu-item-card";
import { MenuItemImage } from "@/components/menu/menu-item-image";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { dishMatches, filterSections } from "@/lib/category-menu";
import { formatCurrency } from "@/lib/format";
import { useI18n } from "@/lib/i18n/context";
import { LOCALE_TAGS } from "@/lib/i18n/locales";
import { cn } from "@/lib/utils";
import { CustomerAllergens } from "@/components/allergens/customer-allergens";
import { guestPriceNote } from "@/components/order/guest-bill";
import { CTA_WINE, PageTitle } from "./parts";
import { usePublicMenu } from "./use-public-restaurant";

/** The whole menu in the restaurant's saved order. Reading only: ordering starts from Order online. */
export function MenuPage() {
  const { t, locale } = useI18n();
  const { data, isLoading, isError, refetch } = usePublicMenu();
  const [query, setQuery] = useState("");
  const [vegOnly, setVegOnly] = useState(false);
  const [shown, setShown] = useState<PublicMenuItem | null>(null);
  const needle = useDeferredValue(query.trim());
  const sections = useMemo(
    () => filterSections(data?.categories ?? [], (i) => (!vegOnly || !!i.isVeg) && dishMatches(i, needle)),
    [data, needle, vegOnly],
  );
  const note = guestPriceNote(t, data);
  const price = (n: string) => formatCurrency(n, data?.currency, LOCALE_TAGS[locale]);

  return (
    <>
      <PageTitle title={t("site.menu")}>
        <p>{t("Tap a dish for its details and options.")}</p>
        {note && <p>{note}</p>}
      </PageTitle>
      <div className="mx-auto max-w-6xl px-5 pb-20 sm:px-8">
        <CategoryMenu
          scroll="page"
          sections={sections}
          resetKey={`${needle}|${vegOnly}`}
          className="[&_h2]:mt-6 [&_h2]:font-display [&_h2]:text-3xl [&_h2]:text-primary"
          barClassName="-mx-5 px-5 pt-3 sm:-mx-8 sm:px-8"
          gridClassName="md:grid-cols-2 md:gap-x-12"
          toolbar={
            <div className="flex gap-2">
              <MenuSearch className="min-w-0 flex-1" value={query} onChange={(v) => setQuery(v.slice(0, 40))} label={t("kiosk.menu.search")} />
              <button
                type="button"
                aria-pressed={vegOnly}
                onClick={() => setVegOnly((v) => !v)}
                className={cn(
                  "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border px-3.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring",
                  vegOnly ? "border-success bg-success/10" : "border-input bg-card",
                )}
              >
                <Leaf className="h-4 w-4 text-success" aria-hidden /> {t("takeaway.vegOnly")}
              </button>
            </div>
          }
          placeholder={
            isLoading ? (
              <div className="my-8 h-64 animate-pulse rounded-md bg-muted" aria-busy="true" />
            ) : isError ? (
              <div className="flex flex-col items-center gap-3 py-16 text-center">
                <p role="alert">{t("site.loadError")}</p>
                <button type="button" className={CTA_WINE} onClick={() => void refetch()}>{t("site.retry")}</button>
              </div>
            ) : needle || vegOnly ? (
              <MenuEmpty message={t("kiosk.menu.searchNone", { query: needle || t("takeaway.vegOnly") })} onClear={() => { setQuery(""); setVegOnly(false); }} />
            ) : (
              <MenuEmpty message={t("site.menuEmpty")} />
            )
          }
          renderItem={(i) => (
            <button
              type="button"
              onClick={() => setShown(i)}
              className="group flex w-full items-start gap-4 border-b border-border py-4 text-start focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring"
            >
              <MenuItemImage src={i.thumbnailUrl ?? i.imageUrl} alt="" className="h-24 w-24 rounded-md sm:h-28 sm:w-28" iconClassName="h-7 w-7" />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex items-start gap-2">
                  <VegMark isVeg={!!i.isVeg} label={t(i.isVeg ? "site.veg" : "site.nonVeg")} className="mt-0.5" />
                  <span className="min-w-0 flex-1 text-lg font-medium leading-snug group-hover:text-primary">{i.name}</span>
                  <span className="shrink-0 text-lg tabular-nums text-primary">{price(i.price)}</span>
                </span>
                {i.description && <span className="line-clamp-2 text-muted-foreground">{i.description}</span>}
                <CustomerAllergens information={i.allergenInformation} />
                <DishNotes dish={i} />
              </span>
            </button>
          )}
        />
        <div className="mt-10 flex justify-center">
          <Link href="/order-online" className={CTA_WINE}>{t("Order online")}</Link>
        </div>
      </div>

      <Dialog open={!!shown} onOpenChange={(open) => !open && setShown(null)}>
        {shown && (
          <DialogContent className="block overflow-x-hidden p-0 text-base sm:max-w-md [&_[data-slot=dialog-close]]:bg-popover/85">
            <MenuItemImage src={shown.imageUrl} alt={shown.name} className="aspect-square w-full" iconClassName="h-12 w-12" />
            <div className="flex flex-col gap-3 p-5">
              <div className="flex items-start gap-2.5">
                <VegMark isVeg={!!shown.isVeg} label={t(shown.isVeg ? "site.veg" : "site.nonVeg")} className="mt-1.5" />
                <DialogTitle className="flex-1 font-display text-2xl leading-snug text-primary">{shown.name}</DialogTitle>
                <span className="mt-1 text-lg font-medium tabular-nums">{price(shown.price)}</span>
              </div>
              <DialogDescription className="text-base">{shown.description ?? t(shown.isVeg ? "site.veg" : "site.nonVeg")}</DialogDescription>
              <CustomerAllergens information={shown.allergenInformation} />
              {shown.availableFrom && shown.availableTo && <p className="text-sm font-medium">{t("site.servedBetween", { from: shown.availableFrom, to: shown.availableTo })}</p>}
              {shown.options.map((g) => (
                <section key={g.name} className="border-t border-border pt-3">
                  <h3 className="font-medium">{g.name} <span className="text-sm font-normal text-muted-foreground">{g.required ? t("Choose when ordering") : t("Optional")}</span></h3>
                  <ul className="mt-1.5 flex flex-col gap-1">
                    {g.choices.map((c) => (
                      <li key={c.name} className="flex justify-between gap-4 text-muted-foreground">
                        <span>{c.name}<CustomerAllergens information={c.allergenInformation} className="text-xs" /></span>
                        <span className="shrink-0 tabular-nums">{Number(c.price) > 0 ? `+${price(c.price)}` : Number(c.price) < 0 ? price(c.price) : ""}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

function DishNotes({ dish }: { dish: PublicMenuItem }) {
  const { t } = useI18n();
  const notes = [
    dish.availableFrom && dish.availableTo && t("site.servedBetween", { from: dish.availableFrom, to: dish.availableTo }),
    dish.options.length > 0 && t("Options available"),
  ].filter(Boolean);
  return notes.length > 0 ? <span className="text-sm text-muted-foreground">{notes.join(" · ")}</span> : null;
}
