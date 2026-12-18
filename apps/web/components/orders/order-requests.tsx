"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  type ApprovalRequest,
  useCreateApprovalRequest,
  useMyApprovalRequests,
  useReassignOrderWaiter,
  useWithdrawApprovalRequest,
} from "@/hooks/use-approval-requests";
import { useWaiterCandidates } from "@/hooks/use-workspace";
import { ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";

type T = ReturnType<typeof useI18n>["t"];

export function requestErrorText(t: T, e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === "OWN_REQUEST") return t("You cannot decide your own request.");
    if (e.status === 409) return t("Someone else already decided this request.");
    if (e.status === 403) return t("You do not have permission to do that.");
    if (e.message) return e.message;
  }
  return t("Something went wrong. Try again.");
}

/** One line telling the requester where their latest request stands. */
export function RequestStatusNote({ request }: { request: ApprovalRequest | undefined }) {
  const { t } = useI18n();
  if (!request || request.status === "WITHDRAWN" || request.status === "USED") return null;
  const text =
    request.status === "PENDING"
      ? t("Waiting for a manager to decide.")
      : request.status === "APPROVED"
        ? t("Approved by {name}.", { name: request.decidedByName ?? "" })
        : t("Rejected by {name}: {reason}", { name: request.decidedByName ?? "", reason: request.decisionReason ?? "" });
  const tone =
    request.status === "REJECTED"
      ? "bg-destructive/10 text-destructive"
      : request.status === "APPROVED"
        ? "bg-success/10 text-success"
        : "bg-warning/10 text-warning";
  return (
    <p role="status" className={`rounded-lg px-3 py-2 text-xs ${tone}`} data-testid="approval-request-status">
      {text}
    </p>
  );
}

/** RestroFlow: staff without orders.cancel ask a manager to cancel an order (approved in the queue). */
export function AskCancelButton({ branchId, orderId }: { branchId: string | null; orderId: string }) {
  const { t } = useI18n();
  const mine = useMyApprovalRequests(branchId, orderId);
  const latest = mine.data?.find((r) => r.kind === "CANCEL");
  const create = useCreateApprovalRequest(branchId);
  const withdraw = useWithdrawApprovalRequest(branchId);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const pending = latest?.status === "PENDING";

  return (
    <div className="flex flex-1 flex-col gap-2">
      <RequestStatusNote request={latest} />
      {pending ? (
        <Button variant="outline" className="h-11" disabled={withdraw.isPending} onClick={() => withdraw.mutate(latest.id)}>
          {t("Withdraw cancel request")}
        </Button>
      ) : (
        <Button variant="outline" className="h-11 border-destructive/40 text-destructive" onClick={() => setOpen(true)}>
          {t("Ask a manager to cancel")}
        </Button>
      )}
      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) setError(null); }}>
        <DialogContent className="sm:max-w-md">
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              setError(null);
              create.mutate(
                { kind: "CANCEL", orderId, reason: reason.trim() },
                { onSuccess: () => { setOpen(false); setReason(""); }, onError: (err) => setError(requestErrorText(t, err)) },
              );
            }}
          >
            <DialogHeader>
              <DialogTitle>{t("Ask a manager to cancel")}</DialogTitle>
              <DialogDescription>{t("A manager sees this request on their home screen and cancels the order if they agree.")}</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-2">
              <Label htmlFor="ask-cancel-reason">{t("Reason")}</Label>
              <Input id="ask-cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} required autoFocus />
            </div>
            {error && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" className="h-11" onClick={() => setOpen(false)}>{t("Close")}</Button>
              <Button type="submit" className="h-11" disabled={create.isPending || !reason.trim()}>{t("Send request")}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** RestroFlow WTR-061: a manager hands an open order to another waiter, with a reason. */
export function ChangeWaiterButton({
  branchId,
  orderId,
  currentWaiterId,
}: {
  branchId: string | null;
  orderId: string;
  currentWaiterId: string | null | undefined;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const candidates = useWaiterCandidates(branchId, open);
  const reassign = useReassignOrderWaiter(branchId);
  const [waiterId, setWaiterId] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const choices = (candidates.data ?? []).filter((c) => c.id !== currentWaiterId);

  return (
    <>
      <Button variant="outline" className="flex-1" onClick={() => setOpen(true)}>
        {t("Change waiter")}
      </Button>
      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) setError(null); }}>
        <DialogContent className="sm:max-w-md">
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              setError(null);
              reassign.mutate(
                { orderId, waiterId, reason: reason.trim() },
                {
                  onSuccess: () => { setOpen(false); setReason(""); setWaiterId(""); },
                  onError: (err) => setError(requestErrorText(t, err)),
                },
              );
            }}
          >
            <DialogHeader>
              <DialogTitle>{t("Change waiter")}</DialogTitle>
              <DialogDescription>{t("The new waiter sees and serves this order. Who took it stays on record.")}</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-2">
              <Label htmlFor="reassign-waiter">{t("New waiter")}</Label>
              <select
                id="reassign-waiter"
                className="h-11 rounded-md border border-input bg-background px-3 text-sm"
                value={waiterId}
                onChange={(e) => setWaiterId(e.target.value)}
                required
              >
                <option value="">{t("Choose a waiter")}</option>
                {choices.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="reassign-reason">{t("Reason")}</Label>
              <Input id="reassign-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} required />
            </div>
            {error && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" className="h-11" onClick={() => setOpen(false)}>{t("Close")}</Button>
              <Button type="submit" className="h-11" disabled={reassign.isPending || !waiterId || !reason.trim()}>{t("Save")}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
