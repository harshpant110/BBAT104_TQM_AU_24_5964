import { Printer } from "lucide-react";
import { useState } from "react";
import { api, call } from "../api";
import { useAct, useLive } from "../live";
import { iso } from "../period";
import { say, sayWhy } from "../toast";
import { Actions, asButton, Button, Card, Choice, Dialog, Field, Form, inRupees, Loading, MoneyField, Problem, paise, post, rupees, Skeleton } from "../ui";
import { said, t, workingDay } from "../words";
import { short } from "./Attendance";

/* For the Owner only: what was agreed with each person, and the wages of each period. */

type Pay = {
  kind: "month" | "hour";
  amount: number;
  overtime_after: string | null;
  overtime_factor: string;
  grace_minutes: number | null;
  missed_costs: boolean;
  gets_tips: boolean;
  since: string | null;
  until: string | null;
};
type Someone = { id: number; name: string; pay: Pay | null };
type Run = { id: number; since: string; until: string; status: "draft" | "final" | "paid"; total: number; paid_on: string | null; way: string };
type Extra = { kind: string; amount: number; note: string };
type Line = {
  person: number;
  name: string;
  facts: { seconds: number; extras: Extra[] };
  base: number;
  overtime: number;
  unpaid: number;
  late: number;
  tips: number;
  total: number;
};
type FullRun = Run & { tips_taken: number; worries: string[]; lines: Line[] };

const STATE = { draft: t("Draft"), final: t("Finalized"), paid: t("Paid") };
/** What the Owner may add to a line, and the older kinds that count with it. */
const ADDED = [
  { kind: "allowance", also: "more", name: t("Allowances"), sign: "+" },
  { kind: "bonus", also: "", name: t("Bonus"), sign: "+" },
  { kind: "advance", also: "", name: t("Advance recovery"), sign: "−" },
  { kind: "less", also: "", name: t("Other deductions"), sign: "−" },
] as const;
const added = (line: Line, { kind, also }: (typeof ADDED)[number]) =>
  line.facts.extras.filter((one) => one.kind === kind || one.kind === also).reduce((sum, one) => sum + one.amount, 0);

export function Payroll() {
  const { data, error } = useLive<{ people: Someone[]; runs: Run[] }>("wages");
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return { since: iso(new Date(now.getFullYear(), now.getMonth() - 1, 1)), until: iso(new Date(now.getFullYear(), now.getMonth(), 0)) };
  });
  const [open, setOpen] = useState<number | null>(null);
  const start = useAct(
    () => call<FullRun>("POST", "wages/runs", { ...month, tips: "hours" }),
    (run) => {
      setOpen(run.id);
      run.worries.forEach((worry) => say(worry, true));
    },
  );
  if (!data) return error ? <Loading error={error} /> : <Skeleton className="h-64 rounded-xl!" />;
  const day = (key: keyof typeof month, name: string) => (
    <input type="date" aria-label={name} className="control w-40" value={month[key]} onChange={(event) => setMonth({ ...month, [key]: event.target.value })} />
  );
  return (
    <div className="flex flex-col gap-4">
      <Card className="gap-3! p-4">
        <h2 className="text-sm font-medium">{t("Pay rates")}</h2>
        {data.people.map((person) => (
          <Rate key={person.id} person={person} />
        ))}
      </Card>
      <Card className="items-center gap-3! p-4">
        {day("since", t("First day"))}
        {day("until", t("Last day"))}
        <Button kind="main" disabled={start.isPending} onClick={() => start.mutate(undefined, { onError: sayWhy })}>
          {t("Run payroll")}
        </Button>
        <p className="w-full text-xs text-muted-foreground">
          {t("Uses clocked hours from Attendance, approved unpaid leave, and splits the period’s tips by hours worked.")}
        </p>
      </Card>
      {data.runs.map((run) => (
        <div key={run.id} className="flex flex-col gap-2">
          <button
            type="button"
            aria-expanded={open === run.id}
            onClick={() => setOpen(open === run.id ? null : run.id)}
            className="flex items-center justify-between rounded-xl border border-border px-4 py-3 text-left text-sm hover:bg-secondary"
          >
            <span>
              {short(run.since)} – {short(run.until)} · {STATE[run.status]}
            </span>
            <span className="font-medium">{rupees(run.total)}</span>
          </button>
          {open === run.id && <OpenRun id={run.id} />}
        </div>
      ))}
    </div>
  );
}

