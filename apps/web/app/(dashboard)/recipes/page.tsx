"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Clock,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { QueryError } from "@/components/ui/query-error";
import { Skeleton } from "@/components/ui/skeleton";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import { useBranch } from "@/hooks/use-branch";
import { useIngredients } from "@/hooks/use-inventory";
import { useStaffFormat } from "@/hooks/use-staff-format";
import { api, ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";
import { toast } from "@/lib/toast";

interface DishRecipeLine {
  id: string;
  ingredientId: string;
  ingredientName: string;
  unit: string;
  quantity: number;
  currentStock: number;
  reorderLevel: number;
  insufficient: boolean;
  low: boolean;
  costPerUnit?: number;
  lineCost?: number;
}

interface DishRecipe {
  id: string;
  name: string;
  categoryName: string | null;
  prepTimeMins: number | null;
  notes: string | null;
  inventoryTracking: string;
  imageUrl: string | null;
  configured: boolean;
  hasWarning: boolean;
  hasInsufficient: boolean;
  totalCost?: number;
  lines: DishRecipeLine[];
}

type Filter = "all" | "configured" | "missing" | "warnings";

function RecipesContent() {
  const { t } = useI18n();
  const { branchId } = useBranch();
  const params = useSearchParams();
  const { data: me } = useCurrentUser();
  const canEdit = hasPermission(me?.user, "inventory.manage");
  const canViewCosts = hasPermission(me?.user, "reports.financial.view");
  const canRead =
    canEdit ||
    hasPermission(me?.user, "kds.manage") ||
    hasPermission(me?.user, "allergens.manage") ||
    hasPermission(me?.user, "reports.access");

  const [search, setSearch] = useState(() => params.get("ingredient") ?? "");
  const [filter, setFilter] = useState<Filter>("all");
  // Store only the selected dish ID so the open popup reflects live refetches after edits.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<DishRecipe | null>(null);

  const q = useQuery({
    queryKey: ["inventory", "dish-recipes", branchId],
    queryFn: () => api.get<DishRecipe[]>(`/inventory/dish-recipes?branchId=${branchId}`),
    enabled: !!branchId && canRead,
  });

  if (me && !canRead) {
    return (
      <Card className="p-6 text-sm text-muted-foreground">
        {t("You do not have permission to view recipes.")}
      </Card>
    );
  }

  const all = q.data ?? [];
  const configuredCount = all.filter((r) => r.configured).length;
  const missingCount = all.filter((r) => !r.configured).length;
  const warningCount = all.filter((r) => r.hasWarning).length;
  const selected = selectedId ? all.find((r) => r.id === selectedId) ?? null : null;

  const query = search.trim().toLowerCase();
  const shown = all.filter((r) => {
    const matchText =
      !query ||
      r.name.toLowerCase().includes(query) ||
      (r.categoryName ?? "").toLowerCase().includes(query) ||
      r.lines.some((l) => l.ingredientName.toLowerCase().includes(query));
    if (!matchText) return false;
    if (filter === "configured") return r.configured;
    if (filter === "missing") return !r.configured;
    if (filter === "warnings") return r.hasWarning;
    return true;
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[32px] font-semibold tracking-tight text-foreground">{t("Dish recipes")}</h1>
          <p className="text-sm text-muted-foreground">
            {t("Select any dish to view its ingredients, stock status and preparation notes.")}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">{t("Configured recipes")}</p>
          <p className="text-2xl font-semibold tabular-nums text-foreground">{configuredCount}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">{t("Missing recipes")}</p>
          <p className={`text-2xl font-semibold tabular-nums ${missingCount > 0 ? "text-warning" : "text-foreground"}`}>
            {missingCount}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">{t("Stock warnings")}</p>
          <p className={`text-2xl font-semibold tabular-nums ${warningCount > 0 ? "text-destructive" : "text-foreground"}`}>
            {warningCount}
          </p>
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
          <Input
            placeholder={t("Search dish or ingredient…")}
            aria-label={t("Search recipes")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        {(
          [
            ["all", "All"],
            ["configured", "Configured"],
            ["missing", "Missing"],
            ["warnings", "Stock warnings"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-pressed={filter === k}
            onClick={() => setFilter(k)}
            className={`rounded-full border px-3.5 py-1.5 text-sm transition-colors ${
              filter === k
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border text-muted-foreground hover:bg-secondary"
            }`}
          >
            {t(label)}
          </button>
        ))}
      </div>

      {q.isError ? (
        <QueryError error={q.error} what={t("recipes")} onRetry={() => void q.refetch()} retrying={q.isFetching} />
      ) : q.isLoading ? (
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 12 }).map((_, i) => (
            <Skeleton key={i} className="h-[4.5rem] rounded-xl" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <Card className="flex flex-col items-center gap-2 py-14 text-center">
          <BookOpen className="h-8 w-8 text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium text-foreground">{t("No matching recipes")}</p>
          <p className="text-xs text-muted-foreground">{t("Try clearing your search or filter.")}</p>
        </Card>
      ) : (
        <div
          className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
          role="list"
          aria-label={t("Recipe directory")}
        >
          {shown.map((r) => {
            const isSelected = selectedId === r.id;
            return (
              <button
                key={r.id}
                type="button"
                role="listitem"
                data-testid={`recipe-entry-${r.id}`}
                aria-expanded={isSelected}
                onClick={() => setSelectedId(r.id)}
                className={`group flex w-full items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 text-left shadow-xs transition-all hover:border-primary/60 hover:bg-accent/40 hover:shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                  isSelected ? "border-primary bg-primary/5" : "border-border"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      aria-hidden
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        r.hasInsufficient
                          ? "bg-destructive"
                          : r.hasWarning || !r.configured
                            ? "bg-warning"
                            : "bg-success"
                      }`}
                    />
                    <span className="truncate text-sm font-medium text-foreground">{r.name}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 pl-4">
                    <span
                      className={`text-xs ${
                        r.hasInsufficient
                          ? "font-medium text-destructive"
                          : !r.configured
                            ? "font-medium text-warning"
                            : r.hasWarning
                              ? "font-medium text-warning"
                              : "text-muted-foreground"
                      }`}
                    >
                      {!r.configured
                        ? t("Recipe needed")
                        : r.hasInsufficient
                          ? t("Insufficient stock")
                          : r.hasWarning
                            ? t("Low stock")
                            : t("Configured")}
                    </span>
                    {r.categoryName && (
                      <>
                        <span className="text-xs text-muted-foreground" aria-hidden>·</span>
                        <span className="truncate text-xs text-muted-foreground">{r.categoryName}</span>
                      </>
                    )}
                  </div>
                </div>
                <ChevronRight
                  className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                  aria-hidden
                />
              </button>
            );
          })}
        </div>
      )}

      <RecipeDetailDialog
        recipe={selected}
        canEdit={canEdit}
        canViewCosts={canViewCosts}
        onClose={() => setSelectedId(null)}
        onEdit={(r) => setEditing(r)}
      />

      {editing && branchId && (
        <EditDishRecipeDialog
          branchId={branchId}
          recipe={editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

export default function RecipesPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <RecipesContent />
    </Suspense>
  );
}

function RecipeDetailDialog({
  recipe,
  canEdit,
  canViewCosts,
  onClose,
  onEdit,
}: {
  recipe: DishRecipe | null;
  canEdit: boolean;
  canViewCosts: boolean;
  onClose: () => void;
  onEdit: (recipe: DishRecipe) => void;
}) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const showLineCosts = canViewCosts && !!recipe?.lines.some((l) => l.lineCost != null);

  return (
    <Dialog open={!!recipe} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="flex flex-col gap-0 overflow-hidden p-0 max-sm:top-auto max-sm:right-0 max-sm:bottom-0 max-sm:left-0 max-sm:h-[92dvh] max-sm:max-h-[92dvh] max-sm:w-full max-sm:max-w-full max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-t-2xl max-sm:rounded-b-none sm:max-h-[85dvh] sm:max-w-2xl"
      >
        {recipe && (
          <>
            <DialogHeader className="border-b border-border px-5 py-4 pr-12">
              <div className="flex flex-wrap items-center gap-2">
                <DialogTitle className="text-lg font-semibold leading-snug text-foreground">
                  {recipe.name}
                </DialogTitle>
                {recipe.configured ? (
                  <Badge variant="secondary" className="gap-1">
                    <CheckCircle2 className="h-3 w-3" aria-hidden />
                    {t("Configured")}
                  </Badge>
                ) : (
                  <Badge variant="outline" className="gap-1 border-warning text-warning">
                    <AlertTriangle className="h-3 w-3" aria-hidden />
                    {t("Recipe needed")}
                  </Badge>
                )}
                {recipe.hasInsufficient ? (
                  <Badge variant="destructive" className="gap-1">
                    <AlertTriangle className="h-3 w-3" aria-hidden />
                    {t("Insufficient stock")}
                  </Badge>
                ) : recipe.hasWarning ? (
                  <Badge variant="outline" className="gap-1 border-warning text-warning">
                    <AlertTriangle className="h-3 w-3" aria-hidden />
                    {t("Low stock")}
                  </Badge>
                ) : null}
              </div>
              <DialogDescription className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                {recipe.categoryName && <span>{recipe.categoryName}</span>}
                {recipe.prepTimeMins != null && (
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" aria-hidden />
                    {t("{mins} min", { mins: recipe.prepTimeMins })}
                  </span>
                )}
                {canViewCosts && recipe.totalCost != null && (
                  <span className="font-medium text-foreground">
                    {t("Cost: {cost}", { cost: fmt.currency(recipe.totalCost) })}
                  </span>
                )}
              </DialogDescription>
            </DialogHeader>

            {/* Single scroll area for ingredients, preparation notes and cost */}
            <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-4">
              <section className="flex flex-col gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t("Ingredients")}
                </h3>
                {recipe.lines.length > 0 ? (
                  <div className="overflow-x-auto rounded-lg border border-border">
                    <table className="w-full min-w-[26rem] text-sm">
                      <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 font-medium">{t("Ingredient")}</th>
                          <th className="px-3 py-2 text-right font-medium">{t("Quantity")}</th>
                          <th className="px-3 py-2 font-medium">{t("Unit")}</th>
                          <th className="px-3 py-2 text-right font-medium">{t("Available")}</th>
                          <th className="px-3 py-2 font-medium">{t("Status")}</th>
                          {showLineCosts && (
                            <th className="px-3 py-2 text-right font-medium">{t("Cost")}</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/70">
                        {recipe.lines.map((l) => (
                          <tr key={l.id}>
                            <td className="px-3 py-2 font-medium text-foreground">{l.ingredientName}</td>
                            <td className="px-3 py-2 text-right tabular-nums text-foreground">
                              {fmt.quantity(l.quantity)}
                            </td>
                            <td className="px-3 py-2 text-muted-foreground">{fmt.unit(l.unit)}</td>
                            <td
                              className={`px-3 py-2 text-right tabular-nums ${
                                l.insufficient
                                  ? "font-medium text-destructive"
                                  : l.low
                                    ? "font-medium text-warning"
                                    : "text-foreground"
                              }`}
                            >
                              {fmt.quantity(l.currentStock)}
                            </td>
                            <td className="px-3 py-2">
                              {l.insufficient ? (
                                <Badge variant="destructive">{t("Insufficient stock")}</Badge>
                              ) : l.low ? (
                                <Badge variant="outline" className="border-warning text-warning">
                                  {t("Low stock")}
                                </Badge>
                              ) : (
                                <span className="text-xs text-muted-foreground">{t("In stock")}</span>
                              )}
                            </td>
                            {showLineCosts && (
                              <td className="px-3 py-2 text-right tabular-nums text-foreground">
                                {l.lineCost != null ? fmt.currency(l.lineCost) : "—"}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
                    {t("No ingredients linked yet. Add recipe lines so stock is deducted automatically when served.")}
                  </p>
                )}
              </section>

              <section className="flex flex-col gap-1.5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t("Preparation notes")}
                </h3>
                <p className="whitespace-pre-line rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm text-foreground">
                  {recipe.notes?.trim()
                    ? recipe.notes
                    : t("No preparation notes recorded for this dish yet.")}
                </p>
              </section>

              {canViewCosts && recipe.totalCost != null && (
                <section className="flex items-center justify-between rounded-lg border border-border bg-muted/30 px-4 py-3">
                  <span className="text-sm text-muted-foreground">{t("Estimated recipe cost")}</span>
                  <span className="text-base font-semibold tabular-nums text-foreground">
                    {fmt.currency(recipe.totalCost)}
                  </span>
                </section>
              )}
            </div>

            <DialogFooter className="mx-0 mb-0 shrink-0 rounded-none border-t border-border bg-muted/50 px-5 py-3 sm:rounded-b-xl">
              <Button type="button" variant="outline" onClick={onClose}>
                {t("Close")}
              </Button>
              {canEdit && (
                <Button type="button" onClick={() => onEdit(recipe)}>
                  <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                  {t("Edit recipe")}
                </Button>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function EditDishRecipeDialog({
  branchId,
  recipe,
  onClose,
}: {
  branchId: string;
  recipe: DishRecipe;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const qc = useQueryClient();
  const { data: ingredients } = useIngredients(branchId);
  const [rows, setRows] = useState<{ ingredientId: string; quantity: string }[]>(() =>
    recipe.lines.length > 0
      ? recipe.lines.map((l) => ({ ingredientId: l.ingredientId, quantity: String(l.quantity) }))
      : [{ ingredientId: "", quantity: "" }],
  );
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (lines: { ingredientId: string; quantity: number }[]) =>
      api.patch(`/inventory/menu-items/${recipe.id}/recipe?branchId=${branchId}`, { lines }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["inventory", "dish-recipes", branchId] });
      toast.success(t("Recipe updated"));
      onClose();
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : t("Could not save recipe")),
  });

  const submit = () => {
    setError(null);
    const cleaned = rows
      .filter((r) => r.ingredientId && r.quantity.trim() !== "")
      .map((r) => ({ ingredientId: r.ingredientId, quantity: Number(r.quantity) }));
    if (cleaned.some((l) => !Number.isFinite(l.quantity) || l.quantity <= 0)) {
      return setError(t("Every ingredient must have a quantity greater than 0."));
    }
    save.mutate(cleaned);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("Edit recipe: {name}", { name: recipe.name })}</DialogTitle>
          <DialogDescription>
            {t("Quantities are per single portion and are deducted from stock once when the order is served.")}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {rows.map((row, i) => {
            const ing = (ingredients ?? []).find((x) => x.id === row.ingredientId);
            return (
              <div key={i} className="grid grid-cols-[1fr_6rem_auto] items-center gap-2">
                <select
                  aria-label={t("Ingredient")}
                  value={row.ingredientId}
                  onChange={(e) =>
                    setRows((prev) =>
                      prev.map((r, j) => (j === i ? { ...r, ingredientId: e.target.value } : r)),
                    )
                  }
                  className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground"
                >
                  <option value="">{t("Choose ingredient…")}</option>
                  {(ingredients ?? []).map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name} ({fmt.unit(x.unit)})
                    </option>
                  ))}
                </select>
                <Input
                  aria-label={t("Quantity")}
                  inputMode="decimal"
                  placeholder={ing ? fmt.unit(ing.unit) : t("Qty")}
                  value={row.quantity}
                  onChange={(e) =>
                    setRows((prev) =>
                      prev.map((r, j) => (j === i ? { ...r, quantity: e.target.value } : r)),
                    )
                  }
                />
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={t("Remove ingredient")}
                  onClick={() => setRows((prev) => prev.filter((_, j) => j !== i))}
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </Button>
              </div>
            );
          })}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => setRows((prev) => [...prev, { ingredientId: "", quantity: "" }])}
          >
            <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden />
            {t("Add ingredient")}
          </Button>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("Cancel")}</Button>
          <Button disabled={save.isPending} onClick={submit}>
            {save.isPending ? t("Saving…") : t("Save recipe")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
