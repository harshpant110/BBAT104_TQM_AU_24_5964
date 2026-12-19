"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { GST_STATES, gstinProblem } from "@nodedr-restaurant/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";
import { toast } from "@/lib/toast";

export interface OrderGstFields {
  id: string;
  gstInvoiceType?: "TAX_INVOICE" | "BILL_OF_SUPPLY" | null;
  customerGstin?: string | null;
  customerGstName?: string | null;
  placeOfSupplyStateCode?: string | null;
  supplierStateCode?: string | null;
}

/** B2B tax invoice: the buyer's GSTIN, name and place of supply (RestroFlow GST). */
export function GstBuyerDetails({ order, branchId }: { order: OrderGstFields; branchId: string | null }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [open, setOpen] = useState(!!order.customerGstin);
  const [gstin, setGstin] = useState(order.customerGstin ?? "");
  const [name, setName] = useState(order.customerGstName ?? "");
  const [pos, setPos] = useState(order.placeOfSupplyStateCode ?? order.supplierStateCode ?? "");
  const save = useMutation({
    mutationFn: () =>
      api.patch(`/orders/${order.id}/gst-details?branchId=${branchId}`, {
        customerGstin: gstin.trim() ? gstin.trim().toUpperCase() : null,
        customerGstName: name.trim() || null,
        placeOfSupplyStateCode: pos || null,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["orders"] });
      toast.success(t("GST details saved on the bill"));
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : t("Could not save")),
  });
  if (order.gstInvoiceType !== "TAX_INVOICE" || !branchId) return null;
  const problem = gstin.trim() ? gstinProblem(gstin) : null;
  if (!open)
    return (
      <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setOpen(true)}>
        {t("Add buyer GSTIN (business invoice)")}
      </Button>
    );
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border p-3">
      <p className="text-sm font-medium">{t("Business invoice (B2B)")}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="b2b-gstin">{t("Buyer GSTIN")}</Label>
          <Input id="b2b-gstin" value={gstin} maxLength={15} onChange={(e) => setGstin(e.target.value.toUpperCase())} aria-invalid={!!problem} />
          {problem && <p className="text-xs text-destructive">{t(problem)}</p>}
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="b2b-name">{t("Buyer legal name")}</Label>
          <Input id="b2b-name" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1 sm:col-span-2">
          <Label htmlFor="b2b-pos">{t("Place of supply")}</Label>
          <Select value={pos} onValueChange={(v) => setPos(v ?? "")}>
            <SelectTrigger id="b2b-pos"><SelectValue placeholder={t("Choose a state")}>{(v: string | null) => (v && GST_STATES[v as keyof typeof GST_STATES] ? `${v} · ${GST_STATES[v as keyof typeof GST_STATES]}` : t("Choose a state"))}</SelectValue></SelectTrigger>
            <SelectContent>
              {Object.entries(GST_STATES).map(([code, n]) => (
                <SelectItem key={code} value={code}>{`${code} · ${n}`}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">{t("Another state turns CGST + SGST into IGST. The total does not change.")}</p>
        </div>
      </div>
      <Button type="button" size="sm" className="self-end" disabled={!!problem || save.isPending} onClick={() => save.mutate()}>
        {t("Save on bill")}
      </Button>
    </div>
  );
}
