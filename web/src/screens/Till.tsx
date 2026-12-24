import { useState } from "react";
import { type Approval, type Figures, newKey, type Shift } from "../api";
import { useAct, useLive } from "../live";
import { OnTheSpot, onTheSpot } from "../OnTheSpot";
import { Actions, Button, BY_HAND, Choice, dayName, Dialog, Field, Form, inRupees, Loading, Mark, METHODS, MoneyField, PageHead, paise, PdfLink, post, Problem, Rows, rupees, Section, Segments, Sum, USUAL, when } from "../ui";
import { said, t, workingDay } from "../words";
import { OpenDrawer, useDrawer } from "../printing";
import { SheetLinks } from "../sheet";
import { Collected } from "./Reports";

type MyTill = {
  shift: Shift | null;
  /** Another cashier passed their drawer on to this one. */
  handed_over: { from: string; amount: number } | null;
  open_bills: { id: number; order_id: number; place: string; number: string; due: number }[];
  cashiers: { id: number; name: string }[];
  today: Figures; earlier: Shift[];
  cash_needs_till: boolean;
  day_closed: boolean;
};

/** The cashier's own drawer: open it, see what should be in it, count it. */
export function TillScreen() {
  const { data, error } = useLive<MyTill>("till");
  const [doing, setDoing] = useState<"in" | "out" | "count" | null>(null);
  if (!data) return <Loading error={error} />;
  const { shift } = data;
  const last = shift?.counts.at(-1);
  return (
    <>
      <PageHead title={t("My till")}>{shift && <Mark tone={shift.status === "counted" ? "quiet" : "good"}>{{ open: t("Open"), counted: t("Waiting for approval"), recount: t("Count again"), closed: t("Closed") }[shift.status]}</Mark>}</PageHead>
      {data.day_closed && !shift && <p className="mb-6">{t("The Manager has closed today, so no till can open.")}</p>}
      {!shift && !data.day_closed && <OpenTill key={data.handed_over?.amount} needed={data.cash_needs_till} from={data.handed_over} />}
      {shift && (
        <div className="mb-10 grid items-start gap-x-12 gap-y-8 md:grid-cols-2">
          <section aria-label={t("Cash in the drawer")}>
            <h2>{t("Cash that should be in the drawer")}</h2>
            <p className="mb-1 text-4xl font-semibold">{rupees(shift.expected_cash)}</p>
            <p className="mb-4 text-quiet">{t("Opened {opened_at}", { opened_at: when(shift.opened_at) })}</p>
            <CashSum shift={shift} />
            {shift.status === "recount" && last && (
              <p role="alert" className="mt-4 rounded-md border border-bad px-3 py-2 text-bad">
                {t("{reviewed_by} asks you to count again: “{review_note}”", { reviewed_by: last.reviewed_by, review_note: last.review_note })}
              </p>
            )}
            {shift.status === "counted" && last && (
              <p className="mt-4">
                {t("You counted {counted}. {difference} A Manager checks it now.", { counted: rupees(last.counted), difference: difference(last.difference) })}
              </p>
            )}
            {shift.status !== "counted" && (
              <div className="mt-5 flex flex-wrap gap-2">
                <Button onClick={() => setDoing("in")}>{t("Put cash in")}</Button>
                <Button onClick={() => setDoing("out")}>{t("Take cash out")}</Button>
                <OpenDrawer />
                <Button kind="main" onClick={() => setDoing("count")}>
                  {t("Count and close")}
                </Button>
              </div>
            )}
          </section>
          <MethodTable shift={shift} />
        </div>
      )}
      {shift && shift.moves.length > 0 && (
        <Section title={t("Cash put in and taken out")}>
          <Moves shift={shift} />
        </Section>
      )}
      <Section title={t("Your bills today")}>
        {data.today.bills || data.today.collected ? (
          <div className="grid gap-x-12 gap-y-8 md:grid-cols-2">
            <Sum
              parts={[
                [t("Bills issued"), data.today.bills],
                [t("Billed"), rupees(data.today.sold.total)],
                data.today.outstanding > 0 && [t("Still to be paid"), rupees(data.today.outstanding)],
                data.today.refunds.count > 0 && [t("Refunds"), rupees(data.today.refunds.amount)],
              ]}
            />
            <Collected figures={data.today} />
          </div>
        ) : (
          <p className="text-quiet">{t("None yet.")}</p>
        )}
      </Section>
      {data.earlier.length > 0 && (
        <Section title={t("Earlier tills")}>
          <ClosedTills tills={data.earlier} />
        </Section>
      )}
      {(doing === "in" || doing === "out") && <MoveCash out={doing === "out"} onClose={() => setDoing(null)} />}
      {doing === "count" && shift && <Count shift={shift} till={data} onClose={() => setDoing(null)} />}
    </>
  );
}

