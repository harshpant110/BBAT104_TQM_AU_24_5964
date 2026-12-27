import { Download } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useSearchParams } from "react-router";
import { api, call } from "../api";
import { useAct, useLive } from "../live";
import { say, sayWhy } from "../toast";
import { Actions, Button, Card, Dialog, exactly, Field, Form, inRupees, MoneyField, PageHead, Problem, paise, post, rupees, Skeleton, Tabs } from "../ui";
import { said, t } from "../words";

type Offer = { id: number; percent: string | null; amount: number | null; is_on: boolean; off: string };
type Coupon = Offer & {
  code: string;
  smallest_bill: number;
  most_off: number | null;
  first_day: string | null;
  last_day: string | null;
  most_uses: number | null;
  used: number;
  held: number;
};
type HappyHour = Offer & { name: string; days: number[]; starts: string; ends: string };
type Campaign = {
  id: number;
  name: string;
  way: string;
  group: string;
  text: string;
  people: number;
  last: { at: string; sent: number; failed: number } | null;
};

const PARTS = [
  { value: "coupons", name: t("Coupons") },
  { value: "hours", name: t("Happy Hour") },
  { value: "campaigns", name: t("Campaigns") },
] as const;
/** The week as people read it here. The number is the one the server knows a day by. */
const WEEK: [number, string][] = [
  [6, t("Sun")],
  [0, t("Mon")],
  [1, t("Tue")],
  [2, t("Wed")],
  [3, t("Thu")],
  [4, t("Fri")],
  [5, t("Sat")],
];
const drop = "rounded-lg border border-border bg-background p-2 text-sm";
const note = "text-xs text-muted-foreground";
const wrong = { onError: sayWhy };

export function MarketingScreen() {
  const [asked, setAsked] = useSearchParams();
  const part = PARTS.find((one) => one.value === asked.get("tab"))?.value ?? "coupons";
  return (
    <>
      <PageHead title={t("Marketing")} about={t("Coupons, happy hours and customer campaigns")} />
      <div className="flex flex-col gap-6">
        <Tabs small label={t("Marketing")} value={part} options={[...PARTS]} onChange={(tab) => setAsked({ tab })} />
        <div className="flex flex-col gap-4">{part === "coupons" ? <Coupons /> : part === "hours" ? <HappyHours /> : <Campaigns />}</div>
      </div>
    </>
  );
}

/** What there is so far, each with its own buttons. */
function Entries({ rows, empty }: { rows?: { id: number; about: ReactNode; buttons: ReactNode }[]; empty: string }) {
  return (
    <Card className="gap-0! px-2!">
      {!rows ? (
        <Skeleton className="m-4 h-12" />
      ) : rows.length ? (
        <ul className="flex flex-col gap-4 divide-y divide-border">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div>{row.about}</div>
              <div className="flex gap-2">{row.buttons}</div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="p-6 text-center text-muted-foreground">{empty}</p>
      )}
    </Card>
  );
}
const NameButton = ({ on, className = "", ...props }: { on: boolean; className?: string; onClick: () => void; children: ReactNode }) => (
  <button type="button" className={`block text-left font-medium hover:underline ${on ? "" : "text-muted-foreground line-through"} ${className}`} {...props} />
);

/** A percentage or an amount, as the server wants it. */
const off = (kind: string, value = "") => (kind === "percent" ? { percent: value || null, amount: null } : { percent: null, amount: paise(value) });
const KindChoice = ({ value, onChange }: { value: string; onChange: (kind: string) => void }) => (
  <select aria-label={t("Type")} className={drop} value={value} onChange={(event) => onChange(event.target.value)}>
    <option value="percent">{t("Percent")}</option>
    <option value="amount">{t("Flat amount")}</option>
  </select>
);

