import { useQuery } from "@tanstack/react-query";
import { Download, Info, Printer } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import { useSearchParams } from "react-router";
import { type ApiError, api, call, type Method } from "../api";
import { DayLine, LyingBars } from "../chart";
import { useAct, useLive } from "../live";
import { iso } from "../period";
import { useMe } from "../session";
import { say, sayWhy } from "../toast";
import { Button, Card, Dialog, dayName, exactly, Mark, METHODS, PageHead, Problem, post, rupees, Skeleton } from "../ui";
import { locale, said, t, workingDay } from "../words";
import { useOrderWindow } from "./OrderDialog";

type Days = { since: string; until: string };
type Cell = string | number | null;
type Found = { name: string; head: { name: string; kind: string }[]; rows: Cell[][]; foot: Cell[] | null; opens: number[] | null };
type Listed = { reports: { code: string; group: string; name: string }[]; can_take: boolean };

/* The parts of the page. Their reports carry the same name as group; the first part borrows the most asked ones. */
const PARTS = [
  { code: "overview", name: t("Overview"), group: "", about: t("The headline numbers for the period: revenue, bills, refunds and discounts.") },
  { code: "sales", name: t("Sales"), group: "Sales", about: t("What sold, by item, category and day.") },
  { code: "payments", name: t("Payments"), group: "Payments", about: t("Money collected by method, refunds, unpaid bills and cashier shifts.") },
  { code: "orders", name: t("Orders"), group: "Orders", about: t("Orders by type and status, cancellations, voids, tables and reservations.") },
  { code: "inventory", name: t("Inventory"), group: "Inventory", about: t("Stock on hand, movements, waste and valuation.") },
  { code: "staff", name: t("Staff"), group: "Staff", about: t("Attendance, hours worked and sales by staff member.") },
  {
    code: "gst",
    name: t("GST"),
    group: "GST",
    about: t("Taxable value and CGST, SGST and IGST on bills, for your accountant. RestroFlow does not file returns."),
  },
];
const MOST_ASKED = ["days", "bills", "payments"];
const ABOUT: Record<string, string> = {
  production: t(
    "All posted production inputs in the selected period, in each ingredient's stock unit. A dash means unavailable: if any voucher lacks an expected quantity, the expected total and variance are unknown. A zero expectation has no percentage variance. Quantities are not totalled across ingredients.",
  ),
  counts: t(
    "Between the opening count (latest stock count on or before the start date) and the closing count (latest on or before the end date). Actual usage is what physically disappeared: opening + received − sent back − closing. An ingredient not counted at both ends shows a dash. Book usage and waste are what the ledger recorded; count corrections are the stock-take adjustments themselves.",
  ),
};

/** Days before today's working day. */
const back = (days: number) => {
  const day = new Date(`${workingDay()}T12:00:00`);
  day.setDate(day.getDate() - days);
  return iso(day);
};
const usualDays = (): [string, Days][] => {
  const today = back(0);
  const from = (since: string, until = today) => ({ since, until });
  return [
    [t("Today"), from(today)],
    [t("Yesterday"), from(back(1), back(1))],
    [t("Last 7 days"), from(back(6))],
    [t("Last 15 days"), from(back(14))],
    [t("Last 30 days"), from(back(29))],
    [t("This month"), from(`${today.slice(0, 8)}01`)],
    [t("Last 90 days"), from(back(89))],
    [t("This year"), from(`${today.slice(0, 4)}-01-01`)],
    [t("All time"), from(back(1829))],
  ];
};

const count = (value: number, places?: number) => value.toLocaleString(locale, { minimumFractionDigits: places, maximumFractionDigits: places ?? 3 });
/** A figure above the lists, or behind a point of a chart. */
const told = (kind: string, value: Cell) =>
  value === null
    ? "—"
    : kind === "money"
      ? rupees(Number(value))
      : kind === "hours"
        ? t("{hours} h", { hours: Number(value).toLocaleString(locale, { maximumFractionDigits: 1 }) })
        : kind === "day"
          ? dayName(String(value), {})
          : kind === "text"
            ? said(String(value))
            : count(Number(value));
