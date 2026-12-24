import { useState } from "react";
import { call, type Person } from "../api";
import { useAct, useLive } from "../live";
import { Actions, Button, Check, Choice, Dialog, Field, Form, inRupees, Loading, MoneyField, PageHead, paise, Problem, rupees, Section, Segments } from "../ui";
import { said, t } from "../words";

export function Saved({ label, busy, done }: { label: string; busy: boolean; done: boolean }) {
  return (
    <div className="flex items-center gap-4">
      <Button kind="main" type="submit" disabled={busy}>
        {label}
      </Button>
      <p role="status" className="text-good">
        {done && t("Saved")}
      </p>
    </div>
  );
}

type Service = { service_charge_percent: string; service_charge_amount: number; round_to_rupee: boolean; kitchen_target_minutes: number };

const VOLUNTARY = t("0 switches it off. It is voluntary: the cashier adds it only when the guests say yes, and it is never taxed.");

export function ServiceSettingsScreen() {
  const { data, error } = useLive<Service>("service-settings");
  const [chosen, setBy] = useState<"percent" | "amount" | null>(null);
  const by = chosen ?? (data?.service_charge_amount ? "amount" : "percent");
  const save = useAct((values: Record<string, string>) =>
    call("PUT", "service-settings", {
      service_charge_percent: by === "percent" ? values.service_charge_percent || "0" : "0",
      service_charge_amount: by === "amount" ? paise(values.service_charge_amount || "0") : 0,
      round_to_rupee: "round_to_rupee" in values,
      kitchen_target_minutes: values.kitchen_target_minutes,
    }),
  );
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead title={t("Service")} />
      <Form className="grid max-w-md gap-5" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Kitchen time target, in minutes")} name="kitchen_target_minutes" type="number" min={1} max={240} defaultValue={data.kitchen_target_minutes} error={save.error} hint={t("A ticket older than this turns red in the kitchen.")} />
        <Segments
          label={t("Service charge as")}
          value={by}
          onChange={setBy}
          options={[
            { value: "percent", name: t("Percentage") },
            { value: "amount", name: t("Fixed amount") },
          ]}
        />
        {by === "percent" ? (
          <Field key="percent" label={t("Service charge, in percent")} name="service_charge_percent" inputMode="decimal" defaultValue={Number(data.service_charge_percent)} error={save.error} hint={VOLUNTARY} />
        ) : (
          <MoneyField key="amount" label={t("Service charge for each bill")} name="service_charge_amount" defaultValue={inRupees(data.service_charge_amount)} error={save.error} hint={VOLUNTARY} />
        )}
        <Check name="round_to_rupee" label={t("Round bills to a whole rupee")} defaultChecked={data.round_to_rupee} />
        <Problem error={save.error} />
        <Saved label={t("Save")} busy={save.isPending} done={save.isSuccess} />
      </Form>
    </>
  );
}

type Points = { points_per: number | null; point_worth: number; friends_on: boolean; friend_points: number; new_friend_points: number; friend_smallest_bill: number };

/** What known guests collect. The Owner decides, because every point is a small debt. */
export function PointsRulesScreen() {
  const { data, error } = useLive<Points>("points-rules");
  const [chosen, setOn] = useState<{ points?: boolean; friends?: boolean }>({});
  const save = useAct((values: Record<string, string>) =>
    call("PUT", "points-rules", {
      ...data,
      points_per: points ? paise(values.points_per ?? "") : null,
      ...(points && { point_worth: paise(values.point_worth ?? "") }),
      friends_on: friends,
      ...(friends && { friend_points: values.friend_points, new_friend_points: values.new_friend_points, friend_smallest_bill: paise(values.friend_smallest_bill || "0") }),
    }),
  );
  if (!data) return <Loading error={error} />;
  const points = chosen.points ?? data.points_per !== null;
  const friends = chosen.friends ?? data.friends_on;
  return (
    <>
      <PageHead title={t("Points and friends")} />
      <Form className="grid max-w-md gap-5" onSubmit={(values) => save.mutate(values)}>
        <Check label={t("Known guests collect points")} checked={points} onChange={(event) => setOn({ ...chosen, points: event.target.checked })} hint={t("On the dishes after discounts and before GST, once the bill is paid. Switched off, points already collected can still be used.")} />
        {points && (
          <div className="grid grid-cols-2 gap-4">
            <MoneyField label={t("One point for each")} name="points_per" defaultValue={inRupees(data.points_per ?? 10_000)} error={save.error} />
            <MoneyField label={t("One point is worth")} name="point_worth" defaultValue={inRupees(data.point_worth)} error={save.error} />
          </div>
        )}
        <Check label={t("Guests can bring friends")} checked={friends} onChange={(event) => setOn({ ...chosen, friends: event.target.checked })} hint={t("Each guest has a code to share. Both get points when the new guest pays for the first time.")} />
        {friends && (
          <>
            <div className="grid grid-cols-2 gap-4">
              <Field label={t("Points for the guest")} name="friend_points" type="number" min={0} defaultValue={data.friend_points} error={save.error} />
              <Field label={t("Points for the friend")} name="new_friend_points" type="number" min={0} defaultValue={data.new_friend_points} error={save.error} />
            </div>
            <MoneyField label={t("Smallest first bill")} name="friend_smallest_bill" defaultValue={inRupees(data.friend_smallest_bill)} error={save.error} hint={t("What the whole bill comes to.")} />
          </>
        )}
        <Problem error={save.error} />
        <Saved label={t("Save")} busy={save.isPending} done={save.isSuccess} />
      </Form>
    </>
  );
}

