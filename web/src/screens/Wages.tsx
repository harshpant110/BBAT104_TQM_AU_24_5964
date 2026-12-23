import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { iso } from "../period";
import { SheetLinks } from "../sheet";
import { Actions, Button, Check, Choice, dayName, Dialog, Field, Form, inRupees, Loading, Mark, MoneyField, PageHead, paise, PdfLink, post, Problem, Rows, rupees, Section, Sum } from "../ui";

/* For the Owner only: what was agreed with each person, and the wages of each period. */

type Pay = { kind: "month" | "hour"; amount: number; overtime_after: string | null; overtime_factor: string; grace_minutes: number | null; missed_costs: boolean; gets_tips: boolean; since: string | null; until: string | null };
type Someone = { id: number; name: string; role_name: string; is_active: boolean; pay: Pay | null };
type Run = { id: number; since: string; until: string; status: "draft" | "final" | "paid"; status_name: string; people: number; total: number; paid_on: string | null; way: string; reference: string };
type Facts = { kind: "month" | "hour"; amount: number; days: number; worked_days: number; seconds: number; overtime_seconds: number; overtime_factor: string; unpaid_days: number; missed_days: number; late: number; late_minutes: number; leave_days: number };
type Line = { person: number; name: string; role_name: string; facts: Facts; base: number; overtime: number; unpaid: number; late: number; tips: number; correction: number; note: string; total: number };
type FullRun = Run & { tips: "" | "hours" | "equal"; tips_taken: number; worries: string[]; lines: Line[] };

const TONE = { draft: "accent", final: "plain", paid: "good" } as const;
const period = (run: { since: string; until: string }) => (run.since === run.until ? dayName(run.since) : `${dayName(run.since, { day: "numeric", month: "short" })} to ${dayName(run.until)}`);
const agreed = (pay: Pay) => `${rupees(pay.amount)} for ${pay.kind === "month" ? "a month" : "an hour"}`;

function terms(pay: Pay) {
  return [
    pay.overtime_after && `more than ${pay.overtime_after} hours a day counts ${pay.overtime_factor} times`,
    pay.kind === "month" && pay.grace_minutes !== null && `late by more than ${pay.grace_minutes} minutes costs`,
    pay.kind === "month" && pay.missed_costs && "a missed shift costs a day",
    !pay.gets_tips && "no tips",
    pay.since && `from ${dayName(pay.since)}`,
    pay.until && `until ${dayName(pay.until)}`,
  ]
    .filter(Boolean)
    .join(", ");
}

