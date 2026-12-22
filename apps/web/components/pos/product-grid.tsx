"use client";

import { useStaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";
import { useState, useEffect, useMemo } from "react";
import { CategoryMenu, MenuEmpty, MenuSearch } from "@/components/menu/category-menu";
import { MenuItemCard } from "@/components/menu/menu-item-card";
import { QueryError } from "@/components/ui/query-error";
import { Skeleton } from "@/components/ui/skeleton";
import { useMenuCosts, useMfgSettings } from "@/hooks/use-manufacturing";
import { useCategories, type useMenuItems, type MenuItem } from "@/hooks/use-menu";
import { filterSections, groupByCategory } from "@/lib/category-menu";
import { round2, toInclusivePrice } from "@/lib/pricing-preview";
import { findItemByCode, itemCodeMatches } from "@/lib/pos-scan";

export function ProductGrid({
  branchId,
  onSelect,
  menu,
  pauseLabels,
  taxMode = "INCLUSIVE",
}: {
  branchId: string | null;
  onSelect: (item: MenuItem) => void;
  menu: ReturnType<typeof useMenuItems>;
  pauseLabels: ReadonlyMap<string, string>;
  taxMode?: "INCLUSIVE" | "EXCLUSIVE";
}) {
  const fmt = useStaffFormat();
  const { t } = useI18n();
  const { data: categories, isLoading: categoriesLoading } = useCategories(branchId);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 150);
    return () => clearTimeout(timer);
  }, [search]);
  const { data: items, isLoading, isError, error, refetch, isFetching } = menu;

  // Optional line under each price: the posted production cost (today's when there was a batch today). Off until someone
  // switches it on here, remembered on this device. Only shown to people allowed to see cost reports, and only when costing is on.
  const { data: mfg } = useMfgSettings(branchId);
  const canSeeCost = !!mfg?.enabled && mfg.canReport;
  const [showCost, setShowCost] = useState(() => {
    try { return typeof window !== "undefined" && localStorage.getItem("pos.showProductionCost") === "1"; } catch { return false; }
  });
  const toggleCost = () => {
    const next = !showCost;
    setShowCost(next);
    try { localStorage.setItem("pos.showProductionCost", next ? "1" : "0"); } catch { /* not remembered */ }
  };
  const { data: costs } = useMenuCosts(branchId, canSeeCost && showCost);
  const costOf = new Map((costs?.items ?? []).map((c) => [c.menuItemId, c]));

  // Archived items (deleted but kept for old orders) are not for sale. A typed/scanned barcode or SKU also finds its item.
  const sections = useMemo(
    () => groupByCategory(categories ?? [], items?.filter((i) => i.isActive) ?? []),
    [categories, items],
  );
  const shown = useMemo(() => {
    const needle = debouncedSearch.trim().toLowerCase();
    if (!needle) return sections;
    return filterSections(sections, (i) => i.name.toLowerCase().includes(needle) || itemCodeMatches(i, needle));
  }, [sections, debouncedSearch]);

  if (isError && !items)
    return <QueryError error={error} what={t("the menu")} onRetry={() => void refetch()} retrying={isFetching} />;

  const grid = "grid-cols-[repeat(auto-fill,minmax(min(10rem,calc(50%-0.375rem)),1fr))]";
  return (
    <div className="flex h-full flex-col">
      <CategoryMenu
        barClassName="bg-card"
        sections={isLoading || categoriesLoading ? [] : shown}
        resetKey={debouncedSearch}
        gridClassName={grid}
        toolbar={
          <div className="flex flex-col gap-2 p-1 pb-0 sm:flex-row">
            <MenuSearch
              className="sm:flex-1"
              label={t("Search menu")}
              placeholder={t("Search menu…")}
              value={search}
              onChange={setSearch}
              onKeyDown={(e) => {
                // A scanner focused in this box ends with Enter: add the exact barcode/SKU match and clear the box.
                if (e.key !== "Enter") return;
                const hit = findItemByCode(items, search);
                if (!hit) return;
                e.preventDefault();
                onSelect(hit);
                setSearch("");
              }}
            />
            {canSeeCost && (
              <button
                type="button"
                role="switch"
                aria-checked={showCost}
                onClick={toggleCost}
                className="flex h-11 shrink-0 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm text-foreground transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <span aria-hidden className={`relative inline-block h-5 w-9 rounded-full transition-colors ${showCost ? "bg-primary" : "bg-muted-foreground/40"}`}>
                  <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${showCost ? "left-[1.125rem]" : "left-0.5"}`} />
                </span>
                {t("Show production cost")}
              </button>
            )}
          </div>
        }
        placeholder={
          isLoading || categoriesLoading ? (
            <div className={`grid gap-3 pt-4 ${grid}`} aria-busy="true">
              {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-60 rounded-2xl" />)}
            </div>
          ) : debouncedSearch ? (
            <MenuEmpty message={t("No items match \"{search}\"", { search: debouncedSearch })} onClear={() => setSearch("")} />
          ) : (
            <MenuEmpty message={t("No items yet")} />
          )
        }
        renderItem={(item) => {
          const c = showCost ? costOf.get(item.id) : undefined;
          const displayPrice = (raw: number) =>
            taxMode === "EXCLUSIVE"
              ? round2(raw)
              : toInclusivePrice(raw, Number(item.taxRatePercent ?? 0), taxMode);
          return (
            <MenuItemCard
              name={item.name}
              imageUrl={item.imageUrl}
              isVeg={item.isVeg}
              price={
                item.soldByWeight
                  ? `${fmt.currency(displayPrice(Number(item.weightPricePerKg ?? 0)))}/kg`
                  : fmt.currency(displayPrice(Number(item.price)))
              }
              priceNote={
                item.halfPrice != null
                  ? t("Half {formatCurrency}", { formatCurrency: fmt.currency(displayPrice(Number(item.halfPrice))) })
                  : undefined
              }
              pauseLabel={pauseLabels.get(item.id)}
              onSelect={() => onSelect(item)}
            >
              {showCost && (
                <span
                  className="block h-8 w-full overflow-hidden border-t border-border/70 pt-1 text-[11px] leading-snug text-muted-foreground"
                  data-testid={c ? "pos-production-cost" : undefined}
                  title={c ? t("Difference {formatCurrency} before expenses, discounts and tax", { formatCurrency: fmt.currency(c.indicativeDifference) }) : undefined}
                >
                  {c && (
                    <>
                      <span className="block truncate">
                        {c.isToday ? t("Today’s production cost") : t("Production cost ({toLocaleDateString}, not today)", { toLocaleDateString: new Date(`${c.costDate}T12:00:00`).toLocaleDateString(fmt.localeTag, { day: "numeric", month: "short" }) })}
                      </span>
                      <b className="tabular-nums text-foreground">{fmt.currency(c.costPerPortion)}</b>
                    </>
                  )}
                </span>
              )}
            </MenuItemCard>
          );
        }}
      />
    </div>
  );
}
