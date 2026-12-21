"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Clock, Download, HandCoins, Plus, ReceiptText } from "lucide-react";
import { PayDueDialog } from "@/components/customers/pay-due-dialog";
import { ChannelBadge, TypeBadge } from "@/components/orders/channel-badges";
import { ScanOrderInput } from "@/components/orders/scan-order-input";
import { TillSummaryCard } from "@/components/orders/till-summary-card";
import { BillRequestsPanel } from "@/components/workspace/shared";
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
import {
  useManagedOrders,
  useOpenOrders,
  useReleaseOrder,
  type ManagedOrder,
  type OpenOrder,
  type OrderChannel,
} from "@/hooks/use-orders";
import { useStaffFormat } from "@/hooks/use-staff-format";
import { openEntity } from "@/lib/entity-events";
import { downloadWithSession } from "@/lib/session-slot";
import { type Translate, useI18n } from "@/lib/i18n/context";
import { cn } from "@/lib/utils";

type BillingSection = "billing" | "unpaid" | "history";

const SECTIONS: { key: BillingSection; label: string }[] = [
  { key: "billing", label: "Billing" },
  { key: "unpaid", label: "Unpaid Bills" },
  { key: "history", label: "Order History" },
];

const FILTERS: { key: string; label: string; channel?: OrderChannel; type?: string }[] = [
  { key: "all", label: "All" },
  { key: "online", label: "Online", channel: "ONLINE" },
  { key: "offline", label: "Offline", channel: "STAFF" },
  { key: "takeaway", label: "Takeaway", type: "TAKEAWAY" },
  { key: "dinein", label: "Dine-in", type: "DINE_IN" },
];

const chip = (on: boolean) =>
  cn(
    "rounded-full border px-3.5 py-1.5 text-sm transition-colors",
    on
      ? "border-primary bg-primary text-primary-foreground"
      : "border-border text-muted-foreground hover:bg-secondary",
  );

function receivedAmount(o: Pick<OpenOrder, "payments" | "refunds">): number {
  const paid = (o.payments ?? []).reduce((s, p) => s + Number(p.amount), 0);
  const refunded = (o.refunds ?? []).reduce((s, r) => s + Number(r.amount), 0);
  return Math.round((paid - refunded) * 100) / 100;
}

function timeAgo(t: Translate, iso: string) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (m < 1) return t("just now");
  if (m < 60) return t("{m}m ago", { m });
  const h = Math.round(m / 60);
  return h < 24 ? t("{h}h ago", { h }) : t("{round}d ago", { round: Math.round(h / 24) });
}

function parseInitialSection(param: string | null): BillingSection {
  if (param === "history") return "history";
  if (param === "unpaid" || param === "active") return "unpaid";
  return "billing";
}