type Rules = { cash_needs_till: boolean; refund_limit: number; owner_approves_discount_percent: string | null; owner_approves_refund: number | null; owner_approves_prices: boolean; prices_with_gst: boolean; day_starts_at: number; most_discount_percent: string | null; discount_needs_reason: boolean; cancel_limit: number; owner_approves_expense: number | null; online_price_percent: string; online_price_amount: number; upi_address: string; upi_name: string };
type Limited = Person & { role_name: string; discount_percent_limit: string; discount_amount_limit: number | null };

/** The Owner's limits. Below them people act alone, above them someone else has to agree. */
export function MoneyRulesScreen() {
  const { data, error } = useLive<{ rules: Rules; people: Limited[] }>("money-rules");
  const [open, setOpen] = useState<Limited | null>(null);
  const save = useAct((values: Record<string, string>) =>
    call("PUT", "money-rules", {
      ...data?.rules,
      cash_needs_till: "cash_needs_till" in values,
      owner_approves_prices: "owner_approves_prices" in values,
      prices_with_gst: "prices_with_gst" in values,
      refund_limit: paise(values.refund_limit || "0"),
      cancel_limit: paise(values.cancel_limit || "0"),
      most_discount_percent: values.most_discount_percent || null,
      discount_needs_reason: "discount_needs_reason" in values,
      owner_approves_discount_percent: values.owner_approves_discount_percent || null,
      owner_approves_refund: values.owner_approves_refund ? (paise(values.owner_approves_refund) ?? -1) : null,
      owner_approves_expense: values.owner_approves_expense ? (paise(values.owner_approves_expense) ?? -1) : null,
      day_starts_at: values.day_starts_at,
    }),
  );
  if (!data) return <Loading error={error} />;
  const { rules } = data;
  return (
    <>
      <PageHead title={t("Money rules")} />
      <Section title={t("Discounts without asking")}>
        <p className="mb-3 max-w-2xl text-quiet">{t("Each person’s own limit counts for all their discounts on one bill together. Above it, a Manager has to approve.")}</p>
        <ul className="max-w-2xl divide-y divide-line rounded-lg border border-line bg-panel">
          {data.people.map((person) => (
            <li key={person.id} className="flex items-center justify-between gap-4 px-4 py-2">
              <span>
                <span className="font-semibold">{person.name}</span> <span className="text-quiet">{said(person.role_name)}</span>
                <span className="block text-base">{limitText(person)}</span>
              </span>
              <Button onClick={() => setOpen(person)} aria-label={t("Change the limit of {name}", { name: person.name })}>
                {t("Change")}
              </Button>
            </li>
          ))}
          {data.people.length === 0 && <li className="px-4 py-3 text-quiet">{t("Nobody gives discounts yet. Cashiers and Managers show up here.")}</li>}
        </ul>
      </Section>
      <Section title={t("Limits for everyone")}>
        <Form className="grid max-w-md gap-5" onSubmit={(values) => save.mutate(values)}>
          <MoneyField label={t("Refund limit for cashiers, per bill")} name="refund_limit" defaultValue={inRupees(rules.refund_limit)} error={save.error} hint={t("₹0 means a Manager approves every refund.")} />
          <Field
            label={t("You approve discounts above, in percent of the bill")}
            name="owner_approves_discount_percent"
            inputMode="decimal"
            defaultValue={rules.owner_approves_discount_percent === null ? "" : Number(rules.owner_approves_discount_percent)}
            error={save.error}
            hint={t("Leave empty to let Managers approve every discount.")}
          />
          <MoneyField label={t("You approve refunds above")} name="owner_approves_refund" defaultValue={inRupees(rules.owner_approves_refund)} error={save.error} hint={t("Counts for Managers too. Leave empty to let them decide every refund.")} />
          <MoneyField label={t("You approve expenses above")} name="owner_approves_expense" defaultValue={inRupees(rules.owner_approves_expense)} error={save.error} hint={t("Counts for Managers too. Leave empty to let them decide every expense.")} />
          <MoneyField label={t("What a waiter may cancel alone, per order")} name="cancel_limit" defaultValue={inRupees(rules.cancel_limit)} error={save.error} hint={t("Dishes the kitchen already has. ₹0 means a Manager approves each time.")} />
          <Field
            label={t("The most anyone can take off a bill, in percent")}
            name="most_discount_percent"
            inputMode="decimal"
            defaultValue={rules.most_discount_percent === null ? "" : Number(rules.most_discount_percent)}
            error={save.error}
            hint={t("Even with an approval. Leave empty for no such limit.")}
          />
          <Field label={t("A working day starts at this hour")} name="day_starts_at" type="number" min={0} max={8} defaultValue={rules.day_starts_at} error={save.error} hint={t("With 4, a bill at 1 in the night belongs to the evening before.")} />
          <Check name="cash_needs_till" label={t("Cash only with an open till")} hint={t("Cashiers count their drawer before they start and after they finish.")} defaultChecked={rules.cash_needs_till} />
          <Check name="discount_needs_reason" label={t("Every discount needs a reason")} defaultChecked={rules.discount_needs_reason} />
          <Check name="owner_approves_prices" label={t("You approve new menu prices")} hint={t("A Manager’s new price waits until you say yes. The old one counts until then.")} defaultChecked={rules.owner_approves_prices} />
          <Check
            name="prices_with_gst"
            label={t("Menu prices have GST inside")}
            hint={t("The guests pay exactly the price on the menu, and the bill says how much of it is GST. Without this, GST comes on top. Your prices stay as they are typed, so change them after switching.")}
            defaultChecked={rules.prices_with_gst}
          />
          <Problem error={save.error} />
          <Saved label={t("Save")} busy={save.isPending} done={save.isSuccess} />
        </Form>
      </Section>
      <GuestPayPart rules={rules} />
      <WatchPart />
      {open && <LimitForm person={open} onClose={() => setOpen(null)} />}
    </>
  );
}

