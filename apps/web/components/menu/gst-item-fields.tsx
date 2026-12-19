"use client";

import { GST_TREATMENTS, type GstTreatment } from "@nodedr-restaurant/types";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useI18n } from "@/lib/i18n/context";

const TREATMENT_LABELS: Record<GstTreatment, string> = {
  TAXABLE: "Taxable",
  EXEMPT: "Exempt",
  NIL_RATED: "Nil-rated",
  NON_GST: "Outside GST (non-GST supply)",
};

/** HSN/SAC code and GST treatment of a menu item (RestroFlow GST). */
export function GstItemFields({
  idPrefix,
  hsnSacCode,
  onHsnSacCode,
  gstTreatment,
  onGstTreatment,
}: {
  idPrefix: string;
  hsnSacCode: string;
  onHsnSacCode: (v: string) => void;
  gstTreatment: GstTreatment;
  onGstTreatment: (v: GstTreatment) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="grid grid-cols-2 gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${idPrefix}-hsn`}>{t("HSN/SAC code")}</Label>
        <Input
          id={`${idPrefix}-hsn`}
          inputMode="numeric"
          maxLength={8}
          value={hsnSacCode}
          placeholder="996331"
          onChange={(e) => onHsnSacCode(e.target.value.replace(/\D/g, ""))}
          className="rounded-xl"
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${idPrefix}-gst-treatment`}>{t("GST treatment")}</Label>
        <Select value={gstTreatment} onValueChange={(v) => onGstTreatment(v as GstTreatment)}>
          <SelectTrigger id={`${idPrefix}-gst-treatment`} className="rounded-xl"><SelectValue>{(v: string | null) => t(TREATMENT_LABELS[(v ?? "TAXABLE") as GstTreatment])}</SelectValue></SelectTrigger>
          <SelectContent>
            {GST_TREATMENTS.map((g) => (
              <SelectItem key={g} value={g}>{t(TREATMENT_LABELS[g])}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
