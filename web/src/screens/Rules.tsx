import { useState } from "react";
import { call, type Person } from "../api";
import { useAct, useLive } from "../live";
import { Actions, Button, Check, Dialog, Field, Form, inRupees, Loading, MoneyField, PageHead, paise, Problem, rupees, Section } from "../ui";

export function Saved({ label, busy, done }: { label: string; busy: boolean; done: boolean }) {
  return (
    <div className="flex items-center gap-4">
      <Button kind="main" type="submit" disabled={busy}>
        {label}
      </Button>
      <p role="status" className="text-good">
        {done && "Saved"}
      </p>
    </div>
  );
}

type Service = { service_charge_percent: string; round_to_rupee: boolean; kitchen_target_minutes: number };

export function ServiceSettingsScreen() {
  const { data, error } = useLive<Service>("service-settings");
  const save = useAct((values: Record<string, string>) =>
    call("PUT", "service-settings", {
      service_charge_percent: values.service_charge_percent || "0",
      round_to_rupee: "round_to_rupee" in values,
      kitchen_target_minutes: values.kitchen_target_minutes,
    }),
  );
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead title="Service" />
      <Form className="grid max-w-md gap-5" onSubmit={(values) => save.mutate(values)}>
        <Field label="Kitchen time target, in minutes" name="kitchen_target_minutes" type="number" min={1} max={240} defaultValue={data.kitchen_target_minutes} error={save.error} hint="A ticket older than this turns red in the kitchen." />
        <Field
          label="Service charge, in percent"
          name="service_charge_percent"
          inputMode="decimal"
          defaultValue={Number(data.service_charge_percent)}
          error={save.error}
          hint="0 switches it off. It is voluntary: the cashier adds it only when the guests say yes, and it is never taxed."
        />
        <Check name="round_to_rupee" label="Round bills to a whole rupee" defaultChecked={data.round_to_rupee} />
        <Problem error={save.error} />
        <Saved label="Save" busy={save.isPending} done={save.isSuccess} />
      </Form>
    </>
  );
}

type Rules = { cash_needs_till: boolean; refund_limit: number; owner_approves_discount_percent: string | null; owner_approves_refund: number | null; day_starts_at: number };
type Limited = Person & { role_name: string; discount_percent_limit: string; discount_amount_limit: number | null };

/** The Owner's limits. Below them people act alone, above them someone else has to agree. */
export function MoneyRulesScreen() {
  const { data, error } = useLive<{ rules: Rules; people: Limited[] }>("money-rules");
  const [open, setOpen] = useState<Limited | null>(null);
  const save = useAct((values: Record<string, string>) =>
    call("PUT", "money-rules", {
      cash_needs_till: "cash_needs_till" in values,
      refund_limit: paise(values.refund_limit || "0"),
      owner_approves_discount_percent: values.owner_approves_discount_percent || null,
      owner_approves_refund: values.owner_approves_refund ? (paise(values.owner_approves_refund) ?? -1) : null,
      day_starts_at: values.day_starts_at,
    }),
  );
  if (!data) return <Loading error={error} />;
  const { rules } = data;
  return (
    <>
      <PageHead title="Money rules" />
      <Section title="Discounts without asking">
        <p className="mb-3 max-w-2xl text-quiet">Each person’s own limit counts for all their discounts on one bill together. Above it, a Manager has to approve.</p>
        <ul className="max-w-2xl divide-y divide-line rounded-lg border border-line bg-panel">
          {data.people.map((person) => (
            <li key={person.id} className="flex items-center justify-between gap-4 px-4 py-2">
              <span>
                <span className="font-semibold">{person.name}</span> <span className="text-quiet">{person.role_name}</span>
                <span className="block text-base">{limitText(person)}</span>
              </span>
              <Button onClick={() => setOpen(person)} aria-label={`Change the limit of ${person.name}`}>
                Change
              </Button>
            </li>
          ))}
          {data.people.length === 0 && <li className="px-4 py-3 text-quiet">Nobody gives discounts yet. Cashiers and Managers show up here.</li>}
        </ul>
      </Section>
      <Section title="Limits for everyone">
        <Form className="grid max-w-md gap-5" onSubmit={(values) => save.mutate(values)}>
          <MoneyField label="Refund limit for cashiers, per bill" name="refund_limit" defaultValue={inRupees(rules.refund_limit)} error={save.error} hint="₹0 means a Manager approves every refund." />
          <Field
            label="You approve discounts above, in percent of the bill"
            name="owner_approves_discount_percent"
            inputMode="decimal"
            defaultValue={rules.owner_approves_discount_percent === null ? "" : Number(rules.owner_approves_discount_percent)}
            error={save.error}
            hint="Leave empty to let Managers approve every discount."
          />
          <MoneyField label="You approve refunds above" name="owner_approves_refund" defaultValue={inRupees(rules.owner_approves_refund)} error={save.error} hint="Counts for Managers too. Leave empty to let them decide every refund." />
          <Field label="A working day starts at this hour" name="day_starts_at" type="number" min={0} max={8} defaultValue={rules.day_starts_at} error={save.error} hint="With 4, a bill at 1 in the night belongs to the evening before." />
          <Check name="cash_needs_till" label="Cash only with an open till" hint="Cashiers count their drawer before they start and after they finish." defaultChecked={rules.cash_needs_till} />
          <Problem error={save.error} />
          <Saved label="Save" busy={save.isPending} done={save.isSuccess} />
        </Form>
      </Section>
      {open && <LimitForm person={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function limitText(person: Limited) {
  const percent = Number(person.discount_percent_limit);
  if (!percent) return "Always asks";
  return `Up to ${percent}%${person.discount_amount_limit === null ? "" : ` and at most ${rupees(person.discount_amount_limit)}`}`;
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
    <Dialog title={`Discounts by ${person.name}`} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label="Up to this percent of a bill" name="discount_percent_limit" inputMode="decimal" defaultValue={Number(person.discount_percent_limit)} error={save.error} hint="0 means they always ask." />
        <MoneyField label="And at most (optional)" name="discount_amount_limit" defaultValue={inRupees(person.discount_amount_limit)} error={save.error} />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label="Save" />
      </Form>
    </Dialog>
  );
}
