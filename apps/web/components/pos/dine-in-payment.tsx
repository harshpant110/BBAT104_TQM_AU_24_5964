"use client";

import { CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { OnlinePayment } from "@/components/pos/online-payment";
import { Button } from "@/components/ui/button";
import { QueryError } from "@/components/ui/query-error";
import { Skeleton } from "@/components/ui/skeleton";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import { useBillPreview, useOrder, type CreatedOrder } from "@/hooks/use-orders";
import { useActiveGateway } from "@/hooks/use-payment-gateways";
import { useStaffFormat } from "@/hooks/use-staff-format";
import { useRequestBill } from "@/hooks/use-workspace";
import { ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";
import { openReceiptPrint } from "@/lib/print";

/**
 * The payment step of Dine-in Ordering: the server's bill, then UPI or card through the payment gateway. There is
 * no cash and no "mark as paid" here. The bill shows as paid only when the server says the order is PAID, which it
 * does after the gateway itself confirmed the money.
 */
export function DineInPayment({
  order: sent,
  branchId,
  onDone,
}: {
  order: CreatedOrder;
  branchId: string | null;
  onDone: () => void;
}) {
  const fmt = useStaffFormat();
  const { t } = useI18n();
  const { data: me } = useCurrentUser();
  const { data: live } = useOrder(branchId, sent.id);
  const status = live?.status ?? sent.status;
  const billQuery = useBillPreview(branchId, sent.id, {}, status === "OPEN");
  const bill = billQuery.data;
  const canCollect = hasPermission(me?.user, "payments.collect");

  if (status === "PAID") {
    const methods = [...new Set((live?.payments ?? []).map((p) => fmt.code(p.method)))].join(", ");
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-center" role="status">
        <CheckCircle2 className="h-12 w-12 text-success" aria-hidden />
        <p className="text-lg font-semibold text-foreground">{t("Order #{orderNumber} paid", { orderNumber: sent.orderNumber })}</p>
        <p className="text-2xl font-semibold tabular-nums text-foreground">{fmt.currency(live?.totalAmount ?? sent.totalAmount)}</p>
        {methods && <p className="text-sm text-muted-foreground">{methods}</p>}
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          <Button
            variant="outline"
            className="h-11"
            onClick={() => branchId && openReceiptPrint(t, sent.id, branchId, { locale: fmt.localeTag })}
          >
            {t("Print receipt (browser)")}
          </Button>
          <Button className="h-11" onClick={onDone}>{t("New order")}</Button>
        </div>
      </div>
    );
  }
  if (status === "CANCELLED") {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
        <p className="text-sm font-medium text-foreground">{t("Order #{orderNumber} was", { orderNumber: sent.orderNumber })} {t("cancelled")}</p>
        <Button className="h-11" onClick={onDone}>{t("Done")}</Button>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto overflow-x-hidden">
      <ul className="flex flex-col gap-1.5 text-sm">
        {(live?.items ?? [])
         
          .map((i) => (
            <li key={i.id} className="flex justify-between gap-3">
              <span className="min-w-0 text-foreground">{i.quantity}× {i.nameSnapshot}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">{fmt.currency(i.lineTotal)}</span>
            </li>
          ))}
      </ul>

      {billQuery.isError && !bill ? (
        <QueryError error={billQuery.error} what={t("the bill")} onRetry={() => void billQuery.refetch()} retrying={billQuery.isFetching} />
      ) : !bill ? (
        <Skeleton className="h-24 rounded-xl" />
      ) : (
        <dl className="flex flex-col gap-1 border-t border-border pt-3 text-sm">
          <Row label={t("Subtotal")} value={fmt.currency(bill.subtotal)} />
          {bill.discountAmount > 0 && <Row label={t("Discount")} value={`-${fmt.currency(bill.discountAmount)}`} />}
          {bill.serviceChargeAmount > 0 && <Row label={t("Service charge")} value={fmt.currency(bill.serviceChargeAmount)} />}
          {bill.taxAmount > 0 && <Row label={t("Tax")} value={fmt.currency(bill.taxAmount)} />}
          {bill.amountPaid > 0 && <Row label={t("Paid")} value={fmt.currency(bill.amountPaid)} />}
          <div className="mt-1 flex items-baseline justify-between gap-3">
            <dt className="font-medium text-foreground">{t("Amount due")}</dt>
            <dd className="text-2xl font-semibold tabular-nums text-foreground" data-testid="dinein-due">{fmt.currency(bill.balanceDue)}</dd>
          </div>
        </dl>
      )}

      {canCollect ? (
        <Collect orderId={sent.id} branchId={branchId} />
      ) : (
        <HandToCashier orderId={sent.id} orderNumber={sent.orderNumber} branchId={branchId} />
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 text-muted-foreground">
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

function Collect({ orderId, branchId }: { orderId: string; branchId: string | null }) {
  const { t } = useI18n();
  const gateway = useActiveGateway();
  if (gateway.isPending) return <Skeleton className="h-14 rounded-xl" />;
  if (!gateway.data?.methods.length)
    return (
      <div className="flex flex-col gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm text-foreground" role="note">
        <p className="font-medium">{t("UPI and card payments are not set up yet")}</p>
        <p className="text-muted-foreground">
          {t("The Owner can connect a payment gateway in Settings → Payments. Until then this bill stays open and is settled at the till.")}
        </p>
        <Button variant="outline" className="h-11" nativeButton={false} render={<Link href={`/pos?addToOrder=${orderId}`} />}>
          {t("Open this bill in the POS")}
        </Button>
      </div>
    );
  return <OnlinePayment orderId={orderId} branchId={branchId} methods={gateway.data.methods} />;
}

/** A waiter never takes money: the existing bill handoff passes it to the till. */
function HandToCashier({ orderId, orderNumber, branchId }: { orderId: string; orderNumber: string; branchId: string | null }) {
  const { t } = useI18n();
  const request = useRequestBill(branchId);
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-secondary/60 p-4 text-sm">
      <p className="text-muted-foreground">{t("A cashier takes payment for this bill.")}</p>
      {request.isSuccess ? (
        <p className="font-medium text-success" role="status">{t("Bill #{orderNumber} sent to the cashier.", { orderNumber })}</p>
      ) : (
        <Button className="h-11" disabled={request.isPending} onClick={() => request.mutate(orderId)}>
          {request.isPending ? t("Sending…") : t("Send bill to cashier")}
        </Button>
      )}
      {request.isError && (
        <p className="text-destructive" role="alert">
          {request.error instanceof ApiError && request.error.status < 500 ? request.error.message : t("Could not send bill #{orderNumber}. Try again.", { orderNumber })}
        </p>
      )}
    </div>
  );
}
