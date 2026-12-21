"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileCheck2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { GST_STATES, gstinProblem, type GstSettingsDto } from "@nodedr-restaurant/types";
import { SettingsTabs } from "@/components/settings/settings-tabs";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QueryError } from "@/components/ui/query-error";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useBranch } from "@/hooks/use-branch";
import { api, ApiError } from "@/lib/api";
import { downloadWithSession } from "@/lib/session-slot";
import { useI18n } from "@/lib/i18n/context";
import { toast } from "@/lib/toast";

interface GstSettingsView {
  taxRegime: string;
  taxMode: "INCLUSIVE" | "EXCLUSIVE";
  status: "REGISTERED" | "UNREGISTERED" | null;
  registrationType: "REGULAR" | "COMPOSITION" | null;
  gstin: string | null;
  legalName: string | null;
  tradeName: string | null;
  address: string | null;
  stateCode: string | null;
  effectiveDate: string | null;
  defaultSacCode: string | null;
  certificate: { id: string; fileName: string; size: number; createdAt: string } | null;
  collectsGstNow: boolean;
  invoiceTypeNow: "TAX_INVOICE" | "BILL_OF_SUPPLY" | null;
}

/** Settings > Finance > Tax & GST (Owner). Records the restaurant's own GST registration. */
export function GstSettings() {
  const { t } = useI18n();
  const { branchId } = useBranch();
  const q = useQuery({
    queryKey: ["settings", "gst", branchId],
    queryFn: () => api.get<GstSettingsView>(`/settings/gst?branchId=${branchId}`),
    enabled: !!branchId,
  });
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[32px] font-semibold tracking-tight text-foreground">{t("Settings")}</h1>
        <p className="text-sm text-muted-foreground">{t("Restaurant, branch, and staff configuration")}</p>
      </div>
      <SettingsTabs />
      {q.isError ? (
        <QueryError error={q.error} what={t("the GST settings")} onRetry={() => void q.refetch()} retrying={q.isFetching} />
      ) : !q.data ? (
        <Skeleton className="h-96 rounded-xl" />
      ) : q.data.taxRegime !== "INDIA_GST" ? (
        <Card className="p-6 text-sm text-muted-foreground">
          {t("GST settings apply to branches using the India GST tax regime. Change the regime under Restaurant > Profile, branch and tax.")}
        </Card>
      ) : (
        <GstForm key={`${q.data.status}-${q.data.gstin}-${q.data.effectiveDate}`} data={q.data} branchId={branchId!} />
      )}
    </div>
  );
}

