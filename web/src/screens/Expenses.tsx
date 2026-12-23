import { useState } from "react";
import { Link } from "react-router";
import { call, newKey } from "../api";
import { useAct, useLive } from "../live";
import { OnTheSpot, onTheSpot } from "../OnTheSpot";
import { PeriodPicker, thisMonth } from "../period";
import { useMe } from "../session";
import { linkLook } from "../sheet";
import { Actions, Button, Check, Choice, dayName, Dialog, Field, Form, inRupees, Loading, Mark, MoneyField, PageHead, paise, post, Problem, Ranked, Rows, rupees, Section, Segments, type Tone, when } from "../ui";
import { Pages } from "./Orders";

type Status = "waiting" | "approved" | "rejected" | "void";
type Source = "till" | "box" | "bank";
type Expense = {
  id: number;
  day: string;
  category: string;
  amount: number;
  paid_from: Source;
  payee: string;
  receipt: string;
  note: string;
  status: Status;
  by: string;
  decided_by: string;
  answer: string;
  voided_by: string;
  void_reason: string;
  approval_id: number | null;
  is_mine: boolean;
};
export type Spent = { total: number; categories: { id: number; name: string; amount: number; count: number }[]; sources: { name: string; amount: number }[]; waiting: number };
type Expenses = { expenses: Expense[]; more: boolean; spent: Spent | null; categories: { id: number; name: string }[]; has_till: boolean; in_the_box: number; today: string };

const STATUS: Record<Status, [string, Tone]> = { waiting: ["Waiting", "accent"], approved: ["Counts", "good"], rejected: ["Rejected", "bad"], void: ["Voided", "quiet"] };
const FROM: Record<Source, string> = { till: "Till", box: "Petty cash", bank: "Bank or other" };