const CHANGES = { "": t("The same as on the menu"), "+%": t("More, by per cent"), "-%": t("Less, by per cent"), "+₹": t("More, an amount for each dish"), "-₹": t("Less, an amount for each dish") };
type Change = keyof typeof CHANGES;

/** The UPI address behind the codes, and other prices for takeaway from the website. */
function GuestPayPart({ rules }: { rules: Rules }) {
  const percent = Number(rules.online_price_percent);
  const [how, setHow] = useState<Change>(percent ? (percent > 0 ? "+%" : "-%") : rules.online_price_amount ? (rules.online_price_amount > 0 ? "+₹" : "-₹") : "");
  const save = useAct((values: Record<string, string>) => {
    const sign = how.startsWith("-") ? -1 : 1;
    return call("PUT", "money-rules", {
      ...rules,
      upi_address: values.upi_address,
      upi_name: values.upi_name,
      online_price_percent: how.endsWith("%") ? sign * Number(values.online_price_percent || 0) : 0,
      online_price_amount: how.endsWith("₹") ? sign * (paise(values.online_price_amount) ?? NaN) : 0,
    });
  });
  return (
    <Section title={t("UPI code and website prices")}>
      <Form className="grid max-w-md gap-5" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Your UPI address (optional)")} name="upi_address" defaultValue={rules.upi_address} maxLength={100} autoComplete="off" autoCapitalize="none" spellCheck={false} error={save.error} hint={t("Such as name@bank. Then a code with the exact amount shows up at the till, on bills and for deposits. Your bank tells you when money comes in, not this app: staff check it and record it.")} />
        <Field label={t("Name the guest’s app shows (optional)")} name="upi_name" defaultValue={rules.upi_name} maxLength={60} autoComplete="off" error={save.error} hint={t("Empty: the name of the restaurant.")} />
        <Choice label={t("Takeaway from the website costs")} name="how" value={how} onChange={(event) => setHow(event.target.value as Change)}>
          {(Object.keys(CHANGES) as Change[]).map((value) => (
            <option key={value} value={value}>
              {CHANGES[value]}
            </option>
          ))}
        </Choice>
        {how.endsWith("%") && <Field label={t("Per cent")} name="online_price_percent" inputMode="decimal" defaultValue={percent ? Math.abs(percent) : ""} error={save.error} hint={t("Each price is rounded to a whole rupee. Options count too.")} />}
        {how.endsWith("₹") && <MoneyField label={t("Amount for each dish")} name="online_price_amount" defaultValue={rules.online_price_amount ? inRupees(Math.abs(rules.online_price_amount)) : ""} error={save.error} />}
        {how && <p className="text-quiet">{t("Only for takeaway that guests order on the website. Orders at the table, and orders your staff take, keep the prices of the menu.")}</p>}
        <Problem error={save.error} />
        <Saved label={t("Save")} busy={save.isPending} done={save.isSuccess} />
      </Form>
    </Section>
  );
}

