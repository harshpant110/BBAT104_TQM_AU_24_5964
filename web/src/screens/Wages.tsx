import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { iso } from "../period";
import { SheetLinks } from "../sheet";
import { Actions, Button, Check, Choice, dayName, Dialog, Field, Form, inRupees, Loading, Mark, MoneyField, PageHead, paise, PdfLink, post, Problem, Rows, rupees, Section, Sum } from "../ui";
import { said, t, workingDay } from "../words";

/* For the Owner only: what was agreed with each person, and the wages of each period. */

type Pay = { kind: "month" | "hour"; amount: number; overtime_after: string | null; overtime_factor: string; grace_minutes: number | null; missed_costs: boolean; gets_tips: boolean; since: string | null; until: string | null };
type Someone = { id: number; name: string; role_name: string; is_active: boolean; pay: Pay | null };
type Run = { id: number; since: string; until: string; status: "draft" | "final" | "paid"; status_name: string; people: number; total: number; paid_on: string | null; way: string; reference: string };
type Facts = { kind: "month" | "hour"; amount: number; days: number; worked_days: number; seconds: number; overtime_seconds: number; overtime_factor: string; unpaid_days: number; missed_days: number; late: number; extras: Extra[]; late_minutes: number; leave_days: number };
type Extra = { kind: string; amount: number; note: string };
type Line = { person: number; name: string; role_name: string; facts: Facts; base: number; overtime: number; unpaid: number; late: number; tips: number; correction: number; note: string; total: number };
type FullRun = Run & { tips: "" | "hours" | "equal"; tips_taken: number; worries: string[]; lines: Line[] };

/** What may be added to a line by hand, and whether it is more or less. */
const EXTRAS: [string, string, 1 | -1][] = [["allowance", t("Allowance"), 1], ["bonus", t("Bonus"), 1], ["more", t("Other pay"), 1], ["advance", t("Advance paid before"), -1], ["less", t("Other deduction"), -1]];
const TONE = { draft: "accent", final: "plain", paid: "good" } as const;
const period = (run: { since: string; until: string }) => (run.since === run.until ? dayName(run.since) : t("{since} to {until}", { since: dayName(run.since, { day: "numeric", month: "short" }), until: dayName(run.until) }));
const agreed = (pay: Pay) => t("{amount} for {an}", { amount: rupees(pay.amount), an: pay.kind === "month" ? t("a month") : t("an hour") });

