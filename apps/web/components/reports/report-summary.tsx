"use client";

import { useQuery } from "@tanstack/react-query";
import { Info } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useStaffFormat, type StaffFormat } from "@/hooks/use-staff-format";
import { api, ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";

export type ReportSection = "overview" | "sales" | "payments" | "orders" | "inventory" | "staff" | "gst";
type Format = "money" | "number" | "percent" | "text" | "hours";

interface SectionSummary {
  cards: { key: string; label: string; value: number | string | null; format: Format; hint: string }[];
  daily?: ({ date: string } & Record<string, number | string>)[];
  breakdown?: { label: string; value: number; count?: number }[];
  breakdownTitle?: string;
  secondary?: { label: string; value: number; count?: number }[];
  secondaryTitle?: string;
}

/** Which daily series each tab draws, and how its numbers read. */
const TREND: Record<ReportSection, { key: string; label: string; format: Format } | null> = {
  overview: { key: "revenue", label: "Revenue by day", format: "money" },
  sales: { key: "sales", label: "Item sales by day", format: "money" },
  payments: { key: "collected", label: "Payments collected by day", format: "money" },
  orders: { key: "DINE_IN", label: "Dine-in orders by day", format: "number" },
  inventory: { key: "consumption", label: "Stock used by day (value)", format: "money" },
  staff: { key: "hours", label: "Hours worked by day", format: "hours" },
  gst: null,
};
const BREAKDOWN_FORMAT: Record<ReportSection, [Format, Format]> = {
  overview: ["money", "money"],
  sales: ["money", "money"],
  payments: ["money", "money"],
  orders: ["number", "number"],
  inventory: ["number", "number"],
  staff: ["hours", "money"],
  gst: ["money", "money"],
};

function show(fmt: StaffFormat, value: number | string | null, format: Format) {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return /^\d{4}-\d{2}-\d{2}$/.test(value) ? fmt.day(value) : /^[A-Z_]+$/.test(value) ? fmt.code(value) : value;
  if (format === "money") return fmt.currency(value);
  if (format === "percent") return fmt.percent(value, 1);
  if (format === "hours") return fmt.label("{value} h", { value: fmt.number(value, 1) });
  return fmt.number(value);
}

export function ReportSummary({ section, branchId, from, to }: { section: ReportSection; branchId: string | null; from: string; to: string }) {
  const fmt = useStaffFormat();
  const { t } = useI18n();
  const { data, isLoading, error } = useQuery({
    queryKey: ["reports", "summary", section, branchId, from, to],
    queryFn: () => api.get<SectionSummary>(`/reports/summary/${section}?branchId=${branchId}&from=${from}&to=${to}`),
    enabled: !!branchId && from <= to,
    retry: false,
  });

  if (isLoading) return <Skeleton className="h-40" />;
  if (error) return <p className="text-sm text-destructive">{error instanceof ApiError ? error.message : t("Could not load report")}</p>;
  if (!data) return null;

  const trend = TREND[section];
  const series = trend && data.daily?.length ? data.daily : null;
  const [fmtA, fmtB] = BREAKDOWN_FORMAT[section];
  const compact = new Intl.NumberFormat(fmt.localeTag, { notation: "compact", maximumFractionDigits: 1 });

  return (
    <div className="flex flex-col gap-4 print:hidden">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        {data.cards.map((c) => (
          <Card key={c.key} className="flex flex-col gap-1 p-4">
            <p className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
              {t(c.label)}
              <span title={t(c.hint)} aria-label={t(c.hint)} className="cursor-help">
                <Info className="h-3 w-3" />
              </span>
            </p>
            <p className="truncate text-xl font-semibold tabular-nums text-foreground">{show(fmt, c.value, c.format)}</p>
            <p className="text-xs text-muted-foreground">{t(c.hint)}</p>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {series && trend && (
          <Card className="p-4">
            <h3 className="mb-2 text-sm font-medium text-foreground">{t(trend.label)}</h3>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="date" tickFormatter={(d: string) => fmt.day(d, { day: "numeric", month: "short" })} tick={{ fontSize: 11 }} stroke="var(--muted-foreground)" />
                  <YAxis width={48} tickFormatter={(v: number) => compact.format(v)} tick={{ fontSize: 11 }} stroke="var(--muted-foreground)" />
                  <Tooltip
                    labelFormatter={(d) => fmt.day(String(d))}
                    formatter={(v) => [show(fmt, Number(v), trend.format), t(trend.label)]}
                  />
                  <Line type="monotone" dataKey={trend.key} stroke="var(--primary)" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Card>
        )}
        {[
          { title: data.breakdownTitle, rows: data.breakdown, f: fmtA },
          { title: data.secondaryTitle, rows: data.secondary, f: fmtB },
        ]
          .filter((b) => b.title && b.rows?.length)
          .map((b) => (
            <Card key={b.title} className="p-4">
              <h3 className="mb-2 text-sm font-medium text-foreground">{t(b.title!)}</h3>
              <div style={{ height: Math.max(120, Math.min(10, b.rows!.length) * 30) }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    layout="vertical"
                    data={b.rows!.slice(0, 10).map((r) => ({ ...r, name: show(fmt, r.label, "text") }))}
                    margin={{ top: 0, right: 16, bottom: 0, left: 0 }}
                  >
                    <XAxis type="number" hide />
                    <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 11 }} stroke="var(--muted-foreground)" />
                    <Tooltip formatter={(v) => [show(fmt, Number(v), b.f), ""]} />
                    <Bar dataKey="value" fill="var(--primary)" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          ))}
      </div>
    </div>
  );
}
