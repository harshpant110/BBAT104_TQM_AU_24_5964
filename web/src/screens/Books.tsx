import { useState } from "react";
import { Link } from "react-router";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { iso, type Period, PeriodPicker, thisMonth } from "../period";
import { type Reading, SheetLinks } from "../sheet";
import { Button, dayName, Field, inRupees, Loading, Mark, PageHead, paise, post, Problem, Rows, rupees, Section, Segments, Sum } from "../ui";
import type { Spent } from "./Expenses";

/* For the Owner only: what is left at the end, and whether the books are right. */

type Profit = {
  revenue: number;
  /** Service charge and rounding. */
  extra: number;
  income: number;
  food: number;
  waste: number;
  other: number;
  wages: number;
  /** Points guests paid with, and gift cards given as presents. */
  given: number;
  expenses: Spent;
  costs: number;
  profit: number;
  /** Sold dishes whose cost nobody knows. */
  unknown: string[];
  steps: { from: string; revenue: number; food: number; wages: number; given: number; expenses: number; profit: number }[];
};

export function ProfitScreen() {
  const [part, setPart] = useState<"profit" | "balance" | "journal">("profit");
  const [period, setPeriod] = useState<Period>(thisMonth);
  return (
    <>
      <PageHead title="Profit and loss">
        <Segments
          label="What to see"
          value={part}
          onChange={setPart}
          options={[
            { value: "profit", name: "Profit and loss" },
            { value: "balance", name: "Balance" },
            { value: "journal", name: "Journal" },
          ]}
        />
      </PageHead>
      {part === "balance" ? <BalancePart /> : <PeriodPicker value={period} onChange={setPeriod} />}
      {part === "profit" && <ProfitPart period={period} />}
      {part === "journal" && (
        <div className="max-w-2xl">
          <p className="mb-4">
            A double-entry list for your accountant: sales, payments and refunds, expenses, wages, supplier invoices, payments and returns. Every entry balances to the paisa, otherwise there is no file.
          </p>
          <SheetLinks all="journal" query={`since=${period.since}&until=${period.until}`} />
        </div>
      )}
    </>
  );
}

function ProfitPart({ period }: { period: Period }) {
  const { data, error } = useLive<Profit>(`profit?since=${period.since}&until=${period.until}&step=${period.step}`, { keep: true });
  if (!data) return <Loading error={error} />;
  const name = (from: string) => (period.step === "month" ? dayName(from, { month: "short", year: "numeric" }) : dayName(from, { day: "numeric", month: "short" }));
  return (
    <>
      <div className="mb-10 grid items-start gap-x-12 gap-y-8 md:grid-cols-2">
        <section aria-label="What is left">
          <h2>{data.profit < 0 ? "Loss" : "Profit"}</h2>
          <p className={`mb-1 text-4xl font-semibold ${data.profit < 0 ? "text-bad" : ""}`}>{rupees(Math.abs(data.profit))}</p>
          <p className="text-quiet">
            {data.income > 0 && data.profit > 0 && `${Math.round((1000 * data.profit) / data.income) / 10}% of the income. `}
            Food counts on the day it is sold, not when it is bought. GST and tips are not yours, so they are left out.
          </p>
          {data.expenses.waiting > 0 && <p className="mt-3 text-accent">Expenses of {rupees(data.expenses.waiting)} wait for approval and are not counted yet.</p>}
          {data.unknown.length > 0 && (
            <p className="mt-3 text-accent">
              The profit looks better than it is: nobody knows what these dishes cost to make: {data.unknown.slice(0, 6).join(", ")}
              {data.unknown.length > 6 && ` and ${data.unknown.length - 6} more`}.{" "}
              <Link to="/recipes" className="underline">
                Recipes
              </Link>
            </p>
          )}
        </section>
        <Sum
          parts={[
            ["Revenue", rupees(data.revenue)],
            data.extra !== 0 && ["Service charge and rounding", rupees(data.extra)],
            ["Food and drinks used", rupees(-data.food)],
            data.waste > 0 && ["Thrown away", rupees(-data.waste)],
            data.other !== 0 && ["Counts and corrections of stock", rupees(-data.other)],
            data.wages > 0 && ["Wages", rupees(-data.wages)],
            data.given !== 0 && ["Points used and gift cards given away", rupees(-data.given)],
            ...data.expenses.categories.map((row): [string, string] => [row.name, rupees(-row.amount)]),
          ]}
          total={[data.profit < 0 ? "Loss" : "Profit", rupees(data.profit)]}
        />
      </div>
      <Section title="Revenue against costs">
        <Rows
          head={[period.step === "month" ? "Month" : period.step === "week" ? "Week from" : "Day", "Revenue", "Food and waste", "Wages", "Points and presents", "Expenses", "Left"]}
          right={[1, 2, 3, 4, 5, 6]}
          rows={data.steps
            .toReversed()
            .map((row) => [name(row.from), rupees(row.revenue), rupees(row.food), rupees(row.wages), rupees(row.given), rupees(row.expenses), <span className={row.profit < 0 ? "text-bad" : ""}>{rupees(row.profit)}</span>])}
        />
      </Section>
    </>
  );
}