function terms(pay: Pay) {
  return [
    pay.overtime_after && t("more than {overtime_after} hours a day counts {overtime_factor} times", { overtime_after: pay.overtime_after, overtime_factor: pay.overtime_factor }),
    pay.kind === "month" && pay.grace_minutes !== null && t("late by more than {grace_minutes} minutes costs", { grace_minutes: pay.grace_minutes }),
    pay.kind === "month" && pay.missed_costs && t("a missed shift costs a day"),
    !pay.gets_tips && t("no tips"),
    pay.since && t("from {since}", { since: dayName(pay.since) }),
    pay.until && t("until {until}", { until: dayName(pay.until) }),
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
      <PageHead title={t("Wages")}>
        <Button kind="main" onClick={() => setOpen("run")}>
          {t("Work out wages")}
        </Button>
      </PageHead>
      <Section title={t("Runs")}>
        <Rows
          head={[t("Days"), t("State"), t("People"), t("Total"), t("Paid")]}
          right={[2, 3]}
          rows={data.runs.map((run) => [
            <Link to={`/wages/${run.id}`} className="underline">
              {period(run)}
            </Link>,
            <Mark tone={TONE[run.status]}>{said(run.status_name)}</Mark>,
            run.people || "",
            run.status === "draft" ? "" : rupees(run.total),
            run.paid_on ? `${dayName(run.paid_on)}, ${said(run.way)}${run.reference && `, ${run.reference}`}` : "",
          ])}
          empty={t("No wages yet. Enter first what you agreed with each person, then work out the wages of a period.")}
        />
      </Section>
      <Section title={t("What you agreed")}>
        <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
          {!data.people.length && <li className="px-4 py-3 text-quiet">{t("There is nobody on the team yet.")}</li>}
          {data.people.map((person) => (
            <li key={person.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
              <div>
                <p className={`font-semibold ${person.is_active ? "" : "text-quiet line-through"}`}>{person.name}</p>
                <p className="text-base text-quiet">{said(person.role_name)}</p>
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <p className="text-right">
                  {person.pay ? agreed(person.pay) : <span className="text-accent">{t("Nothing yet")}</span>}
                  {person.pay && <span className="block max-w-md text-base text-quiet">{terms(person.pay)}</span>}
                </p>
                <Button onClick={() => setOpen(person)} aria-label={t("Set the pay of {name}", { name: person.name })}>
                  {person.pay ? t("Change") : t("Set")}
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
    <Dialog title={t("Pay of {name}", { name: person.name })} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <div className="grid grid-cols-2 gap-4">
          <Choice label={t("Paid by")} name="kind" value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="month">{t("Month")}</option>
            <option value="hour">{t("Hour")}</option>
          </Choice>
          <MoneyField label={kind === "month" ? t("For a month") : t("For an hour")} name="amount" defaultValue={inRupees(pay?.amount)} error={save.error} />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Field label={t("Hours in a normal day")} name="overtime_after" inputMode="decimal" defaultValue={pay?.overtime_after ?? ""} error={save.error} hint={t("More is overtime. Empty: none.")} />
          <Field label={t("Overtime counts")} name="overtime_factor" inputMode="decimal" defaultValue={pay?.overtime_factor ?? "2"} error={save.error} hint={t("Times the normal pay, 1 to 5.")} />
        </div>
        {kind === "month" && (
          <>
            <Field label={t("Minutes late that cost nothing")} name="grace_minutes" type="number" min={0} defaultValue={pay?.grace_minutes ?? ""} error={save.error} hint={t("Later than this takes its part off. Empty: lateness never costs.")} />
            <Check label={t("A missed shift costs a day's pay")} name="missed_costs" defaultChecked={pay?.missed_costs} />
          </>
        )}
        <Check label={t("Gets a share of the tips")} name="gets_tips" defaultChecked={pay?.gets_tips ?? true} />
        <div className="grid grid-cols-2 gap-4">
          <Field label={t("First day (optional)")} name="since" type="date" defaultValue={pay?.since ?? ""} error={save.error} />
          <Field label={t("Last day (optional)")} name="until" type="date" defaultValue={pay?.until ?? ""} error={save.error} />
        </div>
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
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
    <Dialog title={run ? t("Change these wages") : t("Work out wages")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <div className="grid grid-cols-2 gap-4">
          <Field label={t("First day")} name="since" type="date" defaultValue={run?.since ?? since ?? ""} error={save.error} />
          <Field label={t("Last day")} name="until" type="date" defaultValue={run?.until ?? ""} error={save.error} />
        </div>
        <Choice label={t("Tips of these days")} name="tips" defaultValue={run?.tips ?? ""} error={save.error} hint={t("Everyone who worked and gets tips.")}>
          <option value="">{t("Not with the wages")}</option>
          <option value="hours">{t("Shared by hours worked")}</option>
          <option value="equal">{t("The same for everyone")}</option>
        </Choice>
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={run ? t("Save") : t("Work out")} />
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
      <PageHead title={t("Wages, {run}", { run: period(run) })}>
        <Mark tone={TONE[run.status]}>{said(run.status_name)}</Mark>
      </PageHead>
      <p className="text-4xl font-semibold">{rupees(run.total)}</p>
      <p className="mb-6 text-quiet">
        {t("For {people} {people2}{tips_taken}{paid_on}", { people: run.people, people2: run.people === 1 ? t("person") : t("people"), tips_taken: run.tips ? t(", with the tips of {tips_taken}", { tips_taken: rupees(run.tips_taken) }) : run.tips_taken > 0 && t(", without the tips of {tips_taken}", { tips_taken: rupees(run.tips_taken) }), paid_on: run.paid_on && t(". Paid on {paid_on}, {way}{reference}", { paid_on: dayName(run.paid_on), way: said(run.way), reference: run.reference && `, ${run.reference}` }) })}
      </p>
      {run.worries.length > 0 && (
        <section aria-label={t("Before you finish")} className="mb-6 rounded-lg border border-accent bg-panel p-4">
          <h2 className="mb-2">{t("Before you finish")}</h2>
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
              {t("Finish")}
            </Button>
            <Button onClick={() => setOpen("change")}>{t("Change days or tips")}</Button>
            <Button onClick={() => setOpen("drop")}>{t("Remove this draft")}</Button>
          </>
        )}
        {run.status === "final" && (
          <>
            <Button kind="main" onClick={() => setOpen("pay")}>
              {t("It is paid")}
            </Button>
            <Button onClick={() => setOpen("reopen")}>{t("Open again")}</Button>
          </>
        )}
        <SheetLinks all={`wages/runs/${run.id}/file`} />
      </div>
      <ul className="grid gap-4 lg:grid-cols-2">
        {run.lines.map((line) => (
          <li key={line.person} className="rounded-lg border border-line bg-panel p-4">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4">
              <h2>{line.name}</h2>
              <p className="text-base text-quiet">{said(line.role_name)}</p>
            </div>
            <p className="mb-3 text-base text-quiet">{worked(line.facts)}</p>
            <Sum
              parts={[
                [line.facts.kind === "month" ? t("Pay for {days} days", { days: line.facts.days }) : t("Pay for the hours"), rupees(line.base)],
                line.overtime > 0 && [t("Overtime, {overtime_seconds} at {overtime_factor} times", { overtime_seconds: hours(line.facts.overtime_seconds), overtime_factor: line.facts.overtime_factor }), rupees(line.overtime)],
                line.unpaid > 0 && [t("Days without pay ({x})", { x: [line.facts.unpaid_days && t("{unpaid_days} unpaid leave", { unpaid_days: line.facts.unpaid_days }), line.facts.missed_days && t("{missed_days} missed", { missed_days: line.facts.missed_days })].filter(Boolean).join(", ") }), rupees(-line.unpaid)],
                line.late > 0 && [t("Late {late} times, {late_minutes} min", { late: line.facts.late, late_minutes: line.facts.late_minutes }), rupees(-line.late)],
                line.tips > 0 && [t("Tips"), rupees(line.tips)],
                ...line.facts.extras.map((one): [string, string] => {
                  const [, name, sign] = EXTRAS.find(([kind]) => kind === one.kind)!;
                  return [one.note ? `${name}: ${one.note}` : name, rupees(one.amount * sign)];
                }),
              ]}
              total={[t("To pay"), rupees(line.total)]}
            />
            <div className="mt-3 flex justify-end">
              {draft ? (
                <Button onClick={() => setOpen(line)} aria-label={t("Correct the wages of {name}", { name: line.name })}>
                  {t("Add or take off")}
                </Button>
              ) : (
                <PdfLink path={`wages/runs/${run.id}/payslips/${line.person}.pdf`}>{t("Payslip of {name}", { name: line.name })}</PdfLink>
              )}
            </div>
          </li>
        ))}
      </ul>
      {open === "change" && <RunForm run={run} onClose={close} />}
      {open === "finish" && (
        <Sure title={t("Finish these wages?")} path={`wages/runs/${run.id}/finish`} label={t("Finish")} onClose={close}>
          {t("The amounts and the working times of these days cannot change any more. You can open them again until they are paid.")}
        </Sure>
      )}
      {open === "drop" && (
        <Sure title={t("Remove this draft?")} path={`wages/runs/${run.id}`} method="DELETE" label={t("Remove")} onClose={close} done={() => go("/wages")}>
          {t("Your corrections in it are gone. Working times stay.")}
        </Sure>
      )}
      {open === "reopen" && <Reopen run={run} onClose={close} />}
      {open === "pay" && <PaidForm run={run} onClose={close} />}
      {open && typeof open === "object" && <CorrectForm run={run} line={open} onClose={close} />}
    </>
  );
}

const hours = (seconds: number) => t("{seconds} hours", { seconds: Math.round(seconds / 36) / 100 });
const worked = (f: Facts) =>
  [t("{amount} for {an}", { amount: rupees(f.amount), an: f.kind === "month" ? t("a month") : t("an hour") }), t("worked {worked_days} {days}, {seconds}", { worked_days: f.worked_days, days: f.worked_days === 1 ? t("day") : t("days"), seconds: hours(f.seconds) }), f.leave_days > 0 && t("{leave_days} days of leave", { leave_days: f.leave_days })].filter(Boolean).join(", ");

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
  const [rows, setRows] = useState(() => (line.facts.extras.length ? line.facts.extras : [{ kind: "allowance", amount: 0, note: "" }]).map((one, i) => ({ ...one, id: i })));
  const save = useAct(
    (values: Record<string, string>) =>
      call("PUT", `wages/runs/${run.id}/people/${line.person}`, { extras: rows.map((_, i) => ({ kind: values[`kind-${i}`], amount: paise(values[`amount-${i}`]), note: values[`note-${i}`] })) }),
    onClose,
  );
  return (
    <Dialog title={t("Correct the wages of {name}", { name: line.name })} onClose={onClose} wide>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <p className="text-quiet">{t("Each line is on the payslip under its own name.")}</p>
        {rows.map((row, i) => (
          <div key={row.id} className="grid items-start gap-3 border-t border-line pt-3 sm:grid-cols-[1fr_9rem_1fr_auto]">
            <Choice label={t("What")} name={`kind-${i}`} defaultValue={row.kind}>
              <optgroup label={t("More")}>{EXTRAS.filter((one) => one[2] > 0).map(([kind, name]) => <option key={kind} value={kind}>{name}</option>)}</optgroup>
              <optgroup label={t("Less")}>{EXTRAS.filter((one) => one[2] < 0).map(([kind, name]) => <option key={kind} value={kind}>{name}</option>)}</optgroup>
            </Choice>
            <MoneyField label={t("Amount")} name={`amount-${i}`} defaultValue={inRupees(row.amount || null)} />
            <Field label={t("Note (optional)")} name={`note-${i}`} defaultValue={row.note} maxLength={100} autoComplete="off" error={save.error} />
            <Button className="sm:mt-7" aria-label={t("Remove line {number}", { number: i + 1 })} onClick={() => setRows(rows.filter((one) => one !== row))}>
              {t("Remove")}
            </Button>
          </div>
        ))}
        {rows.length < 12 && (
          <Button className="justify-self-start" onClick={() => setRows([...rows, { kind: "bonus", amount: 0, note: "", id: Math.max(-1, ...rows.map((one) => one.id)) + 1 }])}>
            {t("Add a line")}
          </Button>
        )}
        {save.error?.fields.extras ? <p role="alert" className="text-bad">{t("Enter an amount on each line, or remove the line.")}</p> : <Problem error={save.error} />}
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

function Reopen({ run, onClose }: { run: FullRun; onClose: () => void }) {
  const open = useAct((values: Record<string, string>) => post(`wages/runs/${run.id}/reopen`, values), onClose);
  return (
    <Dialog title={t("Open these wages again?")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => open.mutate(values)}>
        <p className="text-quiet">{t("They are worked out fresh, with the times as they are then.")}</p>
        <Field label={t("Reason")} name="reason" autoComplete="off" error={open.error} hint={t("This goes in the audit log.")} />
        <Problem error={open.error} />
        <Actions onClose={onClose} busy={open.isPending} label={t("Open again")} />
      </Form>
    </Dialog>
  );
}

function PaidForm({ run, onClose }: { run: FullRun; onClose: () => void }) {
  const pay = useAct((values: Record<string, string>) => post(`wages/runs/${run.id}/pay`, values), onClose);
  return (
    <Dialog title={t("Paid: {total}", { total: rupees(run.total) })} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => pay.mutate(values)}>
        <p className="text-quiet">{t("This only writes down what you paid. After this nothing in these wages can change; correct mistakes in the next ones.")}</p>
        <Choice label={t("How")} name="way" error={pay.error}>
          <option value="bank">{t("Bank transfer")}</option>
          <option value="upi">{t("UPI")}</option>
          <option value="cash">{t("Cash")}</option>
          <option value="other">{t("Other")}</option>
        </Choice>
        <Field label={t("Paid on")} name="paid_on" type="date" defaultValue={workingDay()} error={pay.error} />
        <Field label={t("Reference (optional)")} name="reference" autoComplete="off" error={pay.error} />
        <Problem error={pay.error} />
        <Actions onClose={onClose} busy={pay.isPending} label={t("It is paid")} />
      </Form>
    </Dialog>
  );
}

