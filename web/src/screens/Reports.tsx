import { useState } from "react";
import { Link } from "react-router";
import type { CancelledBill, Discounts, Figures, OrdersReport, RefundRow, Sales } from "../api";
import { useLive } from "../live";
import { Button, dayName, Field, Loading, METHODS, PageHead, Rows, rupees, Section, Segments, Sum } from "../ui";

const iso = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
type Period = { since: string; until: string; step: "day" | "week" | "month" };

function presets(): [string, Period][] {
  const now = new Date();
  const day = (back: number) => iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back));
  const month = (back: number) => iso(new Date(now.getFullYear(), now.getMonth() - back, 1));
  return [
    ["Today", { since: day(0), until: day(0), step: "day" }],
    ["Yesterday", { since: day(1), until: day(1), step: "day" }],
    ["This week", { since: day((now.getDay() + 6) % 7), until: day(0), step: "day" }],
    ["This month", { since: month(0), until: day(0), step: "day" }],
    ["Last month", { since: month(1), until: iso(new Date(now.getFullYear(), now.getMonth(), 0)), step: "day" }],
    ["Last 12 months", { since: month(11), until: day(0), step: "month" }],
  ];
}

type Part = "sales" | "gst" | "discounts" | "refunds" | "orders";

export function ReportsScreen() {
  const [period, setPeriod] = useState<Period>(() => presets()[2]![1]);
  const [part, setPart] = useState<Part>("sales");
  const query = `since=${period.since}&until=${period.until}`;
  const sales = useLive<Sales>(`reports/sales?${query}&step=${period.step}`, { keep: true });
  const { data } = sales;
  return (
    <>
      <PageHead title="Reports" />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="From" name="since" type="date" value={period.since} onChange={(event) => setPeriod({ ...period, since: event.target.value })} error={sales.error} />
        <Field label="Until" name="until" type="date" value={period.until} onChange={(event) => setPeriod({ ...period, until: event.target.value })} />
        <div className="flex flex-wrap gap-2">
          {presets().map(([name, preset]) => {
            const on = preset.since === period.since && preset.until === period.until;
            return (
              <Button key={name} aria-pressed={on} className={on ? "bg-raised text-accent" : ""} onClick={() => setPeriod(preset)}>
                {name}
              </Button>
            );
          })}
        </div>
      </div>
      <div className="mb-8">
        <Segments
          label="Which report"
          value={part}
          onChange={setPart}
          options={[
            { value: "sales", name: "Sales" },
            { value: "gst", name: "GST" },
            { value: "discounts", name: "Discounts" },
            { value: "refunds", name: "Refunds and cancelled" },
            { value: "orders", name: "Orders" },
          ]}
        />
      </div>
      {part === "orders" ? (
        <OrdersPart path={`reports/orders?${query}`} />
      ) : !data ? (
        <Loading error={sales.error} />
      ) : part === "sales" ? (
        <SalesPart sales={data} step={period.step} onStep={(step) => setPeriod({ ...period, step })} />
      ) : part === "gst" ? (
        <GstPart sales={data} />
      ) : part === "discounts" ? (
        <DiscountTables discounts={data.discounts} />
      ) : (
        <>
          <Section title={`Refunds, ${rupees(data.figures.refunds.amount)}`}>
            <RefundTable refunds={data.refunds} />
          </Section>
          <Section title={`Cancelled bills, ${rupees(data.figures.cancelled_bills.amount)}`}>
            <CancelledTable cancelled={data.cancelled} />
          </Section>
        </>
      )}
    </>
  );
}

function SalesPart({ sales, step, onStep }: { sales: Sales; step: Period["step"]; onStep: (step: Period["step"]) => void }) {
  const { figures, steps } = sales;
  const name = (from: string) => (step === "month" ? dayName(from, { month: "short", year: "numeric" }) : dayName(from, { day: "numeric", month: "short" }));
  return (
    <>
      <div className="mb-10 grid gap-x-12 gap-y-8 md:grid-cols-2">
        <Revenue figures={figures} />
        <Collected figures={figures} />
      </div>
      <Section
        title="Revenue over time"
        side={
          <Segments
            label="Per"
            value={step}
            onChange={onStep}
            options={[
              { value: "day", name: "Day" },
              { value: "week", name: "Week" },
              { value: "month", name: "Month" },
            ]}
          />
        }
      >
        {steps.length > 1 && <Bars rows={steps.map((row) => ({ name: name(row.from), value: row.revenue, more: `${row.bills} ${row.bills === 1 ? "bill" : "bills"}, ${rupees(row.collected)} collected` }))} />}
        <Rows
          head={[step === "week" ? "Week from" : step === "month" ? "Month" : "Day", "Bills", "Revenue", "GST", "Collected"]}
          right={[1, 2, 3, 4]}
          rows={steps.toReversed().map((row) => [name(row.from), row.bills, rupees(row.revenue), rupees(row.gst), rupees(row.collected)])}
          foot={["Total", figures.bills, rupees(figures.revenue), rupees(figures.gst), rupees(figures.collected)]}
        />
      </Section>
    </>
  );
}