type Balance = { day: string; received: number; expenses: number; suppliers_paid: number; wages: number; has: { money: number; guests: number; stock: number }; owes: { suppliers: number; staff: number; gifts: number; deposits: number }; rest: number; gst: number };

function BalancePart() {
  const [day, setDay] = useState(() => iso(new Date()));
  const { data, error } = useLive<Balance>(`balance?day=${day}`, { keep: true });
  return (
    <>
      <div className="mb-6 max-w-xs">
        <Field label="On the evening of" name="day" type="date" value={day} onChange={(event) => setDay(event.target.value)} error={error} />
      </div>
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          <p className="mb-6 max-w-2xl rounded-md border border-line px-3 py-2">
            An estimate from what is written down in this system. It is not an audited statement: loans, equipment and money the Owner put in or took out are not in it.
          </p>
          <div className="grid gap-x-12 gap-y-8 md:grid-cols-2">
            <section aria-label="What the restaurant has">
              <h2 className="mb-3">What the restaurant has</h2>
              <Sum
                parts={[
                  ["Received from guests", rupees(data.received)],
                  ["Paid for expenses", rupees(-data.expenses)],
                  ["Paid to suppliers", rupees(-data.suppliers_paid)],
                  data.wages > 0 && ["Paid as wages", rupees(-data.wages)],
                  ["Money left", <strong key="money">{rupees(data.has.money)}</strong>],
                  ["Owed by guests", rupees(data.has.guests)],
                  ["Stock at its cost", rupees(data.has.stock)],
                ]}
                total={["Together", rupees(data.has.money + data.has.guests + data.has.stock)]}
              />
            </section>
            <section aria-label="What it owes">
              <h2 className="mb-3">What it owes</h2>
              <Sum parts={[["To suppliers", rupees(data.owes.suppliers)], data.owes.staff > 0 && ["To the staff, from finished wages", rupees(data.owes.staff)], data.owes.gifts > 0 && ["To guests, on gift cards and as store credit", rupees(data.owes.gifts)], data.owes.deposits > 0 && ["To guests, deposits for bookings", rupees(data.owes.deposits)]]} total={["What remains", rupees(data.rest)]} />
              <p className="mt-4 text-quiet">
                {rupees(data.gst)} of GST was charged up to that day. What you have not paid to the government yet is not yours either. Write what you pay down as an expense.
              </p>
            </section>
          </div>
        </>
      )}
    </>
  );
}

type Budgets = { month: string; is_over: boolean; rows: { id: number; name: string; budget: number | null; used: number; waiting: number; before: number | null; left: number | null }[] };

export function BudgetsScreen() {
  const [month, setMonth] = useState(() => iso(new Date()).slice(0, 7));
  const { data, error } = useLive<Budgets>(`budgets?month=${month}-01`);
  return (
    <>
      <PageHead title="Budgets">
        <Field label="Month" name="month" type="month" value={month} onChange={(event) => event.target.value && setMonth(event.target.value)} />
      </PageHead>
      {data ? <BudgetTable key={data.month} data={data} /> : <Loading error={error} />}
    </>
  );
}

