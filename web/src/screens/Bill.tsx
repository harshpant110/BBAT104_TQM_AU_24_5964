import { useDeferredValue, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { type Approval, type Bill, call, type Method, newKey, type Upi } from "../api";
import { useCustomerScreen } from "../beside";
import { CustomerOnBill } from "../customers";
import { useAct, useLive } from "../live";
import { paidHere, PrintBill, PrintSoFar, useDrawer, usePrinterHere } from "../printing";
import { Reason, Usual } from "../ready";
import { useMe } from "../session";
import { OnTheSpot, onTheSpot } from "../OnTheSpot";
import { Actions, Button, BY_HAND, Check, Choice, Dialog, Field, Form, inRupees, Loading, Mark, METHODS, MoneyField, NOT_MONEY, PageHead, paise, PdfLink, post, Problem, rupees, Section, Segments, Stepper, UpiCode, USUAL, when } from "../ui";
import { Asked } from "./Approvals";
import { placeOf } from "./Orders";
import { said, t } from "../words";

type Answer = { bill: Bill; asked: Approval | null };
type Doing = { what: "discount"; line?: Bill["lines"][number] } | { what: "refund" } | { what: "cancel" } | { what: "phone" } | { what: "back" } | null;
const percentText = (value: string) => `${Number(value)}%`;

export function BillScreen() {
  const { billId } = useParams();
  const me = useMe();
  const { data: bill, error } = useLive<Bill>(`bills/${billId}`);
  const [doing, setDoing] = useState<Doing>(null);
  const [payers, setPayers] = useState(1);
  const [now, setNow] = useState(0); // what the guest who pays now gives
  useCustomerScreen(bill?.is_mine && bill.status !== "cancelled" ? { bill_id: bill.id, amount: now } : null);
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
      <PageHead title={bill.number || t("Bill for {order}", { order: placeOf(bill.order) })}>
        {bill.status === "cancelled" ? <Mark tone="bad">{t("Cancelled")}</Mark> : draft ? <Mark>{t("Not issued yet")}</Mark> : paid ? <Mark tone="good">{t("Paid")}</Mark> : <Mark tone="accent">{t("{due} to pay", { due: rupees(bill.due) })}</Mark>}
      </PageHead>
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <Paper bill={bill} onDiscount={draft && mine && can("give_discounts") ? (line) => setDoing({ what: "discount", line }) : undefined} />

        <div>
          {!bill.is_mine && can("take_payments") && bill.status !== "cancelled" && !paid && (
            <div className="mb-8 rounded-lg border border-accent p-4">
              <p className="mb-3">{bill.cashier ? t("{name} is handling this bill, so only they can change it.", { name: bill.cashier.name }) : t("The guests started to pay this bill on their phone.")}</p>
              <Problem error={takeOver.error} />
              <Button disabled={takeOver.isPending} onClick={() => takeOver.mutate()}>
                {t("Take it over")}
              </Button>
            </div>
          )}
          {waiting.map((approval) => (
            <Asked key={approval.id} approval={approval} />
          ))}
          {draft && mine && <Prepare key={bill.id} bill={bill} waiting={waiting.length > 0} onDiscount={can("give_discounts") ? () => setDoing({ what: "discount" }) : undefined} />}
          {bill.online_open && bill.due > 0 && (
            <p role="status" className="mb-6 rounded-lg border border-accent p-4">
              {t("The guest has a payment page open on their phone. Taking a payment here closes it.")}
            </p>
          )}
          {bill.status === "issued" && bill.due > 0 && mine && <TakePayment key={bill.payments.length + bill.refunds.length} bill={bill} payers={payers} setPayers={setPayers} onNow={setNow} />}
          {bill.on_account_at && bill.due > 0 && <p className="mb-6">{t("Pays later, since {on_account_at}.", { on_account_at: when(bill.on_account_at) })}</p>}
          {bill.status === "cancelled" && <p className="mb-6">{t("Cancelled: {cancel_reason}", { cancel_reason: bill.cancel_reason })}</p>}
          {draft && can("take_payments") && (
            <div className="mb-8 flex flex-wrap gap-2">
              <PrintSoFar orderId={bill.order.id} />
              <Button onClick={() => setDoing({ what: "phone" })}>{t("Show it on a phone")}</Button>
            </div>
          )}
          {!draft && (
            <div className="mb-8 flex flex-wrap gap-2">
              <PrintBill billId={bill.id} />
              <PdfLink path={`bills/${bill.id}/invoice.pdf`} download>
                {t("Download PDF")}
              </PdfLink>
              {can("take_payments") && bill.status === "issued" && <Button onClick={() => setDoing({ what: "phone" })}>{t("Show it on a phone")}</Button>}
            </div>
          )}

          {can("see_customers") && bill.status !== "cancelled" && (
            <CustomerOnBill orderId={bill.order.id} customer={bill.customer} canChange={!paid && !bill.payments.some((payment) => NOT_MONEY.includes(payment.method))} />
          )}

          {bill.discounts.length > 0 && (
            <Section title={t("Discounts")}>
              <ul className="divide-y divide-line">
                {bill.discounts.map((discount) => (
                  <li key={discount.id} className="flex items-center justify-between gap-3 py-2">
                    <span>
                      {t("{amount} off {on}{percent}", { amount: rupees(discount.amount), on: discount.on || t("the whole bill"), percent: discount.percent && ` (${percentText(discount.percent)})` })}
                      <span className="block text-base text-quiet">
                        {[discount.reason, discount.by].filter(Boolean).join(" · ")}
                        {discount.is_offer && discount.amount === 0 && t(". Does not count: another offer is better, or the bill is too small.")}
                        {discount.approved_by && t(", approved by {approved_by}", { approved_by: discount.approved_by })}
                      </span>
                    </span>
                    {draft && mine && (discount.is_offer || can("give_discounts")) && (
                      <Button disabled={dropDiscount.isPending} onClick={() => dropDiscount.mutate(discount.id)} aria-label={discount.is_offer ? t("Remove {reason}", { reason: discount.reason }) : t("Remove the discount of {amount}", { amount: rupees(discount.amount) })}>
                        {t("Remove")}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              <Problem error={dropDiscount.error} />
            </Section>
          )}

          {bill.payments.length > 0 && (
            <Section title={t("Payments")}>
              <ul className="divide-y divide-line">
                {bill.payments.map((payment) => (
                  <li key={payment.id} className="flex justify-between gap-3 py-2">
                    <span>
                      {said(METHODS[payment.method])}
                      <span className="block text-base text-quiet">
                        {when(payment.at)} · {payment.by}
                        {payment.reference && ` · ${payment.reference}`}
                      </span>
                      {payment.tendered && payment.tendered > payment.amount + payment.tip && (
                        <span className="block text-base text-quiet">
                          {t("Gave {tendered}, change {tendered2}", { tendered: rupees(payment.tendered), tendered2: rupees(payment.tendered - payment.amount - payment.tip) })}
                        </span>
                      )}
                    </span>
                    <span className="text-right font-semibold whitespace-nowrap tabular-nums">
                      {rupees(payment.amount)}
                      {payment.tip > 0 && <span className="block text-base font-normal text-quiet">{t("and {tip} tip", { tip: rupees(payment.tip) })}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {bill.online_refunds.length > 0 && (
            <Section title={t("On its way back to the guest")}>
              <ul className="divide-y divide-line">
                {bill.online_refunds.map((refund) => (
                  <li key={refund.id} className="flex items-start justify-between gap-3 py-2">
                    <span>
                      {said(refund.status_name)}
                      <span className="block text-base text-quiet">
                        {refund.reason}, {when(refund.at)}
                      </span>
                      {refund.problem && <span className="block text-base text-bad">{said(refund.problem)}</span>}
                    </span>
                    <span className="font-semibold whitespace-nowrap tabular-nums">{rupees(refund.amount)}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {bill.refunds.length > 0 && (
            <Section title={t("Refunds")}>
              <ul className="divide-y divide-line">
                {bill.refunds.map((refund) => (
                  <li key={refund.id} className="flex items-start justify-between gap-3 py-2">
                    <span>
                      {refund.lowers_bill ? t("Refund") : t("Payment undone")}, {said(METHODS[refund.method])}
                      {refund.instead_of && t(" instead of {METHODS}", { METHODS: said(METHODS[refund.instead_of]) })}
                      <span className="block text-base text-quiet">
                        {refund.reason} · {when(refund.at)} · {refund.by}
                        {refund.approved_by && t(", approved by {approved_by}", { approved_by: refund.approved_by })}
                      </span>
                      {refund.credit_note && (
                        <a className="text-accent underline" href={`/api/refunds/${refund.id}/credit-note.pdf`} target="_blank" rel="noreferrer">
                          {t("Credit note {credit_note}", { credit_note: refund.credit_note })}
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
              {bill.received > 0 && can("give_refunds") && <Button onClick={() => setDoing({ what: "refund" })}>{t("Give money back")}</Button>}
              {bill.refunds.length > 0 && can("give_refunds") && <Button onClick={() => setDoing({ what: "back" })}>{t("Goods came back")}</Button>}
              {bill.received === 0 && bill.refunds.every((refund) => !refund.lowers_bill) && (mine || can("cancel_bills")) && (
                <Button kind="danger" onClick={() => setDoing({ what: "cancel" })}>
                  {t("Cancel this bill")}
                </Button>
              )}
            </div>
          )}
          {can("take_orders") && bill.status !== "issued" && (
            <Link to={`/orders/${bill.order.id}`} className="text-accent underline">
              {t("Open order #{id}", { id: bill.order.id })}
            </Link>
          )}
        </div>
      </div>
      {doing?.what === "discount" && <DiscountForm bill={bill} line={doing.line} onClose={close} />}
      {doing?.what === "refund" && <RefundForm bill={bill} onClose={close} />}
      {doing?.what === "back" && <CameBack bill={bill} onClose={close} />}
      {doing?.what === "phone" && <OnPhone bill={bill} onClose={close} />}
      {doing?.what === "cancel" && <CancelForm bill={bill} direct={can("cancel_bills")} onClose={close} />}
    </>
  );
}

/** The guest scans this to see the bill, and to pay it when online payment is on. */
function OnPhone({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  const { data, error } = useLive<{ link: string; qr: string }>(`bills/${bill.id}/guest-link`);
  return (
    <Dialog title={bill.number ? t("Bill {number} on a phone", { number: bill.number }) : t("The sums so far, on a phone")} onClose={onClose}>
      {data ? (
        <div className="grid justify-items-center gap-4 text-center">
          <img src={data.qr} alt={t("Code to scan for this bill")} className="w-64 rounded-lg bg-white p-3" />
          <p>{t("The guest scans this to see the bill{due}. It works for two hours, for whoever has it.", { due: bill.due > 0 && t(" and pay it") })}</p>
          <Button onClick={onClose}>{t("Close")}</Button>
        </div>
      ) : (
        <Loading error={error} />
      )}
    </Dialog>
  );
}

/** Giving money back changes no stock. Here staff say what can really be used again. */
function CameBack({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  const { data, error } = useLive<{ rows: { line_id: number; name: string; quantity: number; came_back: number }[] }>(`stock/sold/${bill.order.id}`);
  const left = data?.rows.filter((row) => row.came_back < row.quantity) ?? [];
  const [chosen, setChosen] = useState<number | null>(null);
  const [quantity, setQuantity] = useState(1);
  const row = left.find((one) => one.line_id === chosen) ?? left[0];
  const save = useAct(({ reason }: Record<string, string>) => post("stock/came-back", { line_id: row!.line_id, quantity: Math.min(quantity, row!.quantity - row!.came_back), reason }), onClose);
  if (!data) return <Dialog title={t("Goods came back")} onClose={onClose}><Loading error={error} /></Dialog>;
  return (
    <Dialog title={t("Goods came back")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        {row ? (
          <>
            <p className="text-quiet">{t("Only what can be used again, such as a closed bottle. It goes back into stock.")}</p>
            <Choice label={t("What")} name="line_id" value={row.line_id} onChange={(event) => setChosen(Number(event.target.value))} error={save.error}>
              {left.map((one) => (
                <option key={one.line_id} value={one.line_id}>
                  {t("{name}, {quantity} sold", { name: one.name, quantity: one.quantity - one.came_back })}
                </option>
              ))}
            </Choice>
            <Stepper label={row.name} value={Math.min(quantity, row.quantity - row.came_back)} max={row.quantity - row.came_back} onChange={setQuantity} />
            <Field label={t("Why")} name="reason" maxLength={300} autoComplete="off" error={save.error} />
          </>
        ) : (
          <p>{t("Nothing on this bill can come back into stock.")}</p>
        )}
        <Problem error={save.error} />
        {row ? <Actions onClose={onClose} busy={save.isPending} label={t("Take it into stock")} /> : <Button onClick={onClose}>{t("Close")}</Button>}
      </Form>
    </Dialog>
  );
}

/** The bill the way the guest gets it. */
function Paper({ bill, onDiscount }: { bill: Bill; onDiscount?: (line: Bill["lines"][number]) => void }) {
  const { figures } = bill;
  const row = "flex justify-between gap-6";
  return (
    <section aria-label={t("Bill")} className="ticket">
      <p className="mb-3 flex justify-between gap-4 text-base">
        <span>
          {said(bill.order.place)}
          <br />
          {t("Order #{id}, {name}", { id: bill.order.id, name: said(bill.order.waiter.name) })}
        </span>
        <span className="text-right">
          {bill.number}
          <br />
          {bill.issued_at && when(bill.issued_at)}
          {bill.paid_offline_at && <span className="block">{t("Paid {when}, without a connection", { when: when(bill.paid_offline_at) })}</span>}
        </span>
      </p>
      {(bill.customer_name || bill.customer_gstin || bill.customer_firm) && (
        <p className="mb-3 text-base">
          {bill.customer_name} {bill.customer_phone}
          {bill.customer_firm && <span className="block">{bill.customer_firm}</span>}
          {bill.customer_gstin && <span className="block">{[t("GSTIN {customer_gstin}", { customer_gstin: bill.customer_gstin }), bill.customer_state].filter(Boolean).join(", ")}</span>}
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
                <span>{t("Discount")}</span>
                <span className="tabular-nums">−{rupees(line.discount)}</span>
              </span>
            )}
            {onDiscount && (
              <button type="button" className="min-h-9 text-base underline" onClick={() => onDiscount(line)} aria-label={t("Discount on {name}", { name: line.name })}>
                {t("Discount")}
              </button>
            )}
          </li>
        ))}
      </ul>
      <dl className="mt-3 grid gap-1">
        <div className={row}>
          <dt>{t("Dishes")}</dt>
          <dd className="tabular-nums">{rupees(figures.items_total)}</dd>
        </div>
        {figures.discount > 0 && (
          <div className={row}>
            <dt>{t("Discounts")}</dt>
            <dd className="tabular-nums">−{rupees(figures.discount)}</dd>
          </div>
        )}
        {figures.gst_inside > 0 && (
          <div className={row}>
            <dt>{t("Without the GST inside the prices")}</dt>
            <dd className="tabular-nums">{rupees(figures.taxable)}</dd>
          </div>
        )}
        {bill.taxes.flatMap((tax) =>
          (tax.igst ? ([["IGST", tax.igst, 1]] as const) : ([["CGST", tax.cgst, 2], ["SGST", tax.sgst, 2]] as const))
            .filter(([, amount]) => amount > 0)
            .map(([name, amount, parts]) => (
              <div key={`${name}${tax.rate}`} className={row}>
                <dt>
                  {t("{name} {rate}% on {taxable}", { name, rate: Number(tax.rate) / parts, taxable: rupees(tax.taxable) })}
                </dt>
                <dd className="tabular-nums">{rupees(amount)}</dd>
              </div>
            )),
        )}
        {figures.service_charge > 0 && (
          <div className={row}>
            <dt>{t("Service charge{service_charge_percent}, voluntary", { service_charge_percent: Number(bill.service_charge_percent) > 0 && ` ${percentText(bill.service_charge_percent)}` })}</dt>
            <dd className="tabular-nums">{rupees(figures.service_charge)}</dd>
          </div>
        )}
        {figures.rounding !== 0 && (
          <div className={row}>
            <dt>{t("Rounding")}</dt>
            <dd className="tabular-nums">{rupees(figures.rounding)}</dd>
          </div>
        )}
        <div className={`${row} mt-2 border-t border-ground/30 pt-2 text-2xl font-semibold`}>
          <dt>{t("Total")}</dt>
          <dd className="tabular-nums">{rupees(figures.total)}</dd>
        </div>
        {bill.status === "issued" && bill.received !== 0 && bill.due > 0 && (
          <div className={row}>
            <dt>{t("Paid so far")}</dt>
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
      customer_firm: values.customer_firm,
      with_service_charge: bill.with_service_charge,
    }),
  );
  const charge = useAct((on: boolean) =>
    call("PUT", `bills/${bill.id}`, { customer_name: bill.customer_name, customer_phone: bill.customer_phone, customer_gstin: bill.customer_gstin, customer_firm: bill.customer_firm, with_service_charge: on }),
  );
  const issue = useAct(() => post(`bills/${bill.id}/issue`, { total: bill.figures.total }));
  const unserved = bill.lines.filter((line) => line.status !== "served").length;
  return (
    <div className="mb-8 grid gap-6">
      {(Number(bill.service_charge_percent) > 0 || bill.service_charge_amount > 0) && (
        <Check
          label={t("The guests agreed to a service charge of {service_charge_amount}", { service_charge_amount: bill.service_charge_amount ? rupees(bill.service_charge_amount) : percentText(bill.service_charge_percent) })}
          hint={t("It is their choice. Ask first; it may never be added without their yes.")}
          checked={charge.isPending ? charge.variables : bill.with_service_charge}
          disabled={charge.isPending}
          onChange={(event) => charge.mutate(event.target.checked)}
        />
      )}
      <details open={Boolean(bill.customer_name || bill.customer_gstin) || undefined}>
        <summary className="min-h-11 py-2 font-medium text-accent">{t("Guest’s name, phone or firm on the bill")}</summary>
        <Form className="mt-2 grid gap-4 sm:grid-cols-2" onSubmit={(values) => save.mutate(values)}>
          <Field label={t("Name")} name="customer_name" defaultValue={bill.customer_name} autoComplete="off" error={save.error} />
          <Field label={t("Phone")} name="customer_phone" type="tel" defaultValue={bill.customer_phone} autoComplete="off" error={save.error} />
          <Field label={t("GSTIN")} name="customer_gstin" defaultValue={bill.customer_gstin} maxLength={15} autoCapitalize="characters" autoComplete="off" error={save.error} hint={bill.customer_state && t("State: {state}", { state: bill.customer_state })} />
          <Field label={t("Legal name of the firm")} name="customer_firm" defaultValue={bill.customer_firm} maxLength={120} autoComplete="off" error={save.error} />
          <div className="flex items-end gap-3">
            <Button type="submit" disabled={save.isPending}>
              {t("Put on the bill")}
            </Button>
            <span role="status" className="self-center text-good">
              {save.isSuccess && t("Saved")}
            </span>
          </div>
        </Form>
      </details>
      <VoucherEntry bill={bill} />
      {unserved > 0 && <p className="text-accent">{t("{unserved} {dishes} not served yet.", { unserved, dishes: unserved === 1 ? t("dish is") : t("dishes are") })}</p>}
      <Problem error={issue.error ?? charge.error} />
      <div className="flex flex-wrap gap-2">
        <Button kind="main" className="text-lg" disabled={issue.isPending || waiting} onClick={() => issue.mutate()}>
          {t("Issue the bill, {total}", { total: rupees(bill.figures.total) })}
        </Button>
        {onDiscount && <Button onClick={onDiscount}>{t("Discount on the bill")}</Button>}
      </div>
      <p className="text-base text-quiet">{waiting ? t("Wait for the answer on the discount, or withdraw it.") : t("An issued bill gets its invoice number and cannot be changed any more.")}</p>
    </div>
  );
}

/** A code from a flyer or a message. Only one for each bill, and only the best offer counts. */
function VoucherEntry({ bill }: { bill: Bill }) {
  const [code, setCode] = useState("");
  const use = useAct(() => post(`bills/${bill.id}/voucher`, { code }), () => setCode(""));
  return (
    <Form className="flex max-w-md flex-wrap items-end gap-3" onSubmit={() => use.mutate()}>
      <div className="min-w-48 flex-1">
        <Field label={t("Voucher code (optional)")} name="code" value={code} maxLength={24} autoComplete="off" autoCapitalize="characters" onChange={(event) => setCode(event.target.value.toUpperCase())} error={use.error} />
      </div>
      <Button type="submit" disabled={use.isPending || code.trim().length < 3}>
        {t("Use the voucher")}
      </Button>
      {use.error && !use.error.fields.code && <Problem error={use.error} />}
    </Form>
  );
}

/** What the next of so many payers gives. The last one pays what is left, so the shares always add up. */
const share = (due: number, payers: number) => Math.ceil(due / payers);

function TakePayment({ bill, payers, setPayers, onNow }: { bill: Bill; payers: number; setPayers: (n: number) => void; onNow: (amount: number) => void }) {
  const [key] = useState(newKey);
  const [method, setMethod] = useState<Method>("upi");
  const [amount, setAmount] = useState(inRupees(share(bill.due, payers)));
  const [tip, setTip] = useState("");
  const [tendered, setTendered] = useState("");
  const [card, setCard] = useState("");
  const isMoney = !NOT_MONEY.includes(method);
  // What a known guest has here pays too, as far as it goes.
  const has: Partial<Record<Method, number>> = { ...(bill.customer && { points: bill.customer.worth, credit: bill.customer.credit }), deposit: bill.deposit };
  const look = useAct(() => post<{ left: number; is_on: boolean }>("gift-cards/look", { code: card }), (found) => setAmount(inRupees(Math.min(found.left, bill.due))));
  const choose = (next: Method) => {
    setMethod(next);
    setTip("");
    setAmount(inRupees(NOT_MONEY.includes(next) ? Math.min(has[next] ?? bill.due, bill.due) : share(bill.due, payers)));
  };
  const printer = usePrinterHere();
  const pay = useAct(
    (values: Record<string, string>) =>
      post(`bills/${bill.id}/payments`, {
        key,
        method,
        amount: paise(amount),
        tip: tip ? paise(tip) : 0,
        tendered: method === "cash" && tendered ? paise(tendered) : null,
        reference: values.reference ?? "",
        gift_code: method === "gift" ? card : "",
      }),
    () => {
      setPayers(Math.max(1, payers - 1));
      paidHere(bill.id, printer);
    },
  );
  const now = (paise(amount) ?? 0) + (paise(tip) ?? 0);
  useEffect(() => onNow(now), [now, onNow]);
  const code = useLive<{ upi: Upi | null }>(`bills/${bill.id}/upi-code?amount=${useDeferredValue(now)}`, { on: method === "upi" && bill.has_upi && now > 0, keep: true });
  const change = (paise(tendered) ?? 0) - now;
  return (
    <Section title={bill.received > 0 ? t("Take the rest, {due}", { due: rupees(bill.due) }) : t("Take the payment")}>
      <Form className="grid gap-4" onSubmit={(values) => pay.mutate(values)}>
        {bill.deposit > 0 && method !== "deposit" && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-accent p-4">
            <span>{t("These guests left a deposit. {deposit} of it is here.", { deposit: rupees(bill.deposit) })}</span>
            <Button onClick={() => choose("deposit")}>{t("Use the deposit")}</Button>
          </div>
        )}
        <Segments label={t("Paid by")} value={method} onChange={choose} options={(["upi", "cash", "card"] as const).map((value) => ({ value, name: said(METHODS[value]) }))} />
        <Choice label={t("Another way (optional)")} name="another" value={USUAL.includes(method) ? "" : method} onChange={(event) => choose((event.target.value || "upi") as Method)}>
          <option value="">{t("No")}</option>
          {BY_HAND.filter((value) => !USUAL.includes(value)).map((value) => (
            <option key={value} value={value}>
              {said(METHODS[value])}
            </option>
          ))}
          <option value="gift">{t("Gift card")}</option>
          {(["deposit", "points", "credit"] as const).map((value) => Boolean(has[value]) && (
            <option key={value} value={value}>
              {said(METHODS[value])}, {rupees(has[value]!)}
            </option>
          ))}
        </Choice>
        {method === "gift" && (
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-56 flex-1">
              <Field label={t("Code of the gift card")} name="gift_code" value={card} maxLength={40} autoComplete="off" autoCapitalize="characters" onChange={(event) => setCard(event.target.value.toUpperCase())} error={pay.error ?? look.error} />
            </div>
            <Button disabled={look.isPending || card.length < 4} onClick={() => look.mutate()}>
              {t("How much is left?")}
            </Button>
            <p role="status" className="w-full">
              {look.data && (look.data.is_on ? t("{left} left on this card.", { left: rupees(look.data.left) }) : t("This card was switched off."))}
            </p>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>{payers > 1 ? t("Shared by {payers}, {due} each", { payers, due: rupees(share(bill.due, payers)) }) : t("Paid by one guest")}</span>
          <Stepper
            label={t("guests who share it")}
            max={50}
            value={payers}
            onChange={(n) => {
              setPayers(n);
              setAmount(inRupees(share(bill.due, n)));
            }}
          />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <MoneyField label={t("Amount")} name="amount" value={amount} onChange={(event) => setAmount(event.target.value)} error={pay.error} hint={t("Less than the total for a split bill.")} />
          {isMoney && <MoneyField label={t("Tip (optional)")} name="tip" value={tip} onChange={(event) => setTip(event.target.value)} error={pay.error} />}
        </div>
        {!isMoney ? null : method === "cash" ? (
          <div className="grid grid-cols-2 items-end gap-4">
            <MoneyField label={t("Cash given")} name="tendered" value={tendered} onChange={(event) => setTendered(event.target.value)} error={pay.error} />
            <p aria-live="polite" className="pb-2 text-xl">
              {tendered && (change >= 0 ? <>{t("Give back")} <strong>{rupees(change)}</strong></> : <span className="text-bad">{t("{change} missing", { change: rupees(-change) })}</span>)}
            </p>
          </div>
        ) : (
          <Field label={t("Reference (optional)")} name="reference" autoComplete="off" maxLength={60} error={pay.error} hint={method === "upi" ? t("The UPI transaction number.") : method === "card" ? t("The last 4 digits or the slip number.") : t("A number or a word that helps to find it again.")} />
        )}
        {method === "upi" && code.data?.upi && <UpiCode upi={code.data.upi} />}
        <Problem error={pay.error} />
        {pay.error?.code === "no_till" && (
          <Link to="/till" className="text-accent underline">
            {t("Open your till")}
          </Link>
        )}
        <Button type="submit" kind="main" className="text-lg" disabled={pay.isPending}>
          {t("Record {now} by {METHODS}", { now: rupees(now), METHODS: said(METHODS[method]) })}
        </Button>
        <p className="text-base text-quiet">{isMoney ? t("Check that the money has arrived first. This screen records it; it does not collect it.") : t("It is taken off what the guest has here at once.")}</p>
      </Form>
      {!bill.on_account_at && <PayLater bill={bill} />}
    </Section>
  );
}

/** For guests the restaurant knows: they leave now, and the bill waits on the list of money owed. */
function PayLater({ bill }: { bill: Bill }) {
  const later = useAct(() => post(`bills/${bill.id}/pay-later`));
  const known = bill.customer_name && bill.customer_phone;
  return (
    <details className="mt-4">
      <summary className="min-h-11 py-2 font-medium text-accent">{t("They pay later")}</summary>
      {known ? (
        <div className="grid justify-items-start gap-3">
          <p className="text-quiet">
            {t("{customer_name} owes {due} from now on. The table is free, and the bill waits under Money owed.", { customer_name: bill.customer_name, due: rupees(bill.due) })}
          </p>
          <Problem error={later.error} />
          <Button disabled={later.isPending} onClick={() => later.mutate()}>
            {t("Let {customer_name} pay later", { customer_name: bill.customer_name })}
          </Button>
        </div>
      ) : (
        <p className="text-quiet">{t("Only for guests you know. Their name and phone number must be on the bill before it is issued.")}</p>
      )}
    </details>
  );
}

function DiscountForm({ bill, line, onClose }: { bill: Bill; line?: Bill["lines"][number]; onClose: () => void }) {
  const [by, setBy] = useState<"percent" | "amount">("percent");
  const [value, setValue] = useState("");
  const give = useAct(
    (values: Record<string, string>) =>
      post<Answer>(`bills/${bill.id}/discounts`, {
        line_id: line?.id ?? null,
        [by]: by === "percent" ? value : paise(value),
        reason: values.reason,
        ...onTheSpot(values),
      }),
    onClose,
  );
  return (
    <Dialog title={line ? t("Discount on {name}", { name: line.name }) : t("Discount on the bill")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => give.mutate(values)}>
        <Segments
          label={t("Discount as")}
          value={by}
          onChange={(next) => {
            setBy(next);
            setValue("");
          }}
          options={[
            { value: "percent", name: t("Percentage") },
            { value: "amount", name: t("Rupees") },
          ]}
        />
        <div className="grid gap-2">
          {by === "percent" ? (
            <Field key="percent" label={t("Percentage off")} name="percent" inputMode="decimal" autoComplete="off" value={value} onChange={(event) => setValue(event.target.value)} error={give.error} />
          ) : (
            <MoneyField key="amount" label={t("Rupees off")} name="amount" value={value} onChange={(event) => setValue(event.target.value)} error={give.error} />
          )}
          <Usual options={(by === "percent" ? ["5", "10", "15", "20"] : ["10", "20", "50", "100"]).map((n) => ({ value: n, name: by === "percent" ? `${n}%` : `₹${n}` }))} onPick={setValue} />
        </div>
        <Reason usual={[t("Regular guest"), t("Long wait"), t("Problem with a dish"), t("Festival offer"), t("Staff meal")]} error={give.error} />
        <OnTheSpot error={give.error} />
        <Problem error={give.error} />
        <Actions onClose={onClose} busy={give.isPending} label={t("Give the discount")} />
        <p className="text-base text-quiet">{t("Above your own limit it goes to a Manager first.")}</p>
      </Form>
    </Dialog>
  );
}

function RefundForm({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  const [key] = useState(newKey);
  const net = (method: Method) =>
    bill.payments.filter((p) => p.method === method).reduce((sum, p) => sum + p.amount, 0) - bill.refunds.filter((r) => (r.instead_of || r.method) === method).reduce((sum, r) => sum + r.amount, 0);
  const methods = (Object.keys(METHODS) as Method[]).filter((method) => net(method) > 0);
  // What is picked by itself follows the bill, which may still be on its way here when the last payment was a moment ago.
  const [picked, setMethod] = useState<Method | null>(null);
  const method = picked ?? methods[0] ?? "cash";
  const paid = bill.due <= 0;
  const [chosen, setLowers] = useState<boolean | null>(null);
  const lowers = chosen ?? paid;
  const [asCredit, setAsCredit] = useState(false);
  const canCredit = lowers && bill.customer && !NOT_MONEY.includes(method);
  const openDrawer = useDrawer();
  const give = useAct(
    (values: Record<string, string>) =>
      post<Answer>(`bills/${bill.id}/refunds`, { key, method, amount: paise(values.amount), lowers_bill: lowers, as_credit: Boolean(canCredit && asCredit), reason: values.reason, ...onTheSpot(values) }),
    () => {
      openDrawer();
      onClose();
    },
  );
  return (
    <Dialog title={t("Give money back")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => give.mutate(values)}>
        <fieldset>
          <legend className="mb-1 font-medium">{t("What happened?")}</legend>
          <Check type="radio" name="kind" label={t("The guest gets a refund")} hint={t("The bill gets smaller and a credit note is made.")} checked={lowers} disabled={!paid} onChange={() => setLowers(true)} />
          <Check type="radio" name="kind" label={t("The payment was a mistake")} hint={t("The bill stays as it is and has to be paid again.")} checked={!lowers} onChange={() => setLowers(false)} />
        </fieldset>
        <Choice label={t("Paid by")} name="method" value={method} onChange={(event) => setMethod(event.target.value as Method)} error={give.error} hint={method === "deposit" ? t("It is held for the booking again. Give it back from there.") : t("Money goes back the way it came.")}>
          {methods.map((value) => (
            <option key={value} value={value}>
              {said(METHODS[value])}, {rupees(net(value))}
            </option>
          ))}
        </Choice>
        <MoneyField key={method} label={t("Amount")} name="amount" defaultValue={inRupees(net(method))} error={give.error} />
        {canCredit && (
          <Check
            label={t("Keep it here as store credit for {name}", { name: bill.customer!.name })}
            hint={t("No money goes out. They can pay a later bill with it.")}
            checked={asCredit}
            onChange={(event) => setAsCredit(event.target.checked)}
          />
        )}
        <Reason usual={lowers ? [t("Problem with a dish"), t("A dish never came"), t("Charged too much")] : [t("Wrong way of paying"), t("Wrong amount"), t("Recorded twice")]} error={give.error} />
        <OnTheSpot error={give.error} />
        <Problem error={give.error} />
        <Actions onClose={onClose} busy={give.isPending} label={t("Give money back")} kind="danger" />
      </Form>
    </Dialog>
  );
}

function CancelForm({ bill, direct, onClose }: { bill: Bill; direct: boolean; onClose: () => void }) {
  const cancel = useAct((values: Record<string, string>) => post<Answer>(`bills/${bill.id}/cancel`, { reason: values.reason, ...onTheSpot(values) }), onClose);
  return (
    <Dialog title={t("Cancel bill {number}?", { number: bill.number })} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => cancel.mutate(values)}>
        <p className="text-quiet">
          {t("The number stays used and the bill stays in the records. The order can be changed and billed again.{direct}", { direct: !direct && t(" A Manager has to agree first.") })}
        </p>
        <Reason usual={[t("Wrong dishes on it"), t("Wrong table"), t("A discount was forgotten"), t("The guests want separate bills")]} error={cancel.error} />
        {!direct && <OnTheSpot error={cancel.error} />}
        <Problem error={cancel.error} />
        <Actions onClose={onClose} busy={cancel.isPending} label={direct ? t("Cancel the bill") : t("Ask to cancel")} kind="danger" />
      </Form>
    </Dialog>
  );
}

