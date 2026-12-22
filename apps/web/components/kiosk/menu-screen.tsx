"use client";

import { combineAllergenSummaries, guestUnitPrice } from "@nodedr-restaurant/types";
import { CustomerAllergens } from "@/components/allergens/customer-allergens";
import { CategoryMenu, MenuEmpty, MenuSearch } from "@/components/menu/category-menu";
import { MenuItemCard } from "@/components/menu/menu-item-card";
import { Plus, ShoppingBag } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { guestSections } from "@/lib/category-menu";
import { useI18n } from "@/lib/i18n/context";
import type { KioskMenu, KioskMenuItem } from "@/lib/kiosk-api";
import { basketBill, basketCount, type BasketLine } from "@/lib/kiosk-basket";
import { guestPriceNote } from "@/components/order/guest-bill";
import { BasketLines } from "./basket-lines";
import { Banner, KButton } from "./kiosk-ui";
import { ModifierSheet, type ModifierChoice } from "./modifier-sheet";

export function MenuScreen({
  menu,
  pauseLabels,
  basket,
  unavailableNames,
  fmt,
  onAdd,
  onChange,
  onReview,
  header,
}: {
  menu: KioskMenu;
  pauseLabels: ReadonlyMap<string, string>;
  basket: BasketLine[];
  unavailableNames: string[];
  fmt: (n: number) => string;
  onAdd: (line: Omit<BasketLine, "key" | "quantity">) => void;
  onChange: (key: string, delta: number) => void;
  onReview: () => void;
  header: React.ReactNode;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query.trim());
  const [picking, setPicking] = useState<KioskMenuItem | null>(null);

  /** What the line will be billed on: the menu's own price, options included. */
  const pricing = (item: KioskMenuItem, extra = 0, weightGrams?: number) => ({
    rawUnitPrice:
      (weightGrams
        ? Math.round((Number(item.weightPricePerKg ?? 0) * weightGrams) / 1000 * 100) / 100
        : Number(item.price)) + extra,
    taxRatePercent: Number(item.taxRatePercent),
  });
  const shown = (item: KioskMenuItem, amount: number) => fmt(guestUnitPrice(amount, Number(item.taxRatePercent), menu));

  const sections = useMemo(
    () => guestSections(menu.categories, deferredQuery, pauseLabels),
    [menu.categories, deferredQuery, pauseLabels],
  );

  const qtyOf = (itemId: string) =>
    basket.filter((l) => l.menuItemId === itemId).reduce((s, l) => s + l.quantity, 0);

  const add = (item: KioskMenuItem) => {
    if (item.soldByWeight || item.modifierGroups.length > 0 || (item.comboMaxSelect ?? 0) > 0) setPicking(item);
    else onAdd({ allergenInformation: item.allergenInformation, menuItemId: item.id, name: item.name, modifierIds: [], modifierLabel: "", ...pricing(item) });
  };
  const addWithChoice = (item: KioskMenuItem, c: ModifierChoice) => {
    onAdd({
      allergenInformation: combineAllergenSummaries([item.allergenInformation, ...item.modifierGroups.flatMap(g => g.modifierGroup.modifiers).filter(m => c.modifierIds.includes(m.id)).map(m => m.allergenInformation)]),
      menuItemId: item.id,
      name: item.name,
      modifierIds: c.modifierIds,
      modifierLabel: c.weightGrams
        ? [c.label, `${c.weightGrams} g`].filter(Boolean).join(" · ")
        : c.label,
      ...pricing(item, c.extra, c.weightGrams),
      weightGrams: c.weightGrams,
      grossWeightGrams: c.grossWeightGrams,
      tareWeightGrams: c.tareWeightGrams,
      ...(c.comboSelections?.length ? { comboSelections: c.comboSelections } : {}),
    });
    setPicking(null);
  };

  const currentPicking = menu.categories.flatMap(c => c.items).find(i => i.id === picking?.id);
  const count = basketCount(basket);
  const bill = basketBill(basket, menu);
  const itemsTotal = fmt(bill.subtotal);
  const taxToCome = bill.pricesBeforeTax && bill.tax > 0;

  return (
    <div className="flex h-full flex-col">
      {header}
      {unavailableNames.length > 0 && (
        <div className="px-4 pt-3">
          <Banner tone="warning" title={t("kiosk.menu.unavailable", { names: unavailableNames.join(", ") })} />
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          <CategoryMenu
            large
            className="px-3"
            barClassName="-mx-3 px-3 pt-3"
            sections={sections}
            resetKey={deferredQuery}
            gridClassName="sm:grid-cols-[repeat(auto-fill,minmax(13rem,1fr))]"
            toolbar={
              <MenuSearch large value={query} onChange={(v) => setQuery(v.slice(0, 40))} label={t("kiosk.menu.search")} />
            }
            placeholder={
              deferredQuery ? (
                <MenuEmpty message={t("kiosk.menu.searchNone", { query: deferredQuery })} onClear={() => setQuery("")} />
              ) : (
                <MenuEmpty message={t("kiosk.menu.empty.title")} />
              )
            }
            renderItem={(item) => {
              const qty = qtyOf(item.id);
              return (
                <MenuItemCard
                  name={item.name}
                  imageUrl={item.imageUrl}
                  isVeg={item.isVeg}
                  description={item.description}
                  pauseLabel={pauseLabels.get(item.id)}
                  price={
                    item.soldByWeight
                      ? `${shown(item, Number(item.weightPricePerKg ?? 0))} / kg`
                      : shown(item, Number(item.price))
                  }
                  action={
                    <KButton disabled={pauseLabels.has(item.id)} onClick={() => add(item)} aria-label={`${t("kiosk.menu.add")} ${item.name}`}>
                      <Plus className="h-5 w-5" aria-hidden />
                      {t("kiosk.menu.add")}
                      {qty > 0 && (
                        <span className="ml-1 rounded-full bg-primary-foreground/25 px-2 text-[0.95rem] tabular-nums">×{qty}</span>
                      )}
                    </KButton>
                  }
                >
                  <CustomerAllergens information={item.allergenInformation} />
                </MenuItemCard>
              );
            }}
          />
        </main>

        {/* basket: side panel on wide screens */}
        <aside className="hidden w-[26rem] shrink-0 flex-col border-l border-border bg-card lg:flex">
          <h2 className="flex items-center gap-3 border-b border-border p-4 text-[1.5rem] font-bold">
            <ShoppingBag className="h-6 w-6 text-primary" aria-hidden />
            {t("kiosk.basket.title")}
          </h2>
          <div className="min-h-0 flex-1 overflow-y-auto px-4">
            {basket.length === 0 ? (
              <p className="py-12 text-center text-[1.15rem] text-muted-foreground">{t("kiosk.basket.empty")}</p>
            ) : (
              <BasketLines lines={basket} bill={bill} pauseLabels={pauseLabels} fmt={fmt} locked={false} onChange={onChange} />
            )}
          </div>
          <div className="space-y-3 border-t border-border p-4">
            <div>
              <div className="flex items-baseline justify-between gap-3 text-[1.5rem] font-bold">
                <span className={taxToCome ? "text-[1.15rem]" : undefined}>{t(taxToCome ? "Subtotal before tax" : "order.bill.subtotal")}</span>
                <span className="tabular-nums" data-testid="basket-subtotal">{itemsTotal}</span>
              </div>
              {taxToCome && <p className="text-[0.95rem] text-muted-foreground">{guestPriceNote(t, menu)}</p>}
            </div>
            <KButton large className="w-full" disabled={count === 0} onClick={onReview}>
              {t("kiosk.basket.review")}
            </KButton>
          </div>
        </aside>
      </div>

      {/* basket: bottom bar on narrow screens */}
      <div className="flex items-center gap-3 border-t border-border bg-card p-3 lg:hidden">
        <div className="min-w-0 flex-1">
          <p className="text-[1rem] text-muted-foreground">
            {count === 1 ? t("kiosk.basket.item") : t("kiosk.basket.items", { count })}
          </p>
          <p className="text-[1.5rem] font-bold tabular-nums">
            {itemsTotal}
            {taxToCome && <span className="text-[0.9rem] font-normal text-muted-foreground"> + {menu.taxLabel}</span>}
          </p>
        </div>
        <KButton large disabled={count === 0} onClick={onReview}>
          {t("kiosk.basket.review")}
        </KButton>
      </div>

      {currentPicking && (
        <ModifierSheet
          key={currentPicking.id}
          item={currentPicking}
          pauseLabel={pauseLabels.get(currentPicking.id)}
          priceText={(amount) => shown(currentPicking, amount)}
          onCancel={() => setPicking(null)}
          onConfirm={(c) => addWithChoice(currentPicking, c)}
        />
      )}
    </div>
  );
}
