"use client";

import { useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { useBranch } from "@/hooks/use-branch";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import { useAllergenWorkspace, type AllergenRecord } from "@/hooks/use-allergens";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { AllergenSettings } from "@/components/allergens/allergen-settings";
import { AllergenEvidence } from "@/components/allergens/allergen-evidence";

function declaredAllergens(item: AllergenRecord) {
  return item.summary.results.filter(
    (r) => r.state === "PRESENT" || r.state === "MAY_CONTAIN",
  );
}

// Mapped legacy tags already show as "Contains"; unmapped ones raise their own reason.
function hasUnresolvedWarnings(item: AllergenRecord) {
  return (
    item.reasons.some((r) => !r.endsWith(": Declaration or composition needs review")) ||
    (!item.summary.demoCoverage && item.summary.results.some((r) => r.state === "UNKNOWN"))
  );
}

function ReviewStatusBadge({ status, t }: { status: AllergenRecord["reviewStatus"]; t: (key: string) => string }) {
  if (status === "PENDING_REVIEW") {
    return (
      <span className="inline-flex items-center rounded-md border border-warning/30 bg-warning/10 px-2 py-0.5 text-[11px] font-semibold text-warning">
        {t("Pending review")}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-md border border-success/30 bg-success/10 px-2 py-0.5 text-[11px] font-semibold text-success">
      {t(status === "REVIEWED" ? "REVIEWED" : "REVIEWED — VERIFICATION REQUIRED")}
    </span>
  );
}

export default function AllergensPage() {
  const { branchId } = useBranch();
  return branchId ? <Workspace key={branchId} branchId={branchId} /> : null;
}

function Workspace({ branchId }: { branchId: string }) {
  const { t } = useI18n();
  const { data: me } = useCurrentUser();
  const canView = hasPermission(me?.user, "allergens.view");
  const canManage = hasPermission(me?.user, "allergens.manage");
  const canReview = hasPermission(me?.user, "allergens.review");
  const workspace = useAllergenWorkspace(branchId, canView);
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("all");
  const [status, setStatus] = useState("active");
  const [classification, setClassification] = useState("all");
  const data = workspace.data;

  const activeSubjects = (data?.subjects ?? []).filter((x) => x.active);
  const reviewsCompleted = data?.settings?.enabled
    ? activeSubjects.filter((x) => x.reviewStatus !== "PENDING_REVIEW").length
    : 0;
  const pendingDeclarationReviews = data?.settings?.enabled
    ? activeSubjects.filter((x) => x.reviewStatus === "PENDING_REVIEW").length
    : 0;
  const verificationPending = data?.settings?.enabled
    ? activeSubjects.filter((x) => !x.summary.complete).length
    : 0;
  const containsCount = activeSubjects.filter((x) => declaredAllergens(x).length > 0).length;
  const noneDeclaredCount = activeSubjects.filter(
    (x) => x.heads.length > 0 && declaredAllergens(x).length === 0,
  ).length;
  const unresolvedWarnings = data?.settings?.enabled
    ? activeSubjects.filter(hasUnresolvedWarnings).length
    : 0;

  const items = (data?.subjects ?? []).filter((s) => {
    if (status !== "all" && (status === "active" ? !s.active : s.active)) return false;
    if (kind !== "all" && !s.key.startsWith(`${kind}:`)) return false;
    if (!s.name.toLowerCase().includes(search.toLowerCase())) return false;
    if (classification === "pending_review") return s.reviewStatus === "PENDING_REVIEW";
    if (classification === "reviewed") return s.reviewStatus === "REVIEWED";
    if (classification === "reviewed_verification_required") return s.reviewStatus === "REVIEWED_VERIFICATION_REQUIRED";
    if (classification === "contains") return declaredAllergens(s).length > 0;
    if (classification === "none_declared") return s.heads.length > 0 && declaredAllergens(s).length === 0;
    if (classification === "unresolved_warnings") return hasUnresolvedWarnings(s);
    return true;
  });

  if (me && !canView) return <p>{t("You do not have permission to view allergen evidence.")}</p>;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("Food safety")}</p>
          <h1 className="text-[32px] font-semibold tracking-tight">{t("Allergen management")}</h1>
          <p className="text-sm text-muted-foreground">{t("Source declarations, recipe dependencies and review history")}</p>
        </div>
        <Button variant="outline" onClick={() => void workspace.refetch()} disabled={workspace.isFetching}>
          <RefreshCw className="mr-2 h-4 w-4" />
          {t("Refresh")}
        </Button>
      </div>
      <p className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">
        {t("This records declarations; it does not certify food safety. Review the workflow and local requirements with a qualified professional.")}
      </p>
      {data?.settings?.enabled && pendingDeclarationReviews > 0 && (
        <p data-testid="allergen-unreviewed" className="text-sm font-medium text-warning">
          {t("{count} active products have allergen declarations awaiting manager review.", { count: pendingDeclarationReviews })}
        </p>
      )}
      {data?.settings?.enabled && activeSubjects.length > 0 && pendingDeclarationReviews === 0 && (
        <p data-testid="allergen-reviews-complete" className="rounded-xl border border-success/30 bg-success/10 p-3 text-sm font-medium text-success">
          {unresolvedWarnings > 0
            ? t("{count} declaration reviews completed. Separate verification warnings remain open.", { count: reviewsCompleted })
            : t("All {count} active declaration reviews are completed.", { count: reviewsCompleted })}
        </p>
      )}
      {data?.settings?.enabled && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">{t("Active products")}</p>
            <p className="text-2xl font-semibold tabular-nums text-foreground">{activeSubjects.length}</p>
          </Card>
          <Card className={`p-4 ${reviewsCompleted > 0 ? "border-success/40 bg-success/5" : ""}`}>
            <p className="text-xs text-muted-foreground">{t("Declaration reviews completed")}</p>
            <p className={`text-2xl font-semibold tabular-nums ${reviewsCompleted > 0 ? "text-success" : "text-foreground"}`}>
              {reviewsCompleted}
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">{t("Allergen verification pending")}</p>
            <p className={`text-2xl font-semibold tabular-nums ${verificationPending > 0 ? "text-warning" : "text-foreground"}`}>
              {verificationPending}
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">{t("Contains declared allergens")}</p>
            <p className="text-2xl font-semibold tabular-nums text-foreground">{containsCount}</p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">{t("No declared allergens")}</p>
            <p className="text-2xl font-semibold tabular-nums text-foreground">{noneDeclaredCount}</p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">{t("Unresolved warnings")}</p>
            <p className={`text-2xl font-semibold tabular-nums ${unresolvedWarnings > 0 ? "text-warning" : "text-foreground"}`}>
              {unresolvedWarnings}
            </p>
          </Card>
        </div>
      )}
      {workspace.isPending && <p role="status">{t("Loading…")}</p>}
      {workspace.isError && <p role="alert" className="text-destructive">{t("Could not load allergen information. Try again.")}</p>}
      {data && canManage && (
        <AllergenSettings key={data.settings?.version ?? "new"} branchId={branchId} settings={data.settings} />
      )}
      {data?.settings?.enabled && (
        <div className="grid items-start gap-5 xl:grid-cols-[340px_minmax(0,1fr)]">
          <section className="rounded-2xl border border-border bg-card p-4" aria-label={t("Products to review")}>
            <div className="relative">
              <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-9"
                aria-label={t("Search products")}
                placeholder={t("Search products")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <label className="mt-3 flex flex-col gap-1 text-xs text-muted-foreground">
              {t("Product type")}
              <select
                className="rounded-lg border border-border bg-background p-2 text-sm text-foreground"
                value={kind}
                onChange={(e) => setKind(e.target.value)}
              >
                {[["all", "All"], ["menu", "Menu items"], ["ingredient", "Ingredients"], ["modifier", "Modifiers"]].map(
                  ([value, label]) => (
                    <option key={value} value={value}>{t(label)}</option>
                  ),
                )}
              </select>
            </label>
            <label className="mt-3 flex flex-col gap-1 text-xs text-muted-foreground">
              {t("Classification")}
              <select
                className="rounded-lg border border-border bg-background p-2 text-sm text-foreground"
                value={classification}
                onChange={(e) => setClassification(e.target.value)}
              >
                {[
                  ["all", "All"],
                  ["pending_review", "Pending review"],
                  ["reviewed", "Reviewed"],
                  ["reviewed_verification_required", "Reviewed — verification required"],
                  ["contains", "Contains declared allergens"],
                  ["none_declared", "No declared allergens"],
                  ["unresolved_warnings", "Unresolved warnings"],
                ].map(([value, label]) => (
                  <option key={value} value={value}>{t(label)}</option>
                ))}
              </select>
            </label>
            <label className="mt-3 flex flex-col gap-1 text-xs text-muted-foreground">
              {t("Product status")}
              <select
                className="rounded-lg border border-border bg-background p-2 text-sm text-foreground"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                {[["active", "Active"], ["retired", "Retired"], ["all", "All"]].map(([value, label]) => (
                  <option key={value} value={value}>{t(label)}</option>
                ))}
              </select>
            </label>
            <div className="mt-3 flex max-h-[650px] flex-col gap-1 overflow-y-auto">
              {items.map((item) => {
                const declared = declaredAllergens(item);
                const warningsOpen = hasUnresolvedWarnings(item);
                return (
                  <button
                    key={item.key}
                    type="button"
                    className={`rounded-xl border p-3 text-left transition-colors ${
                      selected === item.key
                        ? "border-primary bg-primary/5"
                        : item.reviewStatus !== "PENDING_REVIEW"
                          ? "border-success/25 bg-success/5 hover:bg-success/10"
                          : "border-transparent hover:bg-secondary"
                    }`}
                    aria-pressed={selected === item.key}
                    onClick={() => setSelected(item.key)}
                  >
                    <span className="block text-sm font-medium">{item.name}</span>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {declared.length > 0
                        ? t("Contains: {list}", { list: declared.map((d) => d.name).join(", ") })
                        : item.heads.length > 0
                          ? t("No declared allergens")
                          : t("No declaration yet")}
                    </span>
                    <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <ReviewStatusBadge status={item.reviewStatus} t={t} />
                    </span>
                    {item.reviewStatus !== "PENDING_REVIEW" && warningsOpen && (
                      <span className="mt-1 block text-[11px] text-warning">
                        {t("Verification warnings remain")}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {!items.length && <p className="py-5 text-sm text-muted-foreground">{t("No matching products")}</p>}
          </section>
          {selected ? (
            <AllergenEvidence
              key={selected}
              branchId={branchId}
              subjectKey={selected}
              catalog={data.settings.catalog}
              suppliers={data.suppliers}
              canManage={canManage}
              canReview={canReview}
              onSelect={setSelected}
            />
          ) : (
            <div className="rounded-2xl border border-dashed border-border p-12 text-center text-muted-foreground">
              {t("Select a product to inspect its evidence and dependencies.")}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