export function ExpensesScreen() {
  const me = useMe();
  const [period, setPeriod] = useState(thisMonth);
  const [status, setStatus] = useState<"" | Status>("");
  const [category, setCategory] = useState("");
  const [page, setPage] = useState(1);
  const [writing, setWriting] = useState(false);
  const [voiding, setVoiding] = useState<Expense | null>(null);
  const { data, error } = useLive<Expenses>(`expenses?${new URLSearchParams({ since: period.since, until: period.until, status, page: String(page), ...(category && { category }) })}`, { keep: true });
  const withdraw = useAct((id: number) => post(`approvals/${id}/withdraw`));
  const decides = me.permissions.includes("approve_requests");
  if (!data) return <Loading error={error} />;
  const { spent } = data;
  return (
    <>
      <PageHead title="Expenses">
        <div className="flex flex-wrap gap-2">
          {decides && (
            <Link to="/expenses/setup" className={linkLook}>
              Categories and limit
            </Link>
          )}
          {me.permissions.includes("record_expenses") && (
            <Button kind="main" onClick={() => setWriting(true)}>
              Write down an expense
            </Button>
          )}
        </div>
      </PageHead>
      <PeriodPicker
        value={period}
        onChange={(value) => {
          setPeriod(value);
          setPage(1);
        }}
        error={error}
      />
      {spent && (
        <div className="mb-10 grid items-start gap-x-12 gap-y-8 md:grid-cols-2">
          <section aria-label="Spent">
            <h2>Spent</h2>
            <p className="mb-1 text-4xl font-semibold">{rupees(spent.total)}</p>
            <p className="text-quiet">Without goods for the kitchen, which come with supplier invoices.</p>
            {spent.waiting > 0 && <p className="mt-2 text-accent">{rupees(spent.waiting)} more waits for approval.</p>}
          </section>
          {spent.categories.length > 0 && <Ranked rows={spent.categories.map((row) => ({ name: row.name, value: row.amount }))} />}
        </div>
      )}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Segments
          label="Which expenses"
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
          options={[
            { value: "", name: "All" },
            { value: "waiting", name: "Waiting" },
            { value: "approved", name: "Counting" },
            { value: "rejected", name: "Rejected" },
            { value: "void", name: "Voided" },
          ]}
        />
        <Choice
          label="Category"
          name="category"
          value={category}
          onChange={(event) => {
            setCategory(event.target.value);
            setPage(1);
          }}
        >
          <option value="">All</option>
          {data.categories.map((one) => (
            <option key={one.id} value={one.id}>
              {one.name}
            </option>
          ))}
        </Choice>
      </div>
      <Problem error={withdraw.error} />
      <Rows
        head={["Day", "For", "Paid from", "By", "", "Amount", ""]}
        right={[5]}
        empty="No expenses in these days."
        rows={data.expenses.map((row) => [
          dayName(row.day),
          <>
            <span className="font-medium">{row.category}</span>
            <span className="block text-base text-quiet">{[row.note, row.payee, row.receipt && `receipt ${row.receipt}`].filter(Boolean).join(", ")}</span>
          </>,
          FROM[row.paid_from],
          row.by,
          <>
            <Mark tone={STATUS[row.status][1]}>{STATUS[row.status][0]}</Mark>
            {row.status === "rejected" && <span className="block text-base text-quiet">{row.decided_by ? `${row.decided_by}: “${row.answer}”` : "Withdrawn"}</span>}
            {row.status === "void" && <span className="block text-base text-quiet">{`${row.voided_by}: “${row.void_reason}”`}</span>}
          </>,
          rupees(row.amount),
          row.status === "approved" && decides ? (
            <Button onClick={() => setVoiding(row)} aria-label={`Void ${row.category}, ${rupees(row.amount)}`}>
              Void
            </Button>
          ) : (
            row.approval_id &&
            row.is_mine && (
              <Button disabled={withdraw.isPending} onClick={() => withdraw.mutate(row.approval_id!)}>
                Withdraw
              </Button>
            )
          ),
        ])}
      />
      {(page > 1 || data.more) && <Pages page={page} more={data.more} onChange={setPage} />}
      {decides && data.expenses.some((row) => row.status === "waiting") && (
        <p className="mt-4">
          <Link to="/approvals" className="text-accent underline">
            Decide about the waiting ones
          </Link>
        </p>
      )}
      {writing && <Write data={data} onClose={() => setWriting(false)} />}
      {voiding && <Void expense={voiding} onClose={() => setVoiding(null)} />}
    </>
  );
}

