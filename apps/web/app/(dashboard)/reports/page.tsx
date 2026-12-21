"use client";

import { useStaffFormat, type StaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";
import { useQuery } from "@tanstack/react-query";
import { Download, Printer } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import { useBranch } from "@/hooks/use-branch";
import { api, ApiError } from "@/lib/api";
import { downloadWithSession } from "@/lib/session-slot";
import { toast } from "@/lib/toast";
import { localDate, monthToDate } from "@/lib/report-dates";
import { cn } from "@/lib/utils";
import { SchedulesPanel } from "@/components/reports/schedules-panel";
import { openEntity } from "@/lib/entity-events";
import { BillViewDialog } from "@/components/reports/bill-view-dialog";
import { ReportSummary, type ReportSection } from "@/components/reports/report-summary";

interface CatalogEntry {
  key: string;
  title: string;
  group: string;
}
interface ReportResult {
  key: string;
  title: string;
  columns: string[];
  rows: (string | number | null)[][];
  totals?: (string | number | null)[];
  rowOrderIds?: string[];
}

const daysAgo = (n: number) => localDate(new Date(Date.now() - n * 86_400_000));
const PRESETS: { label: string; get: () => { from: string; to: string } }[] = [
  { label: "Today", get: () => ({ from: daysAgo(0), to: daysAgo(0) }) },
  { label: "Yesterday", get: () => ({ from: daysAgo(1), to: daysAgo(1) }) },
  { label: "Last 7 days", get: () => ({ from: daysAgo(6), to: daysAgo(0) }) },
  { label: "Last 15 days", get: () => ({ from: daysAgo(14), to: daysAgo(0) }) },
  { label: "Last 30 days", get: () => ({ from: daysAgo(29), to: daysAgo(0) }) },
  { label: "This month", get: monthToDate },
  { label: "Last 90 days", get: () => ({ from: daysAgo(89), to: daysAgo(0) }) },
  {
    label: "This year",
    get: () => ({ from: `${new Date().getFullYear()}-01-01`, to: daysAgo(0) }),
  },
  // The server accepts up to five years in one report, so every old invoice is reachable.
  { label: "All time", get: () => ({ from: daysAgo(1829), to: daysAgo(0) }) },
];
const SECTIONS: { key: ReportSection; label: string; group: string | null; hint: string }[] = [
  { key: "overview", label: "Overview", group: null, hint: "The headline numbers for the period: revenue, bills, refunds and discounts." },
  { key: "sales", label: "Sales", group: "Sales", hint: "What sold, by item, category and day." },
  { key: "payments", label: "Payments", group: "Payments", hint: "Money collected by method, refunds, unpaid bills and cashier shifts." },
  { key: "orders", label: "Orders", group: "Orders", hint: "Orders by type and status, cancellations, voids, tables and reservations." },
  { key: "inventory", label: "Inventory", group: "Inventory", hint: "Stock on hand, movements, waste and valuation." },
  { key: "staff", label: "Staff", group: "Staff", hint: "Attendance, hours worked and sales by staff member." },
  { key: "gst", label: "GST", group: "GST", hint: "Taxable value and CGST, SGST and IGST on bills, for your accountant. RestroFlow does not file returns." },
];
const OVERVIEW_KEYS = ["sales-daily", "invoices", "payment-methods"];
const SALES_SECTIONS = new Set<ReportSection>(["overview", "sales", "payments", "orders", "gst"]);
const PAGE_SIZE = 50;
const MONEY_COLS = /sales|tax|discount|tips|total|amount|refund|revenue|cost|margin|value|price/i;
function reportCell(fmt: StaffFormat, value: string | number | null, column: string) {
  if (typeof value === "number") {
    if (["Bill no.", "Order", "Table"].includes(column)) return value;
    return fmt.number(value, MONEY_COLS.test(column) ? 2 : undefined);
  }
  const billCount = column === "Bill no." && value?.match(/^(\d+) bills(?: \(first (\d+) only - narrow the dates\))?$/);
  if (billCount) {
    const count = fmt.number(Number(billCount[1]));
    return billCount[2]
      ? fmt.label("{count} bills (first {limit} only - narrow the dates)", { count, limit: fmt.number(Number(billCount[2])) })
      : fmt.label("{count} bills", { count });
  }
  if (column === "Date" && value && /^\d{4}-\d{2}-\d{2}$/.test(value)) return fmt.day(value);
  if (column === "Month" && value && /^\d{4}-\d{2}$/.test(value)) return fmt.day(value + "-01", { month: "long", year: "numeric" });
  if (value && ["Day", "Status", "Method", "Reason", "Type"].includes(column)) return fmt.code(value.toUpperCase().replaceAll(" ", "_"));
  if (value && column === "Unit") return fmt.unit(value);
  if (value && column === "Paid by") return value.split(" + ").map(fmt.code).join(" + ");
  return value ?? "—";
}

export default function ReportsPage() {
  const fmt = useStaffFormat();
  const { t } = useI18n();
  const { branchId } = useBranch();
  const { data: me } = useCurrentUser();
  const canExport = hasPermission(me?.user, "data.export");
  const [section, setSection] = useState<ReportSection>("overview");
  const [selKey, setKey] = useState("sales-daily");
  const [find, setFind] = useState("");
  const [sort, setSort] = useState<{ col: number; desc: boolean } | null>(null);
  const [page, setPage] = useState(0);
  const [viewBill, setViewBill] = useState<string | null>(null);
  const canTakeOrders = hasPermission(me?.user, "orders.create");
  const [range, setRange] = useState(() => ({
    from: daysAgo(6),
    to: daysAgo(0),
  }));

  const { data: catalog } = useQuery({
    queryKey: ["reports", "catalog"],
    queryFn: () => api.get<CatalogEntry[]>("/reports"),
  });
  const perms = me?.user;
  const canSummary = (s: ReportSection) =>
    SALES_SECTIONS.has(s) ? hasPermission(perms, "dashboard.sales.view")
    : s === "staff" ? hasPermission(perms, "attendance.manage") || hasPermission(perms, "staff.manage")
    : true;
  const reportsFor = (s: (typeof SECTIONS)[number]) =>
    (catalog ?? []).filter((c) => (s.group ? c.group === s.group : OVERVIEW_KEYS.includes(c.key)));
  const sections = SECTIONS.filter((s) => canSummary(s.key) || reportsFor(s).length > 0);
  const current = sections.find((s) => s.key === section) ?? sections[0];
  const reports = current ? reportsFor(current) : [];
  // A tab can open with a report the person cannot see: fall back to the tab's first one.
  const key = reports.some((c) => c.key === selKey) ? selKey : (reports[0]?.key ?? selKey);
  const qs = `branchId=${branchId}&from=${range.from}&to=${range.to}`;
  const { data, isLoading, error } = useQuery({
    queryKey: ["reports", key, branchId, range.from, range.to],
    queryFn: () => api.get<ReportResult>(`/reports/${key}?${qs}`),
    enabled: !!branchId && range.from <= range.to && reports.length > 0,
    retry: false,
  });

  const openSection = (s: ReportSection) => {
    setSection(s);
    const first = reportsFor(SECTIONS.find((x) => x.key === s)!)[0];
    if (first) openReport(first.key);
  };
  const openReport = (k: string) => {
    setKey(k);
    setSort(null);
    setPage(0);
    setFind("");
  };

  const q = find.trim().toLowerCase();
  const indexed = (data?.rows ?? []).map((r, i) => ({ r, i })).filter(({ r }) => !q || r.some((c) => String(c ?? "").toLowerCase().includes(q)));
  if (sort) {
    indexed.sort((a, b) => {
      const x = a.r[sort.col], y = b.r[sort.col];
      const cmp = typeof x === "number" && typeof y === "number" ? x - y : String(x ?? "").localeCompare(String(y ?? ""), undefined, { numeric: true });
      return sort.desc ? -cmp : cmp;
    });
  }
  const pages = Math.max(1, Math.ceil(indexed.length / PAGE_SIZE));
  const shown = indexed.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  return (
    <div className="flex flex-col gap-6">
      <div className="print:hidden">
        <h1 className="text-[32px] font-semibold tracking-tight text-foreground">{t("Reports")}</h1>
        <p className="text-sm text-muted-foreground">{t("Pick a period, read the summary, then open any report below to search, sort, print or export it")}</p>
      </div>

      <div role="tablist" aria-label={t("Report sections")} className="flex gap-1 overflow-x-auto border-b border-border print:hidden">
        {sections.map((s) => (
          <button
            key={s.key}
            type="button"
            role="tab"
            aria-selected={current?.key === s.key}
            onClick={() => openSection(s.key)}
            className={cn(
              "-mb-px shrink-0 whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium transition-colors",
              current?.key === s.key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t(s.label)}
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-6">
        <div className="flex min-w-0 flex-col gap-4">
          {current && <p className="text-sm text-muted-foreground print:hidden">{t(current.hint)}</p>}
          <div className="flex flex-wrap gap-2 print:hidden">
            {PRESETS.map((p) => {
              const r = p.get();
              const on = r.from === range.from && r.to === range.to;
              return (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setRange(r)}
                  aria-pressed={on}
                  className={cn(
                    "rounded-full border px-3 py-1 text-xs transition-colors",
                    on ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:bg-secondary",
                  )}
                >
                  {t(p.label)}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <span className="text-xs text-muted-foreground">{t("Custom")}</span>
            <Input aria-label={t("Report from date")} type="date" className="w-40" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
            <Input aria-label={t("Report to date")} type="date" className="w-40" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
            <Input aria-label={t("Search this report")} placeholder={data?.rowOrderIds ? t("Find bill, customer, payment…") : t("Search this report")} className="w-56" value={find} onChange={(e) => { setFind(e.target.value); setPage(0); }} />
            <Button variant="outline" size="sm" onClick={() => window.print()}>
              <Printer className="mr-2 h-4 w-4" /> {t("Print")}
            </Button>
            {canExport &&
              (["xlsx", "pdf", "csv"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => void downloadWithSession(`/api/v1/reports/${key}/export?${qs}&format=${f}`, `${key}.${f}`).catch(() => toast.error(t("Could not download file")))}
                  className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-sm hover:bg-secondary"
                >
                  <Download className="mr-2 h-4 w-4" /> {f === "xlsx" ? t("Excel") : f.toUpperCase()}
                </button>
              ))}
          </div>

          {current && canSummary(current.key) && <ReportSummary section={current.key} branchId={branchId} from={range.from} to={range.to} />}

          {reports.length > 1 && (
            <div className="flex flex-wrap gap-2 print:hidden" aria-label={t("Reports in this section")}>
              {reports.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => openReport(c.key)}
                  aria-pressed={key === c.key}
                  className={cn(
                    "rounded-lg border px-3 py-1.5 text-sm transition-colors",
                    key === c.key ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground hover:bg-secondary",
                  )}
                >
                  {fmt.label(c.title)}
                </button>
              ))}
            </div>
          )}

          {reports.length > 0 && (<>
          <Card className="overflow-x-auto p-4">
            <h2 className="mb-3 text-lg font-semibold text-foreground">{fmt.label(data?.title ?? catalog?.find((c) => c.key === key)?.title ?? "")}</h2>
            {key === "production-variance" && (
              <p className="mb-3 max-w-4xl text-sm text-muted-foreground">
                {t("All posted production inputs in the selected period, in each ingredient's stock unit. A dash means unavailable: if any voucher lacks an expected quantity, the expected total and variance are unknown. A zero expectation has no percentage variance. Quantities are not totalled across ingredients.")}
              </p>
            )}
            {key === "counts-variance" && (
              <p className="mb-3 max-w-4xl text-sm text-muted-foreground">
                {t("Between the opening count (latest stock count on or before the start date) and the closing count (latest on or before the end date). Actual usage is what physically disappeared: opening + received − sent back − closing. An ingredient not counted at both ends shows a dash. Book usage and waste are what the ledger recorded; count corrections are the stock-take adjustments themselves.")}
              </p>
            )}
            <p className="mb-3 hidden text-xs text-muted-foreground print:block">{t("{from} to {to}", { from: fmt.day(range.from), to: fmt.day(range.to) })}</p>
            {isLoading ? (
              <Skeleton className="h-32" />
            ) : error ? (
              <p className="text-sm text-destructive">{error instanceof ApiError ? error.message : t("Could not load report")}</p>
            ) : data && data.rows.length > 0 ? (
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    {data.columns.map((c, j) => (
                      <th key={c} className="py-1 pr-4 font-medium" aria-sort={sort?.col === j ? (sort.desc ? "descending" : "ascending") : undefined}>
                        <button
                          type="button"
                          className="hover:text-foreground"
                          onClick={() => setSort(sort?.col === j ? { col: j, desc: !sort.desc } : { col: j, desc: false })}
                        >
                          {fmt.label(c)}
                          {sort?.col === j ? (sort.desc ? " ↓" : " ↑") : ""}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map(({ r, i }) => {
                    const orderId = data.rowOrderIds?.[i];
                    const dayDrill = key === "sales-daily" && typeof r[0] === "string";
                    const go = () => {
                      if (orderId) {
                        if (canTakeOrders) openEntity("Order", orderId);
                        else setViewBill(orderId);
                      }
                      else if (dayDrill) {
                        setSection("payments");
                        openReport("invoices");
                        setRange({ from: String(r[0]), to: String(r[0]) });
                      }
                    };
                    const clickable = !!orderId || dayDrill;
                    return (
                      <tr
                        key={i}
                        className={cn("border-t border-border", clickable && "cursor-pointer hover:bg-secondary/50")}
                        {...(clickable
                          ? {
                              onClick: go,
                              tabIndex: 0,
                              role: "button",
                              "aria-label": orderId ? t("Open bill {value}", { value: (r[2]) ?? "" }) : t("Show every bill on {value}", { value: (r[0]) ?? "" }),
                              onKeyDown: (e: React.KeyboardEvent) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  go();
                                }
                              },
                            }
                          : {})}
                      >
                        {r.map((cell, j) => (
                          <td key={j} className="py-1.5 pr-4 tabular-nums">{reportCell(fmt, cell, data.columns[j])}</td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
                {data.totals && (
                  <tfoot>
                    <tr className="border-t-2 border-border font-semibold">
                      {data.totals.map((cell, j) => (
                        <td key={j} className="py-2 pr-4 tabular-nums">{j === 0 && cell === "Total" ? t("Total") : reportCell(fmt, cell, data.columns[j])}</td>
                      ))}
                    </tr>
                  </tfoot>
                )}
              </table>
            ) : (
              <p className="py-8 text-center text-sm text-muted-foreground">{t("No data for this period.")}</p>
            )}
            {data && pages > 1 && (
              <div className="mt-3 flex items-center justify-end gap-2 text-sm print:hidden">
                <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>{t("Previous")}</Button>
                <span className="text-muted-foreground">{t("Page {page} of {pages}", { page: fmt.number(page + 1), pages: fmt.number(pages) })}</span>
                <Button variant="outline" size="sm" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>{t("Next")}</Button>
              </div>
            )}
          </Card>
          </>)}

          <BillViewDialog branchId={branchId} orderId={viewBill} onClose={() => setViewBill(null)} />

          {canExport && (
            <SchedulesPanel
              branchId={branchId}
              reportKey={key}
              titles={Object.fromEntries((catalog ?? []).map((c) => [c.key, fmt.label(c.title)]))}
            />
          )}
        </div>
      </div>
    </div>
  );
}
