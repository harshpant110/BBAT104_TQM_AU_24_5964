import { useState } from "react";
import { type Approval, type Figures, newKey, type Shift } from "../api";
import { useAct, useLive } from "../live";
import { OnTheSpot, onTheSpot } from "../OnTheSpot";
import { Actions, Button, BY_HAND, Choice, dayName, Dialog, Field, Form, inRupees, Loading, Mark, METHODS, MoneyField, PageHead, paise, PdfLink, post, Problem, Rows, rupees, Section, Segments, Sum, USUAL, when } from "../ui";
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
      <PageHead title="My till">{shift && <Mark tone={shift.status === "counted" ? "quiet" : "good"}>{{ open: "Open", counted: "Waiting for approval", recount: "Count again", closed: "Closed" }[shift.status]}</Mark>}</PageHead>
      {data.day_closed && !shift && <p className="mb-6">The Manager has closed today, so no till can open.</p>}
      {!shift && !data.day_closed && <OpenTill key={data.handed_over?.amount} needed={data.cash_needs_till} from={data.handed_over} />}
      {shift && (
        <div className="mb-10 grid items-start gap-x-12 gap-y-8 md:grid-cols-2">
          <section aria-label="Cash in the drawer">
            <h2>Cash that should be in the drawer</h2>
            <p className="mb-1 text-4xl font-semibold">{rupees(shift.expected_cash)}</p>
            <p className="mb-4 text-quiet">Opened {when(shift.opened_at)}</p>
            <CashSum shift={shift} />
            {shift.status === "recount" && last && (
              <p role="alert" className="mt-4 rounded-md border border-bad px-3 py-2 text-bad">
                {last.reviewed_by} asks you to count again: “{last.review_note}”
              </p>
            )}
            {shift.status === "counted" && last && (
              <p className="mt-4">
                You counted {rupees(last.counted)}. {difference(last.difference)} A Manager checks it now.
              </p>
            )}
            {shift.status !== "counted" && (
              <div className="mt-5 flex flex-wrap gap-2">
                <Button onClick={() => setDoing("in")}>Put cash in</Button>
                <Button onClick={() => setDoing("out")}>Take cash out</Button>
                <Button kind="main" onClick={() => setDoing("count")}>
                  Count and close
                </Button>
              </div>
            )}
          </section>
          <MethodTable shift={shift} />
        </div>
      )}
      {shift && shift.moves.length > 0 && (
        <Section title="Cash put in and taken out">
          <Moves shift={shift} />
        </Section>
      )}
      <Section title="Your bills today">
        {data.today.bills || data.today.collected ? (
          <div className="grid gap-x-12 gap-y-8 md:grid-cols-2">
            <Sum
              parts={[
                ["Bills issued", data.today.bills],
                ["Billed", rupees(data.today.sold.total)],
                data.today.outstanding > 0 && ["Still to be paid", rupees(data.today.outstanding)],
                data.today.refunds.count > 0 && ["Refunds", rupees(data.today.refunds.amount)],
              ]}
            />
            <Collected figures={data.today} />
          </div>
        ) : (
          <p className="text-quiet">None yet.</p>
        )}
      </Section>
      {data.earlier.length > 0 && (
        <Section title="Earlier tills">
          <ClosedTills tills={data.earlier} />
        </Section>
      )}
      {(doing === "in" || doing === "out") && <MoveCash out={doing === "out"} onClose={() => setDoing(null)} />}
      {doing === "count" && shift && <Count shift={shift} till={data} onClose={() => setDoing(null)} />}
    </>
  );
}

const difference = (amount: number) => (amount === 0 ? "It matches." : amount < 0 ? `${rupees(-amount)} is missing.` : `${rupees(amount)} is too much.`);

function OpenTill({ needed, from }: { needed: boolean; from: MyTill["handed_over"] }) {
  const open = useAct((values: Record<string, string>) => post("till/open", { opening_cash: paise(values.opening_cash) }));
  return (
    <Form className="mb-10 grid max-w-sm gap-4" onSubmit={(values) => open.mutate(values)}>
      <p className="text-quiet">{needed ? "You can take cash once your till is open." : "Open a till to keep track of your cash."}</p>
      {from && (
        <p>
          {from.from} hands you the drawer with {rupees(from.amount)} in it, and the bills that are still open. Count the cash before you say yes.
        </p>
      )}
      <MoneyField label="Cash in the drawer now" name="opening_cash" defaultValue={from ? inRupees(from.amount) : ""} error={open.error} />
      <Problem error={open.error} />
      <Button type="submit" kind="main" disabled={open.isPending}>
        Open my till
      </Button>
    </Form>
  );
}