const difference = (amount: number) => (amount === 0 ? t("It matches.") : amount < 0 ? t("{amount} is missing.", { amount: rupees(-amount) }) : t("{amount} is too much.", { amount: rupees(amount) }));

function OpenTill({ needed, from }: { needed: boolean; from: MyTill["handed_over"] }) {
  const open = useAct((values: Record<string, string>) => post("till/open", { opening_cash: paise(values.opening_cash) }));
  return (
    <Form className="mb-10 grid max-w-sm gap-4" onSubmit={(values) => open.mutate(values)}>
      <p className="text-quiet">{needed ? t("You can take cash once your till is open.") : t("Open a till to keep track of your cash.")}</p>
      {from && (
        <p>
          {t("{from} hands you the drawer with {amount} in it, and the bills that are still open. Count the cash before you say yes.", { from: from.from, amount: rupees(from.amount) })}
        </p>
      )}
      <MoneyField label={t("Cash in the drawer now")} name="opening_cash" defaultValue={from ? inRupees(from.amount) : ""} error={open.error} />
      <Problem error={open.error} />
      <Button type="submit" kind="main" disabled={open.isPending}>
        {t("Open my till")}
      </Button>
    </Form>
  );
}

export function CashSum({ shift }: { shift: Shift }) {
  const { cash } = shift.by_method;
  return (
    <Sum
      parts={[
        [shift.taken_over ? t("Cash at the start, from {from}", { from: shift.taken_over.from }) : t("Cash at the start"), rupees(shift.opening_cash)],
        shift.taken_over && shift.taken_over.amount !== shift.opening_cash && [t("Handed over were"), rupees(shift.taken_over.amount)],
        [t("Cash payments"), rupees(cash.taken)],
        cash.tips > 0 && [t("Tips in cash"), rupees(cash.tips)],
        cash.refunded > 0 && [t("Cash refunds"), `−${rupees(cash.refunded)}`],
        shift.cash_in > 0 && [t("Put in"), rupees(shift.cash_in)],
        shift.cash_out > 0 && [t("Taken out"), `−${rupees(shift.cash_out)}`],
      ]}
      total={[t("Should be in the drawer"), rupees(shift.expected_cash)]}
    />
  );
}

export function MethodTable({ shift }: { shift: Shift }) {
  return (
    <Rows
      head={[t("Paid by"), t("Payments"), t("Taken"), t("Given back")]}
      right={[1, 2, 3]}
      rows={BY_HAND.filter((method) => USUAL.includes(method) || shift.by_method[method].count || shift.by_method[method].refunded).map((method) => {
        const row = shift.by_method[method];
        return [said(METHODS[method]), row.count, rupees(row.taken), row.refunded ? rupees(row.refunded) : ""];
      })}
    />
  );
}

const Moves = ({ shift }: { shift: Shift }) => (
  <Rows head={[t("When"), t("Reason"), t("Amount")]} right={[2]} rows={shift.moves.map((move) => [when(move.at), move.reason, `${move.is_out ? "−" : ""}${rupees(move.amount)}`])} />
);

