import { Upload } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { iso } from "../period";
import { say, sayWhy } from "../toast";
import { Button, Card, dayName, Loading, paise, post, rupees, Skeleton } from "../ui";
import { t } from "../words";
import { less, Row, useDays } from "./Accounting";

/* The parts of Accounting that only the Owner sees. */

type Asked = { data?: unknown; error: Error | null };
/** A card that shows its place until the figures are there. */
function Sheet({ asked, tall, className = "", children }: { asked: Asked; tall: string; className?: string; children: ReactNode }) {
  return (
    <Card className={`overflow-x-auto ${className}`}>
      {asked.data ? children : asked.error ? <Loading error={asked.error} /> : <Skeleton className={tall} />}
    </Card>
  );
}

/** The small tables of this page. Columns in `right` end at the right. */
function Table({
  head,
  right = [],
  rows,
  foot,
}: {
  head: ReactNode[];
  right?: number[];
  rows: { key: string | number; cells: ReactNode[] }[];
  foot?: ReactNode;
}) {
  const side = (index: number) => (right.includes(index) ? "text-right tabular-nums" : "");
  return (
    <table className="w-full text-sm">
      <thead className="text-left text-xs text-muted-foreground">
        <tr>
          {head.map((name, index) => (
            <th key={index} scope="col" className={`py-1 font-bold ${side(index)}`}>
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(({ key, cells }) => (
          <tr key={key} className="border-t border-border align-top">
            {cells.map((cell, index) => (
              <td key={index} className={`py-1.5 ${side(index)}`}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      {foot}
    </table>
  );
}

/* ---------------------------------------------------------------- profit, balance, tax, branches */

export type PaidProfit = {
  orders: number;
  collected: number;
  tax: number;
  refunds: number;
  net_sales: number;
  expenses: { id: number; name: string; amount: number }[];
  wages: number;
  profit: number;
};

export function Profit() {
  const [days, picker] = useDays();
  const asked = useLive<PaidProfit>(`profit?${days}`, { keep: true });
  const found = asked.data;
  return (
    <>
      {picker}
      <Sheet asked={asked} tall="h-32">
        {found && (
          <div>
            <Row name={t("Collected from {count} paid orders (excl. tips)", { count: found.orders })} value={rupees(found.collected)} />
            <Row name={t("Tax collected")} value={less(found.tax)} />
            <Row name={t("Refunds")} value={less(found.refunds)} />
            <Row strong name={t("Net sales")} value={rupees(found.net_sales)} />
            {found.expenses.map((one) => (
              <Row key={one.id} name={one.name} value={less(one.amount)} />
            ))}
            <Row name={t("Payroll (finalized runs)")} value={less(found.wages)} />
            <Row strong name={t("Net profit")} value={rupees(found.profit)} />
          </div>
        )}
      </Sheet>
    </>
  );
}

export function Balance() {
  const [day, setDay] = useState(() => iso(new Date()));
  const { data, error } = useLive<{ has: { money: number; stock: number }; owes: { suppliers: number; gifts: number; deposits: number } }>(
    `balance?day=${day}`,
    { keep: true },
  );
  const total = (parts: object) => Object.values(parts).reduce((sum: number, one: number) => sum + one, 0);
  return (
    <>
      <input
        type="date"
        aria-label={t("Balance sheet as of")}
        className="control w-44"
        value={day}
        onChange={(event) => event.target.value && setDay(event.target.value)}
      />
      {!data ? (
        error ? (
          <Loading error={error} />
        ) : (
          <Skeleton className="h-48" />
        )
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="gap-4">
            <h2 className="mb-2 text-sm font-medium">{t("Assets")}</h2>
            <Row name={t("Cash and bank (net of all payments out)")} value={rupees(data.has.money)} />
            <Row name={t("Inventory at cost")} value={rupees(data.has.stock)} />
            <Row strong name={t("Total assets")} value={rupees(total(data.has))} />
          </Card>
          <Card className="gap-4">
            <h2 className="mb-2 text-sm font-medium">{t("Liabilities & equity")}</h2>
            <Row name={t("Supplier invoices unpaid")} value={rupees(data.owes.suppliers)} />
            <Row name={t("Gift card balances owed")} value={rupees(data.owes.gifts)} />
            {data.owes.deposits > 0 && <Row name={t("Booking deposits held")} value={rupees(data.owes.deposits)} />}
            <Row strong name={t("Total liabilities")} value={rupees(total(data.owes))} />
            <Row strong name={t("Owner's equity")} value={rupees(total(data.has) - total(data.owes))} />
          </Card>
          <p className="text-xs text-muted-foreground md:col-span-2">{t("Management snapshot built from POS records, not a statutory balance sheet.")}</p>
        </div>
      )}
    </>
  );
}

export function Gst() {
  const [days, picker] = useDays();
  const asked = useLive<{ rate: string; taxable: number; tax: number }[]>(`gst?${days}`, { keep: true });
  const rates = asked.data ?? [];
  const taxable = rates.reduce((sum, one) => sum + one.taxable, 0);
  const tax = rates.reduce((sum, one) => sum + one.tax, 0);
  return (
    <>
      {picker}
      <Sheet asked={asked} tall="h-24" className="gap-4">
        <Table
          head={[t("Rate"), t("Taxable value"), t("Tax"), t("Total")]}
          right={[3]}
          rows={rates.map((one) => ({ key: one.rate, cells: [`${one.rate}%`, rupees(one.taxable), rupees(one.tax), rupees(one.taxable + one.tax)] }))}
          foot={
            <tfoot>
              <tr className="border-t border-border font-semibold">
                <td className="py-1.5">{t("Total")}</td>
                <td>{rupees(taxable)}</td>
                <td>{rupees(tax)}</td>
                <td className="text-right tabular-nums">{rupees(taxable + tax)}</td>
              </tr>
            </tfoot>
          }
        />
        <p className="mt-3 text-xs text-muted-foreground">
          {t(
            "Based on paid orders in the range, with each bill’s discounts applied pro-rata. Use it as a working summary; have your accountant confirm filings.",
          )}
        </p>
      </Sheet>
    </>
  );
}

export function Branches() {
  const [days, picker] = useDays();
  const asked = useLive<{ name: string; orders: number; sales: number; open: number; low: number; stock: number }>(`branches?${days}`, { keep: true });
  const here = asked.data;
  return (
    <>
      {picker}
      <Sheet asked={asked} tall="h-12">
        {here && (
          <Table
            head={[t("Branch"), t("Orders"), t("Sales"), t("Open"), t("Low stock"), t("Inventory value")]}
            right={[5]}
            rows={[{ key: 1, cells: [here.name, here.orders, rupees(here.sales), here.open, here.low, rupees(here.stock)] }]}
          />
        )}
      </Sheet>
    </>
  );
}

/* ---------------------------------------------------------------- budgets */

type Budgeted = { rows: { id: number; name: string; budget: number; used: number }[]; others: { name: string; used: number }[] };

export function Budgets() {
  const [month, setMonth] = useState(() => iso(new Date()).slice(0, 7));
  const [category, setCategory] = useState("");
  const [typed, setTyped] = useState("");
  const asked = useLive<Budgeted>(`budgets?month=${month}-01`, { keep: true });
  const amount = paise(typed);
  const save = useAct(
    () => call("PUT", "budgets", { month: `${month}-01`, category, amount }),
    () => {
      setCategory("");
      setTyped("");
      say(t("Budget saved"));
    },
  );
  const remove = useAct((id: number) => call("DELETE", `budgets/${id}`));
  const rows = asked.data?.rows ?? [];
  const others = asked.data?.others ?? [];
  const budget = rows.reduce((sum, one) => sum + one.budget, 0);
  const used = rows.reduce((sum, one) => sum + one.used, 0);
  const left = (value: number) => <span className={`tabular-nums ${value < 0 ? "text-destructive" : ""}`}>{rupees(value)}</span>;
  const field = (name: string, input: ReactNode) => (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {name}
      {input}
    </label>
  );
  return (
    <>
      <Card className="items-end gap-3">
        {field(
          t("Month"),
          <input
            type="month"
            className="control w-44 text-foreground"
            value={month}
            onChange={(event) => event.target.value && setMonth(event.target.value)}
          />,
        )}
        {field(
          t("Expense category"),
          <input
            className="control w-48 text-foreground"
            placeholder={t("e.g. Rent, Utilities")}
            autoComplete="off"
            maxLength={60}
            value={category}
            onChange={(event) => setCategory(event.target.value)}
          />,
        )}
        {field(
          t("Budget"),
          <input
            className="control w-36 text-foreground"
            inputMode="decimal"
            autoComplete="off"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />,
        )}
        <Button kind="main" disabled={!category.trim() || amount === null || save.isPending} onClick={() => save.mutate(undefined, { onError: sayWhy })}>
          {t("Set budget")}
        </Button>
      </Card>
      <Sheet asked={asked} tall="h-24">
        {!rows.length ? (
          <p className="py-8 text-center text-muted-foreground">{t("No budgets for {month}. Set one above to track spending against it.", { month })}</p>
        ) : (
          <Table
            head={[
              t("Category"),
              t("Budget"),
              t("Spent"),
              t("Left"),
              <span key="used" className="block w-40">
                {t("Used")}
              </span>,
              "",
            ]}
            right={[5]}
            rows={rows.map((one) => {
              const share = one.budget ? Math.round((one.used / one.budget) * 100) : 0;
              return {
                key: one.id,
                cells: [
                  one.name,
                  rupees(one.budget),
                  rupees(one.used),
                  left(one.budget - one.used),
                  <div key="bar" className="w-40">
                    <div
                      role="progressbar"
                      aria-label={t("{category} budget used", { category: one.name })}
                      aria-valuenow={share}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      className="h-2 overflow-hidden rounded-full bg-secondary"
                    >
                      <div
                        className={`h-full rounded-full ${share > 100 ? "bg-destructive" : share >= 80 ? "bg-[#f59e0b]" : "bg-[#10b981]"}`}
                        style={{ width: `${Math.min(share, 100)}%` }}
                      />
                    </div>
                    <span className="text-[11px] text-muted-foreground">{share}%</span>
                  </div>,
                  <button
                    key="remove"
                    type="button"
                    className="text-xs text-muted-foreground hover:text-destructive"
                    onClick={() => remove.mutate(one.id, { onError: sayWhy })}
                  >
                    {t("Remove")}
                  </button>,
                ],
              };
            })}
            foot={
              <tfoot>
                <tr className="border-t-2 border-border font-semibold tabular-nums">
                  <td className="py-1.5">{t("Total")}</td>
                  <td>{rupees(budget)}</td>
                  <td>{rupees(used)}</td>
                  <td>{left(budget - used)}</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            }
          />
        )}
        {rows.length > 0 && others.length > 0 && (
          <p className="mt-3 text-xs text-muted-foreground">
            {t("Spending with no budget: {list}", { list: others.map((one) => `${one.name} (${rupees(one.used)})`).join(", ") })}
          </p>
        )}
      </Sheet>
    </>
  );
}

/* ---------------------------------------------------------------- the bank statement */

type Cost = { kind: "expense" | "payment"; id: number; day: string; amount: number; name: string; note: string };
type BankLine = { id: number; day: string; text: string; amount: number; status: "matched" | "unmatched" | "ignored"; match: Cost | null };
type Statement = { lines: BankLine[]; matched: number; unmatched: number; money_in: number; money_out: number };
const STATE = {
  matched: [t("Matched"), "bg-[#10b981]/15 text-[#059669]"],
  unmatched: [t("Unmatched"), "bg-[#f59e0b]/15 text-[#d97706]"],
  ignored: [t("Ignored"), "bg-secondary text-muted-foreground"],
} as const;
const MOST = 1_500_000; // bytes

export function Bank() {
  const asked = useLive<Statement>("bank");
  const file = useRef<HTMLInputElement>(null);
  const [picking, setPicking] = useState<number | null>(null);
  const load = useAct(
    (statement: File) => call<{ new: number; known: number; matched: number; problem_count: number }>("POST", "bank/file", statement),
    (found) =>
      say(
        [
          t("Imported {count} line(s), matched {matched}", { count: found.new, matched: found.matched }),
          found.known && t("{count} already imported", { count: found.known }),
          found.problem_count && t("{count} unreadable", { count: found.problem_count }),
        ]
          .filter(Boolean)
          .join(", "),
      ),
  );
  const match = useAct(
    () => post<{ matched: number }>("bank/match"),
    ({ matched }) => say(t("{matched} new match(es)", { matched })),
  );
  const aside = useAct(({ id, aside }: { id: number; aside: boolean }) => post(`bank/${id}/set-aside`, { aside }));
  const choose = (statement: File | undefined) => {
    file.current!.value = "";
    if (!statement) return;
    if (statement.size > MOST) return say(t("Statement is too large (max 1.5 MB)"), true);
    load.mutate(statement, { onError: sayWhy });
  };
  const found = asked.data;
  const small = (text: string, look: string, run: () => void) => (
    <button type="button" className={`${look} hover:underline`} onClick={run}>
      {text}
    </button>
  );
  return (
    <>
      <Card className="items-center gap-3">
        <input
          ref={file}
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          aria-label={t("Import bank statement (CSV)")}
          tabIndex={-1}
          onChange={(event) => choose([...(event.target.files ?? [])][0])}
        />
        <Button kind="main" disabled={load.isPending} onClick={() => file.current?.click()}>
          <Upload aria-hidden className="mr-2 size-4" /> {t("Import bank statement (CSV)")}
        </Button>
        <Button disabled={match.isPending} onClick={() => match.mutate(undefined, { onError: sayWhy })}>
          {t("Auto-match")}
        </Button>
        <p className="text-xs text-muted-foreground">
          {t("Needs date, description and amount (or debit/credit) columns. Money-out lines match expenses with the same amount within 5 days.")}
        </p>
      </Card>
      {found && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {(
            [
              [t("Matched"), found.matched],
              [t("Unmatched"), found.unmatched],
              [t("Money in"), rupees(found.money_in)],
              [t("Money out"), rupees(found.money_out)],
            ] as const
          ).map(([name, value]) => (
            <Card key={name} className="gap-4 px-3!">
              <p className="text-xs text-muted-foreground">{name}</p>
              <p className="text-lg font-semibold tabular-nums">{value}</p>
            </Card>
          ))}
        </div>
      )}
      <Sheet asked={asked} tall="h-24">
        {!found?.lines.length ? (
          <p className="py-8 text-center text-muted-foreground">{t("No bank lines yet. Import a statement CSV to start reconciling.")}</p>
        ) : (
          <Table
            head={[t("Date"), t("Description"), t("Amount"), t("Status"), ""]}
            right={[2, 4]}
            rows={found.lines.map((line) => ({
              key: line.id,
              cells: [
                <span key="day" className="whitespace-nowrap">
                  {dayName(line.day, {})}
                </span>,
                <span key="text">
                  {line.text}
                  {line.match && (
                    <span className="block text-xs text-muted-foreground">↳ {[line.match.name, line.match.note].filter(Boolean).join(" · ")}</span>
                  )}
                </span>,
                <span key="amount" className={line.amount < 0 ? "" : "text-[#059669]"}>
                  {rupees(line.amount)}
                </span>,
                <span key="state" className={`rounded-full px-2 py-0.5 text-[11px] ${STATE[line.status][1]}`}>
                  {STATE[line.status][0]}
                </span>,
                <div key="acts" className="text-xs">
                  <span className="space-x-3">
                    {line.status === "unmatched" &&
                      line.amount < 0 &&
                      small(t("Match"), "text-primary", () => setPicking(picking === line.id ? null : line.id))}
                    {line.status === "unmatched"
                      ? small(t("Ignore"), "text-muted-foreground", () => aside.mutate({ id: line.id, aside: true }, { onError: sayWhy }))
                      : small(t("Undo"), "text-muted-foreground", () => aside.mutate({ id: line.id, aside: false }, { onError: sayWhy }))}
                  </span>
                  {picking === line.id && <Costs line={line.id} onDone={() => setPicking(null)} />}
                </div>,
              ],
            }))}
          />
        )}
      </Sheet>
    </>
  );
}

function Costs({ line, onDone }: { line: number; onDone: () => void }) {
  const { data, error } = useLive<Cost[]>(`bank/${line}/costs`);
  const match = useAct(({ kind, id }: Cost) => post(`bank/${line}/match`, { kind, id }), onDone);
  return (
    <div className="mt-2 flex flex-col gap-1 rounded-lg border border-border bg-card p-2 text-left">
      {!data ? (
        <span className="text-muted-foreground">{error ? error.message : t("Looking…")}</span>
      ) : (
        !data.length && <span className="text-muted-foreground">{t("No unmatched expenses nearby")}</span>
      )}
      {data?.map((one) => (
        <button
          key={`${one.kind}${one.id}`}
          type="button"
          disabled={match.isPending}
          className="rounded px-2 py-1 text-left hover:bg-secondary"
          onClick={() => match.mutate(one, { onError: sayWhy })}
        >
          {dayName(one.day, {})} · {one.name} · {rupees(one.amount)}
        </button>
      ))}
    </div>
  );
}