export function CashSum({ shift }: { shift: Shift }) {
  const { cash } = shift.by_method;
  return (
    <Sum
      parts={[
        [shift.taken_over ? `Cash at the start, from ${shift.taken_over.from}` : "Cash at the start", rupees(shift.opening_cash)],
        shift.taken_over && shift.taken_over.amount !== shift.opening_cash && ["Handed over were", rupees(shift.taken_over.amount)],
        ["Cash payments", rupees(cash.taken)],
        cash.tips > 0 && ["Tips in cash", rupees(cash.tips)],
        cash.refunded > 0 && ["Cash refunds", `−${rupees(cash.refunded)}`],
        shift.cash_in > 0 && ["Put in", rupees(shift.cash_in)],
        shift.cash_out > 0 && ["Taken out", `−${rupees(shift.cash_out)}`],
      ]}
      total={["Should be in the drawer", rupees(shift.expected_cash)]}
    />
  );
}

export function MethodTable({ shift }: { shift: Shift }) {
  return (
    <Rows
      head={["Paid by", "Payments", "Taken", "Given back"]}
      right={[1, 2, 3]}
      rows={BY_HAND.filter((method) => USUAL.includes(method) || shift.by_method[method].count || shift.by_method[method].refunded).map((method) => {
        const row = shift.by_method[method];
        return [METHODS[method], row.count, rupees(row.taken), row.refunded ? rupees(row.refunded) : ""];
      })}
    />
  );
}

const Moves = ({ shift }: { shift: Shift }) => (
  <Rows head={["When", "Reason", "Amount"]} right={[2]} rows={shift.moves.map((move) => [when(move.at), move.reason, `${move.is_out ? "−" : ""}${rupees(move.amount)}`])} />
);