function Write({ data, onClose }: { data: Expenses; onClose: () => void }) {
  const me = useMe();
  const [key] = useState(newKey);
  const [from, setFrom] = useState<Source>(data.has_till ? "till" : "bank");
  const [saved, setSaved] = useState<Expense | null>(null);
  const write = useAct(
    (values: Record<string, string>) =>
      post<Expense>("expenses", {
        key,
        paid_from: from,
        day: values.day ?? data.today,
        category_id: Number(values.category_id),
        amount: paise(values.amount),
        payee: values.payee,
        receipt: values.receipt,
        note: values.note,
        ...onTheSpot(values),
      }),
    (result) => (result.status === "waiting" ? setSaved(result) : onClose()),
  );
  return (
    <Dialog title="Write down an expense" onClose={onClose}>
      {saved ? (
        <>
          <p className="mb-4">Written down. It counts once {me.role === "manager" ? "the Owner" : "a Manager"} approves it.</p>
          <div className="flex justify-end">
            <Button kind="main" onClick={onClose}>
              Done
            </Button>
          </div>
        </>
      ) : (
        <Form className="grid gap-4" onSubmit={(values) => write.mutate(values)}>
          <Segments
            label="Paid from"
            value={from}
            onChange={setFrom}
            options={[
              ...(data.has_till ? [{ value: "till" as const, name: "My till" }] : []),
              { value: "box", name: "Petty cash" },
              { value: "bank", name: "Bank or other" },
            ]}
          />
          {from === "box" && <p className="text-quiet">There is {rupees(data.in_the_box)} in the box.</p>}
          <MoneyField label="Amount" name="amount" error={write.error} />
          <Choice label="Category" name="category_id" error={write.error}>
            {data.categories.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </Choice>
          <Field label="What for" name="note" maxLength={300} autoComplete="off" error={write.error} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Paid to (optional)" name="payee" maxLength={120} autoComplete="off" error={write.error} />
            <Field label="Number on the receipt (optional)" name="receipt" maxLength={60} autoComplete="off" error={write.error} />
          </div>
          {from !== "till" && <Field label="Day" name="day" type="date" max={data.today} defaultValue={data.today} error={write.error} />}
          <OnTheSpot error={write.error} />
          <Problem error={write.error} />
          <Actions onClose={onClose} busy={write.isPending} label="Write it down" />
        </Form>
      )}
    </Dialog>
  );
}

function Void({ expense, onClose }: { expense: Expense; onClose: () => void }) {
  const go = useAct((values: Record<string, string>) => post(`expenses/${expense.id}/void`, { reason: values.reason }), onClose);
  return (
    <Dialog title={`Void ${expense.category}, ${rupees(expense.amount)}?`} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => go.mutate(values)}>
        <p className="text-quiet">
          It stays on the list but does not count any more.
          {expense.paid_from !== "bank" && ` The money goes back into the ${expense.paid_from === "till" ? "till" : "petty cash box"}.`}
        </p>
        <Field label="Reason" name="reason" autoComplete="off" error={go.error} />
        <Problem error={go.error} />
        <Actions onClose={onClose} busy={go.isPending} label="Void it" kind="danger" />
      </Form>
    </Dialog>
  );
}

type Setup = { expense_limit: number; owner_approves_expense: number | null; categories: { id: number | null; name: string; is_active: boolean }[] };

export function ExpenseSetupScreen() {
  const { data, error } = useLive<Setup>("expenses/setup");
  return data ? <SetupForm key={JSON.stringify(data)} data={data} /> : <Loading error={error} />;
}

function SetupForm({ data }: { data: Setup }) {
  const [rows, setRows] = useState(data.categories);
  const save = useAct((values: Record<string, string>) => call("PUT", "expenses/setup", { expense_limit: paise(values.expense_limit || "0"), categories: rows.filter((row) => row.id || row.name) }));
  const change = (index: number, fields: Partial<Setup["categories"][number]>) => setRows(rows.map((row, i) => (i === index ? { ...row, ...fields } : row)));
  return (
    <>
      <PageHead title="Expense categories and limit" />
      <Form className="grid max-w-xl gap-8" onSubmit={(values) => save.mutate(values)}>
        <MoneyField
          label="What a cashier may spend in a day without asking"
          name="expense_limit"
          defaultValue={inRupees(data.expense_limit)}
          error={save.error}
          hint={`₹0 means a Manager approves every expense.${data.owner_approves_expense === null ? "" : ` Above ${rupees(data.owner_approves_expense)} the Owner decides, whoever writes it down.`}`}
        />
        <fieldset>
          <legend className="mb-3 text-lg font-semibold">Categories</legend>
          <ul className="grid gap-2">
            {rows.map((row, i) => (
              <li key={row.id ?? `new-${i}`} className="grid grid-cols-[1fr_auto] items-center gap-4">
                <input className="control" aria-label={`Category ${i + 1}`} maxLength={60} value={row.name} onChange={(event) => change(i, { name: event.target.value })} />
                <Check label="In use" aria-label={`${row.name || "New category"} in use`} checked={row.is_active} onChange={(event) => change(i, { is_active: event.target.checked })} />
              </li>
            ))}
          </ul>
          <Button className="mt-3" onClick={() => setRows([...rows, { id: null, name: "", is_active: true }])}>
            Add a category
          </Button>
        </fieldset>
        <Problem error={save.error} />
        <div className="flex flex-wrap items-center gap-4">
          <Button kind="main" type="submit" disabled={save.isPending}>
            Save
          </Button>
          <Link to="/expenses" className="text-accent underline">
            Back to expenses
          </Link>
          <p role="status" className="text-good">
            {save.isSuccess && "Saved"}
          </p>
        </div>
      </Form>
    </>
  );
}