type Watch = { watch_discount_percent: string | null; watch_cancels: number | null; watch_till_difference: number | null; watch_refund: number | null; watch_expense_rise: number | null; sales_target: number | null };

/** What the Owner wants to hear about. Nothing here stops anybody. */
function WatchPart() {
  const { data } = useLive<Watch>("watch-rules");
  const save = useAct((values: Record<string, string>) => {
    const money = (name: string) => (values[name] ? (paise(values[name]) ?? -1) : null);
    return call("PUT", "watch-rules", {
      watch_discount_percent: values.watch_discount_percent || null,
      watch_cancels: values.watch_cancels || null,
      watch_expense_rise: values.watch_expense_rise || null,
      watch_till_difference: money("watch_till_difference"),
      watch_refund: money("watch_refund"),
      sales_target: money("sales_target"),
    });
  });
  if (!data) return null;
  return (
    <Section title={t("Tell me about")}>
      <p className="mb-4 max-w-2xl text-quiet">{t("You get a message and a line on your first page. Nobody is stopped by this. Leave a field empty to hear nothing about it.")}</p>
      <Form className="grid max-w-md gap-5" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Discounts from this percent of a bill")} name="watch_discount_percent" inputMode="decimal" defaultValue={data.watch_discount_percent === null ? "" : Number(data.watch_discount_percent)} error={save.error} />
        <MoneyField label={t("Refunds from")} name="watch_refund" defaultValue={inRupees(data.watch_refund)} error={save.error} />
        <Field label={t("Dishes and bills cancelled by one person in a day, from")} name="watch_cancels" type="number" min={1} max={1000} defaultValue={data.watch_cancels ?? ""} error={save.error} />
        <MoneyField label={t("Till differences from")} name="watch_till_difference" defaultValue={inRupees(data.watch_till_difference)} error={save.error} />
        <Field label={t("Expenses of a category that rise by this percent")} name="watch_expense_rise" type="number" min={1} max={1000} defaultValue={data.watch_expense_rise ?? ""} error={save.error} hint={t("Against the average of the three months before.")} />
        <MoneyField label={t("Sales target for a day")} name="sales_target" defaultValue={inRupees(data.sales_target)} error={save.error} hint={t("Revenue before GST. You hear when it is reached, and the next day when it was not.")} />
        <Problem error={save.error} />
        <Saved label={t("Save what I am told")} busy={save.isPending} done={save.isSuccess} />
      </Form>
    </Section>
  );
}

function limitText(person: Limited) {
  const percent = Number(person.discount_percent_limit);
  if (!percent) return t("Always asks");
  return t("Up to {percent}%{discount_amount_limit}", { percent, discount_amount_limit: person.discount_amount_limit === null ? "" : t(" and at most {discount_amount_limit}", { discount_amount_limit: rupees(person.discount_amount_limit) }) });
}

function LimitForm({ person, onClose }: { person: Limited; onClose: () => void }) {
  const save = useAct(
    (values: Record<string, string>) =>
      call("PUT", `money-rules/people/${person.id}`, {
        discount_percent_limit: values.discount_percent_limit || "0",
        discount_amount_limit: values.discount_amount_limit ? (paise(values.discount_amount_limit) ?? -1) : null,
      }),
    onClose,
  );
  return (
    <Dialog title={t("Discounts by {name}", { name: person.name })} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Up to this percent of a bill")} name="discount_percent_limit" inputMode="decimal" defaultValue={Number(person.discount_percent_limit)} error={save.error} hint={t("0 means they always ask.")} />
        <MoneyField label={t("And at most (optional)")} name="discount_amount_limit" defaultValue={inRupees(person.discount_amount_limit)} error={save.error} />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