function MoveCash({ out, onClose }: { out: boolean; onClose: () => void }) {
  const [key] = useState(newKey);
  const [asked, setAsked] = useState<Approval | null>(null);
  const move = useAct(
    (values: Record<string, string>) => post<{ asked: Approval | null }>("till/cash", { key, is_out: out, amount: paise(values.amount), reason: values.reason, ...onTheSpot(values) }),
    (result) => (result.asked?.status === "waiting" ? setAsked(result.asked) : onClose()),
  );
  return (
    <Dialog title={out ? "Take cash out" : "Put cash in"} onClose={onClose}>
      {asked ? (
        <>
          <p className="mb-4">Asked. Take the cash only after a Manager approves it; you are told here.</p>
          <div className="flex justify-end">
            <Button kind="main" onClick={onClose}>
              Done
            </Button>
          </div>
        </>
      ) : (
        <Form className="grid gap-4" onSubmit={(values) => move.mutate(values)}>
          <MoneyField label="Amount" name="amount" error={move.error} />
          <Field label="What for" name="reason" autoComplete="off" error={move.error} hint={out ? "Taking cash out always needs approval." : "For example: more change from the bank."} />
          {out && <OnTheSpot error={move.error} />}
          <Problem error={move.error} />
          <Actions onClose={onClose} busy={move.isPending} label={out ? "Ask to take it out" : "Put it in"} />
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
    <Dialog title="Count and close" onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => count.mutate(values)}>
        {till.open_bills.length > 0 && (
          <p className="rounded-md border border-accent px-3 py-2">
            Not paid yet: {till.open_bills.map((bill) => `${bill.place}${bill.due ? ` (${rupees(bill.due)})` : ""}`).join(", ")}. Finish them first, or hand them over.
          </p>
        )}
        <MoneyField label="Cash you counted" name="counted" value={counted} onChange={(event) => setCounted(event.target.value)} error={count.error} hint={`There should be ${rupees(shift.expected_cash)}.`} />
        {amount !== null && <p aria-live="polite" className={amount === shift.expected_cash ? "text-good" : "text-bad"}>{difference(amount - shift.expected_cash)}</p>}
        <Field label="Note (optional)" name="note" autoComplete="off" error={count.error} />
        {till.cashiers.length > 0 && (
          <Choice label="Who takes the drawer over (optional)" name="next_cashier_id" defaultValue="" error={count.error} hint="They start with this cash and finish your open bills, once a Manager approves the count.">
            <option value="">Nobody</option>
            {till.cashiers.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </Choice>
        )}
        <Problem error={count.error} />
        <Actions onClose={onClose} busy={count.isPending} label="Send to the Manager" />
        <p className="text-base text-quiet">After this you cannot take cash until you open a new till.</p>
      </Form>
    </Dialog>
  );
}

export const ClosedTills = ({ tills }: { tills: Shift[] }) => (
  <Rows
    head={["Day", "Cashier", "Should be", "Counted", "Difference", "Checked by", ""]}
    right={[2, 3, 4]}
    empty="No closed tills."
    rows={tills.map((till) => {
      const last = till.counts.at(-1);
      return [
        dayName(till.day),
        till.cashier,
        last ? rupees(last.expected) : "",
        last ? rupees(last.counted) : "",
        last && (last.difference ? <span className="font-semibold text-bad">{rupees(last.difference)}</span> : "None"),
        <>
          {last?.reviewed_by}
          {last?.review_note && <span className="block text-base text-quiet">“{last.review_note}”</span>}
        </>,
        <span className="flex gap-3">
          <a className="text-accent underline" href={`/api/tills/${till.id}/report.pdf`} target="_blank" rel="noreferrer">
            Report
          </a>
          <a className="text-accent underline" href={`/api/tills/${till.id}/settlement.xlsx`}>
            Excel
          </a>
        </span>,
      ];
    })}
  />
);

const today = () => new Date().toLocaleDateString("en-CA");

/** Every cashier's till: running, waiting to be checked, and the history of differences. */
export function TillsScreen() {
  const [since, setSince] = useState(() => new Date(Date.now() - 6 * 86_400_000).toLocaleDateString("en-CA"));
  const [until, setUntil] = useState(today);
  const [only, setOnly] = useState<"all" | "different">("all");
  const { data, error } = useLive<{ running: Shift[]; closed: Shift[] }>(`tills?since=${since}&until=${until}`, { keep: true });
  const closed = data?.closed.filter((till) => only === "all" || till.difference) ?? [];
  const short = closed.reduce((sum, till) => sum + (till.difference ?? 0), 0);
  return (
    <>
      <PageHead title="Tills" />
      {data?.running.length === 0 && <p className="mb-8 text-quiet">No till is open.</p>}
      <div className="grid gap-6">{data?.running.map((till) => <Running key={`${till.id}-${till.counts.length}`} till={till} />)}</div>
      <Section title="Closed tills">
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <Field label="From" name="since" type="date" value={since} onChange={(event) => setSince(event.target.value)} error={error} />
          <Field label="Until" name="until" type="date" value={until} onChange={(event) => setUntil(event.target.value)} />
          <Segments
            label="Which tills"
            value={only}
            onChange={setOnly}
            options={[
              { value: "all", name: "All" },
              { value: "different", name: "With a difference" },
            ]}
          />
        </div>
        {!data ? (
          <Loading error={error} />
        ) : (
          <>
            <ClosedTills tills={closed} />
            {short !== 0 && <p className="mt-3">Together: {difference(short)}</p>}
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
    <section aria-label={`Till of ${till.cashier}`} className="mb-4 rounded-lg border border-line bg-panel p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2>{till.cashier}</h2>
        <Mark tone={toCheck ? "accent" : "quiet"}>{{ open: "Open", counted: "Counted, check it", recount: "Counting again", closed: "Closed" }[till.status]}</Mark>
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
          Counted {rupees(count.counted)} at {when(count.counted_at)}. {difference(count.difference)}
          {count.review_note && ` ${count.reviewed_by}: “${count.review_note}”`}
        </p>
      ))}
      {toCheck && (
        <div className="mt-6 grid gap-4 border-t border-line pt-5">
          <p className="text-lg">
            Counted <strong>{rupees(last.counted)}</strong>. <span className={last.difference ? "font-semibold text-bad" : "text-good"}>{difference(last.difference)}</span>
            {last.note && <span className="block text-base">“{last.note}”</span>}
            {last.next_cashier && <span className="block text-base">{last.next_cashier} takes the drawer and the open bills over.</span>}
          </p>
          {till.can_decide ? (
            <>
              <div className="max-w-md">
                <Field label={last.difference ? "What you found out" : "Note (needed to send it back)"} name="note" value={note} onChange={(event) => setNote(event.target.value)} autoComplete="off" error={decide.error} />
              </div>
              <Problem error={decide.error} />
              <div className="flex flex-wrap gap-2">
                <Button kind="main" disabled={decide.isPending} onClick={() => decide.mutate(true)}>
                  Approve and close
                </Button>
                <Button disabled={decide.isPending} onClick={() => decide.mutate(false)}>
                  Send back to count again
                </Button>
                <PdfLink path={`tills/${till.id}/report.pdf`}>Report</PdfLink>
                <SheetLinks all={`tills/${till.id}/settlement`} />
              </div>
            </>
          ) : (
            <p className="text-quiet">Someone else has to check your own till.</p>
          )}
        </div>
      )}
    </section>
  );
}
