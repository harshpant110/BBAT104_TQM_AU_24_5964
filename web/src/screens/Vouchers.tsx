import { useState } from "react";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { Actions, Button, Check, dayName, Dialog, Field, Form, inRupees, Loading, Mark, MoneyField, PageHead, paise, post, Problem, Rows, rupees, Section, Segments } from "../ui";
import { said, t } from "../words";

type Offer = { id: number; percent: string | null; amount: number | null; is_on: boolean; off: string };
type Voucher = Offer & {
  code: string;
  smallest_bill: number;
  most_off: number | null;
  first_day: string | null;
  last_day: string | null;
  most_uses: number | null;
  used: number;
  /** On bills that are not paid yet. */
  held: number;
  given: number;
  problem: string;
};
type HappyHour = Offer & { name: string; days: number[]; starts: string; ends: string };

const DAYS = [t("Mon"), t("Tue"), t("Wed"), t("Thu"), t("Fri"), t("Sat"), t("Sun")];
const short = { day: "numeric", month: "short", year: "numeric" } as const;

/** What takes something off a bill without anybody deciding it. The Manager sets it up. */
export function VouchersScreen() {
  const vouchers = useLive<{ vouchers: Voucher[] }>("vouchers");
  const hours = useLive<{ happy_hours: HappyHour[] }>("happy-hours");
  const [open, setOpen] = useState<{ voucher?: Voucher } | { hour?: HappyHour } | null>(null);
  if (!vouchers.data || !hours.data) return <Loading error={vouchers.error ?? hours.error} />;
  const lasts = (v: Voucher) => (v.first_day || v.last_day ? [v.first_day && t("from {first_day}", { first_day: dayName(v.first_day, short) }), v.last_day && t("until {last_day}", { last_day: dayName(v.last_day, short) })].filter(Boolean).join(" ") : t("Always"));
  return (
    <>
      <PageHead title={t("Vouchers and happy hours")} />
      <p className="mb-8 max-w-2xl text-quiet">{t("Only one offer counts on a bill, the one that takes the most off. Discounts that people give come on top, and the Owner’s limit holds for all of them together.")}</p>
      <Section title={t("Vouchers")} side={<Button onClick={() => setOpen({ voucher: undefined })}>{t("New voucher")}</Button>}>
        <Rows
          head={[t("Code"), t("Takes off"), t("When"), t("Used"), t("Given so far"), ""]}
          right={[4]}
          rows={vouchers.data.vouchers.map((v) => [
            <span key="code">
              <span className="font-medium tracking-wide">{v.code}</span> {v.problem && <Mark tone={v.is_on ? "bad" : "plain"}>{v.is_on ? t("Ended") : t("Off")}</Mark>}
              {v.problem && v.is_on && <span className="block text-base text-quiet">{said(v.problem)}</span>}
            </span>,
            <span key="off">
              {v.off}
              <span className="block text-base text-quiet">{[v.smallest_bill > 0 && t("from {smallest_bill}", { smallest_bill: rupees(v.smallest_bill) }), v.most_off && t("at most {most_off}", { most_off: rupees(v.most_off) })].filter(Boolean).join(", ")}</span>
            </span>,
            lasts(v),
            `${v.used}${v.most_uses ? t(" of {most_uses}", { most_uses: v.most_uses }) : ""}${v.held ? t(", {held} not paid yet", { held: v.held }) : ""}`,
            rupees(v.given),
            <Button key="change" onClick={() => setOpen({ voucher: v })} aria-label={t("Change {code}", { code: v.code })}>
              {t("Change")}
            </Button>,
          ])}
          empty={t("No vouchers yet.")}
        />
      </Section>
      <Section title={t("Happy hours")} side={<Button onClick={() => setOpen({ hour: undefined })}>{t("New happy hour")}</Button>}>
        <p className="mb-3 max-w-2xl text-quiet">{t("They apply by themselves to every bill that is started in that time. Takeaway from the website keeps the price the guest saw.")}</p>
        <Rows
          head={[t("Name"), t("Takes off"), t("Days"), t("From"), t("Until"), ""]}
          rows={hours.data.happy_hours.map((h) => [
            <span key="name">
              {h.name} {!h.is_on && <Mark>{t("Off")}</Mark>}
            </span>,
            h.off,
            h.days.length === 7 ? t("Every day") : h.days.map((d) => DAYS[d]).join(", "),
            h.starts.slice(0, 5),
            h.ends.slice(0, 5),
            <Button key="change" onClick={() => setOpen({ hour: h })} aria-label={t("Change {name}", { name: h.name })}>
              {t("Change")}
            </Button>,
          ])}
          empty={t("No happy hours yet.")}
        />
      </Section>
      {open && ("voucher" in open ? <VoucherForm voucher={open.voucher} onClose={() => setOpen(null)} /> : <HourForm hour={(open as { hour?: HappyHour }).hour} onClose={() => setOpen(null)} />)}
    </>
  );
}

