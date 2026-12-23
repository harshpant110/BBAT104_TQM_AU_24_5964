"use client";

import { useStaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";
import { Check, Download, HandCoins, Pencil, Phone, Send, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { BrandIcon } from "@/components/ui/brand-icon";
import { StatusNote, useNoteToast } from "@/components/ui/status-note";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { ChannelBadge, TypeBadge } from "@/components/orders/channel-badges";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { QueryError } from "@/components/ui/query-error";
import { CancelOrderDialog, useCanCancelOrders } from "@/components/orders/cancel-order-dialog";
import { AskCancelButton, ChangeWaiterButton } from "@/components/orders/order-requests";
import { DeliveryWhere } from "@/components/orders/delivery-where";
import { EditBillDialog } from "@/components/orders/edit-bill-dialog";
import { VoidOrderDialog } from "@/components/orders/void-order-dialog";
import { RefundDialog } from "@/components/orders/refund-dialog";
import { SplitBillDialog } from "@/components/orders/split-bill-dialog";
import { TransferItemsDialog } from "@/components/orders/transfer-items-dialog";
import { PayDueDialog } from "@/components/customers/pay-due-dialog";
import { openEntity } from "@/lib/entity-events";
import { ReasonDialog } from "@/components/orders/reason-dialog";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import { useAcceptOrder, useOrder, useRejectOrder } from "@/hooks/use-orders";
import { useRequestBill } from "@/hooks/use-workspace";
import { ApiError } from "@/lib/api";
import { downloadWithSession } from "@/lib/session-slot";
import { cn } from "@/lib/utils";

const CANCEL_SOURCE_LABEL = {
  STAFF: "Cancelled by staff",
  CUSTOMER: "Cancelled at the guest's request",
  KITCHEN_REJECTED: "Rejected by the kitchen",
  ONLINE_DECLINED: "Declined when it came in",
} as const;

export function OrderDetailDialog({
  branchId,
  orderId,
  open,
  onOpenChange,
}: {
  branchId: string | null;
  orderId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const fmt = useStaffFormat();
  const { t } = useI18n();
  const { data: order, isLoading, isError, error, refetch, isFetching } = useOrder(branchId, open ? orderId : null);
  const accept = useAcceptOrder(branchId);
  const reject = useRejectOrder(branchId);
  const requestBill = useRequestBill(branchId);
  const { note, clear: clearNote, toast } = useNoteToast();
  const canCancelRole = useCanCancelOrders();
  const { data: me } = useCurrentUser();
  const canEditRole = hasPermission(me?.user, "orders.edit");
  const canAnswer = hasPermission(me?.user, "orders.accept");
  const canAskCancel = hasPermission(me?.user, "orders.create");
  const canReassign = hasPermission(me?.user, "tables.manage");
  const canPrint = hasPermission(me?.user, "bills.print");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [declineOpen, setDeclineOpen] = useState(false);
  const [confirmSendBill, setConfirmSendBill] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [billOpen, setBillOpen] = useState(false);
  // RestroFlow: finished bills are voided (with a reason), never deleted.
  const canVoid = hasPermission(me?.user, "orders.void");
  const canRefund = hasPermission(me?.user, "refunds.process");
  const canCollect = hasPermission(me?.user, "payments.collect");
  const customerName = order?.guestName ?? order?.customer?.name ?? t("Walk-in guest");
  const pending = order?.status === "OPEN" && order?.acceptance === "PENDING";
  const canCancel = order?.status === "OPEN" && !pending;
  // Money held on an open (part-paid) bill: payments less refunds given back while it was open.
  const receivedOnOpenBill =
    order?.status === "OPEN"
      ? Math.round(
          ((order.payments ?? []).reduce((sum, p) => sum + Number(p.amount), 0) -
            (order.refunds ?? []).filter((r) => r.beforeSettlement).reduce((sum, r) => sum + Number(r.amount), 0)) *
            100,
        ) / 100
      : 0;
  const run = (fn: () => Promise<unknown>, done: string) =>
    fn().then(
      () => {
        toast.success(done);
        onOpenChange(false);
      },
      (err: unknown) => toast.error(err instanceof Error ? err.message : t("Something went wrong")),
    );
  const phone = order?.customer?.phone ?? order?.guestPhone ?? null;
  const billStatus: "not_sent" | "sent" | "processing" | "completed" = !order
    ? "not_sent"
    : order.status === "PAID"
      ? "completed"
      : order.billTakenAt
        ? "processing"
        : order.billRequestedAt
          ? "sent"
          : "not_sent";
  const handleDownloadPdf = async () => {
    if (!order || !branchId) return;
    setDownloadingPdf(true);
    try {
      const safeNum = order.orderNumber.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 80) || "receipt";
      await downloadWithSession(
        `/api/v1/orders/${encodeURIComponent(order.id)}/receipt.pdf?branchId=${encodeURIComponent(branchId)}`,
        `Bill-${safeNum}.pdf`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("Could not download PDF bill. Try again."));
    } finally {
      setDownloadingPdf(false);
    }
  };
  const handleSendBillToCashier = () => {
    if (!order) return;
    requestBill.mutate(order.id, {
      onSuccess: () => {
        setConfirmSendBill(false);
        toast.success(t("Bill #{orderNumber} sent to the cashier.", { orderNumber: order.orderNumber }));
        void refetch();
      },
      onError: (err) => {
        setConfirmSendBill(false);
        toast.error(
          err instanceof ApiError && err.status < 500
            ? err.message
            : t("Could not send bill #{orderNumber}. Try again.", { orderNumber: order.orderNumber }),
        );
      },
    });
  };
  const waHref = phone
    ? `https://wa.me/${phone.replace(/[^\d]/g, "")}?text=${encodeURIComponent(
        `Hi, this is regarding your order #${order?.orderNumber}.`,
      )}`
    : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {order ? t("Order #{orderNumber}", { orderNumber: order.orderNumber }) : t("Order details")}
            {order && <ChannelBadge channel={order.channel} />}
          </DialogTitle>
        </DialogHeader>
        <StatusNote note={note} onClear={clearNote} />

        {isError ? (
          <QueryError error={error} what={t("this order")} onRetry={() => void refetch()} retrying={isFetching} />
        ) : isLoading || !order ? (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-8 rounded-lg" />
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-4 text-sm">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <TypeBadge type={order.type} />
              <Badge variant="secondary" className="font-normal">
                {pending ? t("Awaiting acceptance") : order.acceptance === "REJECTED" ? t("Rejected") : fmt.code(order.status)}
              </Badge>
              {order.table && (
                <span>{t("Table")} {order.table.name ?? order.table.number}</span>
              )}
            </div>

            <div className="flex flex-col gap-1">
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t("Items")}
              </div>
              <div className="flex flex-col divide-y divide-border rounded-lg border border-border">
                {order.items.map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-2 px-3 py-2">
                    <div className="flex flex-col">
                      <span className="font-medium text-foreground">
                        {item.quantity}× {item.nameSnapshot}
                      </span>
                      {item.modifiers.length > 0 && (
                        <span className="text-xs text-muted-foreground">
                          {item.modifiers.map((m) => m.nameSnapshot).join(", ")}
                        </span>
                      )}
                      {(item.comboComponents?.length ?? 0) > 0 && (
                        <span className="text-xs text-muted-foreground">
                          {item.comboComponents!.map((c) => `${c.quantity * item.quantity}× ${c.nameSnapshot}`).join(", ")}
                        </span>
                      )}
                    </div>
                    <span className="tabular-nums text-foreground">
                      {fmt.currency(item.lineTotal)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1 rounded-lg bg-secondary/40 px-3 py-2">
              <div className="flex items-center justify-between text-muted-foreground">
                <span>{t("Subtotal")}</span>
                <span className="tabular-nums">{fmt.currency(order.subtotal)}</span>
              </div>
              {Number(order.discountAmount ?? 0) > 0 && (
                <div className="flex items-center justify-between text-muted-foreground">
                  <span>{t("Discount")}</span>
                  <span className="tabular-nums">−{fmt.currency(order.discountAmount)}</span>
                </div>
              )}
              <div className="flex items-center justify-between text-muted-foreground">
                <span>{t("Tax")}</span>
                <span className="tabular-nums">{fmt.currency(order.taxAmount)}</span>
              </div>
              <div className="flex items-center justify-between font-medium text-foreground">
                <span>{t("Total")}</span>
                <span className="tabular-nums">{fmt.currency(order.totalAmount)}</span>
              </div>
              {order.status === "OPEN" && receivedOnOpenBill > 0 && (
                <>
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>{t("Paid so far")}</span>
                    <span className="tabular-nums">{fmt.currency(receivedOnOpenBill)}</span>
                  </div>
                  <div className="flex items-center justify-between font-semibold text-warning">
                    <span>{t("Balance due")}</span>
                    <span className="tabular-nums">{fmt.currency(Math.max(0, Number(order.totalAmount) - receivedOnOpenBill))}</span>
                  </div>
                </>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t("Customer")}
              </div>
              <span className="font-medium text-foreground">{customerName}</span>
              {phone ? (
                <>
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <Phone className="h-4 w-4" /> {phone}
                  </span>
                  <div className="flex gap-2">
                    <a href={`tel:${phone}`} className={cn(buttonVariants({ size: "sm" }), "flex-1")}>
                      <Phone className="mr-1.5 h-4 w-4" /> {t("Call")}
                    </a>
                    <a
                      href={waHref ?? "#"}
                      target="_blank"
                      rel="noreferrer"
                      className={cn(buttonVariants({ variant: "outline", size: "sm" }), "flex-1")}
                    >
                      <BrandIcon brand="whatsapp" className="mr-1.5 h-4 w-4" /> {t("WhatsApp")}
                    </a>
                  </div>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">{t("No phone number on file.")}</p>
              )}
            </div>

            <DeliveryWhere order={order} />

            {order.notes && (
              <p className="rounded-lg bg-secondary/40 px-3 py-2 text-xs text-muted-foreground">{t("Note: {notes}", { notes: order.notes })}</p>
            )}

            {pending && canAnswer && (
              <div className="flex gap-2">
                <Button
                  className="h-11 flex-1"
                  disabled={accept.isPending}
                  onClick={() => run(() => accept.mutateAsync(order.id), t("Order accepted — sent to the kitchen"))}
                >
                  <Check className="mr-1.5 h-4 w-4" /> {t("Accept order")}
                </Button>
                <Button variant="destructive" className="h-11 flex-1" onClick={() => setDeclineOpen(true)}>
                  <X className="mr-1.5 h-4 w-4" /> {t("Decline")}
                </Button>
              </div>
            )}
            {pending && !canAnswer && (
              <p className="rounded-lg bg-secondary/40 px-3 py-2 text-xs text-muted-foreground">
                {t("Waiting for someone with permission to accept or decline orders.")}
              </p>
            )}
            {order.status === "CANCELLED" && (
              <p className="rounded-lg bg-secondary/40 px-3 py-2 text-xs text-muted-foreground">
                {fmt.label(CANCEL_SOURCE_LABEL[order.cancelSource ?? "STAFF"])}
                {order.cancelReason ? `: ${order.cancelReason}` : ""}
              </p>
            )}
            {order.voidedAt && (
              <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {t("Voided: {reason}", { reason: order.voidReason ?? "" })}
              </p>
            )}
            {order.status === "PAID" && !order.voidedAt && (
              <p className="rounded-lg bg-secondary/40 px-3 py-2 text-xs text-muted-foreground">
                {t("A paid bill is never edited or deleted. Correct it with a refund (each refund is recorded with its reason); a fully refunded bill can then be voided.")}
              </p>
            )}
            {order.status === "PAID" && canPrint && (
              <Button
                variant="outline"
                className="h-10 w-full"
                disabled={downloadingPdf}
                onClick={() => void handleDownloadPdf()}
              >
                <Download className="mr-1.5 h-4 w-4" aria-hidden />
                {downloadingPdf ? t("Preparing PDF…") : t("Download PDF")}
              </Button>
            )}
            {order.status === "OPEN" && !pending && order.acceptance !== "REJECTED" && (
              <div className="flex flex-col gap-2 rounded-lg border border-border bg-secondary/30 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {t("Cashier bill request")}
                  </span>
                  <Badge
                    variant="secondary"
                    className={cn(
                      billStatus === "sent" && "bg-warning/15 text-warning",
                      billStatus === "processing" && "bg-success/15 text-success",
                    )}
                  >
                    {billStatus === "processing"
                      ? t("Being processed")
                      : billStatus === "sent"
                        ? t("Sent to Cashier")
                        : t("Not sent")}
                  </Badge>
                </div>
                {billStatus === "sent" && (
                  <p className="text-xs text-muted-foreground">
                    {t("Requested by {name}. Waiting for a cashier to process it.", {
                      name: order.billRequestedBy?.name ?? t("staff"),
                    })}
                  </p>
                )}
                {billStatus === "processing" && (
                  <p className="text-xs text-muted-foreground">
                    {t("Taken by {name}.", {
                      name: order.billTakenBy?.name ?? t("a cashier"),
                    })}
                  </p>
                )}
                {billStatus === "not_sent" && canAskCancel && !confirmSendBill && (
                  <>
                    <Button
                      variant={canCollect ? "outline" : "default"}
                      className="h-10 w-full"
                      disabled={order.items.length === 0 || requestBill.isPending}
                      onClick={() => setConfirmSendBill(true)}
                    >
                      <Send className="mr-1.5 h-4 w-4" aria-hidden />
                      {t("Send Bill to Cashier")}
                    </Button>
                    {order.items.length === 0 && (
                      <p className="text-xs text-muted-foreground">
                        {t("Add items before sending this bill to the cashier.")}
                      </p>
                    )}
                  </>
                )}
                {billStatus === "not_sent" && canAskCancel && confirmSendBill && (
                  <div className="flex flex-col gap-2 rounded-md border border-border bg-background p-2.5">
                    <p className="text-xs text-foreground">
                      {t("Send Order #{orderNumber} to the Cashier for billing?", { orderNumber: order.orderNumber })}
                    </p>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        className="flex-1"
                        disabled={requestBill.isPending}
                        onClick={handleSendBillToCashier}
                      >
                        {requestBill.isPending ? t("Sending…") : t("Confirm & send")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={requestBill.isPending}
                        onClick={() => setConfirmSendBill(false)}
                      >
                        {t("Cancel")}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
            {order.status === "OPEN" && receivedOnOpenBill > 0 && (
              <p className="rounded-lg bg-secondary/40 px-3 py-2 text-xs text-muted-foreground">
                {t("Part-paid: {amount} received so far. A refund gives back money actually received and puts it back on the balance due.", { amount: fmt.currency(receivedOnOpenBill) })}
              </p>
            )}
            {!order.voidedAt && (order.status === "PAID" || order.status === "CANCELLED" || (order.status === "OPEN" && receivedOnOpenBill > 0)) && (canRefund || canVoid) && (
              <div className="flex flex-wrap gap-2">
                {canRefund && order.status === "PAID" && (
                  <RefundDialog
                    branchId={branchId}
                    orderId={order.id}
                    orderNumber={order.orderNumber}
                    maxAmount={Number(order.totalAmount)}
                    label={t("Refund")}
                  />
                )}
                {canRefund && order.status === "OPEN" && receivedOnOpenBill > 0 && (
                  <RefundDialog
                    branchId={branchId}
                    orderId={order.id}
                    orderNumber={order.orderNumber}
                    maxAmount={receivedOnOpenBill}
                    label={t("Refund part payment")}
                  />
                )}
                {canVoid && order.status !== "OPEN" && (
                  <Button variant="outline" className="h-11 border-destructive/40 text-destructive" onClick={() => setVoidOpen(true)}>
                    {t("Void bill")}
                  </Button>
                )}
              </div>
            )}
            {canCollect && order.status === "OPEN" && !pending && (
              <Button className="h-11 w-full" onClick={() => setBillOpen(true)}>
                <HandCoins className="mr-1.5 h-4 w-4" aria-hidden />
                {t("Bill & take payment")}
              </Button>
            )}
            {canCancel && (
              <div className="flex gap-2">
                {canEditRole && (
                  <Button variant="outline" className="flex-1" onClick={() => setEditOpen(true)}>
                    <Pencil className="mr-1.5 h-4 w-4" /> {t("Edit bill")}
                  </Button>
                )}
                {canEditRole && order.type !== "DELIVERY" && order.channel !== "ONLINE" && order.items.length > 0 && (
                  <Button variant="outline" className="flex-1" onClick={() => setSplitOpen(true)}>
                    {t("Split bill")}
                  </Button>
                )}
                {canEditRole && order.type !== "DELIVERY" && order.channel !== "ONLINE" && order.items.reduce((n, i) => n + i.quantity, 0) > 1 && (
                  <Button variant="outline" className="flex-1" onClick={() => setTransferOpen(true)}>
                    {t("Transfer items")}
                  </Button>
                )}
                {canCancelRole ? (
                  <Button variant="destructive" className="flex-1" onClick={() => setCancelOpen(true)}>
                    <X className="mr-1.5 h-4 w-4" /> {t("Cancel order")}
                  </Button>
                ) : canAskCancel ? (
                  <AskCancelButton branchId={branchId} orderId={order.id} />
                ) : (
                  <p className="flex-1 self-center text-xs text-muted-foreground">
                    {t("Cancelling needs a manager — ask one to cancel this order.")}
                  </p>
                )}
              </div>
            )}
            {canCancel && canReassign && order.channel !== "ONLINE" && (
              <div className="flex gap-2">
                <ChangeWaiterButton branchId={branchId} orderId={order.id} currentWaiterId={order.waiterId ?? order.createdById} />
              </div>
            )}
            {order && (
              <>
                <CancelOrderDialog
                  branchId={branchId}
                  orderId={order.id}
                  orderNumber={order.orderNumber}
                  open={cancelOpen}
                  onOpenChange={setCancelOpen}
                  />
                <EditBillDialog
                  branchId={branchId}
                  orderId={order.id}
                  open={editOpen}
                  onOpenChange={setEditOpen}
                  onAddItemsInPos={(id) => {
                    // Close this detail dialog too, otherwise it stays mounted over the POS page.
                    onOpenChange(false);
                    router.push(`/pos?addToOrder=${id}`);
                  }}
                />
                <SplitBillDialog
                  branchId={branchId}
                  orderId={order.id}
                  items={order.items}
                  open={splitOpen}
                  onOpenChange={setSplitOpen}
                  onSplit={(newId) => {
                    setSplitOpen(false);
                    onOpenChange(false);
                    // Open the new bill so it can be paid straight away.
                    openEntity("Order", newId);
                  }}
                />
                <TransferItemsDialog
                  branchId={branchId}
                  orderId={order.id}
                  items={order.items}
                  open={transferOpen}
                  onOpenChange={setTransferOpen}
                  onTransferred={(targetId) => {
                    setTransferOpen(false);
                    onOpenChange(false);
                    openEntity("Order", targetId);
                  }}
                />
                <VoidOrderDialog
                  branchId={branchId}
                  orderId={order.id}
                  orderNumber={order.orderNumber}
                  open={voidOpen}
                  onOpenChange={setVoidOpen}
                  onVoided={() => onOpenChange(false)}
                />
                <ReasonDialog
                  open={declineOpen}
                  onOpenChange={setDeclineOpen}
                  title={t("Decline order #{orderNumber}?", { orderNumber: order.orderNumber })}
                  description={t("The guest's order is not made. It stays in History with your reason and name, and nothing is charged.")}
                  reasons={["Closing soon", "Out of stock", "Too busy", "Outside delivery area"].map((reason) => t(reason))}
                  confirmLabel={t("Decline order")}
                  keepLabel={t("Go back")}
                  onSubmit={(reason) =>
                    reject.mutateAsync({ orderId: order.id, reason }).then(() => {
                      toast.success(t("Order declined"));
                      onOpenChange(false);
                    })
                  }
                />
              </>
            )}
          </div>
        )}
      </DialogContent>
      <PayDueDialog
        branchId={branchId}
        orderId={order?.id ?? null}
        open={billOpen}
        onOpenChange={(o) => {
          setBillOpen(o);
          if (!o) void refetch();
        }}
      />
    </Dialog>
  );
}
