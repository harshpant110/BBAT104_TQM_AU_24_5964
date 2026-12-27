import { useState } from "react";
import type { Method } from "../api";
import { BrandMark } from "../brand";
import { useLive } from "../live";
import { useMe } from "../session";
import { Button, Card, dayName, Loading, Mark, METHODS, rupees } from "../ui";
import { dateOf, said, t } from "../words";
import { PayDialog } from "./Checkout";
import { BackTo } from "./Customers";

type OwedBill = {
  id: number;
  order_id: number;
  number: string;
  day: string;
  kind: "dine_in" | "takeaway";
  total: number;
  received: number;
  due: number;
  /** Opens WhatsApp with the message written. Empty when that number cannot be written to. */
  reminder: string;
  payments: { id: number; at: string; method: Method; amount: number }[];
};
type Debtor = {
  key: string /** Name and phone are empty for the Owner, who never sees who the guests are. */;
  name: string;
  phone: string;
  owed: number;
  bills: OwedBill[];
};
type Owed = { owed: number; people: Debtor[] };

const STATES = [
  ["", t("Everything owed")],
  ["unpaid", t("Unpaid (nothing paid yet)")],
  ["part_paid", t("Partially paid")],
  ["paid", t("Paid")],
];
const ALL = { state: "", who: "", since: "", until: "" };
const nameOf = (one: Debtor) => one.name || one.phone || t("Unnamed customer");

function State({ bill }: { bill: OwedBill }) {
  if (bill.due <= 0) return <Mark tone="good">{t("Paid")}</Mark>;
  return bill.received > 0 ? <Mark tone="warn">{t("Part paid")}</Mark> : <Mark tone="bad">{t("Unpaid")}</Mark>;
}

/** Bills of known guests that are not fully paid, with what was paid already. */
export function OwedScreen() {
  const [picked, setPicked] = useState(ALL);
  const [paying, setPaying] = useState<OwedBill | null>(null);
  const takes = useMe().permissions.includes("take_payments");
  const { who, ...asked } = picked;
  // The figures and the list of names stay about everything owed, whatever else is picked.
  const { data: all } = useLive<Owed>("owed");
  const { data, error } = useLive<Owed>(`owed?${new URLSearchParams(Object.entries(asked).filter(([, value]) => value))}`, { keep: true });
  const rows = (data?.people ?? []).filter((one) => !who || one.key === who).flatMap((one) => one.bills.map((bill) => ({ one, bill })));
  rows.sort((a, b) => (asked.state === "paid" ? b.bill.id - a.bill.id : a.bill.id - b.bill.id));
  const pick = (name: keyof typeof ALL) => ({
    name,
    className: "control",
    value: picked[name],
    onChange: (event: { target: { value: string } }) => setPicked({ ...picked, [name]: event.target.value }),
  });
  return (
    <div className="flex flex-col gap-6">
      <header>
        <BackTo to="/customers">{t("Customers")}</BackTo>
        <h1 className="mt-2 text-[32px] leading-normal">{t("Customer dues")}</h1>
        <p className="text-sm text-muted-foreground">{t("Who still owes money, on which bill, and what they have paid so far.")}</p>
      </header>
      <div className="grid gap-3 sm:grid-cols-2">
        {[
          [t("Total outstanding"), rupees(all?.owed ?? 0)],
          [t("Customers who owe"), all?.people.length ?? 0],
        ].map(([label, value]) => (
          <Card key={label}>
            <p className="text-muted-foreground">{label}</p>
            <p className="text-2xl font-semibold tabular-nums">{value}</p>
          </Card>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-3 text-sm [&_label]:flex [&_label]:flex-col [&_label]:gap-1 [&_label>span]:text-muted-foreground">
        <label>
          <span>{t("Status")}</span>
          <select {...pick("state")} className="control h-9! not-dark:bg-transparent">
            {STATES.map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{t("Customer")}</span>
          <select {...pick("who")} className="control h-9! not-dark:bg-transparent">
            <option value="">{t("All customers")}</option>
            {all?.people.map((one) => (
              <option key={one.key} value={one.key}>
                {t("{name} · owes {amount}", { name: nameOf(one), amount: rupees(one.owed) })}
              </option>
            ))}
          </select>
        </label>
        <label className="w-40">
          <span>{t("From")}</span>
          <input type="date" {...pick("since")} />
        </label>
        <label className="w-40">
          <span>{t("To")}</span>
          <input type="date" {...pick("until")} />
        </label>
        {Object.values(picked).some(Boolean) && (
          <Button kind="ghost" size="small" onClick={() => setPicked(ALL)}>
            {t("Clear filters")}
          </Button>
        )}
      </div>
      {!data ? (
        <Loading error={error} />
      ) : rows.length === 0 ? (
        <Card className="px-8! text-center text-muted-foreground">
          {asked.state === "paid" ? t("No paid bills match these filters.") : t("No one owes anything for these filters.")}
        </Card>
      ) : (
        <Card className="gap-4! divide-y divide-border px-0!">
          {rows.map(({ one, bill }) => (
            <article key={bill.id} aria-label={t("Bill #{number}", { number: bill.number })} className="flex flex-col gap-3 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {nameOf(one)} <State bill={bill} />
                  </p>
                  <p className="text-muted-foreground">
                    {[
                      t("Bill #{number}", { number: bill.number }),
                      bill.kind === "dine_in" ? t("Dine-in") : t("Takeaway"),
                      dayName(bill.day),
                      one.phone || t("no phone saved"),
                    ].join(" · ")}
                  </p>
                </div>
                <div className="text-right tabular-nums">
                  {bill.due <= 0 ? (
                    <p className="font-semibold">{t("{amount} paid", { amount: rupees(bill.total) })}</p>
                  ) : (
                    <>
                      <p className="text-lg font-semibold">{t("{amount} due", { amount: rupees(bill.due) })}</p>
                      <p className="text-xs text-muted-foreground">
                        {t("of {total} · paid {paid}", { total: rupees(bill.total), paid: rupees(bill.received) })}
                      </p>
                    </>
                  )}
                </div>
              </div>
              {bill.payments.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-muted-foreground">{t("Payment history ({count})", { count: bill.payments.length })}</summary>
                  <ul className="mt-2 flex flex-col gap-1 pl-1 tabular-nums">
                    {bill.payments.map((payment) => (
                      <li key={payment.id} className="flex justify-between gap-3">
                        <span>
                          {dayName(dateOf(payment.at))} · {said(METHODS[payment.method])}
                        </span>
                        <span>{rupees(payment.amount)}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {bill.due > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  {takes && (
                    <Button kind="main" size="small" onClick={() => setPaying(bill)}>
                      {t("Record payment")}
                    </Button>
                  )}
                  {bill.reminder ? (
                    <a
                      href={bill.reminder}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-input px-2.5 text-sm hover:bg-secondary"
                    >
                      <BrandMark of="whatsapp" className="size-3.5" /> {t("Remind on WhatsApp")}
                    </a>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {one.phone ? t("This customer's phone number does not look valid.") : t("This customer has no phone number saved.")}
                    </span>
                  )}
                </div>
              )}
            </article>
          ))}
        </Card>
      )}
      {paying && <PayDialog orderId={paying.order_id} number={paying.number} onClose={() => setPaying(null)} />}
    </div>
  );
}
