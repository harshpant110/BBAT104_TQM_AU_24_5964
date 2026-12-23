import { useState } from "react";
import { Link } from "react-router";
import { useLive } from "../live";
import { linkLook } from "../sheet";
import { dayName, Field, Loading, Mark, PageHead, Rows, rupees, Segments } from "../ui";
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
    bills: { id: number; number: string; day: string; place: string; total: number; received: number; due: number; on_account: boolean }[];
  }[];
};

/** Bills that are not fully paid, by guest. Collecting is an ordinary payment on the bill. */
export function OwedScreen() {
  const [state, setState] = useState<State>("");
  const [since, setSince] = useState("");
  const [until, setUntil] = useState("");
  const [text, setText] = useState("");
  const { data, error } = useLive<Owed>(`owed?${new URLSearchParams({ state, text, ...(since && { since }), ...(until && { until }) })}`, { keep: true });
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
          {data.people.length === 0 && <p className="text-quiet">{t("No such bills.")}</p>}
          {data.people.map((person) => (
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
                  rupees(bill.received),
                  rupees(bill.due),
                  bill.on_account && <Mark key="later">{t("Pays later")}</Mark>,
                ])}
              />
            </section>
          ))}
        </>
      )}
    </>
  );
}