function MoveCash({ out, onClose }: { out: boolean; onClose: () => void }) {
  const [key] = useState(newKey);
  const [asked, setAsked] = useState<Approval | null>(null);
  const openDrawer = useDrawer();
  const move = useAct(
    (values: Record<string, string>) => post<{ asked: Approval | null }>("till/cash", { key, is_out: out, amount: paise(values.amount), reason: values.reason, ...onTheSpot(values) }),
    (result) => {
      openDrawer();
      if (result.asked?.status === "waiting") setAsked(result.asked);
      else onClose();
    },
  );
  return (
    <Dialog title={out ? t("Take cash out") : t("Put cash in")} onClose={onClose}>
      {asked ? (
        <>
          <p className="mb-4">{t("Asked. Take the cash only after a Manager approves it; you are told here.")}</p>
          <div className="flex justify-end">
            <Button kind="main" onClick={onClose}>
              {t("Done")}
            </Button>
          </div>
        </>
      ) : (
        <Form className="grid gap-4" onSubmit={(values) => move.mutate(values)}>
          <MoneyField label={t("Amount")} name="amount" error={move.error} />
          <Field label={t("What for")} name="reason" autoComplete="off" error={move.error} hint={out ? t("Taking cash out always needs approval.") : t("For example: more change from the bank.")} />
          {out && <OnTheSpot error={move.error} />}
          <Problem error={move.error} />
          <Actions onClose={onClose} busy={move.isPending} label={out ? t("Ask to take it out") : t("Put it in")} />
        </Form>
      )}
    </Dialog>
  );
}