/** What a list says: money without its sign, because the whole column is money. */
function written(kind: string, value: Cell) {
  if (value === null) return "—";
  if (kind === "text") return String(value).split(" + ").map(said).join(" + ");
  if (kind === "money") return typeof value === "number" ? count(value / 100, 2) : said(value);
  if (kind === "day" || kind === "month")
    return /^\d{4}-/.test(String(value))
      ? kind === "day"
        ? dayName(String(value), {})
        : dayName(`${value}-01`, { month: "long", year: "numeric" })
      : said(String(value));
  return Number.isNaN(Number(value)) ? said(String(value)) : count(Number(value));
}

export function ReportsScreen() {
  const [asked, setAsked] = useSearchParams();
  const { permissions } = useMe();
  const { data: listed, error } = useLive<Listed>("reports");
  const [days, setDays] = useState<Days>({ since: back(6), until: back(0) });
  const [find, setFind] = useState("");
  const all = listed?.reports ?? [];
  const of = (part: (typeof PARTS)[number]) => all.filter((one) => (part.group ? one.group === part.group : MOST_ASKED.includes(one.code)));
  const wanted = all.find((one) => one.code === asked.get("show"));
  const part = PARTS.find((one) => one.code === asked.get("part")) ?? PARTS.find((one) => one.group === wanted?.group) ?? PARTS[0]!;
  const reports = of(part);
  const code = (reports.find((one) => one === wanted) ?? reports[0])?.code ?? "";
  const go = (to: { part?: string; show?: string }) => {
    setFind("");
    setAsked({ part: to.part ?? part.code, ...(to.show && { show: to.show }) });
  };
  const query = `since=${days.since}&until=${days.until}`;
  const report = useLive<Found>(`reports/view/${code}?${query}`, { on: Boolean(code) && days.since <= days.until });
  const [reading, setReading] = useState<number | null>(null);
  const openOrder = useOrderWindow();
  const button =
    "rounded-full border border-border px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-secondary aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground";
  return (
    <>
      <div className="print:hidden">
        <PageHead title={t("Reports")} about={t("Pick a period, read the summary, then open any report below to search, sort, print or export it")} />
      </div>
      <Problem error={error} />
      <div role="tablist" aria-label={t("Report sections")} className="mb-6 flex gap-1 overflow-x-auto border-b border-border print:hidden">
        {PARTS.map((one) => (
          <button
            key={one.code}
            type="button"
            role="tab"
            aria-selected={one === part}
            onClick={() => go({ part: one.code })}
            className="-mb-px shrink-0 border-b-2 border-transparent px-4 py-2 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground aria-selected:border-primary aria-selected:text-foreground"
          >
            {one.name}
          </button>
        ))}
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <p className="text-sm text-muted-foreground print:hidden">{part.about}</p>
        <div role="group" aria-label={t("Period")} className="flex flex-wrap gap-2 print:hidden">
          {usualDays().map(([name, one]) => (
            <button
              key={name}
              type="button"
              aria-pressed={one.since === days.since && one.until === days.until}
              onClick={() => setDays(one)}
              className={button}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <span className="text-xs text-muted-foreground">{t("Custom")}</span>
          <input
            type="date"
            aria-label={t("Report from date")}
            className="control w-40"
            value={days.since}
            onChange={(event) => event.target.value && setDays({ ...days, since: event.target.value })}
          />
          <input
            type="date"
            aria-label={t("Report to date")}
            className="control w-40"
            value={days.until}
            onChange={(event) => event.target.value && setDays({ ...days, until: event.target.value })}
          />
          <input
            aria-label={t("Search this report")}
            placeholder={report.data?.opens ? t("Find bill, customer, payment…") : t("Search this report")}
            className="control w-56"
            value={find}
            onChange={(event) => setFind(event.target.value)}
          />
          <Button size="small" onClick={() => window.print()}>
            <Printer aria-hidden className="mr-2" /> {t("Print")}
          </Button>
          {listed?.can_take &&
            [
              ["xlsx", t("Excel")],
              ["pdf", "PDF"],
              ["csv", "CSV"],
            ].map(([kind, name]) => (
              <a
                key={kind}
                href={`${api}reports/files/${code}.${kind}?${query}`}
                download
                className="inline-flex h-8 items-center gap-2 rounded-lg border border-border px-3 text-sm hover:bg-secondary"
              >
                <Download aria-hidden className="size-4" /> {name}
              </a>
            ))}
        </div>
        {(part.code !== "staff" || permissions.includes("plan_staff")) && days.since <= days.until && (
          <Summary key={part.code} part={part.code} query={query} />
        )}
        {reports.length > 1 && (
          <div role="group" aria-label={t("Reports in this section")} className="flex flex-wrap gap-2 print:hidden">
            {reports.map((one) => (
              <button
                key={one.code}
                type="button"
                aria-pressed={one.code === code}
                onClick={() => go({ show: one.code })}
                className="rounded-lg border border-border px-3 py-1.5 text-sm transition-colors hover:bg-secondary aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
              >
                {said(one.name)}
              </button>
            ))}
          </div>
        )}
        {code && (
          <Card className="overflow-x-auto">
            <h2 className="text-lg font-semibold">{said(all.find((one) => one.code === code)!.name)}</h2>
            {ABOUT[code] && <p className="max-w-4xl text-muted-foreground">{ABOUT[code]}</p>}
            <p className="hidden text-xs text-muted-foreground print:block">
              {t("{since} to {until}", { since: dayName(days.since, {}), until: dayName(days.until, {}) })}
            </p>
            <div className="mt-3">
              {report.error ? (
                <p role="alert" className="text-destructive">
                  {report.error.message}
                </p>
              ) : !report.data ? (
                <Skeleton className="h-32" />
              ) : (
                <List
                  key={code + query}
                  found={report.data}
                  find={find}
                  about={code === "days" ? (row) => t("Show every bill on {day}", { day: dayName(String(row[0]), {}) }) : undefined}
                  onOpen={
                    code === "days"
                      ? (row) => {
                          setDays({ since: String(row[0]), until: String(row[0]) });
                          go({ part: "payments", show: "bills" });
                        }
                      : (_, order) => order && (permissions.includes("take_orders") ? openOrder(order) : setReading(order))
                  }
                />
              )}
            </div>
          </Card>
        )}
        {listed?.can_take && code && <Mails code={code} names={all} />}
      </div>
      {reading && <ReadOrder orderId={reading} onClose={() => setReading(null)} />}
    </>
  );
}

type Figures = {
  cards: { name: string; kind: string; value: Cell; hint: string }[];
  ranked: { title: string; kind: string; rows: { name: string; value: Cell }[] }[];
  line: { title: string; kind: string; days: { day: string; value: number }[] } | null;
};
function Summary({ part, query }: { part: string; query: string }) {
  const { data, error } = useLive<Figures>(`reports/summary/${part}?${query}`);
  if (error)
    return (
      <p role="alert" className="text-destructive">
        {error.message}
      </p>
    );
  if (!data) return <Skeleton className="h-40" />;
  const { line } = data;
  // Money comes as paise, and the axis of the line is in rupees.
  const paise = line?.kind === "money" ? 100 : 1;
  return (
    <div className="flex flex-col gap-4 print:hidden">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        {data.cards.map((card) => (
          <Card key={card.name} className="gap-1!">
            <h3 className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
              {said(card.name)}
              <Info aria-hidden className="size-3" />
            </h3>
            <p className="text-xl leading-tight font-semibold wrap-break-word tabular-nums">{told(card.kind, card.value)}</p>
            <p className="text-xs text-muted-foreground">{said(card.hint)}</p>
          </Card>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {line && (
          <Card className="gap-6!">
            <h3 className="font-medium">{said(line.title)}</h3>
            <DayLine
              framed
              label={said(line.title)}
              colour="var(--primary)"
              days={line.days.map((one) => ({ day: one.day, value: one.value / paise }))}
              tell={(value) => told(line.kind, value * paise)}
            />
          </Card>
        )}
        {data.ranked.map((one) => (
          <Card key={one.title} className="gap-6!">
            <h3 className="font-medium">{said(one.title)}</h3>
            <LyingBars
              label={said(one.title)}
              rows={one.rows.map((row) => ({ name: said(row.name), value: Number(row.value) }))}
              tell={(value) => told(one.kind, value)}
            />
          </Card>
        ))}
      </div>
    </div>
  );
}

const PAGE = 50;
const inOrder = (a: Cell, b: Cell) =>
  typeof a === "number" && typeof b === "number" ? a - b : String(a ?? "").localeCompare(String(b ?? ""), undefined, { numeric: true });
/** The rows of a report: a click on a heading sorts, `find` leaves what matches, and a row that stands for a bill or a day opens it. */
function List({ found, find, about, onOpen }: { found: Found; find: string; about?: (row: Cell[]) => string; onOpen: (row: Cell[], order?: number) => void }) {
  const [sort, setSort] = useState<{ by: number; down: boolean } | null>(null);
  const [turned, setTurned] = useState({ find, page: 0 });
  const words = (row: Cell[]) => row.map((cell, i) => written(found.head[i]!.kind, cell));
  const text = find.trim().toLowerCase();
  const rows = found.rows
    .map((row, i) => ({ row, order: found.opens?.[i], id: i }))
    .filter(
      ({ row }) =>
        !text ||
        [...row, ...words(row)].some((cell) =>
          String(cell ?? "")
            .toLowerCase()
            .includes(text),
        ),
    );
  if (sort) rows.sort((a, b) => inOrder(a.row[sort.by]!, b.row[sort.by]!) * (sort.down ? -1 : 1));
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const page = turned.find === find ? Math.min(turned.page, pages - 1) : 0;
  const turn = (by: number) => setTurned({ find, page: page + by });
  if (!found.rows.length) return <p className="py-8 text-center text-muted-foreground">{t("No data for this period.")}</p>;
  return (
    <>
      <table className="w-full tabular-nums">
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            {found.head.map(({ name }, i) => (
              <th key={name} scope="col" aria-sort={sort?.by === i ? (sort.down ? "descending" : "ascending") : undefined} className="py-1 pr-4 font-medium">
                <button type="button" className="text-left hover:text-foreground" onClick={() => setSort({ by: i, down: sort?.by === i && !sort.down })}>
                  {said(name)}
                  {sort?.by === i && (sort.down ? " ↓" : " ↑")}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(page * PAGE, (page + 1) * PAGE).map(({ row, order, id }) => {
            const open = order || about ? () => onOpen(row, order) : undefined;
            return (
              <tr
                key={id}
                className={`border-t border-border ${open ? "cursor-pointer hover:bg-secondary/50" : ""}`}
                {...(open && {
                  role: "button",
                  tabIndex: 0,
                  "aria-label":
                    about?.(row) ??
                    t("Open bill {number}", { number: String(row[found.head.findIndex(({ name }) => name === "Bill no." || name === "Order")] ?? "") }),
                  onClick: open,
                  onKeyDown: (event: KeyboardEvent) => ["Enter", " "].includes(event.key) && (event.preventDefault(), open()),
                })}
              >
                {words(row).map((cell, i) => (
                  <td key={i} className="py-1.5 pr-4">
                    {cell}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
        {found.foot && (
          <tfoot>
            <tr className="border-t-2 border-border font-semibold">
              {words(found.foot).map((cell, i) => (
                <td key={i} className="py-2 pr-4">
                  {cell}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
      {pages > 1 && (
        <div className="mt-3 flex items-center justify-end gap-2 print:hidden">
          <Button size="small" disabled={!page} onClick={() => turn(-1)}>
            {t("Previous")}
          </Button>
          <span className="text-muted-foreground">{t("Page {page} of {pages}", { page: page + 1, pages })}</span>
          <Button size="small" disabled={page + 1 >= pages} onClick={() => turn(1)}>
            {t("Next")}
          </Button>
        </div>
      )}
    </>
  );
}

type Money = { method: Method; amount: number };
type Behind = {
  number: string;
  status: "open" | "closed" | "cancelled" | "paid" | "voided";
  kind: string;
  place: string;
  at: string | null;
  guest: string;
  by: string;
  lines: { id: number; name: string; quantity: number; amount: number; off: boolean }[];
  payments: (Money & { reference: string })[];
  refunds: (Money & { reason: string })[];
} & Record<"items_total" | "discount" | "tax" | "service_charge" | "tip" | "total", number>;
const STATES = { open: t("Open"), closed: t("Open"), cancelled: t("Cancelled"), paid: t("Paid"), voided: t("Voided") };
/** The bill behind a line, only to read. Whoever takes orders gets the full window of the order instead. */
function ReadOrder({ orderId, onClose }: { orderId: number; onClose: () => void }) {
  const { data, error } = useQuery<Behind, ApiError>({
    queryKey: ["live", `reports/orders/${orderId}`],
    queryFn: () => call("GET", `reports/orders/${orderId}`),
  });
  const sums: [string, number, string][] = data
    ? [
        [t("Subtotal"), data.items_total, ""],
        [t("Discount"), data.discount, "−"],
        [t("Tax included"), data.tax, ""],
        [t("Service charge"), data.service_charge, ""],
        [t("Tip"), data.tip, ""],
      ]
    : [];
  return (
    <Dialog
      title={
        <span className="flex items-center gap-2">
          {t("Bill {number}", { number: data?.number ?? "" })}
          {data && <Mark>{STATES[data.status]}</Mark>}
        </span>
      }
      onClose={onClose}
    >
      {error ? (
        <p role="alert" className="text-destructive">
          {error.message}
        </p>
      ) : !data ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-muted-foreground">
            {[
              data.at ? exactly(data.at) : t("Not billed"),
              said(data.kind),
              data.place && t("table {name}", { name: data.place }),
              data.guest || t("Walk-in"),
              data.by && t("billed by {name}", { name: data.by }),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {data.lines.map((line) => (
              <li key={line.id} className="flex justify-between px-3 py-2">
                <span className={line.off ? "text-muted-foreground line-through" : ""}>
                  {line.quantity}× {line.name}
                </span>
                <span className="tabular-nums">{rupees(line.amount)}</span>
              </li>
            ))}
          </ul>
          <dl className="flex flex-col gap-1 rounded-lg bg-secondary/40 px-3 py-2 tabular-nums">
            {sums
              .filter(([, amount], i) => !i || amount > 0)
              .map(([name, amount, sign]) => (
                <div key={name} className="flex justify-between">
                  <dt>{name}</dt>
                  <dd>
                    {sign}
                    {rupees(amount)}
                  </dd>
                </div>
              ))}
            <div className="flex justify-between font-semibold">
              <dt>{t("Total")}</dt>
              <dd>{rupees(data.total)}</dd>
            </div>
          </dl>
          {data.payments.length > 0 && (
            <p className="text-muted-foreground">
              {t("Paid: {list}", {
                list: data.payments.map((one) => `${t(METHODS[one.method])} ${rupees(one.amount)}${one.reference && ` (${one.reference})`}`).join(" + "),
              })}
            </p>
          )}
          {data.refunds.length > 0 && (
            <p className="text-muted-foreground">
              {t("Refunded: {list}", {
                list: data.refunds.map((one) => `${rupees(one.amount)} ${t(METHODS[one.method])}${one.reason && ` (${one.reason})`}`).join("; "),
              })}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}

const EVERY = { day: t("Daily"), week: t("Weekly"), month: t("Monthly") };
const KINDS = { xlsx: t("Excel (.xlsx)"), pdf: "PDF", csv: "CSV" };
type Mail = {
  id: number;
  report: string;
  every: keyof typeof EVERY;
  kind: keyof typeof KINDS;
  addresses: string[];
  is_on: boolean;
  sent_at: string | null;
  problem: string;
};
/** Reports that go out by email, each time a day, a week or a month is over. */
function Mails({ code, names }: { code: string; names: Listed["reports"] }) {
  const { data } = useLive<{ mails: Mail[]; has_server: boolean }>("report-mails");
  const [every, setEvery] = useState<Mail["every"]>("week");
  const [kind, setKind] = useState<Mail["kind"]>("xlsx");
  const [to, setTo] = useState("");
  const add = useAct(
    () => post("report-mails", { report: code, every, kind, addresses: to.split(/[,;\s]+/).filter(Boolean) }),
    () => {
      setTo("");
      say(t("Schedule created"));
    },
  );
  const change = useAct(({ id, ...mail }: Mail) => call("PUT", `report-mails/${id}`, mail));
  const remove = useAct((id: number) => call("DELETE", `report-mails/${id}`));
  const send = useAct(
    (id: number) => post(`report-mails/${id}/send`),
    () => say(t("Report emailed")),
  );
  const wrong = { onError: sayWhy };
  const select = "h-9 rounded-lg border border-border bg-background px-2";
  return (
    <Card className="gap-4! print:hidden">
      <div>
        <h3 className="font-medium">{t("Email this report on a schedule")}</h3>
        <p className="text-xs text-muted-foreground">
          {t("Sent through your own SMTP server at 06:00 branch time.")}
          {data && !data.has_server && ` ${t("Email is not set up on this server yet (EMAIL_HOST).")}`}
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <select aria-label={t("Frequency")} className={select} value={every} onChange={(event) => setEvery(event.target.value as Mail["every"])}>
          {Object.entries(EVERY).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
        <select aria-label={t("File format")} className={select} value={kind} onChange={(event) => setKind(event.target.value as Mail["kind"])}>
          {Object.entries(KINDS).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
        <input
          aria-label={t("Recipients")}
          placeholder="owner@cafe.com, accountant@firm.com"
          className="control min-w-64 flex-1"
          value={to}
          onChange={(event) => setTo(event.target.value)}
        />
        <Button kind="main" disabled={!to.trim() || add.isPending} onClick={() => add.mutate(undefined, wrong)}>
          {t("Schedule")}
        </Button>
      </div>
      {Boolean(data?.mails.length) && (
        <ul className="flex flex-col divide-y divide-border">
          {data!.mails.map((mail) => (
            <li key={mail.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div>
                <p className="font-medium">
                  {said(names.find((one) => one.code === mail.report)?.name ?? mail.report)}{" "}
                  <span className="font-normal text-muted-foreground">
                    · {mail.kind.toUpperCase()} · {EVERY[mail.every]}
                  </span>
                </p>
                <p className="text-xs text-muted-foreground">
                  {[
                    t("To {addresses}", { addresses: mail.addresses.join(", ") }),
                    mail.sent_at && t("last sent {when}", { when: exactly(mail.sent_at) }),
                    said(mail.problem),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <div className="flex gap-2">
                <Button size="small" disabled={send.isPending} onClick={() => send.mutate(mail.id, wrong)}>
                  {t("Send now")}
                </Button>
                <Button size="small" onClick={() => change.mutate({ ...mail, is_on: !mail.is_on }, wrong)}>
                  {mail.is_on ? t("Pause") : t("Resume")}
                </Button>
                <Button size="small" onClick={() => remove.mutate(mail.id, wrong)}>
                  {t("Delete")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