/** A percentage or rupees. */
function useOff(offer?: Offer) {
  const [by, setBy] = useState<"percent" | "amount">(offer?.amount ? "amount" : "percent");
  return {
    values: (values: Record<string, string>) => ({ percent: by === "percent" ? values.percent || null : null, amount: by === "amount" ? paise(values.amount) : null, is_on: offer ? "is_on" in values : true }),
    fields: (error: Parameters<typeof Field>[0]["error"]) => (
      <>
        <Segments
          label={t("Takes off")}
          value={by}
          onChange={setBy}
          options={[
            { value: "percent", name: t("Percentage") },
            { value: "amount", name: t("Rupees") },
          ]}
        />
        {by === "percent" ? (
          <Field key="percent" label={t("Percentage off")} name="percent" inputMode="decimal" autoComplete="off" defaultValue={offer?.percent ? Number(offer.percent) : ""} error={error} />
        ) : (
          <MoneyField key="amount" label={t("Rupees off")} name="amount" defaultValue={inRupees(offer?.amount)} error={error} />
        )}
      </>
    ),
  };
}

function VoucherForm({ voucher, onClose }: { voucher?: Voucher; onClose: () => void }) {
  const off = useOff(voucher);
  const save = useAct((values: Record<string, string>) => {
    const body = {
      ...off.values(values),
      smallest_bill: values.smallest_bill ? paise(values.smallest_bill) : 0,
      most_off: values.most_off ? paise(values.most_off) : null,
      first_day: values.first_day || null,
      last_day: values.last_day || null,
      most_uses: values.most_uses || null,
    };
    return voucher ? call("PUT", `vouchers/${voucher.id}`, body) : post("vouchers", { ...body, code: values.code });
  }, onClose);
  const { error } = save;
  return (
    <Dialog title={voucher ? t("Voucher {code}", { code: voucher.code }) : t("New voucher")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        {!voucher && <Field label={t("Code")} name="code" maxLength={24} autoComplete="off" autoCapitalize="characters" className="uppercase" error={error} hint={t("3 to 24 letters and digits. A code is never used twice.")} />}
        {off.fields(error)}
        <div className="grid grid-cols-2 gap-4">
          <MoneyField label={t("Smallest bill")} name="smallest_bill" defaultValue={inRupees(voucher?.smallest_bill || null)} error={error} hint={t("Dishes at menu price.")} />
          <MoneyField label={t("Takes off at most")} name="most_off" defaultValue={inRupees(voucher?.most_off)} error={error} />
          <Field label={t("First day")} name="first_day" type="date" defaultValue={voucher?.first_day ?? ""} error={error} />
          <Field label={t("Last day")} name="last_day" type="date" defaultValue={voucher?.last_day ?? ""} error={error} />
        </div>
        <Field label={t("How often in all")} name="most_uses" type="number" min={1} defaultValue={voucher?.most_uses ?? ""} error={error} hint={t("Leave empty for no limit.")} />
        {voucher && <Check name="is_on" label={t("It can be used")} defaultChecked={voucher.is_on} />}
        <Problem error={error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

function HourForm({ hour, onClose }: { hour?: HappyHour; onClose: () => void }) {
  const off = useOff(hour);
  const [days, setDays] = useState<number[]>(hour?.days ?? [0, 1, 2, 3, 4]);
  const save = useAct((values: Record<string, string>) => {
    const body = { ...off.values(values), name: values.name, days, starts: values.starts, ends: values.ends };
    return hour ? call("PUT", `happy-hours/${hour.id}`, body) : post("happy-hours", body);
  }, onClose);
  const { error } = save;
  return (
    <Dialog title={hour ? hour.name : t("New happy hour")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Name")} name="name" maxLength={60} autoComplete="off" defaultValue={hour?.name} error={error} hint={t("It stands on the bill.")} />
        {off.fields(error)}
        <fieldset>
          <legend className="mb-1 font-medium">{t("Days")}</legend>
          <div className="grid grid-cols-4 gap-x-4">
            {DAYS.map((name, i) => (
              <Check key={name} label={name} checked={days.includes(i)} onChange={(event) => setDays(event.target.checked ? [...days, i] : days.filter((d) => d !== i))} />
            ))}
          </div>
          {error?.fields.days && <p className="text-bad">{t("Choose at least one day.")}</p>}
        </fieldset>
        <div className="grid grid-cols-2 gap-4">
          <Field label={t("From")} name="starts" type="time" defaultValue={hour?.starts.slice(0, 5)} error={error} />
          <Field label={t("Until")} name="ends" type="time" defaultValue={hour?.ends.slice(0, 5)} error={error} hint={t("An earlier time means after midnight.")} />
        </div>
        {hour && <Check name="is_on" label={t("It is on")} defaultChecked={hour.is_on} />}
        <Problem error={error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