export function Revenue({ figures }: { figures: Figures }) {
  const { sold } = figures;
  return (
    <section aria-label="Revenue">
      <h2>Revenue</h2>
      <p className="mb-1 text-4xl font-semibold">{rupees(figures.revenue)}</p>
      <p className="mb-4 text-quiet">Food and drinks sold, after discounts and refunds, before GST.</p>
      <Sum
        parts={[
          ["Dishes at menu price", rupees(sold.items_total)],
          sold.discount > 0 && ["Discounts", `−${rupees(sold.discount)}`],
          figures.credit_notes.count > 0 && ["Refunds on bills", `−${rupees(figures.credit_notes.taxable)}`],
        ]}
        total={["Revenue", rupees(figures.revenue)]}
      />
      <div className="mt-4">
        <Sum
          parts={[
            ["Bills", figures.bills],
            ["Average bill", rupees(figures.average_bill)],
            ["GST collected for the government", rupees(figures.gst)],
            sold.service_charge > 0 && ["Voluntary service charge", rupees(sold.service_charge)],
            figures.tips > 0 && ["Tips", rupees(figures.tips)],
          ]}
        />
      </div>
    </section>
  );
}

export function Collected({ figures }: { figures: Figures }) {
  return (
    <section aria-label="Money received">
      <h2>Money received</h2>
      <p className="mb-1 text-4xl font-semibold">{rupees(figures.collected)}</p>
      <p className="mb-4 text-quiet">
        {figures.outstanding > 0 ? `${rupees(figures.outstanding)} is still to be paid.` : "Every bill is paid."}
      </p>
      <Rows
        head={["Paid by", "Payments", "Taken", "Given back", "Kept"]}
        right={[1, 2, 3, 4]}
        rows={figures.methods.map((m) => [m.name, m.count, rupees(m.taken), m.refunded ? rupees(m.refunded) : "", rupees(m.net)])}
        foot={["Total", figures.methods.reduce((sum, m) => sum + m.count, 0), rupees(figures.methods.reduce((sum, m) => sum + m.taken, 0)), figures.refunds.amount ? rupees(figures.refunds.amount) : "", rupees(figures.collected)]}
      />
    </section>
  );
}

function GstPart({ sales }: { sales: Sales }) {
  const { figures, gst } = sales;
  const igst = gst.some((row) => row.igst_sum);
  const sum = (key: "sale" | "cgst_sum" | "sgst_sum" | "igst_sum") => gst.reduce((total, row) => total + row[key], 0);
  return (
    <>
      <Section title="GST on issued bills">
        <Rows
          head={["Rate", "Taxable value", ...(igst ? ["IGST"] : []), "CGST", "SGST", "GST"]}
          right={[1, 2, 3, 4, 5]}
          empty="No GST in this period."
          rows={gst.map((row) => [`${Number(row.rate)}%`, rupees(row.sale), ...(igst ? [rupees(row.igst_sum)] : []), rupees(row.cgst_sum), rupees(row.sgst_sum), rupees(row.cgst_sum + row.sgst_sum + row.igst_sum)])}
          foot={["Total", rupees(sum("sale")), ...(igst ? [rupees(sum("igst_sum"))] : []), rupees(sum("cgst_sum")), rupees(sum("sgst_sum")), rupees(sum("cgst_sum") + sum("sgst_sum") + sum("igst_sum"))]}
        />
      </Section>
      <div className="max-w-md">
        <Sum
          parts={[
            ["GST on issued bills", rupees(figures.sold.cgst + figures.sold.sgst + figures.sold.igst)],
            [`Less ${figures.credit_notes.count} credit notes`, `−${rupees(figures.credit_notes.tax)}`],
          ]}
          total={["GST to report", rupees(figures.gst)]}
        />
      </div>
      <p className="mt-4 text-quiet">Ask your accountant before you file: this is a summary of your bills, not a GST return.</p>
    </>
  );
}

const billLink = (id: number, number: string) => (
  <Link to={`/bills/${id}`} className="whitespace-nowrap text-accent underline">
    {number}
  </Link>
);

export function DiscountTables({ discounts }: { discounts: Discounts }) {
  if (!discounts.rows.length) return <p className="mb-10 text-quiet">No discounts were given.</p>;
  return (
    <>
      <div className="mb-8 grid gap-8 md:grid-cols-2">
        <Rows head={["Given by", "Amount"]} right={[1]} rows={discounts.by_cashier.map((row) => [row.name, rupees(row.amount)])} foot={["Total", rupees(discounts.total)]} />
        <Rows head={["Reason", "Amount"]} right={[1]} rows={discounts.by_reason.map((row) => [row.name, rupees(row.amount)])} foot={["Total", rupees(discounts.total)]} />
      </div>
      <Rows
        head={["Day", "Bill", "Given by", "Reason", "Approved by", "Amount"]}
        right={[5]}
        rows={discounts.rows.map((row) => [dayName(row.day), billLink(row.bill_id, row.bill), row.by, row.reason, row.approved_by || "Within the limit", rupees(row.amount)])}
      />
    </>
  );
}

