import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { type ApiError, call, type Restaurant, type Session } from "../api";
import { queries } from "../session";
import { Check, Choice, Field, Form, Loading, PageHead, Problem } from "../ui";
import { Certificate } from "./Documents";
import { Saved } from "./Rules";
import { said, t } from "../words";

export function RestaurantDetails() {
  const details = useQuery({ queryKey: ["restaurant"], queryFn: () => call<Restaurant>("GET", "restaurant") });
  return details.data ? <Details data={details.data} /> : <Loading error={details.error} />;
}

function Details({ data }: { data: Restaurant }) {
  const [status, setStatus] = useState(data.gst_status);
  const save = useMutation<Restaurant, ApiError, Record<string, string>>({
    mutationFn: (values) => call("PUT", "restaurant", { ...data, ...values, gst_since: values.gst_since || null, no_kitchen: "no_kitchen" in values }),
    onSuccess: (saved) => {
      queries.setQueryData(["restaurant"], saved);
      queries.setQueryData<Session>(["session"], (session) => session && { ...session, restaurant: saved.name });
    },
  });
  const { error } = save;
  return (
    <>
      <PageHead title={t("Restaurant")} />
      <Form className="grid max-w-2xl gap-x-4 gap-y-5 sm:grid-cols-2" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Restaurant name")} name="name" defaultValue={data.name} error={error} hint={t("Guests see this.")} />
        <Field label={t("Legal name (optional)")} name="legal_name" defaultValue={data.legal_name} error={error} hint={t("The business name on invoices.")} />
        <div className="sm:col-span-2">
          <Field label={t("Address (optional)")} name="address" defaultValue={data.address} error={error} />
        </div>
        <Field label={t("Phone (optional)")} name="phone" type="tel" defaultValue={data.phone} error={error} />
        <Field label={t("Email (optional)")} name="email" type="email" defaultValue={data.email} error={error} />

        <div className="sm:col-span-2">
          <Check name="no_kitchen" label={t("There is no kitchen screen")} hint={t("For a counter that hands things over at once. Dishes count as served as soon as they are sent.")} defaultChecked={data.no_kitchen} />
        </div>

        <h2 className="mt-4 sm:col-span-2">{t("GST and invoices")}</h2>
        <Choice label={t("GST registration")} name="gst_status" value={status} onChange={(event) => setStatus(event.target.value as Restaurant["gst_status"])} error={error}>
          <option value="none">{t("Not registered")}</option>
          <option value="regular">{t("Registered")}</option>
          <option value="composition">{t("Composition scheme")}</option>
        </Choice>
        {status === "none" ? (
          <p className="self-center text-quiet">{t("Bills show no GST.")}</p>
        ) : (
          <Field label={t("GSTIN")} name="gstin" defaultValue={data.gstin} autoCapitalize="characters" maxLength={15} error={error} hint={status === "composition" ? t("Composition bills show no GST either.") : t("The 15 characters on your certificate.")} />
        )}
        {status !== "none" && <Field label={t("Registered since (optional)")} name="gst_since" type="date" defaultValue={data.gst_since ?? ""} error={error} hint={t("Bills before this day show no GST.")} />}
        {status === "regular" && (
          <>
            <Field label={t("GST rate, in percent")} name="gst_rate" inputMode="decimal" defaultValue={Number(data.gst_rate)} error={error} hint={t("For most restaurants 5. Categories and dishes can have their own.")} />
            <Choice label={t("State where guests are served")} name="supply_state" defaultValue={data.supply_state} error={error} hint={t("In the state of your GSTIN bills show CGST and SGST, in any other IGST.")}>
              <option value="">{t("The state of the GSTIN")}</option>
              {Object.entries(data.states)
                .toSorted((a, b) => a[1].localeCompare(b[1]))
                .map(([code, name]) => (
                  <option key={code} value={code}>
                    {said(name)}
                  </option>
                ))}
            </Choice>
            <Field label={t("HSN or SAC code")} name="hsn" inputMode="numeric" defaultValue={data.hsn} maxLength={8} error={error} hint={t("996331 is restaurant service. A dish can have its own.")} />
          </>
        )}
        <Field label={t("Letters before invoice numbers (optional)")} name="invoice_prefix" defaultValue={data.invoice_prefix} maxLength={3} autoCapitalize="characters" error={error} hint={t("For example RF gives RF-26-27/00001.")} />
        <Field label={t("Last line on invoices (optional)")} name="invoice_footer" defaultValue={data.invoice_footer} error={error} hint={t("For example: Thank you, visit again.")} />

        <div className="grid gap-4 sm:col-span-2">
          <Problem error={error} />
          <Saved label={t("Save details")} busy={save.isPending} done={save.isSuccess} />
        </div>
      </Form>
      <Certificate />
    </>
  );
}

