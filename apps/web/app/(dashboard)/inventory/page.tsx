"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  History,
  Trash2,
  Truck,
  XCircle,
} from "lucide-react";
import { ImportCsvDialog } from "@/components/imports/import-csv-dialog";
import { AddIngredientDialog } from "@/components/inventory/add-ingredient-dialog";
import { AdjustStockDialog } from "@/components/inventory/adjust-stock-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import { useBranch } from "@/hooks/use-branch";
import { useIngredients, useTrackingStatus } from "@/hooks/use-inventory";
import { useStaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";

const ADVANCED_TOOLS = [
  { label: "Stock take", href: "/inventory/stock-take" },
  { label: "Shopping list", href: "/inventory/shopping-list" },
  { label: "Stock journal", href: "/inventory/journal" },
  { label: "Stock report", href: "/inventory/stock-report" },
  { label: "Suppliers", href: "/inventory/suppliers" },
  { label: "Purchase Orders", href: "/inventory/purchase-orders" },
  { label: "Procurement", href: "/inventory/procurement" },
  { label: "Returns & prices", href: "/inventory/purchase-returns" },
  { label: "Transfers", href: "/inventory/transfers" },
  { label: "Areas", href: "/inventory/areas" },
  { label: "Production BOMs", href: "/inventory/recipes" },
  { label: "Yield analysis", href: "/inventory/yield-analysis" },
  { label: "Waste", href: "/inventory/waste" },
] as const;

type StockFilter = "all" | "in" | "low" | "out";

function InventoryView() {
  const fmt = useStaffFormat();
  const { t } = useI18n();
  const { branchId } = useBranch();
  const { data: me } = useCurrentUser();
  const router = useRouter();
  const params = useSearchParams();

  const canManage = hasPermission(me?.user, "inventory.manage");
  const canViewCosts = hasPermission(me?.user, "reports.financial.view");

  // A Stock Journal manager has no general inventory permission: redirect cleanly to the journal.
  useEffect(() => {
    if (me?.user && !canManage && hasPermission(me.user, "journal.manage")) {
      router.replace("/inventory/journal");
    }
  }, [me, canManage, router]);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StockFilter>(() =>
    params.get("filter") === "low" ? "low" : params.get("filter") === "out" ? "out" : "all",
  );
  const [showAdvanced, setShowAdvanced] = useState(false);

  const { data: ingredients, isLoading, isError, refetch } = useIngredients(branchId);
  const { data: trackingStatus } = useTrackingStatus(branchId);

  const active = (ingredients ?? []).filter((i) => i.isActive !== false);
  const isOut = (i: { currentStock: string }) => Number(i.currentStock) <= 0;
  const isLow = (i: { currentStock: string; reorderLevel: string }) =>
    !isOut(i) && Number(i.reorderLevel) > 0 && Number(i.currentStock) <= Number(i.reorderLevel);

  const inCount = active.filter((i) => !isOut(i) && !isLow(i)).length;
  const lowCount = active.filter(isLow).length;
  const outCount = active.filter(isOut).length;

  const filtered = active.filter((i) => {
    const matchesSearch =
      !search.trim() ||
      i.name.toLowerCase().includes(search.toLowerCase()) ||
      (i.storageLocation ?? "").toLowerCase().includes(search.toLowerCase());
    if (!matchesSearch) return false;
    if (statusFilter === "in") return !isOut(i) && !isLow(i);
    if (statusFilter === "low") return isLow(i);
    if (statusFilter === "out") return isOut(i);
    return true;
  });

  const formatUpdated = (iso?: string) => {
    if (!iso) return "—";
    return new Date(iso).toLocaleDateString(fmt.localeTag, {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[32px] font-semibold tracking-tight text-foreground">{t("Inventory")}</h1>
          <p className="text-sm text-muted-foreground">
            {t("Track stock levels, update quantities, record deliveries and wastage.")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/inventory/purchase-orders" />}>
            <Truck className="mr-1.5 h-3.5 w-3.5" aria-hidden />
            {t("Record delivery")}
          </Button>
          <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/inventory/waste" />}>
            <Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden />
            {t("Record wastage")}
          </Button>
          <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/recipes" />}>
            <BookOpen className="mr-1.5 h-3.5 w-3.5" aria-hidden />
            {t("Dish recipes")}
          </Button>
          <AddIngredientDialog branchId={branchId} />
        </div>
      </div>

      {trackingStatus && trackingStatus.problems.length > 0 && (
        <div role="alert" className="flex gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          <div className="flex flex-col gap-1">
            <p className="font-medium text-foreground">
              {t("{count} stock-tracked menu items will deduct nothing when sold", {
                count: trackingStatus.problems.length,
              })}
            </p>
            <p className="text-muted-foreground">
              {t("Add a recipe or pick the stock item (Menu → Edit item → Stock when sold): {join}", {
                join: trackingStatus.problems.map((p) => p.name).join(", "),
              })}
            </p>
          </div>
        </div>
      )}

      <section aria-label={t("Stock summary")} className="grid grid-cols-3 gap-3">
        {(
          [
            { key: "in", label: "In Stock", count: inCount, tone: "text-success", Icon: CheckCircle2 },
            { key: "low", label: "Low Stock", count: lowCount, tone: "text-warning", Icon: AlertTriangle },
            { key: "out", label: "Out of Stock", count: outCount, tone: "text-destructive", Icon: XCircle },
          ] as const
        ).map(({ key, label, count, tone, Icon }) => {
          const activeCard = statusFilter === key;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={activeCard}
              onClick={() => setStatusFilter(activeCard ? "all" : key)}
              className={`flex items-center justify-between gap-2 rounded-xl border p-4 text-left transition ${
                activeCard ? "border-primary bg-primary/5" : "border-border bg-card hover:bg-secondary/60"
              }`}
            >
              <div>
                <span className={`block text-2xl font-semibold tabular-nums ${count > 0 ? tone : "text-foreground"}`}>
                  {count}
                </span>
                <span className="text-xs text-muted-foreground sm:text-sm">{t(label)}</span>
              </div>
              <Icon className={`h-5 w-5 shrink-0 ${count > 0 ? tone : "text-muted-foreground"}`} aria-hidden />
            </button>
          );
        })}
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <Input
          placeholder={t("Search ingredients…")}
          aria-label={t("Search ingredients")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-xs"
        />
        {(
          [
            ["all", "All"],
            ["in", "In Stock"],
            ["low", "Low Stock"],
            ["out", "Out of Stock"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-pressed={statusFilter === k}
            onClick={() => setStatusFilter(k)}
            className={`rounded-full border px-3.5 py-1.5 text-sm transition ${
              statusFilter === k
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border text-muted-foreground hover:bg-secondary"
            }`}
          >
            {t(label)}
          </button>
        ))}
        <span className="ml-auto text-xs text-muted-foreground">
          {t("{count} ingredients", { count: filtered.length })}
        </span>
      </div>

      {isError ? (
        <Card className="flex flex-col items-center gap-2 py-12 text-center">
          <p className="text-sm text-destructive">{t("Could not load inventory. Try again.")}</p>
          <Button size="sm" variant="outline" onClick={() => void refetch()}>
            {t("Retry")}
          </Button>
        </Card>
      ) : isLoading ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-12 rounded-lg" />
          ))}
        </div>
      ) : filtered.length > 0 ? (
        <Card className="overflow-x-auto p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("Ingredient")}</TableHead>
                <TableHead className="text-right">{t("Available")}</TableHead>
                <TableHead>{t("Unit")}</TableHead>
                <TableHead className="text-right">{t("Min stock")}</TableHead>
                <TableHead>{t("Status")}</TableHead>
                <TableHead>{t("Last updated")}</TableHead>
                <TableHead className="text-right">{t("Actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((i) => {
                const out = isOut(i);
                const low = isLow(i);
                const recipeCount = i._count?.recipeLines ?? 0;
                return (
                  <TableRow key={i.id}>
                    <TableCell className="font-medium text-foreground">
                      <div>{i.name}</div>
                      {i.storageLocation && (
                        <span className="text-xs font-normal text-muted-foreground">{i.storageLocation}</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums font-medium">
                      {fmt.quantity(i.currentStock)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{fmt.unit(i.unit)}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {fmt.quantity(i.reorderLevel)}
                    </TableCell>
                    <TableCell>
                      {out ? (
                        <Badge variant="destructive" className="gap-1 whitespace-nowrap">
                          <XCircle className="h-3 w-3" aria-hidden />
                          {t("Out of Stock")}
                        </Badge>
                      ) : low ? (
                        <Badge variant="outline" className="gap-1 whitespace-nowrap border-warning text-warning">
                          <AlertTriangle className="h-3 w-3" aria-hidden />
                          {t("Low Stock")}
                        </Badge>
                      ) : (
                        <Badge variant="secondary" className="gap-1 whitespace-nowrap text-success">
                          <CheckCircle2 className="h-3 w-3" aria-hidden />
                          {t("In Stock")}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                      {formatUpdated(i.updatedAt)}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <AdjustStockDialog branchId={branchId} ingredient={i} />
                        <Button
                          size="sm"
                          variant="ghost"
                          title={t("Stock history")}
                          aria-label={t("Stock history")}
                          nativeButton={false}
                          render={<Link href="/inventory/journal" />}
                        >
                          <History className="h-3.5 w-3.5" aria-hidden />
                        </Button>
                        {recipeCount > 0 && (
                          <Button
                            size="sm"
                            variant="ghost"
                            title={t("View linked recipes")}
                            nativeButton={false}
                            render={<Link href={`/recipes?ingredient=${encodeURIComponent(i.name)}`} />}
                          >
                            <BookOpen className="mr-1 h-3.5 w-3.5" aria-hidden />
                            {recipeCount}
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      ) : (
        <Card className="flex flex-col items-center gap-2 py-14 text-center">
          <p className="text-sm font-medium text-foreground">
            {active.length ? t("Nothing matches") : t("No stock items yet")}
          </p>
          <p className="text-sm text-muted-foreground">
            {active.length
              ? t("Clear the filters to see everything.")
              : t("Add your ingredients to start tracking stock.")}
          </p>
        </Card>
      )}

      <Card className="p-4">
        <button
          type="button"
          aria-expanded={showAdvanced}
          onClick={() => setShowAdvanced((v) => !v)}
          className="flex w-full items-center justify-between text-left text-sm font-medium text-foreground"
        >
          <span>{t("Advanced inventory tools")}</span>
          {showAdvanced ? (
            <ChevronUp className="h-4 w-4 text-muted-foreground" aria-hidden />
          ) : (
            <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden />
          )}
        </button>
        {showAdvanced && (
          <div className="mt-4 flex flex-col gap-3">
            <div className="flex flex-wrap gap-2">
              {ADVANCED_TOOLS.map((tool) => (
                <Link
                  key={tool.href}
                  href={tool.href}
                  className="rounded-lg border border-border bg-background px-3 py-1.5 text-sm text-foreground transition hover:border-primary/50 hover:bg-secondary"
                >
                  {t(tool.label)}
                </Link>
              ))}
              {hasPermission(me?.user, "allergens.view") && (
                <Link
                  href="/allergens"
                  className="rounded-lg border border-border bg-background px-3 py-1.5 text-sm text-foreground transition hover:border-primary/50 hover:bg-secondary"
                >
                  {t("Allergen information")}
                </Link>
              )}
            </div>
            {(canManage || canViewCosts) && (
              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                <ImportCsvDialog kind="ingredients" branchId={branchId} />
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

export default function InventoryPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <InventoryView />
    </Suspense>
  );
}