/** One line for each person. What this line does not show stays as it was agreed. */
function Rate({ person }: { person: Someone }) {
  const pay = person.pay;
  const [ask, setAsk] = useState({
    kind: pay?.kind ?? "month",
    amount: String(inRupees(pay?.amount) ?? ""),
    overtime_after: pay?.overtime_after ?? "",
    overtime_factor: pay?.overtime_factor ?? "1.5",
    grace_minutes: String(pay?.grace_minutes ?? ""),
    missed_costs: pay?.missed_costs ?? false,
  });
  const save = useAct(
    () =>
      call("PUT", `wages/people/${person.id}`, {
        ...ask,
        amount: paise(ask.amount),
        overtime_after: ask.overtime_after || null,
        overtime_factor: ask.overtime_factor || "1.5",
        grace_minutes: ask.grace_minutes.trim() === "" ? null : Number(ask.grace_minutes),
        gets_tips: pay?.gets_tips ?? true,
        since: pay?.since ?? null,
        until: pay?.until ?? null,
      }),
    () => say(t("Saved")),
  );
  const box = (key: "amount" | "overtime_after" | "overtime_factor" | "grace_minutes", label: string, hint: string, width = "w-28") => (
    <input
      inputMode="decimal"
      aria-label={`${label}, ${person.name}`}
      placeholder={hint}
      className={`control ${width}`}
      value={ask[key]}
      onChange={(event) => setAsk({ ...ask, [key]: event.target.value })}
    />
  );
  return (
    <form
      noValidate
      className="flex flex-wrap items-center gap-2 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate(undefined, { onError: sayWhy });
      }}
    >
      <span className="w-40 truncate">{person.name}</span>
      <select
        aria-label={`${t("Pay type")}, ${person.name}`}
        className="control field w-auto"
        value={ask.kind}
        onChange={(event) => setAsk({ ...ask, kind: event.target.value as Pay["kind"] })}
      >
        <option value="month">{t("Monthly")}</option>
        <option value="hour">{t("Hourly")}</option>
      </select>
      {box("amount", t("Rate"), t("Rate"))}
      {ask.kind === "hour" ? (
        <>
          {box("overtime_after", t("Overtime after hours a day"), t("OT after h/day"))}
          {box("overtime_factor", t("Overtime multiplier"), "x1.5", "w-20")}
        </>
      ) : (
        <>
          {box("grace_minutes", t("Late grace minutes"), t("Late after (min)"))}
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <input type="checkbox" checked={ask.missed_costs} onChange={(event) => setAsk({ ...ask, missed_costs: event.target.checked })} />{" "}
            {t("Deduct absent days")}
          </label>
        </>
      )}
      <Button type="submit" size="small" disabled={save.isPending}>
        {t("Save")}
      </Button>
    </form>
  );
}