export function WagesScreen() {
  const { data, error } = useLive<{ people: Someone[]; runs: Run[] }>("wages");
  const [open, setOpen] = useState<"run" | Someone | null>(null);
  if (!data) return <Loading error={error} />;
  const last = data.runs[0];
  return (
    <>
      <PageHead title="Wages">
        <Button kind="main" onClick={() => setOpen("run")}>
          Work out wages
        </Button>
      </PageHead>
      <Section title="Runs">
        <Rows
          head={["Days", "State", "People", "Total", "Paid"]}
          right={[2, 3]}
          rows={data.runs.map((run) => [
            <Link to={`/wages/${run.id}`} className="underline">
              {period(run)}
            </Link>,
            <Mark tone={TONE[run.status]}>{run.status_name}</Mark>,
            run.people || "",
            run.status === "draft" ? "" : rupees(run.total),
            run.paid_on ? `${dayName(run.paid_on)}, ${run.way}${run.reference && `, ${run.reference}`}` : "",
          ])}
          empty="No wages yet. Enter first what you agreed with each person, then work out the wages of a period."
        />
      </Section>
      <Section title="What you agreed">
        <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
          {!data.people.length && <li className="px-4 py-3 text-quiet">There is nobody on the team yet.</li>}
          {data.people.map((person) => (
            <li key={person.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
              <div>
                <p className={`font-semibold ${person.is_active ? "" : "text-quiet line-through"}`}>{person.name}</p>
                <p className="text-base text-quiet">{person.role_name}</p>
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <p className="text-right">
                  {person.pay ? agreed(person.pay) : <span className="text-accent">Nothing yet</span>}
                  {person.pay && <span className="block max-w-md text-base text-quiet">{terms(person.pay)}</span>}
                </p>
                <Button onClick={() => setOpen(person)} aria-label={`Set the pay of ${person.name}`}>
                  {person.pay ? "Change" : "Set"}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </Section>
      {open === "run" && <RunForm since={last && next(last.until)} onClose={() => setOpen(null)} />}
      {open && open !== "run" && <PayForm person={open} onClose={() => setOpen(null)} />}
    </>
  );
}

const next = (day: string) => {
  const date = new Date(`${day}T12:00:00`);
  date.setDate(date.getDate() + 1);
  return iso(date);
};

function PayForm({ person, onClose }: { person: Someone; onClose: () => void }) {
  const pay = person.pay;
  const [kind, setKind] = useState<string>(pay?.kind ?? "month");
  const save = useAct(
    (values: Record<string, string>) =>
      call("PUT", `wages/people/${person.id}`, {
        kind,
        amount: paise(values.amount),
        overtime_after: values.overtime_after || null,
        overtime_factor: values.overtime_factor || "1",
        grace_minutes: values.grace_minutes ? Number(values.grace_minutes) : null,
        missed_costs: values.missed_costs === "on",
        gets_tips: values.gets_tips === "on",
        since: values.since || null,
        until: values.until || null,
      }),
    onClose,
  );
  return (
    <Dialog title={`Pay of ${person.name}`} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <div className="grid grid-cols-2 gap-4">
          <Choice label="Paid by" name="kind" value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="month">Month</option>
            <option value="hour">Hour</option>
          </Choice>
          <MoneyField label={kind === "month" ? "For a month" : "For an hour"} name="amount" defaultValue={inRupees(pay?.amount)} error={save.error} />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Hours in a normal day" name="overtime_after" inputMode="decimal" defaultValue={pay?.overtime_after ?? ""} error={save.error} hint="More is overtime. Empty: none." />
          <Field label="Overtime counts" name="overtime_factor" inputMode="decimal" defaultValue={pay?.overtime_factor ?? "2"} error={save.error} hint="Times the normal pay, 1 to 5." />
        </div>
        {kind === "month" && (
          <>
            <Field label="Minutes late that cost nothing" name="grace_minutes" type="number" min={0} defaultValue={pay?.grace_minutes ?? ""} error={save.error} hint="Later than this takes its part off. Empty: lateness never costs." />
            <Check label="A missed shift costs a day's pay" name="missed_costs" defaultChecked={pay?.missed_costs} />
          </>
        )}
        <Check label="Gets a share of the tips" name="gets_tips" defaultChecked={pay?.gets_tips ?? true} />
        <div className="grid grid-cols-2 gap-4">
          <Field label="First day (optional)" name="since" type="date" defaultValue={pay?.since ?? ""} error={save.error} />
          <Field label="Last day (optional)" name="until" type="date" defaultValue={pay?.until ?? ""} error={save.error} />
        </div>
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label="Save" />
      </Form>
    </Dialog>
  );
}

function RunForm({ run, since, onClose }: { run?: FullRun; since?: string; onClose: () => void }) {
  const go = useNavigate();
  const save = useAct(
    (values: Record<string, string>) => call<FullRun>(run ? "PUT" : "POST", run ? `wages/runs/${run.id}` : "wages/runs", values),
    (made) => {
      onClose();
      go(`/wages/${made.id}`);
    },
  );
  return (
    <Dialog title={run ? "Change these wages" : "Work out wages"} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <div className="grid grid-cols-2 gap-4">
          <Field label="First day" name="since" type="date" defaultValue={run?.since ?? since ?? ""} error={save.error} />
          <Field label="Last day" name="until" type="date" defaultValue={run?.until ?? ""} error={save.error} />
        </div>
        <Choice label="Tips of these days" name="tips" defaultValue={run?.tips ?? ""} error={save.error} hint="Everyone who worked and gets tips.">
          <option value="">Not with the wages</option>
          <option value="hours">Shared by hours worked</option>
          <option value="equal">The same for everyone</option>
        </Choice>
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={run ? "Save" : "Work out"} />
      </Form>
    </Dialog>
  );
}

export function WageRunScreen() {
  const { runId } = useParams();
  const go = useNavigate();
  const { data: run, error } = useLive<FullRun>(`wages/runs/${runId}`);
  const [open, setOpen] = useState<"change" | "finish" | "reopen" | "pay" | "drop" | Line | null>(null);
  if (!run) return <Loading error={error} />;
  const close = () => setOpen(null);
  const draft = run.status === "draft";
  return (
    <>
      <PageHead title={`Wages, ${period(run)}`}>
        <Mark tone={TONE[run.status]}>{run.status_name}</Mark>
      </PageHead>
      <p className="text-4xl font-semibold">{rupees(run.total)}</p>
      <p className="mb-6 text-quiet">
        For {run.people} {run.people === 1 ? "person" : "people"}
        {run.tips ? `, with the tips of ${rupees(run.tips_taken)}` : run.tips_taken > 0 && `, without the tips of ${rupees(run.tips_taken)}`}
        {run.paid_on && `. Paid on ${dayName(run.paid_on)}, ${run.way}${run.reference && `, ${run.reference}`}`}
      </p>
      {run.worries.length > 0 && (
        <section aria-label="Before you finish" className="mb-6 rounded-lg border border-accent bg-panel p-4">
          <h2 className="mb-2">Before you finish</h2>
          <ul className="list-disc pl-5">
            {run.worries.map((worry) => (
              <li key={worry}>{worry}</li>
            ))}
          </ul>
        </section>
      )}
      <div className="mb-8 flex flex-wrap gap-2">
        {draft && (
          <>
            <Button kind="main" disabled={run.worries.length > 0 || !run.lines.length} onClick={() => setOpen("finish")}>
              Finish
            </Button>
            <Button onClick={() => setOpen("change")}>Change days or tips</Button>
            <Button onClick={() => setOpen("drop")}>Remove this draft</Button>
          </>
        )}
        {run.status === "final" && (
          <>
            <Button kind="main" onClick={() => setOpen("pay")}>
              It is paid
            </Button>
            <Button onClick={() => setOpen("reopen")}>Open again</Button>
          </>
        )}
        <SheetLinks all={`wages/runs/${run.id}/file`} />
      </div>
      <ul className="grid gap-4 lg:grid-cols-2">
        {run.lines.map((line) => (
          <li key={line.person} className="rounded-lg border border-line bg-panel p-4">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4">
              <h2>{line.name}</h2>
              <p className="text-base text-quiet">{line.role_name}</p>
            </div>
            <p className="mb-3 text-base text-quiet">{worked(line.facts)}</p>
            <Sum
              parts={[
                [line.facts.kind === "month" ? `Pay for ${line.facts.days} days` : "Pay for the hours", rupees(line.base)],
                line.overtime > 0 && [`Overtime, ${hours(line.facts.overtime_seconds)} at ${line.facts.overtime_factor} times`, rupees(line.overtime)],
                line.unpaid > 0 && [`Days without pay (${[line.facts.unpaid_days && `${line.facts.unpaid_days} unpaid leave`, line.facts.missed_days && `${line.facts.missed_days} missed`].filter(Boolean).join(", ")})`, rupees(-line.unpaid)],
                line.late > 0 && [`Late ${line.facts.late} times, ${line.facts.late_minutes} min`, rupees(-line.late)],
                line.tips > 0 && ["Tips", rupees(line.tips)],
                line.correction !== 0 && [`Correction: ${line.note}`, rupees(line.correction)],
              ]}
              total={["To pay", rupees(line.total)]}
            />
            <div className="mt-3 flex justify-end">
              {draft ? (
                <Button onClick={() => setOpen(line)} aria-label={`Correct the wages of ${line.name}`}>
                  Correct
                </Button>
              ) : (
                <PdfLink path={`wages/runs/${run.id}/payslips/${line.person}.pdf`}>Payslip of {line.name}</PdfLink>
              )}
            </div>
          </li>
        ))}
      </ul>
      {open === "change" && <RunForm run={run} onClose={close} />}
      {open === "finish" && (
        <Sure title="Finish these wages?" path={`wages/runs/${run.id}/finish`} label="Finish" onClose={close}>
          The amounts and the working times of these days cannot change any more. You can open them again until they are paid.
        </Sure>
      )}
      {open === "drop" && (
        <Sure title="Remove this draft?" path={`wages/runs/${run.id}`} method="DELETE" label="Remove" onClose={close} done={() => go("/wages")}>
          Your corrections in it are gone. Working times stay.
        </Sure>
      )}
      {open === "reopen" && <Reopen run={run} onClose={close} />}
      {open === "pay" && <PaidForm run={run} onClose={close} />}
      {open && typeof open === "object" && <CorrectForm run={run} line={open} onClose={close} />}
    </>
  );
}

const hours = (seconds: number) => `${Math.round(seconds / 36) / 100} hours`;
const worked = (f: Facts) =>
  [`${rupees(f.amount)} for ${f.kind === "month" ? "a month" : "an hour"}`, `worked ${f.worked_days} ${f.worked_days === 1 ? "day" : "days"}, ${hours(f.seconds)}`, f.leave_days > 0 && `${f.leave_days} days of leave`].filter(Boolean).join(", ");

function Sure({ title, path, method = "POST", label, onClose, done, children }: { title: string; path: string; method?: "POST" | "DELETE"; label: string; onClose: () => void; done?: () => void; children: string }) {
  const act = useAct(
    () => call(method, path),
    () => {
      onClose();
      done?.();
    },
  );
  return (
    <Dialog title={title} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={() => act.mutate()}>
        <p className="text-quiet">{children}</p>
        <Problem error={act.error} />
        <Actions onClose={onClose} busy={act.isPending} label={label} />
      </Form>
    </Dialog>
  );
}

function CorrectForm({ run, line, onClose }: { run: FullRun; line: Line; onClose: () => void }) {
  const [less, setLess] = useState(line.correction < 0);
  const save = useAct((values: Record<string, string>) => {
    const amount = values.amount ? paise(values.amount) : 0;
    return call("PUT", `wages/runs/${run.id}/people/${line.person}`, { amount: amount === null ? null : less ? -amount : amount, note: values.note });
  }, onClose);
  return (
    <Dialog title={`Correct the wages of ${line.name}`} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <div className="grid grid-cols-2 gap-4">
          <Choice label="They get" name="less" value={less ? "less" : "more"} onChange={(event) => setLess(event.target.value === "less")}>
            <option value="more">More</option>
            <option value="less">Less</option>
          </Choice>
          <MoneyField label="Amount" name="amount" defaultValue={inRupees(Math.abs(line.correction) || null)} error={save.error} hint="Empty takes it away." />
        </div>
        <Field label="Why" name="note" defaultValue={line.note} autoComplete="off" error={save.error} hint="Such as a bonus or an advance. It is on the payslip." />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label="Save" />
      </Form>
    </Dialog>
  );
}

function Reopen({ run, onClose }: { run: FullRun; onClose: () => void }) {
  const open = useAct((values: Record<string, string>) => post(`wages/runs/${run.id}/reopen`, values), onClose);
  return (
    <Dialog title="Open these wages again?" onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => open.mutate(values)}>
        <p className="text-quiet">They are worked out fresh, with the times as they are then.</p>
        <Field label="Reason" name="reason" autoComplete="off" error={open.error} hint="This goes in the audit log." />
        <Problem error={open.error} />
        <Actions onClose={onClose} busy={open.isPending} label="Open again" />
      </Form>
    </Dialog>
  );
}

function PaidForm({ run, onClose }: { run: FullRun; onClose: () => void }) {
  const pay = useAct((values: Record<string, string>) => post(`wages/runs/${run.id}/pay`, values), onClose);
  return (
    <Dialog title={`Paid: ${rupees(run.total)}`} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => pay.mutate(values)}>
        <p className="text-quiet">This only writes down what you paid. After this nothing in these wages can change; correct mistakes in the next ones.</p>
        <Choice label="How" name="way" error={pay.error}>
          <option value="bank">Bank transfer</option>
          <option value="upi">UPI</option>
          <option value="cash">Cash</option>
          <option value="other">Other</option>
        </Choice>
        <Field label="Paid on" name="paid_on" type="date" defaultValue={iso(new Date())} error={pay.error} />
        <Field label="Reference (optional)" name="reference" autoComplete="off" error={pay.error} />
        <Problem error={pay.error} />
        <Actions onClose={onClose} busy={pay.isPending} label="It is paid" />
      </Form>
    </Dialog>
  );
}
