import { useState } from "react";
import { Link } from "react-router";
import { type Method, newKey } from "../api";
import { useAct, useLive } from "../live";
import { paidHere, usePrinterHere } from "../printing";
import { useMe } from "../session";
import { linkLook } from "../sheet";
import { Actions, Button, BY_HAND, Choice, dayName, Dialog, Field, Form, inRupees, Loading, Mark, METHODS, MoneyField, PageHead, paise, post, Problem, Rows, rupees, Segments, when } from "../ui";
import { said, t } from "../words";

type State = "" | "unpaid" | "part_paid" | "paid";
type Owed = {
  owed: number;
  known: number;
  people: {
    key: number;
    /** Empty for the Owner, who never sees who the guests are. */
    name: string;
    phone: string;
    owed: number;
    /** Opens WhatsApp with the message written. */
    reminder: string;
    bills: OwedBill[];
  }[];
};
type OwedBill = {
  id: number;
  number: string;
  day: string;
  place: string;
  total: number;
  received: number;
  due: number;
  on_account: boolean;
  payments: { id: number; at: string; method: Method; amount: number; by: string }[];
};

/** Bills that are not fully paid, by guest, with what was paid already. */
export function OwedScreen() {
  const [state, setState] = useState<State>("");
  const [since, setSince] = useState("");
  const [until, setUntil] = useState("");
  const [text, setText] = useState("");
  const [who, setWho] = useState("");
  const [paying, setPaying] = useState<OwedBill | null>(null);
  const takes = useMe().permissions.includes("take_payments");
  const { data, error } = useLive<Owed>(`owed?${new URLSearchParams({ state, text, ...(since && { since }), ...(until && { until }) })}`, { keep: true });
  const nameOf = (person: Owed["people"][number]) => person.name || person.phone || t("Without a name");
  const people = data?.people.filter((person) => !who || String(person.key) === who) ?? [];
  return (
    <>
      <PageHead title={t("Money owed")} />
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <Segments
          label={t("Which bills")}
          value={state}
          onChange={setState}
          options={[
            { value: "", name: t("All open") },
            { value: "unpaid", name: t("Nothing paid") },
            { value: "part_paid", name: t("Part paid") },
            { value: "paid", name: t("Paid since") },
          ]}
        />
        <Field label={t("Name, phone or bill")} name="text" value={text} maxLength={60} autoComplete="off" onChange={(event) => setText(event.target.value)} />
        {(who || (data?.people.length ?? 0) > 1) && (
          <Choice label={t("One guest")} name="who" value={who} onChange={(event) => setWho(event.target.value)}>
            <option value="">{t("Everybody")}</option>
            {data?.people.map((person) => (
              <option key={person.key} value={person.key}>
                {nameOf(person)}
              </option>
            ))}
          </Choice>
        )}
        <Field label={t("From")} name="since" type="date" value={since} onChange={(event) => setSince(event.target.value)} error={error} />
        <Field label={t("Until")} name="until" type="date" value={until} onChange={(event) => setUntil(event.target.value)} />
      </div>
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          {state !== "paid" && (
            <p className="mb-6 text-xl">
              <strong>{rupees(data.owed)}</strong> {t("is owed{known}.", { known: data.known > 0 && t(" by {known} known {guests}", { known: data.known, guests: data.known === 1 ? t("guest") : t("guests") }) })}
            </p>
          )}
          {people.length === 0 && <p className="text-quiet">{t("No such bills.")}</p>}
          {people.map((person) => (
            <section key={person.key} aria-label={person.name || t("Without a name")} className="mb-8">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <h2>
                  {person.name || (person.phone ? person.phone : t("Without a name"))}
                  {person.name && person.phone && <span className="ml-3 text-base font-normal text-quiet">{person.phone}</span>}
                </h2>
                <span className="flex flex-wrap items-center gap-3">
                  {person.owed > 0 && <strong className="text-lg tabular-nums">{rupees(person.owed)}</strong>}
                  {person.reminder && (
                    <a href={person.reminder} target="_blank" rel="noreferrer" className={linkLook}>
                      {t("Remind on WhatsApp")}
                    </a>
                  )}
                </span>
              </div>
              <Rows
                head={[t("Bill"), t("Day"), t("Where"), t("Total"), t("Paid"), t("Still open"), ""]}
                right={[3, 4, 5]}
                rows={person.bills.map((bill) => [
                  <Link key="bill" to={`/bills/${bill.id}`} className="text-accent underline">
                    {bill.number}
                  </Link>,
                  dayName(bill.day),
                  said(bill.place),
                  rupees(bill.total),
                  <span key="paid">
                    {rupees(bill.received)}
                    {bill.payments.map((payment) => (
                      <span key={payment.id} className="block text-base text-quiet">
                        {t("{amount}, {method}, {at}", { amount: rupees(payment.amount), method: said(METHODS[payment.method]), at: when(payment.at) })}
                      </span>
                    ))}
                  </span>,
                  rupees(bill.due),
                  <span key="do" className="flex flex-wrap items-center justify-end gap-2">
                    {bill.on_account && <Mark>{t("Pays later")}</Mark>}
                    {takes && bill.due > 0 && (
                      <Button aria-label={t("Record a payment for {number}", { number: bill.number })} onClick={() => setPaying(bill)}>
                        {t("Record a payment")}
                      </Button>
                    )}
                  </span>,
                ])}
              />
            </section>
          ))}
        </>
      )}
      {paying && <Collect bill={paying} onClose={() => setPaying(null)} />}
    </>
  );
}

/** The guest pays an old bill, or a part of it. Whoever takes the money takes the bill over. */
function Collect({ bill, onClose }: { bill: OwedBill; onClose: () => void }) {
  const [key] = useState(newKey);
  const printer = usePrinterHere();
  const pay = useAct(
    async (values: Record<string, string>) => {
      await post(`bills/${bill.id}/take-over`);
      return post(`bills/${bill.id}/payments`, { key, method: values.method, amount: paise(values.amount), tip: 0, tendered: null, reference: values.reference, gift_code: "" });
    },
    () => {
      paidHere(bill.id, printer);
      onClose();
    },
  );
  return (
    <Dialog title={t("Payment for {number}", { number: bill.number })} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => pay.mutate(values)}>
        <Choice label={t("Paid by")} name="method" defaultValue="upi" error={pay.error}>
          {BY_HAND.map((method) => (
            <option key={method} value={method}>
              {said(METHODS[method])}
            </option>
          ))}
        </Choice>
        <MoneyField label={t("Amount")} name="amount" defaultValue={inRupees(bill.due)} error={pay.error} hint={t("{due} is still open.", { due: rupees(bill.due) })} />
        <Field label={t("Reference (optional)")} name="reference" autoComplete="off" maxLength={60} error={pay.error} />
        <Problem error={pay.error} />
        {pay.error?.code === "no_till" && (
          <Link to="/till" className="text-accent underline">
            {t("Open your till")}
          </Link>
        )}
        <Actions onClose={onClose} busy={pay.isPending} label={t("The money is here")} />
      </Form>
    </Dialog>
  );
}