type Box = { amount: number; entries: { id: number; kind: string; kind_name: string; amount: number; counted: number | null; note: string; at: string; by: string }[]; more: boolean };

/** The petty cash box, apart from the tills. */
export function PettyCashScreen() {
  const me = useMe();
  const [page, setPage] = useState(1);
  const { data, error } = useLive<Box>(`petty-cash?page=${page}`, { keep: true });
  const [doing, setDoing] = useState<"in" | "count" | null>(null);
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead title="Petty cash" />
      <section aria-label="In the box" className="mb-10">
        <h2>Should be in the box</h2>
        <p className="mb-4 text-4xl font-semibold">{rupees(data.amount)}</p>
        {me.permissions.includes("record_expenses") && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setDoing("in")}>Put money in</Button>
            <Button onClick={() => setDoing("count")}>Count the box</Button>
            <Link to="/expenses" className={linkLook}>
              Take money out for an expense
            </Link>
          </div>
        )}
      </section>
      <Section title="What happened">
        <Rows
          head={["When", "What", "By", "Amount"]}
          right={[3]}
          empty="Nothing yet. Put some money in to start."
          rows={data.entries.map((row) => [
            when(row.at),
            <>
              {row.kind_name}
              {row.counted !== null && `: ${rupees(row.counted)}${row.amount ? "" : ", it matched"}`}
              {row.note && <span className="block text-base text-quiet">{row.note}</span>}
            </>,
            row.by,
            row.amount ? <span className={row.kind === "count" ? "font-semibold text-bad" : ""}>{rupees(row.amount)}</span> : "",
          ])}
        />
        {(page > 1 || data.more) && <Pages page={page} more={data.more} onChange={setPage} />}
      </Section>
      {doing === "in" && <PutIn onClose={() => setDoing(null)} />}
      {doing === "count" && <CountBox amount={data.amount} onClose={() => setDoing(null)} />}
    </>
  );
}

function PutIn({ onClose }: { onClose: () => void }) {
  const [key] = useState(newKey);
  const put = useAct((values: Record<string, string>) => post("petty-cash/put-in", { key, amount: paise(values.amount), note: values.note }), onClose);
  return (
    <Dialog title="Put money into the box" onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => put.mutate(values)}>
        <MoneyField label="Amount" name="amount" error={put.error} />
        <Field label="Where it comes from" name="note" autoComplete="off" error={put.error} hint="For example: taken out at the bank." />
        <Problem error={put.error} />
        <Actions onClose={onClose} busy={put.isPending} label="Put it in" />
      </Form>
    </Dialog>
  );
}

function CountBox({ amount, onClose }: { amount: number; onClose: () => void }) {
  const [key] = useState(newKey);
  const [counted, setCounted] = useState("");
  const count = useAct((values: Record<string, string>) => post("petty-cash/count", { key, counted: paise(counted), note: values.note }), onClose);
  const off = (paise(counted) ?? amount) - amount;
  return (
    <Dialog title="Count the box" onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => count.mutate(values)}>
        <MoneyField label="Money you counted" name="counted" value={counted} onChange={(event) => setCounted(event.target.value)} error={count.error} hint={`There should be ${rupees(amount)}.`} />
        {off !== 0 && (
          <p aria-live="polite" className="text-bad">
            {off < 0 ? `${rupees(-off)} is missing.` : `${rupees(off)} is too much.`} It becomes a line of its own.
          </p>
        )}
        <Field label={off ? "What you know about it" : "Note (optional)"} name="note" autoComplete="off" error={count.error} />
        <Problem error={count.error} />
        <Actions onClose={onClose} busy={count.isPending} label="Save the count" />
      </Form>
    </Dialog>
  );
}