function BudgetTable({ data }: { data: Budgets }) {
  const [typed, setTyped] = useState<Record<number, string>>({});
  const save = useAct(
    () => call("PUT", "budgets", { month: data.month, budgets: Object.entries(typed).map(([id, text]) => ({ category_id: Number(id), amount: text ? (paise(text) ?? -1) : null })) }),
    () => setTyped({}),
  );
  const total = (field: "budget" | "used") => data.rows.reduce((sum, row) => sum + (row[field] ?? 0), 0);
  const before = data.rows.filter((row) => row.before !== null && row.budget === null && !(row.id in typed));
  return (
    <>
      <Rows
        head={["Category", "Budget", "Used", "Left"]}
        right={[1, 2, 3]}
        rows={data.rows.map((row) => {
          const part = row.budget ? Math.min(row.used / row.budget, 1) : 0;
          return [
            <>
              {row.name}
              {row.budget !== null && <span className={`mt-1 block h-2 rounded-r ${row.used > row.budget ? "bg-bad" : "bg-bar"}`} style={{ width: `${Math.max(part * 100, 0.5)}%` }} />}
            </>,
            <input className="control w-32 text-right" inputMode="decimal" placeholder="₹" aria-label={`Budget for ${row.name}`} value={typed[row.id] ?? inRupees(row.budget)} onChange={(event) => setTyped({ ...typed, [row.id]: event.target.value })} />,
            <>
              {rupees(row.used)}
              {row.waiting > 0 && <span className="block text-base text-quiet">and {rupees(row.waiting)} waiting</span>}
            </>,
            row.left === null ? "" : row.left < 0 ? <span className="font-semibold text-bad">{rupees(-row.left)} over</span> : rupees(row.left),
          ];
        })}
        foot={["Together", rupees(total("budget")), rupees(total("used")), ""]}
      />
      <div className="mt-4 grid gap-3">
        <Problem error={save.error} />
        <div className="flex flex-wrap gap-2">
          <Button kind="main" disabled={save.isPending || !Object.keys(typed).length} onClick={() => save.mutate()}>
            Save the budgets
          </Button>
          {before.length > 0 && <Button onClick={() => setTyped({ ...typed, ...Object.fromEntries(before.map((row) => [row.id, inRupees(row.before)])) })}>Take over last month’s</Button>}
        </div>
      </div>
    </>
  );
}

type Cost = { kind: "expense" | "payment"; id: number; day: string; amount: number; name: string; note: string };
type BankLine = { id: number; day: string; text: string; amount: number; is_set_aside: boolean; match: Cost | null; suggestions: Cost[] };
type Bank = { lines: BankLine[]; more: boolean; open: number; loaded: number; days_apart: number };
type Loaded = Pick<Reading, "saved"> & { new: number; known: number; problems: { line: number; text: string; why: string }[]; problem_count: number; matched: number };

