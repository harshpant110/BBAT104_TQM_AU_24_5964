import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { type ApiError, call, type Restaurant, type Session } from "../api";
import { queries } from "../session";
import { Button, Choice, Field, Form, Loading, PageHead, Problem, when } from "../ui";
import { Saved } from "./Rules";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function RestaurantDetails() {
  const details = useQuery({ queryKey: ["restaurant"], queryFn: () => call<Restaurant>("GET", "restaurant") });
  return details.data ? <Details data={details.data} /> : <Loading error={details.error} />;
}

function Details({ data }: { data: Restaurant }) {
  const [hours, setHours] = useState(data.opening_hours);
  const [status, setStatus] = useState(data.gst_status);
  const save = useMutation<Restaurant, ApiError, Record<string, string>>({
    mutationFn: (values) => call("PUT", "restaurant", { ...data, ...values, opening_hours: hours }),
    onSuccess: (saved) => {
      queries.setQueryData(["restaurant"], saved);
      queries.setQueryData<Session>(["session"], (session) => session && { ...session, restaurant: saved.name });
    },
  });
  const { error } = save;
  const setDay = (day: number, slots: [string, string][]) => setHours(hours.map((old, i) => (i === day ? slots : old)));
  return (
    <>
      <PageHead title="Restaurant" />
      <Form className="grid max-w-2xl gap-x-4 gap-y-5 sm:grid-cols-2" onSubmit={(values) => save.mutate(values)}>
        <Field label="Restaurant name" name="name" defaultValue={data.name} error={error} hint="Guests see this." />
        <Field label="Legal name (optional)" name="legal_name" defaultValue={data.legal_name} error={error} hint="The business name on invoices." />
        <div className="sm:col-span-2">
          <Field label="Address (optional)" name="address" defaultValue={data.address} error={error} />
        </div>
        <Field label="Phone (optional)" name="phone" type="tel" defaultValue={data.phone} error={error} />
        <Field label="Email (optional)" name="email" type="email" defaultValue={data.email} error={error} />

        <h2 className="mt-4 sm:col-span-2">GST and invoices</h2>
        <Choice label="GST registration" name="gst_status" value={status} onChange={(event) => setStatus(event.target.value as Restaurant["gst_status"])} error={error}>
          <option value="none">Not registered</option>
          <option value="regular">Registered</option>
          <option value="composition">Composition scheme</option>
        </Choice>
        {status === "none" ? (
          <p className="self-center text-quiet">Bills show no GST.</p>
        ) : (
          <Field label="GSTIN" name="gstin" defaultValue={data.gstin} autoCapitalize="characters" maxLength={15} error={error} hint={status === "composition" ? "Composition bills show no GST either." : "The 15 characters on your certificate."} />
        )}
        {status === "regular" && (
          <>
            <Field label="GST rate, in percent" name="gst_rate" inputMode="decimal" defaultValue={Number(data.gst_rate)} error={error} hint="For most restaurants 5. Categories and dishes can have their own." />
            <Choice label="Show it as" name="gst_split" defaultValue={data.gst_split} error={error}>
              <option value="cgst_sgst">CGST and SGST</option>
              <option value="igst">IGST</option>
            </Choice>
          </>
        )}
        <Field label="Letters before invoice numbers (optional)" name="invoice_prefix" defaultValue={data.invoice_prefix} maxLength={3} autoCapitalize="characters" error={error} hint={`For example RF gives RF-26-27/00001.`} />
        <Field label="Last line on invoices (optional)" name="invoice_footer" defaultValue={data.invoice_footer} error={error} hint="For example: Thank you, visit again." />

        <fieldset className="mt-4 sm:col-span-2">
          <legend className="mb-1 text-xl font-semibold">Opening hours</legend>
          <p className="mb-3 text-quiet">Guests see them on the menu. A closing time after midnight is fine, such as 18:00 to 01:00.</p>
          <ul className="divide-y divide-line">
            {hours.map((slots, day) => (
              <li key={day} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2">
                <span className="w-28 font-medium">{DAYS[day]}</span>
                {slots.length === 0 && <span className="text-quiet">Closed</span>}
                {slots.map(([opens, closes], i) => {
                  const set = (part: [string, string]) => setDay(day, slots.map((old, j) => (j === i ? part : old)));
                  return (
                    <span key={i} className="flex items-center gap-1">
                      <input type="time" className="control !w-32" aria-label={`${DAYS[day]} opens`} value={opens} onChange={(event) => set([event.target.value, closes])} />
                      to
                      <input type="time" className="control !w-32" aria-label={`${DAYS[day]} closes`} value={closes} onChange={(event) => set([opens, event.target.value])} />
                      <Button className="!px-3" aria-label={`Remove these hours on ${DAYS[day]}`} onClick={() => setDay(day, slots.filter((_, j) => j !== i))}>
                        ×
                      </Button>
                    </span>
                  );
                })}
                <span className="ml-auto flex gap-2">
                  {slots.length < 3 && (
                    <Button aria-label={`Add hours on ${DAYS[day]}`} onClick={() => setDay(day, [...slots, slots.length ? ["18:00", "23:00"] : ["11:00", "23:00"]])}>
                      {slots.length ? "Add more" : "Open"}
                    </Button>
                  )}
                  {day > 0 && String(slots) !== String(hours[day - 1]) && (
                    <Button aria-label={`Same hours on ${DAYS[day]} as on ${DAYS[day - 1]}`} onClick={() => setDay(day, hours[day - 1]!)}>
                      Same as above
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </fieldset>
        <div className="grid gap-4 sm:col-span-2">
          <Problem error={error} />
          <Saved label="Save details" busy={save.isPending} done={save.isSuccess} />
        </div>
      </Form>
      <LastBackup />
    </>
  );
}

function LastBackup() {
  const { data } = useQuery({ queryKey: ["backup"], queryFn: () => call<{ last_good: string | null; last_failed: { at: string } | null }>("GET", "backups/last") });
  if (!data) return null;
  const old = !data.last_good || Date.now() - Date.parse(data.last_good) > 2 * 86_400_000;
  return (
    <section aria-label="Backups" className="mt-10 max-w-2xl">
      <h2 className="mb-1">Backups</h2>
      <p className={old || data.last_failed ? "text-bad" : "text-quiet"}>
        {data.last_good ? `Last copy of all data, tested by restoring it: ${when(data.last_good)}.` : "There is no tested copy of your data yet."}
        {data.last_failed && ` The newest try failed on ${when(data.last_failed.at)}.`}
        {(old || data.last_failed) && " Ask whoever looks after the computer to check the backup service."}
      </p>
    </section>
  );
}
