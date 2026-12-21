"use client";

import Link from "next/link";
import { AlarmClock, BookOpen, ChefHat, Flame, HandPlatter, Package, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useKdsTickets, type KotTicket } from "@/hooks/use-kds";
import { useStockItems, useWasteEntries } from "@/hooks/use-stock-journal";
import { useStaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";
import { KitchenAvailabilityPanel } from "./kitchen-availability-panel";
import { LATE_TICKET_MINUTES } from "./manager-workspace";
import { MyShiftPanel, OrderTypeBadge, Panel, Stat, StatGrid, WorkspaceHeader, minutesSince, tableLabel, useAgo } from "./shared";
import type { WorkspaceContext } from "./types";

const WAITING = new Set(["NEW", "HELD", "ACCEPTED"]);

/** Tickets per kitchen station (a bar is a station, so bar preparation shows here too). */
export function ticketsByStation(tickets: Pick<KotTicket, "station" | "status">[]) {
  const map = new Map<string, { name: string | null; waiting: number; preparing: number; ready: number }>();
  for (const k of tickets) {
    const key = k.station?.id ?? "";
    const row = map.get(key) ?? { name: k.station?.name ?? null, waiting: 0, preparing: 0, ready: 0 };
    if (WAITING.has(k.status)) row.waiting++;
    else if (k.status === "PREPARING") row.preparing++;
    else if (k.status === "READY") row.ready++;
    map.set(key, row);
  }
  return [...map.entries()].map(([id, v]) => ({ id, ...v }));
}

/**
 * C5 Kitchen: incoming tickets, pending, preparing, timers, delayed and
 * ready, per station (bar included), stock on hand and today's waste. No
 * billing, payments or finance. Status changes happen on the Kitchen
 * Display, which this workspace links to.
 */
export function KitchenWorkspace({ branchId, can, today }: WorkspaceContext) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const ago = useAgo();
  const tickets = useKdsTickets(branchId, "", can("kds.manage"));
  const stock = useStockItems(can("production.record") ? branchId : null);
  const waste = useWasteEntries(can("production.record") ? branchId : null, {
    from: new Date(`${today}T00:00:00`).toISOString(),
    to: new Date(`${today}T23:59:59.999`).toISOString(),
  });

  const live = (tickets.data ?? []).filter((k) => k.status !== "SERVED");
  const waiting = live.filter((k) => WAITING.has(k.status));
  const preparing = live.filter((k) => k.status === "PREPARING");
  const ready = live.filter((k) => k.status === "READY");
  const delayed = live
    .filter((k) => k.status !== "READY" && minutesSince(k.createdAt) >= LATE_TICKET_MINUTES)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const stations = ticketsByStation(live);
  const outOfStock = (stock.data ?? []).filter((i) => Number(i.currentStock) <= 0);

  const TicketLine = ({ k }: { k: KotTicket }) => (
    <li className="flex items-center justify-between gap-3 py-2">
      <span className="flex min-w-0 items-center gap-2 text-foreground">
        <span className="font-medium">#{k.order.orderNumber}</span>
        <OrderTypeBadge type={k.order.type} />
        <span className="truncate text-muted-foreground">
          {tableLabel(t, k.order.table, k.order.guestName ?? t("Takeaway"))}
          {k.station ? ` · ${k.station.name}` : ""}
        </span>
      </span>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{ago(k.createdAt)}</span>
    </li>
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <WorkspaceHeader title={t("Kitchen workspace")} subtitle={t("What is waiting, cooking, late and ready across the kitchen and bar")} />
        {can("kds.manage") && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" nativeButton={false} render={<Link href="/recipes" />}>
              <BookOpen className="h-4 w-4" aria-hidden />
              {t("Recipes")}
            </Button>
            <Button nativeButton={false} render={<Link href="/kds" />}>
              <ChefHat className="h-4 w-4" aria-hidden />
              {t("Open the Kitchen Display")}
            </Button>
          </div>
        )}
      </div>

      {can("kds.manage") && (
        <Panel title={t("Tickets now")} icon={Flame} href="/kds" linkLabel={t("Kitchen display")} query={tickets} what={t("kitchen tickets")}>
          <StatGrid>
            <Stat label={t("Waiting")} value={fmt.number(waiting.length)} href="/kds" />
            <Stat label={t("Preparing")} value={fmt.number(preparing.length)} href="/kds" />
            <Stat label={t("Delayed")} value={fmt.number(delayed.length)} hint={t("waiting {minutes}+ min", { minutes: LATE_TICKET_MINUTES })} tone={delayed.length > 0 ? "danger" : undefined} />
            <Stat label={t("Ready, not yet served")} value={fmt.number(ready.length)} tone="success" />
          </StatGrid>
          {stations.length > 1 && (
            <ul className="flex flex-wrap gap-2 text-xs">
              {stations.map((s) => (
                <li key={s.id} className="rounded-lg border border-border px-2.5 py-1 text-foreground">
                  <span className="font-medium">{s.name ?? t("All stations")}</span>:{" "}
                  {t("{waiting} waiting, {preparing} cooking, {ready} ready", { waiting: s.waiting, preparing: s.preparing, ready: s.ready })}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}

      {can("kds.manage") && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Panel
            title={t("Delayed tickets")}
            icon={AlarmClock}
            query={tickets}
            what={t("kitchen tickets")}
            isEmpty={delayed.length === 0}
            empty={t("Nothing is running late.")}
            action={delayed.length > 0 ? <Badge variant="destructive">{delayed.length}</Badge> : undefined}
          >
            <ul className="flex flex-col divide-y divide-border/60 text-sm">
              {delayed.slice(0, 8).map((k) => (
                <TicketLine key={k.id} k={k} />
              ))}
            </ul>
          </Panel>
          <Panel
            title={t("Ready at the pass")}
            icon={HandPlatter}
            query={tickets}
            what={t("kitchen tickets")}
            isEmpty={ready.length === 0}
            empty={t("Nothing waiting to be picked up.")}
          >
            <ul className="flex flex-col divide-y divide-border/60 text-sm">
              {ready.slice(0, 8).map((k) => (
                <TicketLine key={k.id} k={k} />
              ))}
            </ul>
          </Panel>
        </div>
      )}

      {can("kds.manage") && <KitchenAvailabilityPanel branchId={branchId} />}

      {can("production.record") && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Panel
            title={t("Stock on hand")}
            icon={Package}
            query={stock}
            what={t("stock")}
            isEmpty={(stock.data?.length ?? 0) === 0}
            empty={t("No stock items are set up yet.")}
            action={outOfStock.length > 0 ? <Badge variant="destructive">{t("{count} out", { count: outOfStock.length })}</Badge> : undefined}
          >
            <ul className="flex max-h-64 flex-col divide-y divide-border/60 overflow-y-auto text-sm">
              {[...(stock.data ?? [])]
                .sort((a, b) => Number(a.currentStock) - Number(b.currentStock))
                .slice(0, 12)
                .map((i) => (
                  <li key={i.id} className="flex items-center justify-between gap-3 py-1.5">
                    <span className="truncate text-foreground">{i.name}</span>
                    <span className={Number(i.currentStock) <= 0 ? "shrink-0 tabular-nums text-destructive" : "shrink-0 tabular-nums text-muted-foreground"}>
                      {fmt.quantity(i.currentStock)} {fmt.unit(i.unit)}
                    </span>
                  </li>
                ))}
            </ul>
          </Panel>
          <Panel
            title={t("Waste today")}
            icon={Trash2}
            href="/inventory/waste"
            linkLabel={t("Log waste")}
            query={waste}
            what={t("waste entries")}
            isEmpty={(waste.data?.length ?? 0) === 0}
            empty={t("No waste logged today.")}
          >
            <ul className="flex flex-col divide-y divide-border/60 text-sm">
              {(waste.data ?? []).slice(0, 8).map((w) => (
                <li key={w.id} className="flex items-center justify-between gap-3 py-1.5">
                  <span className="truncate text-foreground">
                    {w.ingredient.name} · {fmt.code(w.reason)}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {fmt.quantity(w.enteredQuantity)} {fmt.unit(w.enteredUnit)}
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      )}

      <MyShiftPanel />
    </div>
  );
}