/** Does every amount that left the bank belong to something that is written down? */
export function BankScreen() {
  const [which, setWhich] = useState<"open" | "matched" | "aside" | "in">("open");
  const { data, error } = useLive<Bank>(`bank?which=${which}`, { keep: true });
  const match = useAct(({ id, cost }: { id: number; cost: Cost | null }) => post(`bank/${id}/match`, cost ? { kind: cost.kind, id: cost.id } : { kind: "" }));
  const aside = useAct(({ id, on }: { id: number; on: boolean }) => post(`bank/${id}/set-aside`, { aside: on }));
  const busy = match.isPending || aside.isPending;
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead title="Bank statement" />
      <LoadFile />
      {data.loaded > 0 && (
        <>
          <div className="mb-4">
            <Segments
              label="Which lines"
              value={which}
              onChange={setWhich}
              options={[
                { value: "open", name: "To check", count: data.open },
                { value: "matched", name: "Matched" },
                { value: "aside", name: "Set aside" },
                { value: "in", name: "Money in" },
              ]}
            />
          </div>
          <Problem error={match.error ?? aside.error} />
          <Rows
            head={["Day", "On the statement", "Amount", which === "open" ? "Fits" : ""]}
            right={[2]}
            empty={which === "open" ? "Every amount that went out this year belongs to something." : "No lines."}
            rows={data.lines.map((line) => [
              dayName(line.day),
              line.text,
              rupees(line.amount),
              <span key="fits" className="flex flex-wrap items-center gap-2">
                {line.match && (
                  <>
                    <span>
                      {line.match.name}
                      <span className="block text-base text-quiet">
                        {line.match.note}, {dayName(line.match.day)}
                      </span>
                    </span>
                    <Button disabled={busy} onClick={() => match.mutate({ id: line.id, cost: null })}>
                      Undo
                    </Button>
                  </>
                )}
                {line.suggestions.map((cost) => (
                  <Button key={`${cost.kind}${cost.id}`} disabled={busy} className="text-left" onClick={() => match.mutate({ id: line.id, cost })}>
                    {cost.name}, {dayName(cost.day, { day: "numeric", month: "short" })}
                  </Button>
                ))}
                {which === "open" && !line.suggestions.length && <span className="text-quiet">Nothing of this amount.</span>}
                {which === "open" && (
                  <Button disabled={busy} onClick={() => aside.mutate({ id: line.id, on: true })} aria-label={`Set aside ${line.text}, ${rupees(line.amount)}`}>
                    Set aside
                  </Button>
                )}
                {line.is_set_aside && (
                  <Button disabled={busy} onClick={() => aside.mutate({ id: line.id, on: false })}>
                    Check it after all
                  </Button>
                )}
              </span>,
            ])}
          />
          {data.more && <p className="mt-3 text-quiet">These are the newest 300 lines. Older ones show once you worked on these.</p>}
          <p className="mt-4 max-w-2xl text-quiet">
            A line fits an expense paid by bank, or a payment to a supplier, of the same amount and at most {data.days_apart} days apart. A line without one is either a cost nobody wrote down, or not a cost of the restaurant. Set those aside.
          </p>
        </>
      )}
    </>
  );
}

function LoadFile() {
  const [file, setFile] = useState<File | null>(null);
  const [seen, setSeen] = useState<Loaded | null>(null);
  const send = useAct((save: boolean) => call<Loaded>("POST", `bank/file?save=${save}`, file), setSeen);
  return (
    <Section title="Load a statement">
      <div className="grid max-w-xl gap-3">
        <Field
          label="File from your bank, CSV or Excel"
          name="file"
          type="file"
          accept=".csv,.xlsx"
          hint="With a date, a description, and an amount, or debit and credit. Up to 5,000 lines. Lines that are here already are skipped."
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null);
            setSeen(null);
          }}
        />
        <Problem error={send.error} />
        {seen && (
          <div role="status">
            <p>
              {seen.saved ? <span className="text-good">Loaded {seen.new} lines, {seen.matched} matched by themselves.</span> : `${seen.new} new lines`}
              {seen.known > 0 && `, ${seen.known} here already`}
              {seen.problem_count > 0 && `, ${seen.problem_count} that cannot be read`}
              {!seen.saved && "."}
            </p>
            {seen.problems.slice(0, 5).map((row) => (
              <p key={row.line} className="text-base text-bad">
                Line {row.line}: {row.why} <Mark>{row.text}</Mark>
              </p>
            ))}
          </div>
        )}
        <div>
          {seen && !seen.saved ? (
            <Button kind="main" disabled={send.isPending || !seen.new} onClick={() => send.mutate(true)}>
              Load {seen.new} lines
            </Button>
          ) : (
            <Button disabled={!file || send.isPending || seen?.saved} onClick={() => send.mutate(false)}>
              Look at the file
            </Button>
          )}
        </div>
      </div>
    </Section>
  );
}