function Coupons() {
  const { data } = useLive<{ vouchers: Coupon[] }>("vouchers");
  const fresh = { code: "", value: "", smallest: "", uses: "" };
  const [kind, setKind] = useState("percent");
  const [form, setForm] = useState(fresh);
  const [open, setOpen] = useState<Coupon | null>(null);
  const add = useAct(
    () =>
      post("vouchers", { code: form.code, ...off(kind, form.value), smallest_bill: form.smallest ? paise(form.smallest) : 0, most_uses: form.uses || null }),
    () => {
      say(t("Coupon created"));
      setForm(fresh);
    },
  );
  const change = useAct(({ id, ...coupon }: Coupon) => call("PUT", `vouchers/${id}`, coupon));
  const remove = useAct((id: number) => call("DELETE", `vouchers/${id}`));
  const box = (name: keyof typeof fresh, holder: string, inputMode?: "decimal" | "numeric") => (
    <input
      className="control"
      aria-label={holder}
      placeholder={holder}
      autoComplete="off"
      inputMode={inputMode}
      value={form[name]}
      onChange={(event) => setForm({ ...form, [name]: event.target.value })}
    />
  );
  return (
    <>
      <Form onSubmit={() => add.mutate(undefined, wrong)}>
        <Card className="grid! gap-3 sm:grid-cols-2 lg:grid-cols-6">
          {box("code", t("CODE"))}
          <KindChoice value={kind} onChange={setKind} />
          {box("value", t("Value"), "decimal")}
          {box("smallest", t("Min order"), "decimal")}
          {box("uses", t("Max uses"), "numeric")}
          <Button type="submit" kind="main" disabled={add.isPending}>
            {t("Create")}
          </Button>
        </Card>
      </Form>
      <Entries
        empty={t("No coupons yet.")}
        rows={data?.vouchers.map((one) => ({
          id: one.id,
          about: (
            <>
              <NameButton on={one.is_on} className="font-mono" onClick={() => setOpen(one)}>
                {one.code}
              </NameButton>
              <p className={note}>
                {[
                  t("{discount} off", { discount: one.off }),
                  one.smallest_bill > 0 && t("min {amount}", { amount: rupees(one.smallest_bill) }),
                  t("used {count}", { count: one.used + one.held }) + (one.most_uses ? ` / ${one.most_uses}` : ""),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </>
          ),
          buttons: (
            <>
              <Button size="small" onClick={() => change.mutate({ ...one, is_on: !one.is_on }, wrong)}>
                {one.is_on ? t("Disable") : t("Enable")}
              </Button>
              <Button size="small" onClick={() => confirm(t("Delete coupon {code}?", { code: one.code })) && remove.mutate(one.id, wrong)}>
                {t("Delete")}
              </Button>
            </>
          ),
        }))}
      />
      <p className={note}>{t("Cashiers enter a code at checkout. A coupon never stacks with a happy-hour discount — the bigger one applies.")}</p>
      {open && <CouponDialog coupon={open} onClose={() => setOpen(null)} />}
    </>
  );
}

/** Everything else a coupon can have: its days, and the most it takes off. */
function CouponDialog({ coupon, onClose }: { coupon: Coupon; onClose: () => void }) {
  const [kind, setKind] = useState(coupon.amount ? "amount" : "percent");
  const save = useAct(
    (values: Record<string, string>) =>
      call("PUT", `vouchers/${coupon.id}`, {
        ...off(kind, values.value),
        is_on: coupon.is_on,
        smallest_bill: values.smallest_bill ? paise(values.smallest_bill) : 0,
        most_off: values.most_off ? paise(values.most_off) : null,
        first_day: values.first_day || null,
        last_day: values.last_day || null,
        most_uses: values.most_uses || null,
      }),
    onClose,
  );
  const { error } = save;
  return (
    <Dialog title={coupon.code} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <div className="grid grid-cols-2 items-end gap-4">
          <KindChoice value={kind} onChange={setKind} />
          <Field
            label={t("Value")}
            name="value"
            inputMode="decimal"
            autoComplete="off"
            defaultValue={coupon.percent ? Number(coupon.percent) : inRupees(coupon.amount)}
            error={error}
          />
          <MoneyField label={t("Min order")} name="smallest_bill" defaultValue={inRupees(coupon.smallest_bill || null)} error={error} />
          <MoneyField label={t("Takes off at most")} name="most_off" defaultValue={inRupees(coupon.most_off)} error={error} />
          <Field label={t("First day")} name="first_day" type="date" defaultValue={coupon.first_day ?? ""} error={error} />
          <Field label={t("Last day")} name="last_day" type="date" defaultValue={coupon.last_day ?? ""} error={error} />
        </div>
        <Field
          label={t("Max uses")}
          name="most_uses"
          type="number"
          min={1}
          defaultValue={coupon.most_uses ?? ""}
          error={error}
          hint={t("Leave empty for no limit.")}
        />
        <Problem error={error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

const Week = ({ days, onChange }: { days: number[]; onChange: (days: number[]) => void }) => (
  <>
    {WEEK.map(([day, name]) => (
      <button
        key={day}
        type="button"
        aria-pressed={days.includes(day)}
        onClick={() => onChange(days.includes(day) ? days.filter((one) => one !== day) : [...days, day])}
        className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
      >
        {name}
      </button>
    ))}
  </>
);

function HappyHours() {
  const { data } = useLive<{ happy_hours: HappyHour[] }>("happy-hours");
  const [open, setOpen] = useState<HappyHour | null>(null);
  const change = useAct(({ id, ...hour }: HappyHour) => call("PUT", `happy-hours/${id}`, hour));
  const remove = useAct((id: number) => call("DELETE", `happy-hours/${id}`));
  return (
    <>
      <HourForm key={open?.id ?? 0} hour={open} onDone={() => setOpen(null)} />
      <Entries
        empty={t("No happy hours yet.")}
        rows={data?.happy_hours.map((one) => ({
          id: one.id,
          about: (
            <>
              <NameButton on={one.is_on} onClick={() => setOpen(one)}>
                {one.name}
              </NameButton>
              <p className={note}>
                {t("{discount} off", { discount: one.off })} ·{" "}
                {WEEK.filter(([day]) => one.days.includes(day))
                  .map(([, name]) => name)
                  .join(", ")}{" "}
                · {one.starts.slice(0, 5)}–{one.ends.slice(0, 5)}
              </p>
            </>
          ),
          buttons: (
            <>
              <Button size="small" onClick={() => change.mutate({ ...one, is_on: !one.is_on }, wrong)}>
                {one.is_on ? t("Pause") : t("Resume")}
              </Button>
              <Button size="small" onClick={() => confirm(t("Delete {name}?", { name: one.name })) && remove.mutate(one.id, wrong)}>
                {t("Delete")}
              </Button>
            </>
          ),
        }))}
      />
      <p className={note}>{t("Applied automatically at checkout during the window, in the restaurant’s timezone.")}</p>
    </>
  );
}

/** Makes a happy hour, or changes the one whose name was clicked. */
function HourForm({ hour, onDone }: { hour: HappyHour | null; onDone: () => void }) {
  const fresh = {
    name: hour?.name ?? "",
    value: hour ? (hour.percent ? String(Number(hour.percent)) : inRupees(hour.amount)) : "",
    starts: hour?.starts.slice(0, 5) ?? "16:00",
    ends: hour?.ends.slice(0, 5) ?? "19:00",
  };
  const [kind, setKind] = useState(hour?.amount ? "amount" : "percent");
  const [days, setDays] = useState(hour?.days ?? [0, 1, 2, 3, 4]);
  const [form, setForm] = useState(fresh);
  const save = useAct(
    () => {
      const body = { name: form.name, ...off(kind, form.value), days, starts: form.starts || null, ends: form.ends || null, is_on: hour?.is_on ?? true };
      return hour ? call("PUT", `happy-hours/${hour.id}`, body) : post("happy-hours", body);
    },
    () => {
      say(hour ? t("Saved") : t("Happy hour created"));
      setForm({ ...form, name: "", value: "" });
      onDone();
    },
  );
  const box = (name: keyof typeof fresh, label: string, type = "text") => (
    <input
      className="control"
      type={type}
      aria-label={label}
      placeholder={label}
      autoComplete="off"
      inputMode={name === "value" ? "decimal" : undefined}
      value={form[name]}
      onChange={(event) => setForm({ ...form, [name]: event.target.value })}
    />
  );
  return (
    <Form onSubmit={() => save.mutate(undefined, wrong)}>
      <Card className="gap-3">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {box("name", t("Name (e.g. Weekday happy hour)"))}
          <KindChoice value={kind} onChange={setKind} />
          {box("value", t("Value"))}
          {box("starts", t("From"), "time")}
          {box("ends", t("Until"), "time")}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Week days={days} onChange={setDays} />
          <span className="ml-auto flex gap-2">
            {hour && <Button onClick={onDone}>{t("Cancel")}</Button>}
            <Button type="submit" kind="main" disabled={save.isPending}>
              {hour ? t("Save") : t("Create")}
            </Button>
          </span>
        </div>
      </Card>
    </Form>
  );
}

function Campaigns() {
  const { data } = useLive<{ campaigns: Campaign[] }>("campaigns");
  const [form, setForm] = useState({ name: "", way: "sms", group: "all", text: "" });
  const add = useAct(
    () => post("campaigns", form),
    () => {
      say(t("Campaign saved"));
      setForm({ ...form, name: "", text: "" });
    },
  );
  const send = useAct(
    (id: number) => post<{ people: number }>(`campaigns/${id}/send`),
    ({ people }) => say(t("On its way to {people}", { people })),
  );
  const remove = useAct((id: number) => call("DELETE", `campaigns/${id}`));
  const type = (name: keyof typeof form) => ({
    value: form[name],
    onChange: (event: { target: { value: string } }) => setForm({ ...form, [name]: event.target.value }),
  });
  return (
    <>
      <Form onSubmit={() => add.mutate(undefined, wrong)}>
        <Card className="gap-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <input className="control" aria-label={t("Campaign name")} placeholder={t("Campaign name")} autoComplete="off" {...type("name")} />
            <select aria-label={t("Channel")} className={drop} {...type("way")}>
              <option value="sms">{t("SMS")}</option>
              <option value="whatsapp">{t("WhatsApp")}</option>
              <option value="email">{t("Email")}</option>
            </select>
            <select aria-label={t("Audience")} className={drop} {...type("group")}>
              <option value="all">{t("All customers")}</option>
              <option value="regular">{t("Loyal (5+ orders)")}</option>
              <option value="away">{t("Lapsed (60+ days)")}</option>
              <option value="birthday">{t("Birthday this month")}</option>
            </select>
          </div>
          <textarea
            aria-label={t("Message")}
            placeholder={t("Message")}
            maxLength={600}
            className="min-h-20 rounded-lg border border-border bg-background px-3 py-2 text-sm"
            {...type("text")}
          />
          <div>
            <Button type="submit" kind="main" disabled={add.isPending}>
              {t("Save campaign")}
            </Button>
          </div>
        </Card>
      </Form>
      <Entries
        empty={t("No campaigns yet.")}
        rows={data?.campaigns.map((one) => ({
          id: one.id,
          about: (
            <>
              <p className="font-medium">
                {one.name}{" "}
                <span className={`${note} font-medium`}>
                  · {said(one.way)} · {said(one.group)}
                </span>
              </p>
              <p className={note}>{one.text}</p>
              <p className={note}>
                {[
                  t("{count} recipients", { count: one.people }),
                  one.last && t("last sent {when} to {count}", { when: exactly(one.last.at), count: one.last.sent }),
                  one.last?.failed && t("{failed} failed", { failed: one.last.failed }),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </>
          ),
          buttons: (
            <>
              <a
                href={`${api}campaigns/${one.id}/audience.csv`}
                download
                className="inline-flex h-8 items-center gap-2 rounded-lg border border-border px-3 hover:bg-secondary"
              >
                <Download aria-hidden className="size-4" /> {t("Audience CSV")}
              </a>
              <Button
                kind="main"
                size="small"
                disabled={send.isPending}
                onClick={() => confirm(t("Send “{name}” now to everyone in this audience?", { name: one.name })) && send.mutate(one.id, wrong)}
              >
                {t("Send now")}
              </Button>
              <Button size="small" onClick={() => confirm(t("Delete {name}?", { name: one.name })) && remove.mutate(one.id, wrong)}>
                {t("Delete")}
              </Button>
            </>
          ),
        }))}
      />
      <p className={note}>
        {t("Email is sent through your SMTP server (set")} <code>EMAIL_HOST</code> {t("and")} <code>EMAIL_FROM</code>{" "}
        {t("on the server). SMS and WhatsApp are handed to a webhook subscribed to")} <code>campaign.message</code>{" "}
        {t("(Settings > Webhooks) for your messaging service to deliver. Customers marked “do not send marketing” are always excluded.")}
      </p>
    </>
  );
}