function OrdersView() {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const { branchId } = useBranch();
  const params = useSearchParams();
  const { data: me } = useCurrentUser();
  const canCollect = hasPermission(me?.user, "payments.collect");
  const canCreate = hasPermission(me?.user, "orders.create");
  const canPrint = hasPermission(me?.user, "bills.print");

  const [section, setSection] = useState<BillingSection>(() => parseInitialSection(params.get("tab")));
  const [filterKey, setFilterKey] = useState(() => {
    const f = params.get("filter");
    return FILTERS.some((x) => x.key === f) ? (f as string) : "all";
  });
  const filter = FILTERS.find((f) => f.key === filterKey) ?? FILTERS[0];
  const [hist, setHist] = useState({ from: "", to: "", q: "" });
  const [payingOrderId, setPayingOrderId] = useState<string | null>(null);

  const openQuery = useOpenOrders(branchId);
  const pendingQuery = useManagedOrders(branchId, "pending");
  const historyQuery = useManagedOrders(branchId, "history", filter.channel, filter.type, hist);
  const release = useReleaseOrder(branchId);

  const unpaidBills = (openQuery.data ?? []).filter((o) => o.status === "OPEN");
  const pendingOnline = pendingQuery.data ?? [];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[32px] font-semibold tracking-tight text-foreground">{t("Billing")}</h1>
          <p className="text-sm text-muted-foreground">
            {t("Create bills, collect unpaid payments and review completed order history.")}
          </p>
        </div>
        {canCreate && (
          <Button nativeButton={false} render={<Link href="/pos" />}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden />
            {t("New Bill")}
          </Button>
        )}
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label={t("Billing sections")}>
        {SECTIONS.map((s) => (
          <button
            key={s.key}
            type="button"
            role="tab"
            aria-selected={section === s.key}
            onClick={() => setSection(s.key)}
            className={chip(section === s.key)}
          >
            {t(s.label)}
            {s.key === "unpaid" && unpaidBills.length > 0 && (
              <span className="ml-2 rounded-full bg-warning/20 px-1.5 text-xs font-medium text-warning">
                {unpaidBills.length}
              </span>
            )}
          </button>
        ))}
      </div>

      {section === "billing" && (
        <div className="flex flex-col gap-5">
          {canCollect && <TillSummaryCard branchId={branchId} />}

          {pendingOnline.length > 0 && (
            <Card className="flex flex-col gap-2 border-primary/40 bg-primary/5 p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-foreground">
                  {pendingOnline.length === 1
                    ? t("1 online order pending")
                    : t("{count} online orders pending", { count: pendingOnline.length })}
                </p>
              </div>
              <div className="flex flex-col divide-y divide-border/60">
                {pendingOnline.map((o) => (
                  <div key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <button
                      type="button"
                      onClick={() => openEntity("Order", o.id)}
                      className="flex min-w-0 items-center gap-2 text-left hover:underline"
                    >
                      <span className="font-semibold">#{o.orderNumber}</span>
                      <TypeBadge type={o.type} />
                      <span className="truncate text-muted-foreground">{o.guestName ?? o.customer?.name ?? t("Walk-in guest")}</span>
                    </button>
                    <div className="flex items-center gap-2">
                      <span className="tabular-nums font-medium">{fmt.currency(o.totalAmount)}</span>
                      <Button size="sm" variant="outline" onClick={() => openEntity("Order", o.id)}>
                        {t("Review")}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="flex flex-col justify-between gap-3 p-5">
              <div>
                <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
                  <ReceiptText className="h-4 w-4 text-primary" aria-hidden />
                  {t("New Bill")}
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t("Start a counter, takeaway or dine-in order with live pricing and GST calculation.")}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {canCreate && (
                  <Button nativeButton={false} render={<Link href="/pos" />}>
                    <Plus className="mr-1.5 h-4 w-4" aria-hidden />
                    {t("New Bill")}
                  </Button>
                )}
                <ScanOrderInput branchId={branchId} />
              </div>
            </Card>

            <Card className="flex flex-col justify-between gap-3 p-5">
              <div>
                <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
                  <HandCoins className="h-4 w-4 text-warning" aria-hidden />
                  {t("Unpaid Bills")}
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t("{count} unpaid bills ready for settlement.", { count: unpaidBills.length })}
                </p>
              </div>
              <Button variant="outline" className="self-start" onClick={() => setSection("unpaid")}>
                {t("View all unpaid bills")}
              </Button>
            </Card>
          </div>

          {canCollect && <BillRequestsPanel branchId={branchId} meId={me?.user.id} />}

          <UnpaidBillsTable
            bills={unpaidBills}
            isLoading={openQuery.isLoading}
            canCollect={canCollect}
            onCollect={setPayingOrderId}
            onRelease={(id) => release.mutate(id)}
          />
        </div>
      )}

      {section === "unpaid" && (
        <div className="flex flex-col gap-5">
          {canCollect && <BillRequestsPanel branchId={branchId} meId={me?.user.id} />}
          <UnpaidBillsTable
            bills={unpaidBills}
            isLoading={openQuery.isLoading}
            canCollect={canCollect}
            onCollect={setPayingOrderId}
            onRelease={(id) => release.mutate(id)}
          />
        </div>
      )}

      {section === "history" && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilterKey(f.key)}
                className={cn(chip(filterKey === f.key), "py-1 text-xs")}
              >
                {t(f.label)}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label={t("History from date")}
              type="date"
              className="w-40"
              value={hist.from}
              onChange={(e) => setHist({ ...hist, from: e.target.value, to: hist.to || e.target.value })}
            />
            <Input
              aria-label={t("History to date")}
              type="date"
              className="w-40"
              value={hist.to}
              onChange={(e) => setHist({ ...hist, to: e.target.value, from: hist.from || e.target.value })}
            />
            <Input
              aria-label={t("Search bills")}
              placeholder={t("Bill number or guest")}
              className="w-56"
              value={hist.q}
              onChange={(e) => setHist({ ...hist, q: e.target.value })}
            />
            {(hist.from || hist.q) && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setHist({ from: "", to: "", q: "" })}>
                {t("Last 7 days")}
              </Button>
            )}
            <span className="text-xs text-muted-foreground">
              {hist.from ? t("{value} bills", { value: historyQuery.data?.length ?? 0 }) : t("Showing the last 7 days")}
            </span>
          </div>

          <HistoryTable branchId={branchId} canPrint={canPrint} orders={historyQuery.data ?? []} isLoading={historyQuery.isLoading} />
        </div>
      )}

      <PayDueDialog
        branchId={branchId}
        orderId={payingOrderId}
        open={!!payingOrderId}
        onOpenChange={(open) => !open && setPayingOrderId(null)}
      />
    </div>
  );
}

