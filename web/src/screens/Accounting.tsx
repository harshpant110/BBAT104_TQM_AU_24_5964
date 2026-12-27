import { type ReactNode, useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { call, newKey } from "../api";
import { useAct, useLive } from "../live";
import { useMay } from "../nav";
import { iso } from "../period";
import { sayWhy } from "../toast";
import { Button, Card, dayName, exactly, Form, Loading, Mark, Note, PageHead, paise, post, rupees, Skeleton, Tabs } from "../ui";
import { t } from "../words";
import { Balance, Bank, Branches, Budgets, Gst, Profit } from "./Books";
import { ReasonDialog } from "./OrderDialog";

/* Expenses, the petty cash box, and counting the cash of a day. What only the Owner sees is in Books.tsx. */

type Expense = {
  id: number;
  day: string;
  category: string;
  amount: number;
  paid_from: "till" | "box" | "bank";
  payee: string;
  receipt: string;
  note: string;
  status: "waiting" | "approved" | "rejected" | "void";
  by: string;
  answer: string;
  approval_id: number | null;
};

const TABS = [
  { value: "expenses", name: t("Expenses"), needs: "", show: Expenses },
  { value: "box", name: t("Petty Cash"), needs: "record_expenses", show: PettyCash },
  { value: "close", name: t("Cash Close"), needs: "close_day", show: CashClose },
  { value: "profit", name: t("Profit & Loss"), needs: "see_profit", show: Profit },
  { value: "balance", name: t("Balance Sheet"), needs: "see_profit", show: Balance },
  { value: "budgets", name: t("Budgets"), needs: "see_profit", show: Budgets },
  { value: "bank", name: t("Bank"), needs: "see_profit", show: Bank },
  { value: "gst", name: t("Gst"), needs: "see_profit", show: Gst },
  { value: "branches", name: t("Branches"), needs: "see_profit", show: Branches },
];

export function AccountingScreen() {
  const may = useMay();
  const [asked, setAsked] = useSearchParams();
  const parts = TABS.filter((one) => !one.needs || may(one.needs));
  const { value: tab, show: Part } = parts.find((one) => one.value === asked.get("tab")) ?? parts[0]!;
  return (
    <>
      <PageHead title={t("Accounting")} about={t("Expenses, cash close, profit & loss, balance sheet, budgets, bank reconciliation, tax and branches")} />
      <Tabs small label={t("Accounting")} value={tab} onChange={(tab) => setAsked({ tab })} options={parts} />
      <div className="mt-6 flex flex-col gap-4">
        <Part />
      </div>
    </>
  );
}

/** What came of the last thing done, beside it. Good news goes away by itself. */
function useTold() {
  const [told, setTold] = useState<{ text: string; bad: boolean } | null>(null);
  useEffect(() => {
    if (!told || told.bad) return;
    const timer = setTimeout(setTold, 10_000, null);
    return () => clearTimeout(timer);
  }, [told]);
  return [
    (text: string, bad = false) => setTold({ text, bad }),
    told && (
      <Note kind={told.bad ? "error" : "success"} onHide={() => setTold(null)}>
        {told.text}
      </Note>
    ),
  ] as const;
}

const Waits = () => <Mark tone="edge">{t("Awaiting approval")}</Mark>;
/** The list cards of this page: a line between the rows. */
export const LIST = "gap-4 px-2! divide-y divide-border";
const ROW = "flex items-center justify-between gap-3 px-4 py-2.5";
const Nothing = ({ children }: { children: string }) => <p className="p-6 text-center text-muted-foreground">{children}</p>;
const about = (parts: (string | false | null | undefined)[]) =>
  parts
    .filter(Boolean)
    .map((part) => ` · ${part}`)
    .join("");
const receipt = (one: Expense) => one.receipt && t("receipt {number}", { number: one.receipt });

/* ---------------------------------------------------------------- expenses */

function Expenses() {
  const may = useMay();
  const decides = may("approve_requests");
  const [days, picker] = useDays();
  const { data, error } = useLive<{ expenses: Expense[]; waiting: Expense[] }>(`expenses?${days}`, { keep: true });
  const [asked, setAsked] = useState<{ act: "reject" | "void"; one: Expense } | null>(null);
  const approve = useAct((one: Expense) => post(`approvals/${one.approval_id}/decide`, { approve: true }));
  const what = (one: Expense, more: (string | false)[]) => (
    <span className="min-w-0">
      <span className="font-medium">{one.category}</span>
      <span className="text-muted-foreground">{about([dayName(one.day, {}), ...more])}</span>
    </span>
  );
  const words = (one: Expense) => [one.payee, receipt(one), one.note, one.paid_from === "till" && t("till")] as (string | false)[];
  return (
    <>
      {data && data.waiting.length > 0 && (
        <Card className={LIST}>
          <h2 className="px-4 py-2 text-sm font-medium">{t("Waiting for your approval ({count})", { count: data.waiting.length })}</h2>
          {data.waiting.map((one) => (
            <div key={one.id} className={`${ROW} flex-wrap`}>
              {what(one, [one.by, ...words(one)])}
              <span className="flex items-center gap-2">
                <span className="tabular-nums">{rupees(one.amount)}</span>
                <Button size="small" kind="main" disabled={approve.isPending} onClick={() => approve.mutate(one, { onError: sayWhy })}>
                  {t("Approve")}
                </Button>
                <Button size="small" onClick={() => setAsked({ act: "reject", one })}>
                  {t("Reject")}
                </Button>
              </span>
            </div>
          ))}
        </Card>
      )}
      <NewExpense decides={decides} />
      {decides && picker}
      <Card className={LIST}>
        {!data ? (
          error ? (
            <Loading error={error} />
          ) : (
            <Skeleton className="m-4 h-12" />
          )
        ) : !data.expenses.length ? (
          <Nothing>{decides ? t("No expenses in this range.") : t("You have not submitted any expenses.")}</Nothing>
        ) : (
          <>
            {data.expenses.map((one) => (
              <div key={one.id} className={ROW}>
                {what(one, [...words(one), one.status === "rejected" && one.answer])}
                <span className="flex shrink-0 items-center gap-3">
                  {one.status === "waiting" ? <Waits /> : one.status !== "approved" && <Mark>{one.status === "void" ? t("Voided") : t("Rejected")}</Mark>}
                  <span className="tabular-nums">{rupees(one.amount)}</span>
                  {decides && one.status !== "void" && (
                    <Button size="small" onClick={() => setAsked({ act: "void", one })}>
                      {t("Void")}
                    </Button>
                  )}
                </span>
              </div>
            ))}
            <div className="flex justify-between px-4 py-2.5 font-semibold">
              <span>{t("Total (approved)")}</span>
              <span>{rupees(data.expenses.reduce((sum, one) => sum + (one.status === "approved" ? one.amount : 0), 0))}</span>
            </div>
          </>
        )}
      </Card>
      {asked?.act === "reject" && (
        <ReasonDialog
          title={t("Reject this expense?")}
          about={t("The person who submitted it sees your reason. It does not count anywhere.")}
          usual={[t("No receipt"), t("Not a business cost"), t("Amount looks wrong"), t("Duplicate")]}
          label={t("Reject expense")}
          onSend={({ reason }) => post(`approvals/${asked.one.approval_id}/decide`, { approve: false, note: reason })}
          onClose={() => setAsked(null)}
        />
      )}
      {asked?.act === "void" && (
        <ReasonDialog
          title={t("Void this expense?")}
          about={t("It stops counting in every total. The record stays with your name and reason.")}
          usual={[t("Entered twice"), t("Wrong amount"), t("Not a business cost")]}
          label={t("Void expense")}
          onSend={({ reason }) => post(`expenses/${asked.one.id}/void`, { reason })}
          onClose={() => setAsked(null)}
        />
      )}
    </>
  );
}

const today = () => iso(new Date());

function NewExpense({ decides }: { decides: boolean }) {
  const start = { day: today(), category: "", amount: "", note: "", till: false };
  const [values, setValues] = useState(start);
  const [key, setKey] = useState(newKey);
  const [tell, told] = useTold();
  const add = useAct((amount: number) =>
    post<Expense>("expenses", { key, amount, day: values.day, category: values.category, note: values.note, paid_from: values.till ? "till" : "bank" }),
  );
  const text = (name: "category" | "amount" | "note", label: string, holder: string, maxLength: number) => (
    <input
      aria-label={label}
      placeholder={holder}
      className="control"
      autoComplete="off"
      maxLength={maxLength}
      inputMode={name === "amount" ? "decimal" : undefined}
      value={values[name]}
      onChange={(event) => setValues({ ...values, [name]: event.target.value })}
    />
  );
  const send = () => {
    const amount = paise(values.amount);
    if (!values.category.trim() || !amount) return tell(t("Enter a category and an amount"), true);
    add.mutate(amount, {
      onSuccess: ({ status }) => {
        tell(
          status === "waiting"
            ? t("Expense of {amount} sent for approval.", { amount: rupees(amount) })
            : t("Expense of {amount} added.", { amount: rupees(amount) }),
        );
        setValues({ ...start, day: values.day, till: values.till });
        setKey(newKey());
      },
      onError: (error) => tell(error.message, true),
    });
  };
  return (
    <Form onSubmit={send} className="grid gap-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10 sm:grid-cols-2 lg:grid-cols-5">
      <input
        type="date"
        aria-label={t("Expense date")}
        className="control"
        required
        value={values.day}
        onChange={(event) => setValues({ ...values, day: event.target.value })}
      />
      {text("category", t("Expense category"), t("Category (Rent, Supplies…)"), 60)}
      {text("amount", t("Expense amount"), t("Amount"), 14)}
      {text("note", t("Expense note"), t("Note"), 300)}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={values.till} onChange={(event) => setValues({ ...values, till: event.target.checked })} />
        {t("Paid from till")}
      </label>
      <div className="col-span-full">
        <Button type="submit" kind="main" disabled={add.isPending}>
          {decides ? t("Add expense") : t("Submit for approval")}
        </Button>
      </div>
      <div className="col-span-full">{told}</div>
    </Form>
  );
}

/** From the first of this month until today, unless others are chosen. Gives the days for the server, and the two fields. */
export function useDays() {
  const now = new Date();
  const [days, setDays] = useState({ since: iso(new Date(now.getFullYear(), now.getMonth(), 1)), until: iso(now) });
  const field = (name: keyof typeof days, label: string) => (
    <input
      type="date"
      aria-label={label}
      className="control w-40"
      value={days[name]}
      onChange={(event) => event.target.value && setDays({ ...days, [name]: event.target.value })}
    />
  );
  return [
    new URLSearchParams(days).toString(),
    <div key="days" className="flex gap-2">
      {field("since", t("From"))}
      {field("until", t("Until"))}
    </div>,
  ] as const;
}

/* ---------------------------------------------------------------- the petty cash box */

type Entry = {
  id: number;
  kind: "put_in" | "expense" | "back" | "count";
  amount: number;
  counted: number | null;
  at: string;
  by: string;
  note: string;
  expense: Expense | null;
};
type Box = { amount: number; entries: Entry[] };

function PettyCash() {
  const { data, error } = useLive<Box>("petty-cash");
  const [tell, told] = useTold();
  const [counted, setCounted] = useState("");
  const [keys, setKeys] = useState([newKey(), newKey(), newKey()]);
  const held = data?.amount ?? 0;
  const real = paise(counted);
  const off = real === null ? null : real - held;
  const act = useAct(({ path, body }: { path: string; body: object }) => post<Box>(path, body));
  /** One of the three forms. Its key stays until the server has it, so a second tap writes nothing twice. */
  const send = (which: number, path: string, body: object, text: (now: Box) => string) => {
    const form = document.activeElement?.closest("form");
    act.mutate(
      { path, body: { key: keys[which], ...body } },
      {
        onSuccess: (now) => {
          tell(text(now));
          setKeys(keys.map((one, at) => (at === which ? newKey() : one)));
          form?.reset();
          if (which === 2) setCounted("");
        },
        onError: (why) => tell(why.message, true),
      },
    );
  };
  return (
    <>
      <Card className="items-end">
        <div>
          <p className="text-xs tracking-wide text-muted-foreground uppercase">{t("In the petty cash box")}</p>
          {data ? <p className="text-3xl font-semibold tabular-nums">{rupees(held)}</p> : <Skeleton className="mt-1 h-9 w-40" />}
        </div>
        {told}
      </Card>
      <div className="grid gap-4 lg:grid-cols-3">
        <BoxForm
          title={t("Top up")}
          onSend={({ amount: typed, note }) => {
            const amount = paise(typed);
            if (!amount) return tell(t("Enter an amount with at most two decimals"), true);
            send(0, "petty-cash/put-in", { amount, note }, () => t("Added {amount} to the box.", { amount: rupees(amount) }));
          }}
        >
          <Typed name="amount" label={t("Top-up amount")} holder={t("Amount")} money />
          <Typed name="note" label={t("Top-up note")} holder={t("Note (who gave it)")} />
          <Button type="submit" kind="main" disabled={act.isPending}>
            {t("Add to box")}
          </Button>
        </BoxForm>
        <BoxForm
          title={t("Pay out (voucher)")}
          onSend={({ amount: typed, category = "", payee, receipt }) => {
            const amount = paise(typed);
            if (!amount || !category.trim()) return tell(t("Enter an amount and a category"), true);
            send(1, "expenses", { amount, category, payee, receipt, day: today(), paid_from: "box" }, () =>
              t("Paid out {amount}.", { amount: rupees(amount) }),
            );
          }}
        >
          <Typed name="amount" label={t("Voucher amount")} holder={t("Amount")} money />
          <Typed name="category" label={t("Voucher category")} holder={t("Category (Milk, Cleaning…)")} maxLength={60} />
          <Typed name="payee" label={t("Paid to")} holder={t("Paid to")} maxLength={120} />
          <Typed name="receipt" label={t("Receipt number")} holder={t("Receipt no.")} maxLength={60} />
          <Button type="submit" kind="main" disabled={act.isPending}>
            {t("Pay out")}
          </Button>
        </BoxForm>
        <BoxForm
          title={t("Count the box")}
          onSend={({ note }) => {
            if (real === null) return tell(t("Enter the cash you counted"), true);
            // What the server found, because somebody may have paid out in the meantime.
            send(2, "petty-cash/count", { counted: real, note }, ({ entries: [count] }) =>
              count?.amount ? t("Recorded a difference of {amount}.", { amount: rupees(count.amount) }) : t("The box matches the book."),
            );
          }}
        >
          <input
            name="counted"
            aria-label={t("Counted cash")}
            placeholder={t("Cash counted")}
            className="control"
            inputMode="decimal"
            autoComplete="off"
            value={counted}
            onChange={(event) => setCounted(event.target.value)}
          />
          <Typed name="note" label={t("Count note")} holder={t("Note")} />
          {off !== null && (
            <p aria-live="polite" className={`text-xs ${off ? "font-medium text-warning" : "text-muted-foreground"}`}>
              {off ? difference(off) : t("Matches the book")}
            </p>
          )}
          <Button type="submit" disabled={act.isPending}>
            {t("Record count")}
          </Button>
        </BoxForm>
      </div>
      <Card className={LIST}>
        {!data ? (
          error ? (
            <Loading error={error} />
          ) : (
            <Skeleton className="m-4 h-12" />
          )
        ) : !data.entries.length ? (
          <Nothing>{t("Nothing in the box yet. Add the opening float with a top-up.")}</Nothing>
        ) : (
          data.entries.map((one) => (
            <div key={one.id} className={ROW}>
              <span className="min-w-0">
                <span className="font-medium">
                  {one.kind === "put_in" ? t("Top-up") : one.kind === "count" ? t("Count") : one.expense ? one.expense.category : t("Adjustment")}
                </span>
                <span className="text-muted-foreground">
                  {about([
                    exactly(one.at),
                    one.by,
                    one.expense?.payee,
                    one.expense && receipt(one.expense),
                    one.counted !== null && t("counted {counted}, book {book}", { counted: rupees(one.counted), book: rupees(one.counted - one.amount) }),
                    one.note,
                  ])}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2 tabular-nums">
                {one.expense?.status === "waiting" && <Waits />}
                {one.expense?.status === "rejected" && <Mark>{t("Rejected")}</Mark>}
                <span className={one.amount < 0 ? "" : "text-success"}>
                  {one.amount > 0 && "+"}
                  {rupees(one.amount)}
                </span>
              </span>
            </div>
          ))
        )}
      </Card>
    </>
  );
}

const difference = (amount: number) => (amount > 0 ? t("Over by {amount}", { amount: rupees(amount) }) : t("Short by {amount}", { amount: rupees(-amount) }));

function BoxForm({ title, onSend, children }: { title: string; onSend: (values: Record<string, string>) => void; children: ReactNode }) {
  return (
    <Form onSubmit={onSend} className="flex flex-col gap-2 rounded-xl bg-card p-4 ring-1 ring-foreground/10">
      <h2 className="text-sm font-medium">{title}</h2>
      {children}
    </Form>
  );
}

const Typed = ({ name, label, holder, money, maxLength = 300 }: { name: string; label: string; holder: string; money?: boolean; maxLength?: number }) => (
  <input
    name={name}
    aria-label={label}
    placeholder={holder}
    className="control"
    autoComplete="off"
    maxLength={maxLength}
    inputMode={money ? "decimal" : undefined}
  />
);

/* ---------------------------------------------------------------- counting the cash of a day */

type Closing = { cash: { sales: number; expenses: number }; closed: { day: string; expected: number | null; counted: number | null }[] };

function CashClose() {
  const [day, setDay] = useState(today);
  const [float, setFloat] = useState("0");
  const [typed, setTyped] = useState("");
  const [note, setNote] = useState("");
  const [tell, told] = useTold();
  const { data, error } = useLive<Closing>(`cash-close?day=${day}`, { keep: true });
  const opening = paise(float) ?? 0;
  const counted = paise(typed);
  const expected = data ? opening + data.cash.sales - data.cash.expenses : 0;
  const close = useAct(() => call("POST", `cash-close/${day}`, { opening_cash: opening, counted, note }));
  if (!data) return error ? <Loading error={error} /> : <Skeleton className="h-64 rounded-xl!" />;
  return (
    <>
      <Card className="gap-3">
        <div className="flex flex-wrap gap-3">
          <input
            type="date"
            aria-label={t("Day")}
            className="control w-40"
            value={day}
            onChange={(event) => event.target.value && setDay(event.target.value)}
          />
          <input
            aria-label={t("Opening float")}
            placeholder={t("Opening float")}
            className="control w-40"
            inputMode="decimal"
            autoComplete="off"
            value={float}
            onChange={(event) => setFloat(event.target.value)}
          />
        </div>
        <div>
          <Row name={t("Opening float")} value={rupees(opening)} />
          <Row name={t("Cash sales (net of cash refunds)")} value={rupees(data.cash.sales)} />
          <Row name={t("Cash expenses")} value={less(data.cash.expenses)} />
          <Row strong name={t("Expected in till")} value={rupees(expected)} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input
            aria-label={t("Counted cash")}
            placeholder={t("Counted cash")}
            className="control w-40"
            inputMode="decimal"
            autoComplete="off"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
          {counted !== null && (
            <span className={counted === expected ? "text-success" : "text-destructive"}>
              {counted === expected ? t("Balanced") : difference(counted - expected)}
            </span>
          )}
        </div>
        <input
          aria-label={t("Note (optional)")}
          placeholder={t("Note (optional)")}
          className="control"
          autoComplete="off"
          maxLength={300}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <Button
          kind="main"
          className="self-start"
          disabled={counted === null || close.isPending}
          onClick={() =>
            close.mutate(undefined, {
              onSuccess: () => {
                tell(t("Day {date} closed.", { date: dayName(day, {}) }));
                setTyped("");
                setNote("");
              },
              onError: (why) => tell(why.message, true),
            })
          }
        >
          {t("Close day")}
        </Button>
        {told}
      </Card>
      <Card className={LIST}>
        {data.closed.length ? (
          data.closed.map((one) => (
            <div key={one.day} className={ROW}>
              <span>{dayName(one.day, {})}</span>
              {one.counted !== null && one.expected !== null && (
                <span className="text-muted-foreground">
                  {t("expected {expected} · counted {counted} · variance {variance}", {
                    expected: rupees(one.expected),
                    counted: rupees(one.counted),
                    variance: rupees(one.counted - one.expected),
                  })}
                </span>
              )}
            </div>
          ))
        ) : (
          <Nothing>{t("No closed days yet.")}</Nothing>
        )}
      </Card>
    </>
  );
}

/** A name and an amount, or what the lines above come to. */
export const Row = ({ name, value, strong }: { name: string; value: string; strong?: boolean }) => (
  <div className={`flex justify-between py-1.5 text-sm ${strong ? "border-t border-border font-semibold" : ""}`}>
    <span className={strong ? "" : "text-muted-foreground"}>{name}</span>
    <span className="tabular-nums">{value}</span>
  </div>
);
export const less = (amount: number) => `− ${rupees(amount)}`;
