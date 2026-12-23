import { useState } from "react";
import { Link, useParams } from "react-router";
import { type Approval, type Bill, call, type Method } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import {
  Actions, Button, Check, Choice, Dialog, Field, Form, inRupees, Loading, Mark, METHODS, MoneyField, OnTheSpot, onTheSpot, PageHead, paise, PdfLink, post, Problem, rupees,
  Section, Segments, when,
} from "../ui";
import { Asked } from "./Approvals";
import { placeOf } from "./Orders";

type Answer = { bill: Bill; asked: Approval | null };
type Doing = { what: "discount"; line?: Bill["lines"][number] } | { what: "refund" } | { what: "cancel" } | null;
const percentText = (value: string) => `${Number(value)}%`;

export function BillScreen() {
  const { billId } = useParams();
  const me = useMe();
  const { data: bill, error } = useLive<Bill>(`bills/${billId}`);
  const [doing, setDoing] = useState<Doing>(null);
  const takeOver = useAct(() => post(`bills/${billId}/take-over`));
  const dropDiscount = useAct((id: number) => post(`bills/${billId}/discounts/${id}/remove`));
  if (!bill) return <Loading error={error} />;

  const can = (code: string) => me.permissions.includes(code);
  const draft = bill.status === "draft";
  const paid = bill.status === "issued" && bill.due <= 0;
  const mine = bill.is_mine && can("take_payments");
  const close = () => setDoing(null);
  const waiting = bill.approvals.filter((approval) => approval.status === "waiting");
  return (
    <>
      <PageHead title={bill.number || `Bill for ${placeOf(bill.order)}`}>
        {bill.status === "cancelled" ? <Mark tone="bad">Cancelled</Mark> : draft ? <Mark>Not issued yet</Mark> : paid ? <Mark tone="good">Paid</Mark> : <Mark tone="accent">{rupees(bill.due)} to pay</Mark>}
      </PageHead>
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <Paper bill={bill} onDiscount={draft && mine && can("give_discounts") ? (line) => setDoing({ what: "discount", line }) : undefined} />

        <div>
          {!bill.is_mine && can("take_payments") && bill.status !== "cancelled" && !paid && (
            <div className="mb-8 rounded-lg border border-accent p-4">
              <p className="mb-3">{bill.cashier.name} is handling this bill, so only they can change it.</p>
              <Problem error={takeOver.error} />
              <Button disabled={takeOver.isPending} onClick={() => takeOver.mutate()}>
                Take it over
              </Button>
            </div>
          )}
          {waiting.map((approval) => (
            <Asked key={approval.id} approval={approval} />
          ))}
          {draft && mine && <Prepare key={bill.id} bill={bill} waiting={waiting.length > 0} onDiscount={can("give_discounts") ? () => setDoing({ what: "discount" }) : undefined} />}
          {bill.status === "issued" && bill.due > 0 && mine && <TakePayment key={bill.payments.length + bill.refunds.length} bill={bill} />}
          {bill.status === "cancelled" && <p className="mb-6">Cancelled: {bill.cancel_reason}</p>}
          {!draft && (
            <div className="mb-8 flex flex-wrap gap-2">
              <PdfLink path={`bills/${bill.id}/invoice.pdf`}>Print the bill</PdfLink>
              <PdfLink path={`bills/${bill.id}/invoice.pdf`} download>
                Download PDF
              </PdfLink>
            </div>
          )}

          {bill.discounts.length > 0 && (
            <Section title="Discounts">
              <ul className="divide-y divide-line">
                {bill.discounts.map((discount) => (
                  <li key={discount.id} className="flex items-center justify-between gap-3 py-2">
                    <span>
                      {rupees(discount.amount)} off {discount.on || "the whole bill"}
                      {discount.percent && ` (${percentText(discount.percent)})`}
                      <span className="block text-base text-quiet">
                        {discount.reason} · {discount.by}
                        {discount.approved_by && `, approved by ${discount.approved_by}`}
                      </span>
                    </span>
                    {draft && mine && (
                      <Button disabled={dropDiscount.isPending} onClick={() => dropDiscount.mutate(discount.id)} aria-label={`Remove the discount of ${rupees(discount.amount)}`}>
                        Remove
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              <Problem error={dropDiscount.error} />
            </Section>
          )}

          {bill.payments.length > 0 && (
            <Section title="Payments">
              <ul className="divide-y divide-line">
                {bill.payments.map((payment) => (
                  <li key={payment.id} className="flex justify-between gap-3 py-2">
                    <span>
                      {METHODS[payment.method]}
                      <span className="block text-base text-quiet">
                        {when(payment.at)} · {payment.by}
                        {payment.reference && ` · ${payment.reference}`}
                      </span>
                      {payment.tendered && payment.tendered > payment.amount + payment.tip && (
                        <span className="block text-base text-quiet">
                          Gave {rupees(payment.tendered)}, change {rupees(payment.tendered - payment.amount - payment.tip)}
                        </span>
                      )}
                    </span>
                    <span className="text-right font-semibold whitespace-nowrap tabular-nums">
                      {rupees(payment.amount)}
                      {payment.tip > 0 && <span className="block text-base font-normal text-quiet">and {rupees(payment.tip)} tip</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {bill.refunds.length > 0 && (
            <Section title="Refunds">
              <ul className="divide-y divide-line">
                {bill.refunds.map((refund) => (
                  <li key={refund.id} className="flex items-start justify-between gap-3 py-2">
                    <span>
                      {refund.lowers_bill ? "Refund" : "Payment undone"}, {METHODS[refund.method]}
                      <span className="block text-base text-quiet">
                        {refund.reason} · {when(refund.at)} · {refund.by}
                        {refund.approved_by && `, approved by ${refund.approved_by}`}
                      </span>
                      {refund.credit_note && (
                        <a className="text-accent underline" href={`/api/refunds/${refund.id}/credit-note.pdf`} target="_blank" rel="noreferrer">
                          Credit note {refund.credit_note}
                        </a>
                      )}
                    </span>
                    <span className="font-semibold whitespace-nowrap tabular-nums">−{rupees(refund.amount)}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {bill.status === "issued" && (
            <div className="flex flex-wrap gap-2">
              {bill.received > 0 && can("give_refunds") && <Button onClick={() => setDoing({ what: "refund" })}>Give money back</Button>}
              {bill.received === 0 && bill.refunds.every((refund) => !refund.lowers_bill) && (mine || can("cancel_bills")) && (
                <Button kind="danger" onClick={() => setDoing({ what: "cancel" })}>
                  Cancel this bill
                </Button>
              )}
            </div>
          )}
          {can("take_orders") && bill.status !== "issued" && (
            <Link to={`/orders/${bill.order.id}`} className="text-accent underline">
              Open order #{bill.order.id}
            </Link>
          )}
        </div>
      </div>
      {doing?.what === "discount" && <DiscountForm bill={bill} line={doing.line} onClose={close} />}
      {doing?.what === "refund" && <RefundForm bill={bill} onClose={close} />}
      {doing?.what === "cancel" && <CancelForm bill={bill} direct={can("cancel_bills")} onClose={close} />}
    </>
  );
}

/** The bill the way the guest gets it. */
function Paper({ bill, onDiscount }: { bill: Bill; onDiscount?: (line: Bill["lines"][number]) => void }) {
  const { figures } = bill;
  const row = "flex justify-between gap-6";
  return (
    <section aria-label="Bill" className="ticket">
      <p className="mb-3 flex justify-between gap-4 text-base">
        <span>
          {placeOf(bill.order)}
          <br />
          Order #{bill.order.id}, {bill.order.waiter.name}
        </span>
        <span className="text-right">
          {bill.number}
          <br />
          {bill.issued_at && when(bill.issued_at)}
        </span>
      </p>
      {(bill.customer_name || bill.customer_gstin) && (
        <p className="mb-3 text-base">
          {bill.customer_name} {bill.customer_phone}
          {bill.customer_gstin && <span className="block">GSTIN {bill.customer_gstin}</span>}
        </p>
      )}
      <ul className="border-y border-ground/30 py-2">
        {bill.lines.map((line) => (
          <li key={line.id} className="py-1.5">
            <span className={row}>
              <span>
                {line.quantity} × {line.name}
                {line.options.length > 0 && <span className="block text-base opacity-75">{line.options.map((option) => option.name).join(", ")}</span>}
              </span>
              <span className="tabular-nums">{rupees(line.amount)}</span>
            </span>
            {line.discount > 0 && (
              <span className={`${row} text-base`}>
                <span>Discount</span>
                <span className="tabular-nums">−{rupees(line.discount)}</span>
              </span>
            )}
            {onDiscount && (
              <button type="button" className="min-h-9 text-base underline" onClick={() => onDiscount(line)} aria-label={`Discount on ${line.name}`}>
                Discount
              </button>
            )}
          </li>
        ))}
      </ul>
      <dl className="mt-3 grid gap-1">
        <div className={row}>
          <dt>Dishes</dt>
          <dd className="tabular-nums">{rupees(figures.items_total)}</dd>
        </div>
        {figures.discount > 0 && (
          <div className={row}>
            <dt>Discounts</dt>
            <dd className="tabular-nums">−{rupees(figures.discount)}</dd>
          </div>
        )}
        {bill.taxes.flatMap((tax) =>
          (tax.igst ? ([["IGST", tax.igst, 1]] as const) : ([["CGST", tax.cgst, 2], ["SGST", tax.sgst, 2]] as const))
            .filter(([, amount]) => amount > 0)
            .map(([name, amount, parts]) => (
              <div key={`${name}${tax.rate}`} className={row}>
                <dt>
                  {name} {Number(tax.rate) / parts}% on {rupees(tax.taxable)}
                </dt>
                <dd className="tabular-nums">{rupees(amount)}</dd>
              </div>
            )),
        )}
        {figures.service_charge > 0 && (
          <div className={row}>
            <dt>Service charge {percentText(bill.service_charge_percent)}, voluntary</dt>
            <dd className="tabular-nums">{rupees(figures.service_charge)}</dd>
          </div>
        )}
        {figures.rounding !== 0 && (
          <div className={row}>
            <dt>Rounding</dt>
            <dd className="tabular-nums">{rupees(figures.rounding)}</dd>
          </div>
        )}
        <div className={`${row} mt-2 border-t border-ground/30 pt-2 text-2xl font-semibold`}>
          <dt>Total</dt>
          <dd className="tabular-nums">{rupees(figures.total)}</dd>
        </div>
        {bill.status === "issued" && bill.received !== 0 && bill.due > 0 && (
          <div className={row}>
            <dt>Paid so far</dt>
            <dd className="tabular-nums">{rupees(bill.received)}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

function Prepare({ bill, waiting, onDiscount }: { bill: Bill; waiting: boolean; onDiscount?: () => void }) {
  const save = useAct((values: Record<string, string>) =>
    call("PUT", `bills/${bill.id}`, {
      customer_name: values.customer_name,
      customer_phone: values.customer_phone,
      customer_gstin: values.customer_gstin,
      with_service_charge: bill.with_service_charge,
    }),
  );
  const charge = useAct((on: boolean) =>
    call("PUT", `bills/${bill.id}`, { customer_name: bill.customer_name, customer_phone: bill.customer_phone, customer_gstin: bill.customer_gstin, with_service_charge: on }),
  );
  const issue = useAct(() => post(`bills/${bill.id}/issue`, { total: bill.figures.total }));
  const unserved = bill.lines.filter((line) => line.status !== "served").length;
  return (
    <div className="mb-8 grid gap-6">
      {Number(bill.service_charge_percent) > 0 && (
        <Check
          label={`The guests agreed to a ${percentText(bill.service_charge_percent)} service charge`}
          hint="It is their choice. Ask first; it may never be added without their yes."
          checked={charge.isPending ? charge.variables : bill.with_service_charge}
          disabled={charge.isPending}
          onChange={(event) => charge.mutate(event.target.checked)}
        />
      )}
      <details open={Boolean(bill.customer_name || bill.customer_gstin) || undefined}>
        <summary className="min-h-11 py-2 font-medium text-accent">Guest’s name, phone or GSTIN on the bill</summary>
        <Form className="mt-2 grid gap-4 sm:grid-cols-2" onSubmit={(values) => save.mutate(values)}>
          <Field label="Name" name="customer_name" defaultValue={bill.customer_name} autoComplete="off" error={save.error} />
          <Field label="Phone" name="customer_phone" type="tel" defaultValue={bill.customer_phone} autoComplete="off" error={save.error} />
          <Field label="GSTIN" name="customer_gstin" defaultValue={bill.customer_gstin} maxLength={15} autoCapitalize="characters" autoComplete="off" error={save.error} />
          <div className="flex items-end gap-3">
            <Button type="submit" disabled={save.isPending}>
              Put on the bill
            </Button>
            <span role="status" className="self-center text-good">
              {save.isSuccess && "Saved"}
            </span>
          </div>
        </Form>
      </details>
      {unserved > 0 && <p className="text-accent">{unserved} {unserved === 1 ? "dish is" : "dishes are"} not served yet.</p>}
      <Problem error={issue.error ?? charge.error} />
      <div className="flex flex-wrap gap-2">
        <Button kind="main" className="text-lg" disabled={issue.isPending || waiting} onClick={() => issue.mutate()}>
          Issue the bill, {rupees(bill.figures.total)}
        </Button>
        {onDiscount && <Button onClick={onDiscount}>Discount on the bill</Button>}
      </div>
      <p className="text-base text-quiet">{waiting ? "Wait for the answer on the discount, or withdraw it." : "An issued bill gets its invoice number and cannot be changed any more."}</p>
    </div>
  );
}

function TakePayment({ bill }: { bill: Bill }) {
  const [key] = useState(() => crypto.randomUUID());
  const [method, setMethod] = useState<Method>("upi");
  const [amount, setAmount] = useState(inRupees(bill.due));
  const [tip, setTip] = useState("");
  const [tendered, setTendered] = useState("");
  const pay = useAct((values: Record<string, string>) =>
    post(`bills/${bill.id}/payments`, {
      key,
      method,
      amount: paise(amount),
      tip: tip ? paise(tip) : 0,
      tendered: method === "cash" && tendered ? paise(tendered) : null,
      reference: values.reference ?? "",
    }),
  );
  const now = (paise(amount) ?? 0) + (paise(tip) ?? 0);
  const change = (paise(tendered) ?? 0) - now;
  return (
    <Section title={bill.received > 0 ? `Take the rest, ${rupees(bill.due)}` : "Take the payment"}>
      <Form className="grid gap-4" onSubmit={(values) => pay.mutate(values)}>
        <Segments label="Paid by" value={method} onChange={setMethod} options={(["upi", "cash", "card"] as const).map((value) => ({ value, name: METHODS[value] }))} />
        <div className="grid grid-cols-2 gap-4">
          <MoneyField label="Amount" name="amount" value={amount} onChange={(event) => setAmount(event.target.value)} error={pay.error} hint="Less than the total for a split bill." />
          <MoneyField label="Tip (optional)" name="tip" value={tip} onChange={(event) => setTip(event.target.value)} error={pay.error} />
        </div>
        {method === "cash" ? (
          <div className="grid grid-cols-2 items-end gap-4">
            <MoneyField label="Cash given" name="tendered" value={tendered} onChange={(event) => setTendered(event.target.value)} error={pay.error} />
            <p aria-live="polite" className="pb-2 text-xl">
              {tendered && (change >= 0 ? <>Give back <strong>{rupees(change)}</strong></> : <span className="text-bad">{rupees(-change)} missing</span>)}
            </p>
          </div>
        ) : (
          <Field label="Reference (optional)" name="reference" autoComplete="off" maxLength={60} error={pay.error} hint={method === "upi" ? "The UPI transaction number." : "The last 4 digits or the slip number."} />
        )}
        <Problem error={pay.error} />
        {pay.error?.code === "no_till" && (
          <Link to="/till" className="text-accent underline">
            Open your till
          </Link>
        )}
        <Button type="submit" kind="main" className="text-lg" disabled={pay.isPending}>
          Record {rupees(now)} by {METHODS[method]}
        </Button>
        <p className="text-base text-quiet">Check that the money has arrived first. This screen records it; it does not collect it.</p>
      </Form>
    </Section>
  );
}

function DiscountForm({ bill, line, onClose }: { bill: Bill; line?: Bill["lines"][number]; onClose: () => void }) {
  const [by, setBy] = useState<"percent" | "amount">("percent");
  const give = useAct(
    (values: Record<string, string>) =>
      post<Answer>(`bills/${bill.id}/discounts`, {
        line_id: line?.id ?? null,
        [by]: by === "percent" ? values.percent : paise(values.amount),
        reason: values.reason,
        ...onTheSpot(values),
      }),
    onClose,
  );
  return (
    <Dialog title={line ? `Discount on ${line.name}` : "Discount on the bill"} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => give.mutate(values)}>
        <Segments
          label="Discount as"
          value={by}
          onChange={setBy}
          options={[
            { value: "percent", name: "Percentage" },
            { value: "amount", name: "Rupees" },
          ]}
        />
        {by === "percent" ? (
          <Field key="percent" label="Percentage off" name="percent" inputMode="decimal" autoComplete="off" error={give.error} />
        ) : (
          <MoneyField key="amount" label="Rupees off" name="amount" error={give.error} />
        )}
        <Field label="Reason" name="reason" autoComplete="off" error={give.error} />
        <OnTheSpot error={give.error} />
        <Problem error={give.error} />
        <Actions onClose={onClose} busy={give.isPending} label="Give the discount" />
        <p className="text-base text-quiet">Above your own limit it goes to a Manager first.</p>
      </Form>
    </Dialog>
  );
}

function RefundForm({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  const [key] = useState(() => crypto.randomUUID());
  const net = (method: Method) =>
    bill.payments.filter((p) => p.method === method).reduce((sum, p) => sum + p.amount, 0) - bill.refunds.filter((r) => r.method === method).reduce((sum, r) => sum + r.amount, 0);
  const methods = (Object.keys(METHODS) as Method[]).filter((method) => net(method) > 0);
  const [method, setMethod] = useState<Method>(methods[0] ?? "cash");
  const paid = bill.due <= 0;
  const [lowers, setLowers] = useState(paid);
  const give = useAct(
    (values: Record<string, string>) =>
      post<Answer>(`bills/${bill.id}/refunds`, { key, method, amount: paise(values.amount), lowers_bill: lowers, reason: values.reason, ...onTheSpot(values) }),
    onClose,
  );
  return (
    <Dialog title="Give money back" onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => give.mutate(values)}>
        <fieldset>
          <legend className="mb-1 font-medium">What happened?</legend>
          <Check type="radio" name="kind" label="The guest gets a refund" hint="The bill gets smaller and a credit note is made." checked={lowers} disabled={!paid} onChange={() => setLowers(true)} />
          <Check type="radio" name="kind" label="The payment was a mistake" hint="The bill stays as it is and has to be paid again." checked={!lowers} onChange={() => setLowers(false)} />
        </fieldset>
        <Choice label="Paid by" name="method" value={method} onChange={(event) => setMethod(event.target.value as Method)} error={give.error} hint="Money goes back the way it came.">
          {methods.map((value) => (
            <option key={value} value={value}>
              {METHODS[value]}, {rupees(net(value))}
            </option>
          ))}
        </Choice>
        <MoneyField key={method} label="Amount" name="amount" defaultValue={inRupees(net(method))} error={give.error} />
        <Field label="Reason" name="reason" autoComplete="off" error={give.error} />
        <OnTheSpot error={give.error} />
        <Problem error={give.error} />
        <Actions onClose={onClose} busy={give.isPending} label="Give money back" kind="danger" />
      </Form>
    </Dialog>
  );
}

function CancelForm({ bill, direct, onClose }: { bill: Bill; direct: boolean; onClose: () => void }) {
  const cancel = useAct((values: Record<string, string>) => post<Answer>(`bills/${bill.id}/cancel`, { reason: values.reason, ...onTheSpot(values) }), onClose);
  return (
    <Dialog title={`Cancel bill ${bill.number}?`} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => cancel.mutate(values)}>
        <p className="text-quiet">
          The number stays used and the bill stays in the records. The order can be changed and billed again.
          {!direct && " A Manager has to agree first."}
        </p>
        <Field label="Reason" name="reason" autoComplete="off" error={cancel.error} />
        {!direct && <OnTheSpot error={cancel.error} />}
        <Problem error={cancel.error} />
        <Actions onClose={onClose} busy={cancel.isPending} label={direct ? "Cancel the bill" : "Ask to cancel"} kind="danger" />
      </Form>
    </Dialog>
  );
}