function UnpaidBillsTable({
  bills,
  isLoading,
  canCollect,
  onCollect,
}: {
  bills: OpenOrder[];
  isLoading: boolean;
  canCollect: boolean;
  onCollect: (id: string) => void;
  onRelease: (id: string) => void;
}) {
  const { t } = useI18n();
  const fmt = useStaffFormat();

  if (isLoading) {
    return (
      <Card className="flex flex-col gap-2 p-4">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-12 rounded-lg" />
        ))}
      </Card>
    );
  }
  if (bills.length === 0) {
    return (
      <Card className="flex flex-col items-center gap-1 py-12 text-center">
        <p className="text-sm font-medium text-foreground">{t("No unpaid bills right now")}</p>
        <p className="text-xs text-muted-foreground">{t("New bills and waiter bill requests appear here.")}</p>
      </Card>
    );
  }
  return (
    <Card className="overflow-x-auto p-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("Order")}</TableHead>
            <TableHead>{t("Type / Table")}</TableHead>
            <TableHead className="text-right">{t("Bill total")}</TableHead>
            <TableHead className="text-right">{t("Paid")}</TableHead>
            <TableHead className="text-right">{t("Balance due")}</TableHead>
            <TableHead className="text-right">{t("Action")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {bills.map((o) => {
            const paid = receivedAmount(o);
            const balance = Math.max(0, Number(o.totalAmount) - paid);
            return (
              <TableRow key={o.id}>
                <TableCell>
                  <button
                    type="button"
                    onClick={() => openEntity("Order", o.id)}
                    className="font-semibold text-foreground hover:underline"
                  >
                    #{o.orderNumber}
                  </button>
                  <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                    <Clock className="h-3 w-3" aria-hidden />
                    {timeAgo(t, o.createdAt ?? "")}
                    {o.billTakenAt ? (
                      <Badge variant="secondary" className="bg-success/15 px-1.5 py-0 text-[10px] font-medium text-success">
                        {t("Being processed")}
                      </Badge>
                    ) : o.billRequestedAt ? (
                      <Badge variant="secondary" className="bg-warning/15 px-1.5 py-0 text-[10px] font-medium text-warning">
                        {t("Sent to Cashier")}
                      </Badge>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <TypeBadge type={o.type} />
                    {o.table && <span className="text-xs text-muted-foreground">{o.table.name ?? `${t("Table")} ${o.table.number}`}</span>}
                  </div>
                  {(o.guestName || o.customer?.name) && (
                    <span className="text-xs text-muted-foreground">{o.guestName ?? o.customer?.name}</span>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">{fmt.currency(o.totalAmount)}</TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">{fmt.currency(paid)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums text-warning">{fmt.currency(balance)}</TableCell>
                <TableCell className="text-right">
                  {canCollect ? (
                    <Button size="sm" onClick={() => onCollect(o.id)}>
                      {t("Collect Payment")}
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => openEntity("Order", o.id)}>
                      {t("View")}
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}

function HistoryTable({
  branchId,
  canPrint,
  orders,
  isLoading,
}: {
  branchId: string | null;
  canPrint: boolean;
  orders: ManagedOrder[];
  isLoading: boolean;
}) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const downloadPdf = async (order: ManagedOrder) => {
    if (!branchId) return;
    setPdfError(null);
    setDownloadingId(order.id);
    try {
      const safeNum = order.orderNumber.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 80) || "receipt";
      await downloadWithSession(
        `/api/v1/orders/${encodeURIComponent(order.id)}/receipt.pdf?branchId=${encodeURIComponent(branchId)}`,
        `Bill-${safeNum}.pdf`,
      );
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : t("Could not download PDF bill. Try again."));
    } finally {
      setDownloadingId(null);
    }
  };

  if (isLoading) {
    return (
      <Card className="flex flex-col gap-2 p-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-12 rounded-lg" />
        ))}
      </Card>
    );
  }
  if (orders.length === 0) {
    return (
      <Card className="flex flex-col items-center gap-1 py-12 text-center">
        <p className="text-sm font-medium text-foreground">{t("No historical orders found")}</p>
        <p className="text-xs text-muted-foreground">{t("Try widening your date range or clearing search.")}</p>
      </Card>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {pdfError && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {pdfError}
        </p>
      )}
    <Card className="overflow-x-auto p-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("Order")}</TableHead>
            <TableHead>{t("Type")}</TableHead>
            <TableHead>{t("Customer")}</TableHead>
            <TableHead className="text-right">{t("Subtotal")}</TableHead>
            <TableHead className="text-right">{t("Discount")}</TableHead>
            <TableHead className="text-right">{t("GST")}</TableHead>
            <TableHead className="text-right">{t("Total")}</TableHead>
            <TableHead>{t("Status")}</TableHead>
            {canPrint && <TableHead className="text-right">{t("Receipt")}</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {orders.map((o) => (
            <TableRow
              key={o.id}
              className="cursor-pointer hover:bg-secondary/40"
              onClick={() => openEntity("Order", o.id)}
            >
              <TableCell>
                <div className="font-semibold text-foreground">#{o.orderNumber}</div>
                <div className="text-xs text-muted-foreground">
                  {new Date(o.createdAt).toLocaleString(fmt.localeTag, {
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </div>
              </TableCell>
              <TableCell>
                <div className="flex flex-wrap items-center gap-1.5">
                  <ChannelBadge channel={o.channel} />
                  <TypeBadge type={o.type} />
                </div>
              </TableCell>
              <TableCell className="text-sm text-muted-foreground">
                {o.guestName ?? o.customer?.name ?? t("Walk-in guest")}
              </TableCell>
              <TableCell className="text-right tabular-nums text-muted-foreground">{o.subtotal != null ? fmt.currency(o.subtotal) : "—"}</TableCell>
              <TableCell className="text-right tabular-nums text-muted-foreground">
                {Number(o.discountAmount ?? 0) > 0 ? `−${fmt.currency(o.discountAmount!)}` : "—"}
              </TableCell>
              <TableCell className="text-right tabular-nums text-muted-foreground">{o.taxAmount != null ? fmt.currency(o.taxAmount) : "—"}</TableCell>
              <TableCell className="text-right font-semibold tabular-nums text-foreground">{fmt.currency(o.totalAmount)}</TableCell>
              <TableCell>
                {o.voidedAt ? (
                  <Badge variant="outline" className="border-destructive text-destructive">{t("Voided")}</Badge>
                ) : o.status === "CANCELLED" ? (
                  <Badge variant="secondary">{t("Cancelled")}</Badge>
                ) : (
                  <Badge variant="secondary" className="text-success">{t("Paid")}</Badge>
                )}
              </TableCell>
              {canPrint && (
                <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                  {o.status === "PAID" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={downloadingId === o.id}
                      aria-label={t("Download PDF for order #{orderNumber}", { orderNumber: o.orderNumber })}
                      onClick={() => void downloadPdf(o)}
                    >
                      <Download className="mr-1 h-3.5 w-3.5" aria-hidden />
                      {downloadingId === o.id ? t("Preparing…") : t("PDF")}
                    </Button>
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
    </div>
  );
}

export default function OrdersPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <OrdersView />
    </Suspense>
  );
}
