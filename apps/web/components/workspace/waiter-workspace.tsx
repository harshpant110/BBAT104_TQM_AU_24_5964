"use client";

import Link from "next/link";
import { useState } from "react";
import { BellRing, CheckCircle2, ClipboardList, HandPlatter, LayoutGrid, Plus, Receipt, Send, UserRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useKdsProgress, type KitchenProgressTicket } from "@/hooks/use-kds";
import { useTableBoard } from "@/hooks/use-nfc";
import { useManagedOrders, useOpenOrders } from "@/hooks/use-orders";
import { useStaffFormat } from "@/hooks/use-staff-format";
import { useMyStats, useRequestBill, useResolveTableRequest, useTableRequests } from "@/hooks/use-workspace";
import { ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";
import { MyShiftPanel, OrderTypeBadge, Panel, Stat, StatGrid, WorkspaceHeader, tableLabel, useAgo } from "./shared";
import type { WorkspaceContext } from "./types";

/** The furthest-behind kitchen state of an order's tickets, for the waiter's list. */
export function kitchenState(tickets: Pick<KitchenProgressTicket, "status">[]): "none" | "waiting" | "preparing" | "ready" | "served" {
  if (tickets.length === 0) return "none";
  const s = tickets.map((k) => k.status);
  if (s.some((x) => x === "NEW" || x === "HELD" || x === "ACCEPTED")) return "waiting";
  if (s.some((x) => x === "PREPARING")) return "preparing";
  if (s.some((x) => x === "READY")) return "ready";
  return "served";
}

/**
 * C4 Waiter: own profile and shift, own and free tables, own active and
 * completed orders, kitchen progress and ready-to-serve, guest calls, and the
 * bill handoff to the cashier. The server narrows every list to this waiter;
 * the waiter never collects or settles money and sees no financial reports.
 */
export function WaiterWorkspace({ branchId, can }: WorkspaceContext) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const ago = useAgo();
  const stats = useMyStats(branchId);
  const open = useOpenOrders(branchId);
  const history = useManagedOrders(branchId, "history");
  const progress = useKdsProgress(branchId);
  const board = useTableBoard(can("tables.view") ? branchId : null);
  const calls = useTableRequests(branchId, can("tables.view"));
  const resolve = useResolveTableRequest(branchId);
  const requestBill = useRequestBill(branchId);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmBillOrderId, setConfirmBillOrderId] = useState<string | null>(null);

  const mine = (open.data ?? []).filter((o) => o.status === "OPEN");
  const byOrder = new Map<string, KitchenProgressTicket[]>();
  for (const k of progress.data ?? []) byOrder.set(k.orderId, [...(byOrder.get(k.orderId) ?? []), k]);
  const ready = (progress.data ?? []).filter((k) => k.status === "READY");
  const myTables = (board.data?.tables ?? []).filter((x) => x.assignedToMe);
  const freeTables = (board.data?.tables ?? []).filter((x) => x.orderCount === 0 && (x.state === "CLOSED" || x.state === "SETTLED"));
  const done = (history.data ?? []).filter((o) => o.status === "PAID").slice(0, 6);
  const s = stats.data;

  const askForBill = (orderId: string, orderNumber: string) => {
    setNotice(null);
    requestBill.mutate(orderId, {
      onSuccess: () => {
        setConfirmBillOrderId(null);
        setNotice({ ok: true, text: t("Bill #{orderNumber} sent to the cashier.", { orderNumber }) });
      },
      onError: (e) => {
        setConfirmBillOrderId(null);
        setNotice({
          ok: false,
          text: e instanceof ApiError && e.status < 500 ? e.message : t("Could not send bill #{orderNumber}. Try again.", { orderNumber }),
        });
      },
    });
  };

  const stateLabel: Record<ReturnType<typeof kitchenState>, string> = {
    none: t("Not sent to the kitchen"),
    waiting: t("Waiting in the kitchen"),
    preparing: t("Being prepared"),
    ready: t("Ready to serve"),
    served: t("Served"),
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <WorkspaceHeader title={t("Waiter workspace")} subtitle={t("Your tables, your orders and what the kitchen has ready")} />
        <Button nativeButton={false} render={<Link href="/pos" />}>
          <Plus className="h-4 w-4" aria-hidden />
          {t("New order")}
        </Button>
      </div>

      {notice && (
        <p role="status" className={notice.ok ? "rounded-lg bg-success/10 px-3 py-2 text-sm text-success" : "rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"}>
          {notice.text}
        </p>
      )}

      <Panel title={t("My day")} icon={UserRound} query={stats} what={t("your figures")}>
        {s && (
          <StatGrid>
            <Stat label={t("Orders taken")} value={fmt.number(s.orders)} hint={t("{dineIn} dine-in · {takeaway} takeaway", { dineIn: s.dineIn, takeaway: s.takeaway })} />
            <Stat label={t("Still open")} value={fmt.number(s.open)} />
            <Stat label={t("Settled")} value={fmt.number(s.settled)} hint={t("{count} sent to the cashier", { count: s.billsRequested })} />
            <Stat label={t("Items served")} value={fmt.number(s.items)} hint={s.covers > 0 ? t("{covers} guests", { covers: s.covers }) : undefined} />
          </StatGrid>
        )}
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel
          title={t("Ready to serve")}
          icon={HandPlatter}
          query={progress}
          what={t("kitchen progress")}
          isEmpty={ready.length === 0}
          empty={t("Nothing waiting at the pass.")}
          action={ready.length > 0 ? <Badge>{ready.length}</Badge> : undefined}
        >
          <ul className="flex flex-col divide-y divide-border/60 text-sm">
            {ready.map((k) => (
              <li key={k.id} className="flex items-center justify-between gap-3 py-2" data-testid="ready-ticket">
                <span className="flex items-center gap-2 font-medium text-foreground">
                  #{k.order.orderNumber}
                  <OrderTypeBadge type={k.order.type} />
                  <span className="font-normal text-muted-foreground">{tableLabel(t, k.order.table, t("Takeaway"))}</span>
                </span>
                <span className="text-xs text-muted-foreground">{ago(k.readyAt)}</span>
              </li>
            ))}
          </ul>
        </Panel>

        {can("tables.view") && (
          <Panel
            title={t("Guest calls")}
            icon={BellRing}
            query={calls}
            what={t("guest calls")}
            isEmpty={(calls.data?.length ?? 0) === 0}
            empty={t("No guest is calling.")}
          >
            <ul className="flex flex-col divide-y divide-border/60 text-sm">
              {(calls.data ?? []).map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="flex items-center gap-2 text-foreground">
                    {r.type === "BILL" ? <Receipt className="h-4 w-4" aria-hidden /> : <BellRing className="h-4 w-4" aria-hidden />}
                    {tableLabel(t, r.table, "")} · {r.type === "BILL" ? t("wants the bill") : t("needs a waiter")}
                  </span>
                  <Button size="sm" variant="outline" disabled={resolve.isPending} onClick={() => resolve.mutate(r.id)}>
                    {t("Done")}
                  </Button>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>

      <Panel
        title={t("My active orders")}
        icon={ClipboardList}
        href="/orders?tab=active"
        query={open}
        what={t("your orders")}
        isEmpty={mine.length === 0}
        empty={t("You have no open orders.")}
      >
        <ul className="flex flex-col divide-y divide-border/60 text-sm">
          {mine.map((o) => {
            const state = kitchenState(byOrder.get(o.id) ?? []);
            return (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5" data-testid="my-order">
                <span className="flex min-w-0 flex-col">
                  <span className="flex items-center gap-2 font-medium text-foreground">
                    #{o.orderNumber}
                    <OrderTypeBadge type={o.type} />
                    <span className="truncate font-normal text-muted-foreground">{tableLabel(t, o.table, o.guestName ?? "")}</span>
                  </span>
                  <span className={state === "ready" ? "text-xs font-medium text-success" : "text-xs text-muted-foreground"}>
                    {stateLabel[state]} · {fmt.currency(o.totalAmount)}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  {can("orders.edit") && (
                    <Button size="sm" variant="ghost" nativeButton={false} render={<Link href={`/pos?addToOrder=${o.id}`} />}>
                      {t("Add items")}
                    </Button>
                  )}
                  {o.billTakenAt ? (
                    <span className="flex items-center gap-1 text-xs font-medium text-success">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                      {t("Being processed")}
                    </span>
                  ) : o.billRequestedAt ? (
                    <span className="flex items-center gap-1 text-xs text-warning">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                      {t("Sent to Cashier")} · {ago(o.billRequestedAt)}
                    </span>
                  ) : confirmBillOrderId === o.id ? (
                    <span className="flex items-center gap-1.5">
                      <Button size="sm" disabled={requestBill.isPending} onClick={() => askForBill(o.id, o.orderNumber)}>
                        {t("Confirm & send")}
                      </Button>
                      <Button size="sm" variant="outline" disabled={requestBill.isPending} onClick={() => setConfirmBillOrderId(null)}>
                        {t("Cancel")}
                      </Button>
                    </span>
                  ) : (
                    <Button size="sm" disabled={requestBill.isPending} onClick={() => setConfirmBillOrderId(o.id)}>
                      <Send className="h-3.5 w-3.5" aria-hidden />
                      {t("Send Bill to Cashier")}
                    </Button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        {can("tables.view") && (
          <Panel title={t("Tables")} icon={LayoutGrid} href="/tables" query={board} what={t("tables")}>
            <div className="flex flex-col gap-3 text-sm">
              <div>
                <p className="mb-1 text-xs font-medium text-muted-foreground">{t("Assigned to you")}</p>
                {myTables.length === 0 ? (
                  <p className="text-muted-foreground">{t("No table is assigned to you.")}</p>
                ) : (
                  <ul className="flex flex-wrap gap-2">
                    {myTables.map((x) => (
                      <li key={x.id} className="rounded-lg border border-border px-2.5 py-1">
                        {tableLabel(t, x, "")} · {fmt.code(x.state)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <p className="mb-1 text-xs font-medium text-muted-foreground">{t("Free now")}</p>
                {freeTables.length === 0 ? (
                  <p className="text-muted-foreground">{t("No free table right now.")}</p>
                ) : (
                  <ul className="flex flex-wrap gap-2">
                    {freeTables.map((x) => (
                      <li key={x.id}>
                        <Link href={`/pos?tableId=${x.id}`} className="block rounded-lg border border-success/40 px-2.5 py-1 hover:bg-success/10">
                          {tableLabel(t, x, "")} · {t("{capacity} seats", { capacity: x.capacity })}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </Panel>
        )}

        <Panel
          title={t("Recently completed")}
          icon={CheckCircle2}
          href="/orders?tab=history"
          query={history}
          what={t("your completed orders")}
          isEmpty={done.length === 0}
          empty={t("No completed orders in the last week.")}
        >
          <ul className="flex flex-col divide-y divide-border/60 text-sm">
            {done.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 py-2">
                <span className="flex items-center gap-2 text-foreground">
                  #{o.orderNumber}
                  <OrderTypeBadge type={o.type} />
                </span>
                <span className="text-xs text-muted-foreground">{ago(o.createdAt)}</span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <MyShiftPanel />
    </div>
  );
}
