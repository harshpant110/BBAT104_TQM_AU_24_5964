"use client";

import { useState } from "react";
import { Inbox } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { requestErrorText } from "@/components/orders/order-requests";
import { useApprovalQueue, useDecideApprovalRequest } from "@/hooks/use-approval-requests";
import { useStaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";
import { Panel, tableLabel, useAgo } from "./shared";

/**
 * RestroFlow MGR-006: discounts above a cashier's limit and cancellations sent
 * to the manager queue. Nobody decides their own request; a rejection needs a reason.
 */
export function ApprovalRequestsPanel({ branchId, meId }: { branchId: string | null; meId: string | undefined }) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const ago = useAgo();
  const q = useApprovalQueue(branchId);
  const decide = useDecideApprovalRequest(branchId);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const rows = q.data ?? [];

  const onDecide = (id: string, approve: boolean) => {
    if (!approve && !reason.trim()) return setError(t("Give a reason for the rejection."));
    setError(null);
    decide.mutate(
      { id, approve, reason: approve ? undefined : reason.trim() },
      {
        onSuccess: () => {
          setRejecting(null);
          setReason("");
        },
        onError: (e) => setError(requestErrorText(t, e)),
      },
    );
  };

  return (
    <Panel
      title={t("Requests to approve")}
      icon={Inbox}
      query={q}
      what={t("approval requests")}
      isEmpty={rows.length === 0}
      empty={t("No requests are waiting.")}
      action={rows.length > 0 ? <Badge>{rows.length}</Badge> : undefined}
    >
      {error && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <ul className="flex flex-col divide-y divide-border/60">
        {rows.map((r) => {
          const mine = r.requestedById === meId;
          const where = tableLabel(t, r.order.table, t("Takeaway"));
          return (
            <li key={r.id} className="flex flex-col gap-2 py-2.5" data-testid="approval-request">
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium text-foreground">
                    {r.kind === "DISCOUNT"
                      ? t("Discount of {amount} on #{orderNumber}", { amount: fmt.currency(r.amount), orderNumber: r.order.orderNumber })
                      : t("Cancel #{orderNumber}", { orderNumber: r.order.orderNumber })}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {where} · {r.requestedByName ?? ""} · {ago(r.createdAt)}
                  </span>
                  <span className="text-xs text-foreground">{r.reason}</span>
                </span>
                {mine ? (
                  <span className="text-xs text-muted-foreground">{t("Your own request: another manager decides")}</span>
                ) : (
                  <span className="flex gap-2">
                    <Button size="sm" disabled={decide.isPending} onClick={() => onDecide(r.id, true)}>
                      {t("Approve")}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setError(null);
                        setReason("");
                        setRejecting(rejecting === r.id ? null : r.id);
                      }}
                    >
                      {t("Reject")}
                    </Button>
                  </span>
                )}
              </div>
              {rejecting === r.id && (
                <div className="flex gap-2">
                  <Input
                    aria-label={t("Reason for the rejection")}
                    placeholder={t("Reason for the rejection")}
                    value={reason}
                    maxLength={300}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <Button size="sm" variant="destructive" disabled={decide.isPending} onClick={() => onDecide(r.id, false)}>
                    {t("Reject")}
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