function GstForm({ data, branchId }: { data: GstSettingsView; branchId: string }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [status, setStatus] = useState<"REGISTERED" | "UNREGISTERED">(data.status ?? "UNREGISTERED");
  const [registrationType, setRegistrationType] = useState<"REGULAR" | "COMPOSITION">(data.registrationType ?? "REGULAR");
  const [gstin, setGstin] = useState(data.gstin ?? "");
  const [legalName, setLegalName] = useState(data.legalName ?? "");
  const [tradeName, setTradeName] = useState(data.tradeName ?? "");
  const [address, setAddress] = useState(data.address ?? "");
  const [stateCode, setStateCode] = useState(data.stateCode ?? "");
  const [effectiveDate, setEffectiveDate] = useState(data.effectiveDate ?? "");
  const [defaultSacCode, setDefaultSacCode] = useState(data.defaultSacCode ?? "996331");
  const fileRef = useRef<HTMLInputElement>(null);
  const registered = status === "REGISTERED";
  const gstinError = registered && gstin.trim() ? gstinProblem(gstin) : null;
  const stateMismatch = registered && !gstinError && gstin.trim() && stateCode && gstin.trim().slice(0, 2) !== stateCode;

  const save = useMutation({
    mutationFn: (dto: GstSettingsDto) => api.put<GstSettingsView>(`/settings/gst?branchId=${branchId}`, dto),
    onSuccess: (res) => {
      qc.setQueryData(["settings", "gst", branchId], res);
      toast.success(t("GST settings saved"));
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : t("Could not save")),
  });
  const upload = useMutation({
    mutationFn: (file: File) => api.upload(`/settings/gst/certificate?branchId=${branchId}`, file),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["settings", "gst", branchId] });
      toast.success(t("Certificate uploaded"));
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : t("Could not upload the certificate")),
  });

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    save.mutate({
      status,
      registrationType: registered ? registrationType : null,
      gstin: registered ? gstin.trim().toUpperCase() || null : null,
      legalName: legalName.trim() || null,
      tradeName: tradeName.trim() || null,
      address: address.trim() || null,
      stateCode: stateCode || null,
      effectiveDate: registered ? effectiveDate || null : null,
      defaultSacCode: defaultSacCode.trim() || null,
    });
  };

  const nowText = data.invoiceTypeNow === "TAX_INVOICE"
    ? t("New bills are tax invoices: GST is charged at each item's rate and shown as CGST and SGST (or IGST for another state).")
    : data.invoiceTypeNow === "BILL_OF_SUPPLY"
      ? t("New bills are bills of supply: under the composition scheme no GST is collected from guests.")
      : data.collectsGstNow
        ? t("GST status is not set: bills carry each item's tax rate as before. Choose Registered or Unregistered below.")
        : t("No GST is charged on new bills. Prices are charged as they are on the menu.");

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_320px]">
      <Card className="flex flex-col gap-5 p-6">
        <div>
          <h2 className="text-[18px] font-medium text-foreground">{t("GST business profile")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("Enter the details exactly as on your GST registration certificate. RestroFlow only records them for bills and reports: it does not register your business or file returns.")}
          </p>
        </div>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="gst-status">{t("GST registration status")}</Label>
              <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
                <SelectTrigger id="gst-status"><SelectValue>{(v: string | null) => (v === "REGISTERED" ? t("Registered") : t("Unregistered"))}</SelectValue></SelectTrigger>
                <SelectContent>
                  <SelectItem value="UNREGISTERED">{t("Unregistered")}</SelectItem>
                  <SelectItem value="REGISTERED">{t("Registered")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {registered && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="gst-type">{t("Registration type")}</Label>
                <Select value={registrationType} onValueChange={(v) => setRegistrationType(v as typeof registrationType)}>
                  <SelectTrigger id="gst-type"><SelectValue>{(v: string | null) => (v === "COMPOSITION" ? t("Composition scheme (bill of supply)") : t("Regular (tax invoice)"))}</SelectValue></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="REGULAR">{t("Regular (tax invoice)")}</SelectItem>
                    <SelectItem value="COMPOSITION">{t("Composition scheme (bill of supply)")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
          {registered && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <Label htmlFor="gst-gstin">{t("GSTIN")}</Label>
                <Input id="gst-gstin" value={gstin} maxLength={15} onChange={(e) => setGstin(e.target.value.toUpperCase())} aria-invalid={!!gstinError} required />
                {gstinError && <p className="text-xs text-destructive">{t(gstinError)}</p>}
                {stateMismatch && <p className="text-xs text-destructive">{t("The GSTIN's first two digits must match the state of registration")}</p>}
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="gst-effective">{t("GST effective date")}</Label>
                <Input id="gst-effective" type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} required />
              </div>
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="gst-legal">{t("Legal business name")}</Label>
              <Input id="gst-legal" value={legalName} onChange={(e) => setLegalName(e.target.value)} required={registered} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="gst-trade">{t("Trade name")}</Label>
              <Input id="gst-trade" value={tradeName} onChange={(e) => setTradeName(e.target.value)} />
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="gst-address">{t("Business address")}</Label>
            <Input id="gst-address" value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="gst-state">{t("State of registration")}</Label>
              <Select value={stateCode} onValueChange={(v) => setStateCode(v ?? "")}>
                <SelectTrigger id="gst-state"><SelectValue placeholder={t("Choose a state")}>{(v: string | null) => (v && GST_STATES[v as keyof typeof GST_STATES] ? `${v} · ${GST_STATES[v as keyof typeof GST_STATES]}` : t("Choose a state"))}</SelectValue></SelectTrigger>
                <SelectContent>
                  {Object.entries(GST_STATES).map(([code, name]) => (
                    <SelectItem key={code} value={code}>{`${code} · ${name}`}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="gst-sac">{t("Default SAC for restaurant service")}</Label>
              <Input id="gst-sac" value={defaultSacCode} inputMode="numeric" maxLength={8} onChange={(e) => setDefaultSacCode(e.target.value.replace(/\D/g, ""))} />
              <p className="text-xs text-muted-foreground">{t("Used as a suggestion for new menu items. Set each item's HSN/SAC, rate and treatment under Menu.")}</p>
            </div>
          </div>
          <div className="flex justify-end">
            <Button type="submit" disabled={save.isPending || !!gstinError || !!stateMismatch}>
              {save.isPending ? t("Saving…") : t("Save GST settings")}
            </Button>
          </div>
        </form>
      </Card>

      <div className="flex flex-col gap-6">
        <Card className="flex flex-col gap-2 p-6">
          <h2 className="text-[16px] font-medium text-foreground">{t("What happens on new bills")}</h2>
          <p className="text-sm text-muted-foreground">{nowText}</p>
          <p className="text-xs text-muted-foreground">
            {data.taxMode === "INCLUSIVE"
              ? t("Menu prices include GST; tax is backed out of the price.")
              : t("Menu prices exclude GST; tax is added at checkout.")}
          </p>
        </Card>
        <Card className="flex flex-col gap-3 p-6">
          <h2 className="text-[16px] font-medium text-foreground">{t("Registration certificate")}</h2>
          {data.certificate ? (
            <button
              type="button"
              className="flex items-center gap-2 text-sm text-primary underline-offset-4 hover:underline"
              onClick={() => void downloadWithSession(`/api/v1/settings/gst/certificate?branchId=${branchId}`, data.certificate!.fileName).catch(() => toast.error(t("Could not download file")))}
            >
              <FileCheck2 className="size-4" aria-hidden />
              {data.certificate.fileName}
            </button>
          ) : (
            <p className="text-sm text-muted-foreground">{t("No certificate uploaded.")}</p>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="application/pdf,image/png,image/jpeg"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload.mutate(f);
              e.target.value = "";
            }}
          />
          <Button type="button" variant="outline" onClick={() => fileRef.current?.click()} disabled={upload.isPending}>
            <Upload className="size-4" aria-hidden />
            {data.certificate ? t("Replace certificate") : t("Upload certificate")}
          </Button>
          <p className="text-xs text-muted-foreground">{t("PDF, PNG or JPEG, up to 5 MB. Visible only to people who manage settings.")}</p>
        </Card>
        <Card className="flex flex-col gap-2 p-6">
          <h2 className="text-[16px] font-medium text-foreground">{t("Good to know")}</h2>
          <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
            <li>{t("Restaurant service is usually an intra-state supply (CGST + SGST). Add a buyer's GSTIN and place of supply on a bill when a business asks for a tax invoice.")}</li>
            <li>{t("Rates and exemptions change. Confirm the rate for each item with your chartered accountant before relying on these bills.")}</li>
            <li>{t("GST returns are filed on the GST portal. Use the GST reports under Reports as working papers.")}</li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