function Count({ shift, till, onClose }: { shift: Shift; till: MyTill; onClose: () => void }) {
  const [counted, setCounted] = useState("");
  const count = useAct((values: Record<string, string>) => post("till/count", { counted: paise(values.counted), note: values.note, next_cashier_id: Number(values.next_cashier_id) || null }), onClose);
  const amount = paise(counted);
  return (
    <Dialog title={t("Count and close")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => count.mutate(values)}>
        {till.open_bills.length > 0 && (
          <p className="rounded-md border border-accent px-3 py-2">
            {t("Not paid yet: {open_bills}. Finish them first, or hand them over.", { open_bills: till.open_bills.map((bill) => `${said(bill.place)}${bill.due ? ` (${rupees(bill.due)})` : ""}`).join(", ") })}
          </p>
        )}
        <MoneyField label={t("Cash you counted")} name="counted" value={counted} onChange={(event) => setCounted(event.target.value)} error={count.error} hint={t("There should be {expected_cash}.", { expected_cash: rupees(shift.expected_cash) })} />
        {amount !== null && <p aria-live="polite" className={amount === shift.expected_cash ? "text-good" : "text-bad"}>{difference(amount - shift.expected_cash)}</p>}
        <Field label={t("Note (optional)")} name="note" autoComplete="off" error={count.error} />
        {till.cashiers.length > 0 && (
          <Choice label={t("Who takes the drawer over (optional)")} name="next_cashier_id" defaultValue="" error={count.error} hint={t("They start with this cash and finish your open bills, once a Manager approves the count.")}>
            <option value="">{t("Nobody")}</option>
            {till.cashiers.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </Choice>
        )}
        <Problem error={count.error} />
        <Actions onClose={onClose} busy={count.isPending} label={t("Send to the Manager")} />
        <p className="text-base text-quiet">{t("After this you cannot take cash until you open a new till.")}</p>
      </Form>
    </Dialog>
  );
}

export const ClosedTills = ({ tills }: { tills: Shift[] }) => (
  <Rows
    head={[t("Day"), t("Cashier"), t("Should be"), t("Counted"), t("Difference"), t("Checked by"), ""]}
    right={[2, 3, 4]}
    empty={t("No closed tills.")}
    rows={tills.map((till) => {
      const last = till.counts.at(-1);
      return [
        dayName(till.day),
        till.cashier,
        last ? rupees(last.expected) : "",
        last ? rupees(last.counted) : "",
        last && (last.difference ? <span className="font-semibold text-bad">{rupees(last.difference)}</span> : t("None")),
        <>
          {last?.reviewed_by}
          {last?.review_note && <span className="block text-base text-quiet">“{last.review_note}”</span>}
        </>,
        <span className="flex gap-3">
          <a className="text-accent underline" href={`/api/tills/${till.id}/report.pdf`} target="_blank" rel="noreferrer">
            {t("Report")}
          </a>
          <a className="text-accent underline" href={`/api/tills/${till.id}/settlement.xlsx`}>
            {t("Excel")}
          </a>
        </span>,
      ];
    })}
  />
);

/** Every cashier's till: running, waiting to be checked, and the history of differences. */
export function TillsScreen() {
  const [since, setSince] = useState(() => workingDay(-6));
  const [until, setUntil] = useState(() => workingDay());
  const [only, setOnly] = useState<"all" | "different">("all");
  const { data, error } = useLive<{ running: Shift[]; closed: Shift[] }>(`tills?since=${since}&until=${until}`, { keep: true });
  const closed = data?.closed.filter((till) => only === "all" || till.difference) ?? [];
  const short = closed.reduce((sum, till) => sum + (till.difference ?? 0), 0);
  return (
    <>
      <PageHead title={t("Tills")} />
      {data?.running.length === 0 && <p className="mb-8 text-quiet">{t("No till is open.")}</p>}
      <div className="grid gap-6">{data?.running.map((till) => <Running key={`${till.id}-${till.counts.length}`} till={till} />)}</div>
      <Section title={t("Closed tills")}>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <Field label={t("From")} name="since" type="date" value={since} onChange={(event) => setSince(event.target.value)} error={error} />
          <Field label={t("Until")} name="until" type="date" value={until} onChange={(event) => setUntil(event.target.value)} />
          <Segments
            label={t("Which tills")}
            value={only}
            onChange={setOnly}
            options={[
              { value: "all", name: t("All") },
              { value: "different", name: t("With a difference") },
            ]}
          />
        </div>
        {!data ? (
          <Loading error={error} />
        ) : (
          <>
            <ClosedTills tills={closed} />
            {short !== 0 && <p className="mt-3">{t("Together: {short}", { short: difference(short) })}</p>}
          </>
        )}
      </Section>
    </>
  );
}

function Running({ till }: { till: Shift }) {
  const last = till.counts.at(-1);
  const [note, setNote] = useState("");
  const decide = useAct((approve: boolean) => post(`tills/counts/${last!.id}/decide`, { approve, note }));
  const toCheck = till.status === "counted" && last;
  return (
    <section aria-label={t("Till of {cashier}", { cashier: till.cashier })} className="mb-4 rounded-lg border border-line bg-panel p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2>{till.cashier}</h2>
        <Mark tone={toCheck ? "accent" : "quiet"}>{{ open: t("Open"), counted: t("Counted, check it"), recount: t("Counting again"), closed: t("Closed") }[till.status]}</Mark>
      </div>
      <div className="grid items-start gap-x-12 gap-y-6 md:grid-cols-2">
        <CashSum shift={till} />
        <MethodTable shift={till} />
      </div>
      {till.moves.length > 0 && (
        <div className="mt-6">
          <Moves shift={till} />
        </div>
      )}
      {till.counts.slice(0, toCheck ? -1 : undefined).map((count) => (
        <p key={count.id} className="mt-4 text-quiet">
          {t("Counted {counted} at {counted_at}. {difference}{review_note}", { counted: rupees(count.counted), counted_at: when(count.counted_at), difference: difference(count.difference), review_note: count.review_note && ` ${count.reviewed_by}: “${count.review_note}”` })}
        </p>
      ))}
      {toCheck && (
        <div className="mt-6 grid gap-4 border-t border-line pt-5">
          <p className="text-lg">
            {t("Counted")} <strong>{rupees(last.counted)}</strong>. <span className={last.difference ? "font-semibold text-bad" : "text-good"}>{difference(last.difference)}</span>
            {last.note && <span className="block text-base">“{last.note}”</span>}
            {last.next_cashier && <span className="block text-base">{t("{next_cashier} takes the drawer and the open bills over.", { next_cashier: last.next_cashier })}</span>}
          </p>
          {till.can_decide ? (
            <>
              <div className="max-w-md">
                <Field label={last.difference ? t("What you found out") : t("Note (needed to send it back)")} name="note" value={note} onChange={(event) => setNote(event.target.value)} autoComplete="off" error={decide.error} />
              </div>
              <Problem error={decide.error} />
              <div className="flex flex-wrap gap-2">
                <Button kind="main" disabled={decide.isPending} onClick={() => decide.mutate(true)}>
                  {t("Approve and close")}
                </Button>
                <Button disabled={decide.isPending} onClick={() => decide.mutate(false)}>
                  {t("Send back to count again")}
                </Button>
                <PdfLink path={`tills/${till.id}/report.pdf`}>{t("Report")}</PdfLink>
                <SheetLinks all={`tills/${till.id}/settlement`} />
              </div>
            </>
          ) : (
            <p className="text-quiet">{t("Someone else has to check your own till.")}</p>
          )}
        </div>
      )}
    </section>
  );
}