function OpenRun({ id }: { id: number }) {
  const { data: run, error } = useLive<FullRun>(`wages/runs/${id}`);
  const [open, setOpen] = useState<"pay" | Line | null>(null);
  const finish = useAct(
    () => post(`wages/runs/${id}/finish`),
    () => say(t("Payroll finalized - adjustments are now locked")),
  );
  const drop = useAct(() => call("DELETE", `wages/runs/${id}`));
  if (!run) return error ? <Loading error={error} /> : <Skeleton className="h-24" />;
  const draft = run.status === "draft";
  const title = [
    `${short(run.since)} – ${short(run.until)}`,
    STATE[run.status],
    t("tip pool {amount}", { amount: rupees(run.tips_taken) }),
    run.paid_on && (run.way ? t("paid {day} by {way}", { day: short(run.paid_on), way: said(run.way) }) : t("paid {day}", { day: short(run.paid_on) })),
  ]
    .filter(Boolean)
    .join(" · ");
  const sums = (line: Line) => [line.base + line.overtime, line.unpaid + line.late, line.tips, ...ADDED.map((one) => added(line, one))];
  return (
    <Card className="gap-3! p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{title}</h2>
        {draft && (
          <div className="flex gap-2">
            <Button size="small" kind="main" disabled={finish.isPending} onClick={() => finish.mutate(undefined, { onError: sayWhy })}>
              {t("Finalize")}
            </Button>
            <Button size="small" disabled={drop.isPending} onClick={() => drop.mutate(undefined, { onError: sayWhy })}>
              {t("Discard draft")}
            </Button>
          </div>
        )}
        {run.status === "final" && (
          <Button size="small" kind="main" onClick={() => setOpen("pay")}>
            {t("Mark as paid")}
          </Button>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="*:font-bold">
              {[t("Staff"), t("Hours"), t("Base"), t("Leave −"), t("Tips"), t("Allow. +"), t("Bonus +"), t("Advance −"), t("Other −")].map((name) => (
                <th key={name} scope="col" className="py-1">
                  {name}
                </th>
              ))}
              <th scope="col" className="text-right">
                {t("Net")}
              </th>
              <th />
            </tr>
          </thead>
          <tbody>
            {run.lines.map((line) => (
              <tr key={line.person} className="border-t border-border">
                <td className="py-1.5">{line.name}</td>
                <td>{Math.round(line.facts.seconds / 36) / 100}</td>
                {sums(line).map((sum, i) => (
                  <td key={i}>{rupees(sum)}</td>
                ))}
                <td className="text-right font-medium">{rupees(line.total)}</td>
                <td className="text-right whitespace-nowrap">
                  {draft && (
                    <Button
                      size="small"
                      kind="ghost"
                      className="h-8! px-2!"
                      aria-label={t("Adjust pay — {name}", { name: line.name })}
                      onClick={() => setOpen(line)}
                    >
                      {t("Adjust")}
                    </Button>
                  )}
                  <a
                    href={`${api}wages/runs/${id}/payslips/${line.person}.pdf`}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={t("Payslip of {name}", { name: line.name })}
                    className={`${asButton("ghost", "small")} h-8! px-2!`}
                  >
                    <Printer className="size-4" />
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-right text-sm font-semibold">{t("Total {amount}", { amount: rupees(run.total) })}</p>
      {open === "pay" && <PaidForm run={run} onClose={() => setOpen(null)} />}
      {open && open !== "pay" && <AdjustForm run={run} line={open} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function AdjustForm({ run, line, onClose }: { run: FullRun; line: Line; onClose: () => void }) {
  const save = useAct(
    (values: Record<string, string>) =>
      call("PUT", `wages/runs/${run.id}/people/${line.person}`, {
        extras: ADDED.map(({ kind }) => ({ kind, amount: paise(values[kind]) ?? (values[kind]?.trim() ? -1 : 0), note: values.note })).filter(
          (one) => one.amount,
        ),
      }),
    onClose,
  );
  return (
    <Dialog title={t("Adjust pay — {name}", { name: line.name })} onClose={onClose}>
      <Form className="flex flex-col gap-3" onSubmit={(values) => save.mutate(values)}>
        <div className="grid grid-cols-2 gap-3">
          {ADDED.map((one) => (
            <MoneyField
              key={one.kind}
              label={
                <>
                  {one.name} <span className="text-muted-foreground">({one.sign})</span>
                </>
              }
              name={one.kind}
              defaultValue={inRupees(added(line, one)) || 0}
            />
          ))}
        </div>
        <Field label={t("Note")} name="note" maxLength={100} autoComplete="off" defaultValue={line.facts.extras.find((one) => one.note)?.note} />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

function PaidForm({ run, onClose }: { run: FullRun; onClose: () => void }) {
  const pay = useAct((values: Record<string, string>) => post(`wages/runs/${run.id}/pay`, { ...values, paid_on: workingDay() }), onClose);
  return (
    <Dialog title={t("Mark salaries as paid")} onClose={onClose}>
      <Form className="flex flex-col gap-3" onSubmit={(values) => pay.mutate(values)}>
        <p className="text-sm text-muted-foreground">
          {t("This records that {amount} was paid out. It can only be done once and locks the run.", { amount: rupees(run.total) })}
        </p>
        <Choice label={t("Paid by")} name="way" error={pay.error}>
          <option value="bank">{t("Bank transfer")}</option>
          <option value="upi">{t("UPI")}</option>
          <option value="cash">{t("Cash")}</option>
          <option value="other">{t("Other")}</option>
        </Choice>
        <Field label={t("Reference (optional)")} name="reference" maxLength={100} autoComplete="off" error={pay.error} />
        <Problem error={pay.error} />
        <Actions onClose={onClose} busy={pay.isPending} label={t("Confirm payment")} />
      </Form>
    </Dialog>
  );
}
