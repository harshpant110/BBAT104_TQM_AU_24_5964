"use client";

import { useState } from "react";
import { Percent } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useUpdateStaff, type StaffMember } from "@/hooks/use-staff";
import { ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";
import { toast } from "@/lib/toast";

// RestroFlow: one person's own discount limits. Empty = the restaurant cap only. The server
// refuses changes to your own limits and to people above you.
const toField = (v: string | number | null | undefined) => (v == null ? "" : String(Number(v)));
const toValue = (s: string) => (s.trim() === "" ? null : Math.max(Number(s) || 0, 0));

export function DiscountLimitDialog({ member }: { member: StaffMember }) {
  const { t } = useI18n();
  const update = useUpdateStaff();
  const [open, setOpen] = useState(false);
  const [percent, setPercent] = useState("");
  const [amount, setAmount] = useState("");

  const onOpenChange = (next: boolean) => {
    if (next) {
      setPercent(toField(member.discountLimitPercent));
      setAmount(toField(member.discountLimitAmount));
    }
    setOpen(next);
  };
  const onSave = () =>
    update.mutate(
      {
        id: member.id,
        dto: {
          discountLimitPercent: percent.trim() === "" ? null : Math.min(toValue(percent) ?? 0, 100),
          discountLimitAmount: toValue(amount),
        },
      },
      {
        onSuccess: () => {
          toast.success(t("Discount limit saved"));
          setOpen(false);
        },
        onError: (err) => toast.error(err instanceof ApiError && err.status === 403 ? t("You cannot change this person's discount limit.") : t("Could not save")),
      },
    );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger
        render={
          <Button variant="ghost" size="sm" className="h-8 gap-1 px-2 text-xs" aria-label={t("Discount limit for {name}", { name: member.name })}>
            <Percent className="h-3.5 w-3.5" aria-hidden />
            <span className="hidden sm:inline">{t("Discount limit")}</span>
          </Button>
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Discount limit for {name}", { name: member.name })}</DialogTitle>
          <DialogDescription>
            {t("Above this limit (item and bill discounts together) a manager must approve, with a reason. Leave empty to use the restaurant limit.")}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="dl-percent">{t("Up to (%)")}</Label>
            <Input id="dl-percent" type="number" min="0" max="100" inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="dl-amount">{t("Up to (amount)")}</Label>
            <Input id="dl-amount" type="number" min="0" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button onClick={onSave} disabled={update.isPending}>
            {t("Save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
