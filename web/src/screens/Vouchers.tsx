import { useState } from "react";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { Actions, Button, Check, dayName, Dialog, Field, Form, inRupees, Loading, Mark, MoneyField, PageHead, paise, post, Problem, Rows, rupees, Section, Segments } from "../ui";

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

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const short = { day: "numeric", month: "short", year: "numeric" } as const;

/** What takes something off a bill without anybody deciding it. The Manager sets it up. */
export function VouchersScreen() {
  const vouchers = useLive<{ vouchers: Voucher[] }>("vouchers");
  const hours = useLive<{ happy_hours: HappyHour[] }>("happy-hours");
  const [open, setOpen] = useState<{ voucher?: Voucher } | { hour?: HappyHour } | null>(null);
  if (!vouchers.data || !hours.data) return <Loading error={vouchers.error ?? hours.error} />;
  const lasts = (v: Voucher) => (v.first_day || v.last_day ? [v.first_day && `from ${dayName(v.first_day, short)}`, v.last_day && `until ${dayName(v.last_day, short)}`].filter(Boolean).join(" ") : "Always");
  return (
    <>
      <PageHead title="Vouchers and happy hours" />
      <p className="mb-8 max-w-2xl text-quiet">Only one offer counts on a bill, the one that takes the most off. Discounts that people give come on top, and the Owner’s limit holds for all of them together.</p>
      <Section title="Vouchers" side={<Button onClick={() => setOpen({ voucher: undefined })}>New voucher</Button>}>
        <Rows
          head={["Code", "Takes off", "When", "Used", "Given so far", ""]}
          right={[4]}
          rows={vouchers.data.vouchers.map((v) => [
            <span key="code">
              <span className="font-medium tracking-wide">{v.code}</span> {v.problem && <Mark tone={v.is_on ? "bad" : "plain"}>{v.is_on ? "Ended" : "Off"}</Mark>}
              {v.problem && v.is_on && <span className="block text-base text-quiet">{v.problem}</span>}
            </span>,
            <span key="off">
              {v.off}
              <span className="block text-base text-quiet">{[v.smallest_bill > 0 && `from ${rupees(v.smallest_bill)}`, v.most_off && `at most ${rupees(v.most_off)}`].filter(Boolean).join(", ")}</span>
            </span>,
            lasts(v),
            `${v.used}${v.most_uses ? ` of ${v.most_uses}` : ""}${v.held ? `, ${v.held} not paid yet` : ""}`,
            rupees(v.given),
            <Button key="change" onClick={() => setOpen({ voucher: v })} aria-label={`Change ${v.code}`}>
              Change
            </Button>,
          ])}
          empty="No vouchers yet."
        />
      </Section>
      <Section title="Happy hours" side={<Button onClick={() => setOpen({ hour: undefined })}>New happy hour</Button>}>
        <p className="mb-3 max-w-2xl text-quiet">They apply by themselves to every bill that is started in that time. Takeaway from the website keeps the price the guest saw.</p>
        <Rows
          head={["Name", "Takes off", "Days", "From", "Until", ""]}
          rows={hours.data.happy_hours.map((h) => [
            <span key="name">
              {h.name} {!h.is_on && <Mark>Off</Mark>}
            </span>,
            h.off,
            h.days.length === 7 ? "Every day" : h.days.map((d) => DAYS[d]).join(", "),
            h.starts.slice(0, 5),
            h.ends.slice(0, 5),
            <Button key="change" onClick={() => setOpen({ hour: h })} aria-label={`Change ${h.name}`}>
              Change
            </Button>,
          ])}
          empty="No happy hours yet."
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
          label="Takes off"
          value={by}
          onChange={setBy}
          options={[
            { value: "percent", name: "Percentage" },
            { value: "amount", name: "Rupees" },
          ]}
        />
        {by === "percent" ? (
          <Field key="percent" label="Percentage off" name="percent" inputMode="decimal" autoComplete="off" defaultValue={offer?.percent ? Number(offer.percent) : ""} error={error} />
        ) : (
          <MoneyField key="amount" label="Rupees off" name="amount" defaultValue={inRupees(offer?.amount)} error={error} />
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
    <Dialog title={voucher ? `Voucher ${voucher.code}` : "New voucher"} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        {!voucher && <Field label="Code" name="code" maxLength={24} autoComplete="off" autoCapitalize="characters" className="uppercase" error={error} hint="3 to 24 letters and digits. A code is never used twice." />}
        {off.fields(error)}
        <div className="grid grid-cols-2 gap-4">
          <MoneyField label="Smallest bill" name="smallest_bill" defaultValue={inRupees(voucher?.smallest_bill || null)} error={error} hint="Dishes before GST." />
          <MoneyField label="Takes off at most" name="most_off" defaultValue={inRupees(voucher?.most_off)} error={error} />
          <Field label="First day" name="first_day" type="date" defaultValue={voucher?.first_day ?? ""} error={error} />
          <Field label="Last day" name="last_day" type="date" defaultValue={voucher?.last_day ?? ""} error={error} />
        </div>
        <Field label="How often in all" name="most_uses" type="number" min={1} defaultValue={voucher?.most_uses ?? ""} error={error} hint="Leave empty for no limit." />
        {voucher && <Check name="is_on" label="It can be used" defaultChecked={voucher.is_on} />}
        <Problem error={error} />
        <Actions onClose={onClose} busy={save.isPending} label="Save" />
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
    <Dialog title={hour ? hour.name : "New happy hour"} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label="Name" name="name" maxLength={60} autoComplete="off" defaultValue={hour?.name} error={error} hint="It stands on the bill." />
        {off.fields(error)}
        <fieldset>
          <legend className="mb-1 font-medium">Days</legend>
          <div className="grid grid-cols-4 gap-x-4">
            {DAYS.map((name, i) => (
              <Check key={name} label={name} checked={days.includes(i)} onChange={(event) => setDays(event.target.checked ? [...days, i] : days.filter((d) => d !== i))} />
            ))}
          </div>
          {error?.fields.days && <p className="text-bad">Choose at least one day.</p>}
        </fieldset>
        <div className="grid grid-cols-2 gap-4">
          <Field label="From" name="starts" type="time" defaultValue={hour?.starts.slice(0, 5)} error={error} />
          <Field label="Until" name="ends" type="time" defaultValue={hour?.ends.slice(0, 5)} error={error} hint="An earlier time means after midnight." />
        </div>
        {hour && <Check name="is_on" label="It is on" defaultChecked={hour.is_on} />}
        <Problem error={error} />
        <Actions onClose={onClose} busy={save.isPending} label="Save" />
      </Form>
    </Dialog>
  );
}