export const RefundTable = ({ refunds }: { refunds: RefundRow[] }) => (
  <Rows
    head={["Day", "Bill", "What", "Reason", "By", "Approved by", "Amount"]}
    right={[6]}
    empty="No refunds."
    rows={refunds.map((row) => [
      dayName(row.day),
      billLink(row.bill_id, row.bill),
      `${row.lowers_bill ? "Refund" : "Payment undone"}, ${METHODS[row.method]}`,
      row.reason,
      row.by,
      row.approved_by || "Within the limit",
      rupees(row.amount),
    ])}
  />
);

export const CancelledTable = ({ cancelled }: { cancelled: CancelledBill[] }) => (
  <Rows
    head={["Day", "Bill", "Reason", "Cancelled by", "Amount"]}
    right={[4]}
    empty="No bills were cancelled."
    rows={cancelled.map((row) => [dayName(row.day), billLink(row.id, row.number), row.reason, row.by, rupees(row.total)])}
  />
);

function OrdersPart({ path }: { path: string }) {
  const { data, error } = useLive<OrdersReport>(path, { keep: true });
  return data ? <OrderFigures orders={data} /> : <Loading error={error} />;
}

export function OrderFigures({ orders }: { orders: OrdersReport }) {
  return (
    <>
      <div className="mb-8 max-w-md">
        <Sum
          parts={[
            ["Completed", orders.closed],
            ["Still open", orders.open],
            ["Cancelled", orders.cancelled],
            ["Dine-in and takeaway", `${orders.dine_in} and ${orders.takeaway}`],
            ["Guests", orders.guests ?? 0],
            ["Dishes cancelled", orders.cancelled_dishes],
            ["Kitchen time per dish, on average", orders.kitchen_minutes === null ? "–" : `${orders.kitchen_minutes} min`],
          ]}
          total={["Orders", orders.all]}
        />
      </div>
      <div className="grid gap-8 md:grid-cols-2">
        <Section title="By waiter">
          <Rows head={["Waiter", "Orders", "Dishes sold for"]} right={[1, 2]} rows={orders.waiters.map((row) => [row.who, row.orders, rupees(row.amount)])} />
        </Section>
        <Section title="Dishes sold most">
          <Rows head={["Dish", "Sold", "For"]} right={[1, 2]} rows={orders.dishes.map((row) => [row.name, row.sold, rupees(row.amount)])} />
        </Section>
      </div>
    </>
  );
}

/** One bar per day, week or month. The table under it holds the same figures. */
function Bars({ rows }: { rows: { name: string; value: number; more: string }[] }) {
  const [at, setAt] = useState<number | null>(null);
  const top = Math.max(...rows.map((row) => row.value), 1);
  const unit = 10 ** Math.floor(Math.log10(top / 100)) * 100;
  const step = [1, 2, 5, 10].map((n) => n * unit).find((n) => top / n <= 4) ?? top;
  const ticks = Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => i * step);
  const high = Math.max(top, ticks.at(-1)! || 1) * 1.08;
  const every = Math.ceil(rows.length / 8);
  const short = (value: number) => `₹${(value / 100).toLocaleString("en-IN", value >= 1_000_000 ? { notation: "compact", maximumFractionDigits: 1 } : {})}`;
  const row = at === null ? null : rows[at]!;
  return (
    <figure className="mb-6" aria-label="Revenue as bars. The table below has the same figures.">
      <div className="relative ml-14 h-56" onPointerLeave={() => setAt(null)}>
        {ticks.map((tick) => (
          <div key={tick} className="absolute inset-x-0 border-t border-line" style={{ bottom: `${(tick / high) * 100}%` }}>
            <span className="absolute right-full -translate-y-1/2 pr-2 text-base whitespace-nowrap text-quiet tabular-nums">{short(tick)}</span>
          </div>
        ))}
        <div className="absolute inset-0 flex items-end">
          {rows.map((one, i) => (
            <div key={i} className="group flex h-full min-w-0 flex-1 items-end justify-center px-px" onPointerEnter={() => setAt(i)}>
              <div className={`w-full max-w-6 rounded-t bg-bar ${at === null || at === i ? "" : "opacity-50"}`} style={{ height: `${(Math.max(0, one.value) / high) * 100}%` }} />
            </div>
          ))}
        </div>
        {row && (
          <div
            className="pointer-events-none absolute z-1 -translate-x-1/2 rounded-md border border-line bg-raised px-3 py-1.5 text-base whitespace-nowrap"
            style={{ left: `clamp(5rem, ${((at! + 0.5) / rows.length) * 100}%, calc(100% - 5rem))`, bottom: `min(${(Math.max(0, row.value) / high) * 100}% + 0.5rem, 100% - 4rem)` }}
          >
            <span className="block font-semibold">
              {row.name}: {rupees(row.value)}
            </span>
            <span className="block text-quiet">{row.more}</span>
          </div>
        )}
      </div>
      <div aria-hidden="true" className="mt-1 ml-14 flex text-base text-quiet">
        {rows.map((one, i) => (
          <span key={i} className="relative h-6 min-w-0 flex-1">
            {i % every === 0 && <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap">{one.name}</span>}
          </span>
        ))}
      </div>
    </figure>
  );
}
