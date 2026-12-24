import { type ReactNode, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { call, type CancelledBill, type Discounts, type Figures, type OrdersReport, type RefundRow, type Sales } from "../api";
import { useAct, useLive } from "../live";
import { type Period, PeriodPicker, thisWeek } from "../period";
import { Browse, PrintButton } from "../browse";
import { linkLook } from "../sheet";
import { Actions, Button, Choice, dayName, Dialog, Field, Form, Loading, Mark, METHODS, PageHead, post, Problem, Rows, rupees, Section, Segments, Sum, USUAL, when } from "../ui";
import { locale, said, t } from "../words";

type Kind = "text" | "number" | "amount" | "money" | "percent" | "minutes" | "day" | "moment" | "bill" | "any";
type Value = string | number | null | { id: number; number: string } | { kind: Kind; value: Value };
type Table = { title: string; head: { name: string; kind: Kind }[]; rows: Value[][]; count: number; foot: Value[] | null; chart: [number, number] | null };
type Report = { code: string; name: string; since: string; until: string; figures: { name: string; kind: Kind; value: Value }[]; tables: Table[]; note: string };
type Listed = { code: string; group: string; name: string; help: string };

const RIGHT: Kind[] = ["number", "amount", "money", "percent", "minutes", "any"];

function shown(kind: Kind, value: Value): ReactNode {
  if (value === null) return "";
  if (typeof value === "object") return "kind" in value ? shown(value.kind, value.value) : billLink(value.id, value.number);
  if (typeof value === "string" && kind !== "percent" && kind !== "amount" && kind !== "day" && kind !== "moment") return said(value);
  if (value === "Total") return said(value); // the last line, under a column of days
  if (kind === "money") return rupees(Number(value));
  if (kind === "percent") return `${Number(value)}%`;
  if (kind === "minutes") return t("{value} min", { value });
  if (kind === "day") return <Day day={String(value)} />;
  if (kind === "moment") return <span className="whitespace-nowrap">{when(String(value))}</span>;
  return Number(value).toLocaleString(locale, { maximumFractionDigits: 3 });
}

/** A day leads to its bills. */
const Day = ({ day, until = day, children }: { day: string; until?: string; children?: ReactNode }) => (
  <Link to={`/bills?since=${day}&until=${until}`} className="whitespace-nowrap underline decoration-line underline-offset-4">
    {children ?? dayName(day)}
  </Link>
);

/** What a cell is sorted and searched by. */
const bare = (value: Value): string | number | null => (value === null || typeof value !== "object" ? value : "kind" in value ? bare(value.value) : value.number);
/** Amounts of stock and percentages travel as text, so that no digit is lost. */
const plain = (kind: Kind, value: Value) => (RIGHT.includes(kind) && bare(value) !== null && !Number.isNaN(Number(bare(value))) ? Number(bare(value)) : typeof bare(value) === "string" ? said(String(bare(value))) : bare(value));

/** Every report on one page: the overview, and those the server lists for this person. */
export function ReportsScreen() {
  const [period, setPeriod] = useState(thisWeek);
  const [query, setQuery] = useSearchParams();
  const list = useLive<{ reports: Listed[]; can_take: boolean }>("reports");
  const code = query.get("show") ?? "";
  const days = `since=${period.since}&until=${period.until}`;
  if (!list.data) return <Loading error={list.error} />;
  const { reports } = list.data;
  const report = reports.find((one) => one.code === code);
  const groups = [...new Set(reports.map((one) => one.group))];
  const open = (next: string) => setQuery(next ? { show: next } : {}, { replace: true });
  return (
    <>
      <PageHead title={t("Reports")}>
        {list.data.can_take && (
          <Link to="/reports/emails" className={`${linkLook} print:hidden`}>
            {t("Reports by email")}
          </Link>
        )}
      </PageHead>
      <div className="grid gap-x-10 print:block lg:grid-cols-[13rem_minmax(0,1fr)]">
        <div className="mb-5 lg:hidden">
          <Choice label={t("Report")} name="report" value={report ? code : ""} onChange={(event) => open(event.target.value)}>
            <option value="">{t("Overview")}</option>
            {groups.map((group) => (
              <optgroup key={group} label={said(group)}>
                {reports.filter((one) => one.group === group).map((one) => (
                  <option key={one.code} value={one.code}>
                    {said(one.name)}
                  </option>
                ))}
              </optgroup>
            ))}
          </Choice>
        </div>
        <nav aria-label={t("Reports")} className="hidden content-start gap-1 lg:grid print:hidden">
          <ReportLink on={!report} onClick={() => open("")}>
            {t("Overview")}
          </ReportLink>
          {groups.map((group) => (
            <div key={group}>
              <p className="mt-3 mb-1 px-3 text-base text-quiet">{said(group)}</p>
              {reports.filter((one) => one.group === group).map((one) => (
                <ReportLink key={one.code} on={one.code === code} onClick={() => open(one.code)}>
                  {said(one.name)}
                </ReportLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="min-w-0">
          <p className="mb-4 hidden print:block">
            {dayName(period.since)} {t("until")} {dayName(period.until)}
          </p>
          <PeriodPicker value={period} onChange={setPeriod} />
          {report ? <ReportPart key={code} report={report} days={days} canTake={list.data.can_take} /> : <Overview period={period} days={days} onStep={(step) => setPeriod({ ...period, step })} />}
        </div>
      </div>
    </>
  );
}

const ReportLink = ({ on, ...props }: { on: boolean; onClick: () => void; children: ReactNode }) => (
  <button type="button" aria-current={on ? "page" : undefined} className={`block min-h-9 w-full rounded-md px-3 text-left hover:bg-raised ${on ? "bg-raised font-medium text-accent" : ""}`} {...props} />
);

function Overview({ period, days, onStep }: { period: Period; days: string; onStep: (step: Period["step"]) => void }) {
  const { data, error } = useLive<Sales>(`reports/sales?${days}&step=${period.step}`, { keep: true });
  return data ? <SalesPart sales={data} step={period.step} onStep={onStep} /> : <Loading error={error} />;
}

function ReportPart({ report, days, canTake }: { report: Listed; days: string; canTake: boolean }) {
  const { data, error } = useLive<Report>(`reports/view/${report.code}?${days}`, { keep: true });
  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2>{said(report.name)}</h2>
          <p className="max-w-xl text-quiet">{said(report.help)}</p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <PrintButton />
          {canTake &&
            ["Excel", "CSV", "PDF"].map((name) => (
              <a key={name} href={`/api/reports/files/${report.code}.${name === "Excel" ? "xlsx" : name.toLowerCase()}?${days}`} className={linkLook}>
                {name}
              </a>
            ))}
        </div>
      </div>
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          {data.figures.length > 0 && (
            <dl className="mb-8 flex flex-wrap gap-x-10 gap-y-4">
              {data.figures.map((figure) => (
                <div key={figure.name}>
                  <dt className="text-quiet">{said(figure.name)}</dt>
                  <dd className="text-2xl font-semibold tabular-nums">{figure.value === null ? "–" : shown(figure.kind, figure.value)}</dd>
                </div>
              ))}
            </dl>
          )}
          {data.tables.map((table) => (
            <Section key={table.title} title={said(table.title)}>
              {table.chart && table.rows.length > 1 && <TableBars table={table} />}
              <Browse
                head={table.head.map((column) => said(column.name))}
                right={table.head.flatMap((column, i) => (RIGHT.includes(column.kind) ? [i] : []))}
                empty={t("Nothing in this period.")}
                rows={table.rows}
                cells={(row) => row.map((value, i) => shown(table.head[i]!.kind, value))}
                plain={(row) => row.map((value, i) => plain(table.head[i]!.kind, value))}
                foot={table.foot?.map((value, i) => shown(table.head[i]!.kind, value))}
              />
              {table.count > table.rows.length && (
                <p className="mt-2 text-quiet">
                  {t("The first {rows} of {count} lines. {choose}", { rows: table.rows.length, count: table.count.toLocaleString(locale), choose: canTake ? t("The Excel file has them all.") : t("Choose fewer days to see the rest.") })}
                </p>
              )}
            </Section>
          ))}
          {data.note && <p className="max-w-2xl text-quiet">{said(data.note)}</p>}
        </>
      )}
    </>
  );
}

function TableBars({ table }: { table: Table }) {
  const [name, value] = table.chart!;
  const kind = table.head[value]!.kind;
  const short = (day: Value) => (table.head[name]!.kind === "day" ? dayName(String(day), { day: "numeric", month: "short" }) : said(String(day)));
  return <Bars label={said(table.head[value]!.name)} money={kind === "money"} rows={table.rows.map((row) => ({ name: short(row[name]!), value: Number(row[value]), more: said(table.head[value]!.name) }))} />;
}

// ---------------------------------------------------------------- by email

type Mail = { id: number; report: string; name: string; every: keyof typeof EVERY; kind: "pdf" | "xlsx" | "csv"; addresses: string[]; by: string; is_on: boolean; sent_at: string | null; problem: string };
const EVERY = { day: t("Every day, about the day before"), week: t("Every Monday, about the week before"), month: t("On the 1st, about the month before") };

export function ReportMailsScreen() {
  const { data, error } = useLive<{ mails: Mail[]; has_server: boolean }>("report-mails");
  const [open, setOpen] = useState<Mail | "new" | null>(null);
  const change = useAct((mail: Mail) => call("PUT", `report-mails/${mail.id}`, mail));
  const send = useAct((mail: Mail) => post<{ since: string; until: string }>(`report-mails/${mail.id}/send`));
  const remove = useAct((mail: Mail) => call("DELETE", `report-mails/${mail.id}`));
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead title={t("Reports by email")}>
        <Button kind="main" onClick={() => setOpen("new")}>
          {t("Set up an email")}
        </Button>
      </PageHead>
      <p className="mb-6 max-w-2xl text-quiet">{t("Each email goes out once, in the morning after its period is over. Whoever gets it needs no account here, so check the addresses.")}</p>
      {!data.has_server && <p className="mb-6 max-w-2xl rounded-md border border-accent p-3">{t("No mail server is set up on this computer yet, so nothing goes out. Whoever looks after the computer can add one.")}</p>}
      <div className="mb-4 max-w-3xl empty:hidden">
        <Problem error={change.error ?? send.error ?? remove.error} />
      </div>
      <ul className="grid max-w-3xl gap-3">
        {data.mails.map((mail) => (
          <li key={mail.id} className="rounded-lg border border-line bg-panel p-4">
            <p>
              <span className="font-semibold">{mail.name}</span> {t("as {excel}", { excel: mail.kind === "xlsx" ? t("Excel") : mail.kind.toUpperCase() })} {!mail.is_on && <Mark>{t("Off")}</Mark>}
            </p>
            <p className="text-quiet">{EVERY[mail.every]}</p>
            <p className="break-words">{mail.addresses.join(", ")}</p>
            <p className="text-base text-quiet">
              {t("Set up by {by}. {not}", { by: mail.by, not: mail.sent_at ? t("Last sent {sent_at}.", { sent_at: when(mail.sent_at) }) : t("Not sent yet.") })}
            </p>
            {mail.problem && <p className="text-bad">{said(mail.problem)}</p>}
            {send.data && send.variables?.id === mail.id && <p className="text-good">{t("Sent, about {since}.", { since: send.data.since === send.data.until ? dayName(send.data.since) : t("{since} to {until}", { since: dayName(send.data.since), until: dayName(send.data.until) }) })}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={() => setOpen(mail)}>{t("Change")}</Button>
              <Button onClick={() => change.mutate({ ...mail, is_on: !mail.is_on })}>{mail.is_on ? t("Switch off") : t("Switch on")}</Button>
              <Button disabled={!data.has_server || send.isPending} onClick={() => send.mutate(mail)}>
                {t("Send now")}
              </Button>
              <Button kind="danger" onClick={() => remove.mutate(mail)}>
                {t("Remove")}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {data.mails.length === 0 && <p className="text-quiet">{t("No emails are set up.")}</p>}
      {open && <MailForm mail={open === "new" ? null : open} onClose={() => setOpen(null)} />}
    </>
  );
}

function MailForm({ mail, onClose }: { mail: Mail | null; onClose: () => void }) {
  const list = useLive<{ reports: Listed[] }>("reports");
  const save = useAct(
    (values: Record<string, string>) =>
      call(mail ? "PUT" : "POST", mail ? `report-mails/${mail.id}` : "report-mails", { ...values, addresses: values.addresses!.split(/[\s,;]+/).filter(Boolean), is_on: mail?.is_on ?? true }),
    onClose,
  );
  return (
    <Dialog title={mail ? t("Change the email") : t("Set up an email")} onClose={onClose}>
      {list.data && (
        <Form className="grid gap-5" onSubmit={(values) => save.mutate(values)}>
          <Choice label={t("Report")} name="report" defaultValue={mail?.report}>
            {list.data.reports.map((one) => (
              <option key={one.code} value={one.code}>
                {said(one.group)}: {said(one.name)}
              </option>
            ))}
          </Choice>
          <Choice label={t("When")} name="every" defaultValue={mail?.every ?? "week"}>
            {Object.entries(EVERY).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </Choice>
          <Choice label={t("As")} name="kind" defaultValue={mail?.kind ?? "pdf"}>
            <option value="pdf">PDF</option>
            <option value="xlsx">{t("Excel")}</option>
            <option value="csv">CSV</option>
          </Choice>
          <Field label={t("To")} name="addresses" defaultValue={mail?.addresses.join(", ")} required error={save.error} hint={t("Up to 10 email addresses, with a comma between them.")} />
          <Problem error={save.error} />
          <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
        </Form>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------- the overview, and parts that other pages use

function SalesPart({ sales, step, onStep }: { sales: Sales; step: Period["step"]; onStep: (step: Period["step"]) => void }) {
  const { figures, steps } = sales;
  const last = (from: string) => {
    const day = new Date(`${from}T12:00:00Z`);
    if (step === "week") day.setUTCDate(day.getUTCDate() + 6);
    if (step === "month") day.setUTCMonth(day.getUTCMonth() + 1, 0);
    const end = day.toISOString().slice(0, 10);
    return end < sales.until ? end : sales.until;
  };
  const name = (from: string) => (step === "month" ? dayName(from, { month: "short", year: "numeric" }) : dayName(from, { day: "numeric", month: "short" }));
  return (
    <>
      <div className="mb-10 grid gap-x-12 gap-y-8 md:grid-cols-2">
        <Revenue figures={figures} />
        <Collected figures={figures} />
      </div>
      <Section
        title={t("Revenue over time")}
        side={
          <span className="flex flex-wrap gap-2 print:hidden">
          <PrintButton />
          <Segments
            label={t("Per")}
            value={step}
            onChange={onStep}
            options={[
              { value: "day", name: t("Day") },
              { value: "week", name: t("Week") },
              { value: "month", name: t("Month") },
            ]}
          />
          </span>
        }
      >
        {steps.length > 1 && <Bars rows={steps.map((row) => ({ name: name(row.from), value: row.revenue, more: t("{bills} {bills2}, {collected} collected", { bills: row.bills, bills2: row.bills === 1 ? t("bill") : t("bills"), collected: rupees(row.collected) }) }))} />}
        <Rows
          head={[step === "week" ? t("Week from") : step === "month" ? t("Month") : t("Day"), t("Bills"), t("Revenue"), "GST", t("Collected")]}
          right={[1, 2, 3, 4]}
          rows={steps.toReversed().map((row) => [<Day key="day" day={row.from} until={last(row.from)}>{name(row.from)}</Day>, row.bills, rupees(row.revenue), rupees(row.gst), rupees(row.collected)])}
          foot={[t("Total"), figures.bills, rupees(figures.revenue), rupees(figures.gst), rupees(figures.collected)]}
        />
      </Section>
    </>
  );
}

export function Revenue({ figures }: { figures: Figures }) {
  const { sold } = figures;
  return (
    <section aria-label={t("Revenue")}>
      <h2>{t("Revenue")}</h2>
      <p className="mb-1 text-4xl font-semibold">{rupees(figures.revenue)}</p>
      <p className="mb-4 text-quiet">{t("Food and drinks sold, after discounts and refunds, before GST.")}</p>
      <Sum
        parts={[
          [t("Dishes at menu price"), rupees(sold.items_total)],
          sold.discount > 0 && [t("Discounts"), `−${rupees(sold.discount)}`],
          sold.gst_inside > 0 && [t("GST inside the prices"), `−${rupees(sold.gst_inside)}`],
          figures.credit_notes.count > 0 && [t("Refunds on bills"), `−${rupees(figures.credit_notes.taxable)}`],
        ]}
        total={[t("Revenue"), rupees(figures.revenue)]}
      />
      <div className="mt-4">
        <Sum
          parts={[
            [t("Bills"), figures.bills],
            [t("Average bill"), rupees(figures.average_bill)],
            [t("GST collected for the government"), rupees(figures.gst)],
            sold.service_charge > 0 && [t("Voluntary service charge"), rupees(sold.service_charge)],
            figures.tips > 0 && [t("Tips"), rupees(figures.tips)],
          ]}
        />
      </div>
    </section>
  );
}

export function Collected({ figures }: { figures: Figures }) {
  const money = figures.methods.filter((m) => m.is_money);
  const other = figures.methods.filter((m) => !m.is_money && (m.count || m.refunded));
  const back = money.reduce((sum, m) => sum + m.refunded, 0);
  return (
    <section aria-label={t("Money received")}>
      <h2>{t("Money received")}</h2>
      <p className="mb-1 text-4xl font-semibold">{rupees(figures.collected)}</p>
      <p className="mb-4 text-quiet">
        {figures.outstanding > 0 ? t("{outstanding} is still to be paid.", { outstanding: rupees(figures.outstanding) }) : t("Every bill is paid.")}
      </p>
      <Rows
        head={[t("Paid by"), t("Taken"), t("Given back"), t("Kept")]}
        right={[1, 2, 3]}
        rows={money.filter((m) => m.count || m.refunded || USUAL.includes(m.method)).map((m) => [<span key="way" className="whitespace-normal">{said(m.name)} {m.count > 0 && <span className="text-base text-quiet">({m.count})</span>}</span>, rupees(m.taken), m.refunded ? rupees(m.refunded) : "", rupees(m.net)])}
        foot={[`${t("Total")} (${money.reduce((sum, m) => sum + m.count, 0)})`, rupees(money.reduce((sum, m) => sum + m.taken, 0)), back ? rupees(back) : "", rupees(figures.collected)]}
      />
      {other.length > 0 && (
        <div className="mt-6">
          <Rows head={[t("Paid without money"), t("Payments"), t("Used"), t("Given back")]} right={[1, 2, 3]} rows={other.map((m) => [said(m.name), m.count, rupees(m.taken), m.refunded ? rupees(m.refunded) : ""])} />
        </div>
      )}
    </section>
  );
}

const billLink = (id: number, number: string) => (
  <Link to={`/bills/${id}`} className="whitespace-nowrap text-accent underline">
    {number}
  </Link>
);

export function DiscountTables({ discounts }: { discounts: Discounts }) {
  if (!discounts.rows.length) return <p className="mb-10 text-quiet">{t("No discounts were given.")}</p>;
  return (
    <>
      <div className="mb-8 grid gap-8 md:grid-cols-2">
        <Rows head={[t("Given by"), t("Amount")]} right={[1]} rows={discounts.by_cashier.map((row) => [row.name, rupees(row.amount)])} foot={[t("Total"), rupees(discounts.total)]} />
        <Rows head={[t("Reason"), t("Amount")]} right={[1]} rows={discounts.by_reason.map((row) => [row.name, rupees(row.amount)])} foot={[t("Total"), rupees(discounts.total)]} />
      </div>
      <Rows
        head={[t("Day"), t("Bill"), t("Given by"), t("Reason"), t("Approved by"), t("Amount")]}
        right={[5]}
        rows={discounts.rows.map((row) => [dayName(row.day), billLink(row.bill_id, row.bill), row.by, row.reason, row.approved_by || t("Within the limit"), rupees(row.amount)])}
      />
    </>
  );
}

export const RefundTable = ({ refunds }: { refunds: RefundRow[] }) => (
  <Rows
    head={[t("Day"), t("Bill"), t("What"), t("Reason"), t("By"), t("Approved by"), t("Amount")]}
    right={[6]}
    empty={t("No refunds.")}
    rows={refunds.map((row) => [
      dayName(row.day),
      billLink(row.bill_id, row.bill),
      `${row.lowers_bill ? t("Refund") : t("Payment undone")}, ${said(METHODS[row.method])}`,
      row.reason,
      row.by,
      row.approved_by || t("Within the limit"),
      rupees(row.amount),
    ])}
  />
);

export const CancelledTable = ({ cancelled }: { cancelled: CancelledBill[] }) => (
  <Rows
    head={[t("Day"), t("Bill"), t("Reason"), t("Cancelled by"), t("Amount")]}
    right={[4]}
    empty={t("No bills were cancelled.")}
    rows={cancelled.map((row) => [dayName(row.day), billLink(row.id, row.number), row.reason, row.by, rupees(row.total)])}
  />
);

export function OrderFigures({ orders }: { orders: OrdersReport }) {
  return (
    <>
      <div className="mb-8 max-w-md">
        <Sum
          parts={[
            [t("Completed"), orders.closed],
            [t("Still open"), orders.open],
            [t("Cancelled"), orders.cancelled],
            [t("Dine-in and takeaway"), t("{dine_in} and {takeaway}", { dine_in: orders.dine_in, takeaway: orders.takeaway })],
            [t("Guests"), orders.guests ?? 0],
            [t("Dishes cancelled"), orders.cancelled_dishes],
            [t("Kitchen time per dish, on average"), orders.kitchen_minutes === null ? "–" : t("{kitchen_minutes} min", { kitchen_minutes: orders.kitchen_minutes })],
          ]}
          total={[t("Orders"), orders.all]}
        />
      </div>
      <div className="grid gap-8 md:grid-cols-2">
        <Section title={t("By waiter")}>
          <Rows head={[t("Waiter"), t("Orders"), t("Dishes sold for")]} right={[1, 2]} rows={orders.waiters.map((row) => [row.who, row.orders, rupees(row.amount)])} />
        </Section>
        <Section title={t("Dishes sold most")}>
          <Rows head={[t("Dish"), t("Sold"), t("For")]} right={[1, 2]} rows={orders.dishes.map((row) => [row.name, row.sold, rupees(row.amount)])} />
        </Section>
      </div>
    </>
  );
}

/** One bar per day, week, month or hour. The table under it holds the same figures. */
export function Bars({ rows, label = t("Revenue"), money = true, note = t("The table below has the same figures.") }: { rows: { name: string; value: number; more: string }[]; label?: string; money?: boolean; note?: string }) {
  const [at, setAt] = useState<number | null>(null);
  const one = money ? 100 : 1; // a rupee, or one order: no lines between them
  const top = Math.max(...rows.map((row) => row.value), one);
  const unit = Math.max(10 ** Math.floor(Math.log10(top / one)), money ? 0 : 1) * one;
  const step = [1, 2, 5, 10].map((n) => n * unit).find((n) => top / n <= 4) ?? top;
  const ticks = Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => i * step);
  const high = Math.max(top, ticks.at(-1)! || 1) * 1.08;
  const every = Math.ceil(rows.length / 8);
  const short = (value: number) => `${money ? "₹" : ""}${(value / one).toLocaleString("en-IN", value >= 10_000 * one ? { notation: "compact", maximumFractionDigits: 1 } : {})}`;
  const row = at === null ? null : rows[at]!;
  return (
    <figure className="mb-6" aria-label={t("{label} as bars. {note}", { label, note })}>
      <div className="relative ml-14 h-56" onPointerLeave={() => setAt(null)}>
        {ticks.map((tick) => (
          <div key={tick} className="absolute inset-x-0 border-t border-line" style={{ bottom: `${(tick / high) * 100}%` }}>
            <span className="absolute right-full -translate-y-1/2 pr-2 text-base whitespace-nowrap text-quiet tabular-nums">{short(tick)}</span>
          </div>
        ))}
        <div className="absolute inset-0 flex items-end">
          {rows.map((bar, i) => (
            <div key={i} className="group flex h-full min-w-0 flex-1 items-end justify-center px-px" onPointerEnter={() => setAt(i)}>
              <div className={`w-full max-w-6 rounded-t bg-bar ${at === null || at === i ? "" : "opacity-50"}`} style={{ height: `${(Math.max(0, bar.value) / high) * 100}%` }} />
            </div>
          ))}
        </div>
        {row && (
          <div
            className="pointer-events-none absolute z-1 -translate-x-1/2 rounded-md border border-line bg-raised px-3 py-1.5 text-base whitespace-nowrap"
            style={{ left: `clamp(5rem, ${((at! + 0.5) / rows.length) * 100}%, calc(100% - 5rem))`, bottom: `min(${(Math.max(0, row.value) / high) * 100}% + 0.5rem, 100% - 4rem)` }}
          >
            <span className="block font-semibold">
              {row.name}: {money ? rupees(row.value) : row.value.toLocaleString("en-IN")}
            </span>
            <span className="block text-quiet">{row.more}</span>
          </div>
        )}
      </div>
      <div aria-hidden="true" className="mt-1 ml-14 flex text-base text-quiet">
        {rows.map((bar, i) => (
          <span key={i} className="relative h-6 min-w-0 flex-1">
            {i % every === 0 && <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap">{bar.name}</span>}
          </span>
        ))}
      </div>
    </figure>
  );
}

