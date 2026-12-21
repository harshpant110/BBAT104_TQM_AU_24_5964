"use client";

import { Ban } from "lucide-react";
import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { toast } from "@/lib/toast";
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
import { useVoidOrder } from "@/hooks/use-orders";
import { ApiError } from "@/lib/api";

/**
 * RestroFlow: a finished bill is voided, never deleted. The bill, its payments
 * and refunds stay on record with the reason and who voided it. A paid bill is
 * refunded first (each refund is its own record), then voided.
 */
export function VoidOrderDialog({
  branchId,
  orderId,
  orderNumber,
  open,
  onOpenChange,
  onVoided,
}: {
  branchId: string | null;
  orderId: string;
  orderNumber: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onVoided?: () => void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const voidOrder = useVoidOrder(branchId);

  const close = (next: boolean) => {
    if (!next) {
      setReason("");
      setError(null);
    }
    onOpenChange(next);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    voidOrder.mutate(
      { orderId, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(t("Bill #{orderNumber} voided", { orderNumber }));
          close(false);
          onVoided?.();
        },
        onError: (err) => setError(err instanceof ApiError ? err.message : t("Could not void the bill. Try again.")),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Ban className="h-5 w-5 text-destructive" aria-hidden />
              {t("Void bill #{orderNumber}?", { orderNumber })}
            </DialogTitle>
            <DialogDescription>
              {t("The bill stays on record, marked as void, with your reason and name. A paid bill must be fully refunded first. This cannot be undone.")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="void-reason">{t("Reason")}</Label>
            <Input
              id="void-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              minLength={3}
              maxLength={300}
              required
              autoFocus
              placeholder={t("Why is this bill voided?")}
            />
          </div>
          {error && (
            <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t("Keep bill")}
            </Button>
            <Button type="submit" variant="destructive" disabled={voidOrder.isPending || reason.trim().length < 3}>
              {voidOrder.isPending ? t("Voiding…") : t("Void bill")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
