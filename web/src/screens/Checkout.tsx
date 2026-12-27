import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  Banknote,
  Building2,
  CircleCheck,
  Copy,
  CreditCard,
  ExternalLink,
  FlaskConical,
  Gift,
  Globe,
  type LucideIcon,
  Pencil,
  QrCode,
  Share2,
  Star,
  Undo2,
  UserRound,
  Wallet,
  X,
} from "lucide-react";
import { type ReactNode, useDeferredValue, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { type ApiError, type Approval, type Bill, call, type Method, newKey, type Order, type Upi } from "../api";
import { besideThis, useCustomerScreen } from "../beside";
import { type Customer, Matches } from "../customers";
import { useAct, useLive } from "../live";
import { PrintBill, PrintSoFar, PrintTickets, paidHere, usePrinterHere } from "../printing";
import { useMe } from "../session";
import { say } from "../toast";
import { asButton, Button, Dialog, Field, Form, inRupees, Loading, Note, Problem, paise, post, rupees } from "../ui";
import { t } from "../words";
import { ApprovalHere, approvedBy, CancelOrder, Cooking, EditBill, orderLines, PayButtons, RequestNote, SplitOrMove } from "./OrderDialog";

export const PayWith: Record<Method, [string, LucideIcon]> = {
  cash: [t("Cash"), Banknote],
  card: [t("Card"), CreditCard],
  upi: [t("UPI"), QrCode],
  other: [t("Other"), Wallet],
  wallet: [t("Wallet"), Wallet],
  bank: [t("Bank"), Building2],
  online: [t("Online"), Globe],
  gift: [t("Gift card"), Gift],
  points: [t("Points"), Star],
  credit: [t("Store credit"), Undo2],
  deposit: [t("Deposit"), Wallet],
};

type Figures = Record<"items_total" | "discount" | "gst_inside" | "taxable" | "service_charge" | "rounding" | "total" | "cgst" | "sgst" | "igst", number>;
type Look = { figures: Figures; due: number; received: number; needs_approval: boolean; locked: boolean; offer: string; voucher_problem: string };
type Known = { id: number; name: string; phone: string; points: number; worth: number; credit: number };
type Around = {
  order: Order;
  bill_id: number | null;
  number: string;
  taken_by: string;
  is_taken: boolean;
  customer: Known | null;
  point_worth: number;
  deposit: number;
  payments: { id: number; method: Method; amount: number; tip: number }[];
  with_service_charge: boolean;
  service_charge: { percent: string; amount: number } | null;
  /** What was given within one's own limit already, while the bill is open. */
  discounts: { line_id: number | null; percent: string | null; amount: number | null; reason: string }[];
  limit_percent: string;
  has_upi: boolean;
  voucher: string;
  asked: Approval | null;
};

type Off = { line_id?: number; percent?: string; amount?: number };
const USUAL_WAYS: Method[] = ["cash", "card", "upi", "other"];
const lastWay = () => (USUAL_WAYS.includes(localStorage.getItem("pay-with") as Method) ? (localStorage.getItem("pay-with") as Method) : "cash");
const strip = "rounded-lg px-3 py-2 text-sm";

/** The bill of one order and its payment, in one go. The server works out every figure on it. */
type Props = { orderId: number; onDone: () => void; onAdd?: () => void; doneLabel?: string };
export function Checkout(props: Props) {
  return useMe().permissions.includes("take_payments") ? <ForCashier {...props} /> : <ForWaiter {...props} />;
}

/** Whoever serves sees the order and its sums, and prints them for the guest. A cashier takes the money. */
function ForWaiter({ orderId, onAdd, onDone }: Props) {
  const can = useMe().permissions;
  const { data: order, error } = useLive<Order>(`orders/${orderId}`);
  const { data: sums } = useLive<{ items_total: number; discount: number; tax: number; service_charge: number; total: number }>(`orders/${orderId}/sums`);
  const [open, setOpen] = useState<"" | "edit" | "split">("");
  if (!order) return <Loading error={error} />;
  if (order.status !== "open") return <Over order={order} onDone={onDone} />;
  const row = (label: string, amount: number, look = "") => (
    <div className={`flex items-center justify-between ${look}`}>
      <span>{label}</span>
      <span className="tabular-nums">{rupees(amount)}</span>
    </div>
  );
  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-x-hidden overflow-y-auto text-sm">
      {!order.is_billed && order.can_change && (
        <Button size="small" className="self-start" onClick={() => setOpen("edit")}>
          <Pencil aria-hidden /> {t("Edit bill")}
        </Button>
      )}
      <Sent order={order} />
      <p className="rounded-xl border border-border bg-secondary/40 p-3 text-muted-foreground">
        {t("A cashier takes payment for this bill. You can print the bill for the guest.")}
      </p>
      <details className="group rounded-lg border border-border">
        <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between px-3 font-medium text-muted-foreground hover:text-foreground">
          {t("More options (customer, discount, split)")}{" "}
          <span aria-hidden>
            <span className="group-open:hidden">▸</span>
            <span className="hidden group-open:inline">▾</span>
          </span>
        </summary>
        <div className="flex flex-col gap-3 border-t border-border p-3">
          {can.includes("see_customers") && (
            <PickCustomer
              orderId={order.id}
              customer={order.customer && { ...order.customer, phone: order.guest_phone, points: 0, worth: 0, credit: 0 }}
              locked={order.is_billed}
            />
          )}
          <p className="text-xs text-muted-foreground">{t("Your role cannot apply discounts.")}</p>
          {order.can_change && !order.is_billed && <Button onClick={() => setOpen("split")}>{t("Split bill")}</Button>}
        </div>
      </details>
      <div className="flex flex-col gap-1 border-t border-border pt-4 text-muted-foreground">
        {sums && (
          <>
            {row(t("Subtotal"), sums.items_total)}
            {sums.discount > 0 && row(t("Discount"), -sums.discount)}
            {row(sums.tax ? t("GST") : t("GST (not charged)"), sums.tax, "text-xs")}
            {sums.service_charge > 0 && row(t("Service charge"), sums.service_charge, "text-xs")}
            {row(t("Total due"), sums.total, "mt-1 border-t border-border pt-2 text-base font-semibold text-foreground")}
          </>
        )}
        <div className="mt-2 grid grid-cols-2 gap-2">{order.is_billed ? null : <PrintSoFar orderId={order.id} />}</div>
      </div>
      {open === "edit" && <EditBill orderId={order.id} onAdd={onAdd} onClose={() => setOpen("")} />}
      {open === "split" && <SplitOrMove order={order} onClose={() => setOpen("")} onDone={() => setOpen("")} />}
    </div>
  );
}

const Sent = ({ order }: { order: Order }) => (
  <div>
    <p className="text-muted-foreground">{t("Order #{number} sent to kitchen", { number: order.number })}</p>
    <Cooking order={order} />
    <div className="mt-2">
      <PrintTickets order={order} />
    </div>
  </div>
);

function Over({ order, onDone }: { order: Order; onDone: () => void }) {
  const gone = order.status === "cancelled";
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
      <p className="font-medium">
        {gone ? t("Order #{number} was cancelled", { number: order.number }) : t("Order #{number} was already paid", { number: order.number })}
      </p>
      <p className="text-xs text-muted-foreground">
        {gone ? t("The kitchen tickets were withdrawn and the table is free again. The order stays in History.") : t("Nothing more to do here.")}
      </p>
      <Button kind="main" size="tall" onClick={onDone}>
        {t("Done")}
      </Button>
    </div>
  );
}

function ForCashier({ orderId, onDone, onAdd, doneLabel = t("New order") }: Props) {
  const { data, error } = useLive<Around>(`orders/${orderId}/checkout`);
  const [paid, setPaid] = useState<{ bill: Bill; change: number; given: number } | null>(null);
  if (paid) return <Paid {...paid} onDone={onDone} label={doneLabel} />;
  if (!data) return <Loading error={error} />;
  const { order } = data;
  if (order.status === "cancelled" || order.is_paid) return <Over order={order} onDone={onDone} />;
  // Each payment starts the form afresh, with a key of its own.
  return <Panel key={data.payments.length} data={data} onAdd={onAdd} onPaid={setPaid} />;
}

function Panel({ data, onAdd, onPaid }: { data: Around; onAdd?: () => void; onPaid: (paid: { bill: Bill; change: number; given: number }) => void }) {
  const me = useMe();
  const { order } = data;
  const [keys] = useState(() => [newKey(), newKey(), newKey(), newKey()] as const);
  const [method, pick] = useState<Method>(lastWay);
  const [typed, setTyped] = useState("");
  const [more, setMore] = useState(false);
  const whole = data.discounts.find((one) => one.line_id === null);
  const typedAs = (one: { percent: string | null; amount: number | null }) => (one.percent ? `${one.percent}%` : String((one.amount ?? 0) / 100));
  const [byPercent, setByPercent] = useState(!whole || Boolean(whole.percent));
  const [discount, setDiscount] = useState(whole ? typedAs(whole).replace("%", "") : "0");
  const [reason, setReason] = useState(data.discounts[0]?.reason ?? "");
  const [offLine, setOffLine] = useState<Record<number, string>>(
    Object.fromEntries(data.discounts.flatMap((one) => (one.line_id ? [[one.line_id, typedAs(one)]] : []))),
  );
  const [tip, setTip] = useState("0");
  const [points, setPoints] = useState("0");
  const [coupon, setCoupon] = useState(data.voucher);
  const [voucher, setVoucher] = useState(data.voucher);
  const [gift, setGift] = useState("");
  const [card, setCard] = useState<number | null>(null);
  const [service, setService] = useState(data.with_service_charge);
  const [credit, setCredit] = useState(false);
  const [deposit, setDeposit] = useState(data.deposit > 0);
  const [split, setSplit] = useState("1");
  const [open, setOpen] = useState<"" | "edit" | "cancel">("");
  const printer = usePrinterHere();
  const canDiscount = me.permissions.includes("give_discounts");

  const off = byPercent ? Math.min(Number(discount) || 0, 100) : (paise(discount) ?? 0);
  const lines = orderLines(order);
  const discounts: Off[] = [
    ...(off > 0 ? [byPercent ? { percent: String(off) } : { amount: off }] : []),
    ...lines.flatMap((line): Off[] => {
      const typed = offLine[line.id]?.trim() ?? "";
      const share = typed.endsWith("%") ? Math.min(Number(typed.slice(0, -1)) || 0, 100) : 0;
      const amount = Math.min(paise(typed) ?? 0, line.amount);
      return share > 0 ? [{ line_id: line.id, percent: String(share) }] : amount > 0 ? [{ line_id: line.id, amount }] : [];
    }),
  ];
  const wanted = { discounts, reason: discounts.length ? reason.trim() : "", voucher, with_service_charge: service };
  const asked = useDeferredValue(JSON.stringify(wanted));
  const look = useQuery<Look, ApiError>({
    queryKey: ["live", `orders/${order.id}/checkout/look`, asked],
    queryFn: () => post<Look>(`orders/${order.id}/checkout/look`, JSON.parse(asked)),
    placeholderData: keepPreviousData,
  });
  const bill = look.data;
  const stale = look.isFetching || asked !== JSON.stringify(wanted);
  const locked = Boolean(bill?.locked);

  // What the guest has here pays first, then the money.
  const due = bill?.due ?? 0;
  const byDeposit = deposit ? Math.min(data.deposit, due) : 0;
  const byCard = card === null ? 0 : Math.min(card, due - byDeposit);
  const byPoints = data.customer ? Math.min(Math.min(Math.floor(Number(points) || 0), data.customer.points) * data.point_worth, due - byDeposit - byCard) : 0;
  const byCredit = credit && data.customer ? Math.min(data.customer.credit, due - byDeposit - byCard - byPoints) : 0;
  const extra = paise(tip) ?? 0;
  const left = due - byDeposit - byCard - byPoints - byCredit + extra;
  const given = typed.trim() ? paise(typed) : left;
  const valid = given !== null && (given > 0 || left === 0);
  const applied = Math.min(given ?? 0, left);
  const change = method === "cash" ? Math.max(0, (given ?? 0) - left) : 0;
  const rest = left - applied;
  const kept = Math.min(extra, applied); // the tip goes with the first money
  const setMethod = (next: Method) => {
    pick(next);
    localStorage.setItem("pay-with", next);
  };

  const check = useAct(
    () => post<{ left: number; is_on: boolean }>("gift-cards/look", { code: gift }),
    (found) => setCard(found.is_on ? found.left : null),
  );
  const apply = useAct(async () => {
    const code = coupon.trim().toUpperCase();
    if (code) {
      const found = await post<Look>(`orders/${order.id}/checkout/look`, { ...wanted, voucher: code });
      if (found.voucher_problem) throw new Error(found.voucher_problem);
    }
    setVoucher(code);
  });
  const payments = [
    byDeposit > 0 && { method: "deposit", amount: byDeposit },
    byCard > 0 && { method: "gift", amount: byCard, gift_code: gift },
    byPoints > 0 && { method: "points", amount: byPoints },
    byCredit > 0 && { method: "credit", amount: byCredit },
    applied > 0 && { method, amount: applied - kept, tip: kept, ...(change > 0 && { tendered: given }) },
  ].filter((one) => one !== false);
  const pay = useAct(
    (values: Record<string, string>) =>
      post<Bill>(`orders/${order.id}/checkout`, {
        ...wanted,
        payments: payments.map((one, i) => ({ ...one, key: keys[i] ?? newKey() })),
        total: bill!.figures.total,
        ...approvedBy(values),
      }),
    (done) => {
      if (applied > 0) paidHere(done.id, printer);
      say(
        done.due <= 0 ? t("Payment recorded") : t("Part payment of {amount} recorded. {due} is still due.", { amount: rupees(applied), due: rupees(done.due) }),
      );
      if (done.due <= 0) onPaid({ bill: done, change, given: method === "cash" ? (given ?? 0) : 0 });
    },
  );
  const send = useAct(async () => {
    const draft = await post<Bill>(`orders/${order.id}/bill`);
    for (const one of discounts) {
      const { asked } = await post<{ asked: Approval | null }>(`bills/${draft.id}/discounts`, { ...one, reason: reason.trim() });
      if (!asked) continue; // within the limit: it counts, and stays here
      if (one.line_id) setOffLine((now) => ({ ...now, [one.line_id!]: "" }));
      else setDiscount("0");
    }
    say(t("Sent to a manager. You can take payment once it is approved."));
  });

  const code = useLive<{ upi: Upi | null }>(`orders/${order.id}/upi-code?amount=${useDeferredValue(applied || left)}`, {
    on: method === "upi" && data.has_upi && left > 0,
    keep: true,
  }).data?.upi;
  useCustomerScreen(method === "upi" && code ? { order_id: order.id, amount: applied || left, paying: true } : null);
  const needsApproval = Boolean(bill?.needs_approval) && data.asked?.status !== "approved";
  const used = Boolean(data.customer) || off > 0 || extra > 0 || Number(points) > 0 || voucher || card !== null || Number(split) > 1;
  const showMore = more || needsApproval || data.asked?.status === "waiting" || off > 0 || extra > 0 || Boolean(voucher) || card !== null || Number(split) > 1;
  const shares = Math.max(1, Math.floor(Number(split) || 1));
  const tillShut = pay.error?.code === "no_till";

  return (
    <>
      <Form
        className="flex h-full min-h-0 flex-col gap-4 overflow-x-hidden overflow-y-auto text-sm"
        onSubmit={(values) => bill && !stale && valid && pay.mutate(values)}
      >
        {!locked && order.can_change && (
          <div className="flex flex-wrap gap-2">
            <Button size="small" onClick={() => setOpen("edit")}>
              <Pencil aria-hidden /> {t("Edit bill")}
            </Button>
            {me.permissions.includes("manage_orders") && (
              <Button size="small" className="text-destructive" onClick={() => setOpen("cancel")}>
                {t("Cancel order")}
              </Button>
            )}
          </div>
        )}
        <div>
          <Sent order={order} />
          {!locked && (
            <p className="mt-2 rounded-lg bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">
              {t("No need to pay right now — use the buttons at the top to go back, and bill this one later from here or the Tables page.")}
            </p>
          )}
          {data.is_taken && <p className="mt-2 rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning">{t("Taken by {name}.", { name: data.taken_by })}</p>}
        </div>
        {data.payments.length > 0 && (
          <div className="rounded-xl border border-border px-3 py-2">
            <p className="text-xs font-medium text-muted-foreground">{t("Payments so far")}</p>
            <ul className="mt-1 flex flex-col gap-0.5">
              {data.payments.map((one) => (
                <li key={one.id} className="flex justify-between tabular-nums">
                  <span>{PayWith[one.method][0]}</span>
                  <span>{rupees(one.amount + one.tip)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-1 text-xs text-muted-foreground">{t("Discount and coupon are locked until this bill is settled.")}</p>
          </div>
        )}
        {look.error && !bill && <Loading error={look.error} />}
        {left > 0 && (
          <>
            <div className="flex flex-col gap-2">
              <span className="font-medium">{t("Payment method")}</span>
              <PayButtons methods={USUAL_WAYS} value={method} onChange={setMethod} />
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor="amount" className="font-medium">
                {method === "cash" ? t("Amount received (cash)") : t("Amount received")}
              </label>
              <input
                id="amount"
                className="control h-12! text-lg! tabular-nums"
                inputMode="decimal"
                autoComplete="off"
                value={typed}
                placeholder={inRupees(left)}
                onChange={(event) => setTyped(event.target.value)}
              />
              {!valid && (
                <p role="alert" className="text-xs text-destructive">
                  {t("Enter a valid payment amount greater than 0.")}
                </p>
              )}
              {change > 0 && (
                <p role="status" className="rounded-lg bg-success/10 px-3 py-2 text-base font-semibold text-success tabular-nums">
                  {t("Change returned {amount}", { amount: rupees(change) })}
                </p>
              )}
              {valid && rest > 0 && (
                <p role="status" className={`${strip} bg-warning/10 text-warning`}>
                  {t("Part payment: {amount} will stay due and the bill remains unpaid.", { amount: rupees(rest) })}
                </p>
              )}
              {method !== "cash" && (given ?? 0) > left && (
                <p role="status" className="text-xs text-muted-foreground">
                  {t("{method} can only pay the balance ({amount}); only that will be charged.", { method: PayWith[method][0], amount: rupees(left) })}
                </p>
              )}
            </div>
          </>
        )}
        {method === "upi" && left > 0 && (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-border bg-white p-4">
            {code ? (
              <>
                <img src={code.qr} alt={t("UPI code for {amount}", { amount: rupees(code.amount) })} className="size-44" />
                <p className="text-xs font-medium text-[#17171a]">{t("Scan with any UPI app · {amount} pre-filled", { amount: rupees(code.amount) })}</p>
                {besideThis("customer-screen") && <p className="text-[11px] text-[#71717a]">{t("Also shown on the customer display")}</p>}
              </>
            ) : (
              !data.has_upi && (
                <p className="text-center text-xs text-[#52525b]">{t("No UPI address set yet. Add it in Settings to show a payment QR here.")}</p>
              )
            )}
          </div>
        )}
        {left > 0 && <PayOnline orderId={order.id} />}
        {needsApproval && <ApprovalHere error={pay.error} />}
        {!locked && <RequestNote request={data.asked ?? undefined} />}
        {needsApproval && data.asked?.status !== "waiting" && (
          <Button size="tall" disabled={send.isPending || reason.trim().length < 3} onClick={() => send.mutate()}>
            {reason.trim().length < 3 ? t("Give a reason for the discount first") : t("Send to a manager instead")}
          </Button>
        )}

        <button
          type="button"
          aria-expanded={showMore}
          onClick={() => setMore(!more)}
          className="flex min-h-10 w-full items-center justify-between rounded-lg border border-border px-3 font-medium text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <span>
            {t("More options (customer, discount, split)")}
            {used && <span className="ml-2 text-xs font-normal text-primary">{t("in use")}</span>}
          </span>
          <span aria-hidden>{showMore ? "▾" : "▸"}</span>
        </button>
        {showMore && (
          <div className="flex flex-col gap-4 rounded-xl border border-border/80 bg-secondary/20 p-3">
            {me.permissions.includes("see_customers") && <PickCustomer orderId={order.id} customer={data.customer} locked={locked} />}
            <div className="grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="discount" className="font-medium">
                    {t("Discount")}
                  </label>
                  <div role="group" aria-label={t("Discount type")} className="flex overflow-hidden rounded-lg border border-border text-xs">
                    {[true, false].map((percent) => (
                      <button
                        key={String(percent)}
                        type="button"
                        aria-pressed={byPercent === percent}
                        disabled={locked || !canDiscount}
                        onClick={() => (setByPercent(percent), setDiscount("0"))}
                        className="min-h-8 px-2.5 font-medium text-muted-foreground hover:bg-secondary disabled:opacity-50 aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                      >
                        {percent ? "%" : t("Amount")}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  id="discount"
                  className="control h-10!"
                  inputMode="decimal"
                  autoComplete="off"
                  value={discount}
                  disabled={locked || !canDiscount}
                  onChange={(event) => setDiscount(event.target.value)}
                />
                {!canDiscount ? (
                  <p className="text-[11px] text-muted-foreground">{t("Your role cannot apply discounts.")}</p>
                ) : (
                  !locked && (
                    <>
                      <p className="text-[11px] text-muted-foreground">
                        {t("Direct limit: {limit}%. Above requires Manager approval.", { limit: Number(data.limit_percent) })}
                      </p>
                      <div role="group" aria-label={t("Discount presets")} className="flex flex-wrap gap-1.5">
                        {(byPercent ? [5, 10, 15, 20] : [10, 20, 50, 100]).map((value) => (
                          <button
                            key={value}
                            type="button"
                            onClick={() => setDiscount(String(value))}
                            className="min-h-8 rounded-full border border-border px-2.5 text-xs text-muted-foreground transition-colors hover:bg-secondary"
                          >
                            {byPercent ? `${value}%` : rupees(value * 100)}
                          </button>
                        ))}
                      </div>
                      {discounts.length > 0 && (
                        <input
                          aria-label={t("Discount reason")}
                          placeholder={t("Reason for discount")}
                          maxLength={200}
                          className="control h-9!"
                          value={reason}
                          onChange={(event) => setReason(event.target.value)}
                        />
                      )}
                    </>
                  )
                )}
              </div>
              <div className="flex flex-col gap-2">
                <label htmlFor="tip" className="font-medium">
                  {t("Tip")}
                </label>
                <input id="tip" className="control h-10!" inputMode="decimal" autoComplete="off" value={tip} onChange={(event) => setTip(event.target.value)} />
              </div>
              {canDiscount && !locked && lines.length > 0 && (
                <details className="col-span-2 rounded-lg border border-border px-3 py-2">
                  <summary className="cursor-pointer font-medium">{t("Discount on an item")}</summary>
                  <ul className="mt-2 flex flex-col gap-1.5">
                    {lines.map((line) => (
                      <li key={line.id} className="flex items-center justify-between gap-3">
                        <span className="min-w-0 truncate">
                          {line.quantity} × {line.name} <span className="ml-1 text-xs text-muted-foreground">{rupees(line.amount)}</span>
                        </span>
                        <input
                          aria-label={t("Discount on {item}", { item: line.name })}
                          inputMode="decimal"
                          placeholder={t("₹ or %")}
                          className="control h-9! w-28!"
                          value={offLine[line.id] ?? ""}
                          onChange={(event) => setOffLine({ ...offLine, [line.id]: event.target.value })}
                        />
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
            {data.customer && data.customer.points > 0 && (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <label htmlFor="points" className="font-medium">
                    {t("Redeem loyalty points")}
                  </label>
                  <button
                    type="button"
                    className="text-xs font-medium text-primary hover:underline"
                    onClick={() =>
                      setPoints(String(Math.min(data.customer!.points, data.point_worth ? Math.floor((due - byDeposit - byCard) / data.point_worth) : 0)))
                    }
                  >
                    {t("Max ({points} available)", { points: data.customer.points })}
                  </button>
                </div>
                <input id="points" className="control h-10!" inputMode="numeric" value={points} onChange={(event) => setPoints(event.target.value)} />
              </div>
            )}
            {data.customer && data.customer.credit > 0 && (
              <Toggle on={credit} onChange={setCredit}>
                {t("Use store credit ({amount} available)", { amount: rupees(data.customer.credit) })}
              </Toggle>
            )}
            {data.deposit > 0 && (
              <Toggle on={deposit} onChange={setDeposit}>
                {t("Use the booking deposit ({amount})", { amount: rupees(data.deposit) })}
              </Toggle>
            )}
            {data.service_charge && !locked && (
              <Toggle on={service} onChange={setService}>
                {t("Service charge")}
              </Toggle>
            )}
            {canDiscount && !locked && (
              <div className="flex flex-col gap-2">
                <label htmlFor="coupon" className="font-medium">
                  {t("Coupon code (optional)")}
                </label>
                <div className="flex gap-2">
                  <input
                    id="coupon"
                    className="control h-10!"
                    value={coupon}
                    maxLength={30}
                    autoComplete="off"
                    placeholder={t("e.g. SAVE10")}
                    onChange={(event) => setCoupon(event.target.value)}
                  />
                  <Button className="h-10!" disabled={apply.isPending || (!coupon.trim() && !voucher)} onClick={() => apply.mutate()}>
                    {t("Apply")}
                  </Button>
                </div>
                {(apply.error || bill?.voucher_problem) && (
                  <p role="alert" className="text-xs text-destructive">
                    {apply.error?.message ?? bill?.voucher_problem}
                  </p>
                )}
              </div>
            )}
            <div className="flex flex-col gap-2">
              <label htmlFor="gift-card" className="font-medium">
                {t("Gift card code (optional)")}
              </label>
              <div className="flex gap-2">
                <input
                  id="gift-card"
                  className="control h-10!"
                  value={gift}
                  maxLength={40}
                  autoComplete="off"
                  placeholder={t("e.g. 8A7B629E8EEA")}
                  onChange={(event) => (setGift(event.target.value.toUpperCase()), setCard(null))}
                />
                <Button className="h-10!" disabled={gift.length < 4 || check.isPending} onClick={() => check.mutate()}>
                  {check.isPending ? t("Checking…") : t("Check")}
                </Button>
              </div>
              {check.error && (
                <p role="alert" className="text-xs text-destructive">
                  {check.error.message}
                </p>
              )}
              {check.data && !check.data.is_on && <p className="text-xs text-destructive">{t("This card was switched off.")}</p>}
              {card !== null && (
                <p className="text-xs text-success">{t("Balance {balance}, applying {amount}", { balance: rupees(card), amount: rupees(byCard) })}</p>
              )}
            </div>
            {!locked && <BuyerDetails order={order} />}
            <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
              <label htmlFor="split" className="text-xs text-muted-foreground">
                {t("Split between")}
              </label>
              <span className="flex items-center gap-2">
                <input
                  id="split"
                  inputMode="numeric"
                  className="control h-8! w-16! text-center"
                  value={split}
                  onChange={(event) => setSplit(event.target.value)}
                />
                <span className="text-xs text-muted-foreground">{t("guests")}</span>
              </span>
            </div>
            {shares > 1 && (
              <p className="-mt-2 text-center text-xs text-muted-foreground">
                {t("{amount} each. Enter each guest's share as a part payment, or collect separately and complete payment once for the whole table.", {
                  amount: rupees(Math.ceil(due / shares)),
                })}
              </p>
            )}
          </div>
        )}
        <Problem error={pay.error ?? send.error} />
        {tillShut && (
          <Link to="/workspace" className="text-primary underline">
            {t("Open your till shift on the Home screen before taking cash.")}
          </Link>
        )}

        <div className="sticky bottom-0 z-10 -mx-1 bg-card px-1 pt-2 pb-1 max-lg:border-t max-lg:border-border">
          <div className="flex flex-col gap-3 border-t border-border pt-4">
            {bill ? (
              <Summary bill={bill} tip={extra} covered={byDeposit + byCard + byPoints + byCredit} faded={stale} />
            ) : (
              <p className="text-muted-foreground">{t("Pricing the bill…")}</p>
            )}
            <div className="grid grid-cols-2 gap-2">{data.number ? <PrintBill billId={data.bill_id!} /> : <PrintSoFar orderId={order.id} />}</div>
          </div>
          <Button
            type="submit"
            kind="main"
            className="mt-3 h-12! w-full text-base!"
            disabled={pay.isPending || !bill || stale || !valid || tillShut || Boolean(bill.voucher_problem)}
          >
            {pay.isPending
              ? t("Processing…")
              : rest > 0
                ? t("Record partial payment · {amount}", { amount: rupees(applied) })
                : change > 0
                  ? t("Complete payment · change {amount}", { amount: rupees(change) })
                  : bill
                    ? t("Complete payment · {amount}", { amount: rupees(due + extra) })
                    : t("Complete payment")}
          </Button>
        </div>
      </Form>
      {/* Outside, because a browser cannot send a form that stands in another one. */}
      {open === "edit" && <EditBill orderId={order.id} onAdd={onAdd} onClose={() => setOpen("")} />}
      {open === "cancel" && <CancelOrder order={order} onClose={() => setOpen("")} />}
    </>
  );
}

type Page = { method: "upi" | "card"; amount: number; status: "open" | "paid" | "closed" | "odd" | "returned"; problem: string; url: string; qr: string };
type Online = { provider: string; is_test: boolean; page: Page | null };
/** The guest pays on the provider's page: they scan its code here. Shown once the Owner has connected a provider. `big`: UPI and card as two large buttons. */
export function PayOnline({ orderId, big }: { orderId: number; big?: boolean }) {
  const { data } = useLive<Online>(`orders/${orderId}/online`, { every: 5 });
  const [copied, setCopied] = useState(false);
  const open = useAct((method: "upi" | "card") => post(`orders/${orderId}/online`, { method }));
  if (!data?.provider) return null;
  const { page } = data;
  const waits = page?.status === "open" ? page : null;
  return (
    <section aria-label={t("Pay online with {name}", { name: data.provider })} className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
      <h3 className="flex items-center gap-2 text-sm font-medium">
        <Globe className="size-4" aria-hidden /> {t("Pay online with {name}", { name: data.provider })}
        {data.is_test && (
          <span className="inline-flex items-center gap-1 rounded bg-warning/10 px-1.5 py-0.5 text-xs text-warning">
            <FlaskConical className="size-3" aria-hidden /> {t("Test mode")}
          </span>
        )}
      </h3>
      {page?.status !== "paid" && (
        <>
          {!big && !waits && (
            <p className="text-xs text-muted-foreground">
              {t("Makes a {name} page for the amount still due on this bill. The customer pays there; card details never reach RestroFlow.", {
                name: data.provider,
              })}
            </p>
          )}
          <div className="grid grid-cols-2 gap-2">
            {(["upi", "card"] as const).map((method) => (
              <Button
                key={method}
                kind={waits?.method === method ? "main" : "plain"}
                aria-pressed={waits?.method === method}
                className={big ? "h-14! text-base!" : ""}
                disabled={open.isPending}
                onClick={() => open.mutate(method)}
              >
                {method === "upi" ? <QrCode aria-hidden /> : <CreditCard aria-hidden />} {method === "upi" ? t("UPI") : t("Card")}
              </Button>
            ))}
          </div>
          {page?.status === "closed" && (
            <p role="status" className="text-xs text-muted-foreground">
              {t("That payment page was closed without a payment. Choose UPI or card to try again.")}
            </p>
          )}
        </>
      )}
      <Problem error={open.error} />
      {waits && (
        <div className="flex flex-col items-center gap-2 rounded-lg bg-white p-3">
          <img src={waits.qr} alt={t("QR code of the payment page")} className="size-42" />
          <p className="text-xs font-medium text-[#17171a]">{t("Scan to pay {amount}", { amount: rupees(waits.amount) })}</p>
          <div className="flex gap-2">
            <a className={asButton("main", "small")} href={waits.url} target="_blank" rel="noreferrer">
              <ExternalLink aria-hidden /> {t("Open")}
            </a>
            <Button kind="main" size="small" onClick={() => void navigator.clipboard?.writeText(waits.url).then(() => setCopied(true))}>
              <Copy aria-hidden /> {copied ? t("Copied") : t("Copy link")}
            </Button>
          </div>
          <p role="status" className="text-center text-xs text-[#52525b]">
            {t("Waiting for the customer to pay. The bill closes only after {name} confirms the payment; this updates by itself.", { name: data.provider })}
          </p>
        </div>
      )}
      {page?.status === "paid" && (
        <Note kind="success">
          {data.is_test
            ? t("Test payment of {amount} recorded on the bill. No real money moved.", { amount: rupees(page.amount) })
            : t("Paid {amount} online.", { amount: rupees(page.amount) })}
        </Note>
      )}
      {page?.status === "odd" && (
        <Note kind="error">{t("A payment needs attention: {why} It is listed under Settings, Payment methods.", { why: page.problem })}</Note>
      )}
    </section>
  );
}

const Toggle = ({ on, onChange, children }: { on: boolean; onChange: (on: boolean) => void; children: ReactNode }) => (
  <label className="flex min-h-9 items-center gap-2">
    <input type="checkbox" className="size-4 accent-primary" checked={on} onChange={(event) => onChange(event.target.checked)} />
    {children}
  </label>
);

/** Every figure of the bill, in the order they stand on the paper. */
function Summary({ bill, tip, covered, faded }: { bill: Look; tip: number; covered: number; faded: boolean }) {
  const f = bill.figures;
  const taxes = f.cgst + f.sgst + f.igst;
  const row = (name: string, value: string, look = "") => (
    <div className={`flex items-center justify-between gap-3 text-muted-foreground ${look || "[&>dd]:text-foreground"}`}>
      <dt>{name}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
  const off = "[&>dd]:text-success";
  return (
    <dl aria-busy={faded} className={`flex flex-col gap-1 transition-opacity ${faded ? "opacity-60" : ""}`}>
      {row(t("Subtotal"), rupees(f.items_total))}
      {f.discount > 0 && row(bill.offer ? t("Discount ({offer})", { offer: bill.offer }) : t("Discount"), `−${rupees(f.discount)}`, off)}
      {taxes > 0 && f.discount > 0 && !f.gst_inside && row(t("Taxable amount"), rupees(f.taxable), "text-xs")}
      {f.igst > 0 && row(t("IGST"), rupees(f.igst), "text-xs")}
      {f.cgst > 0 && row(t("CGST"), rupees(f.cgst), "text-xs")}
      {f.sgst > 0 && row(t("SGST"), rupees(f.sgst), "text-xs")}
      {!taxes && row(t("GST (not charged)"), rupees(0), "text-xs")}
      {f.service_charge > 0 && row(t("Service charge"), rupees(f.service_charge))}
      {f.rounding !== 0 && row(t("Rounding"), rupees(f.rounding))}
      {tip > 0 && row(t("Tip"), rupees(tip))}
      {row(t("Total due"), rupees(f.total + tip), "mt-1 border-t border-border pt-2 font-medium text-foreground! [&>dd]:text-lg [&>dd]:font-semibold")}
      {bill.received > 0 && row(t("Paid so far"), rupees(bill.received))}
      {covered > 0 && row(t("Points, cards and credit"), `−${rupees(covered)}`, off)}
      {row(t("Balance due"), rupees(bill.due + tip - covered), "[&>dd]:text-base [&>dd]:font-semibold [&>dd]:text-foreground")}
    </dl>
  );
}

function Paid({ bill, change, given, onDone, label }: { bill: Bill; change: number; given: number; onDone: () => void; label: string }) {
  const [sharing, setSharing] = useState(false);
  useCustomerScreen({ bill_id: bill.id });
  const points = bill.payments.filter((one) => one.method === "points").reduce((sum, one) => sum + one.amount, 0);
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
      <CircleCheck className="size-10 text-success" aria-hidden />
      <p className="text-lg font-semibold">{t("Order #{number} paid", { number: bill.order.number })}</p>
      <p className="text-xs font-medium tracking-wide text-success uppercase">{t("Payment status: PAID")}</p>
      <p className="text-2xl font-semibold tabular-nums">{rupees(bill.figures.total)}</p>
      {given > 0 && <p className="text-muted-foreground tabular-nums">{t("Cash received: {amount}", { amount: rupees(given) })}</p>}
      {change > 0 && (
        <p className="rounded-lg bg-success/10 px-4 py-2 text-lg font-semibold text-success tabular-nums">
          {t("Change returned {amount}", { amount: rupees(change) })}
        </p>
      )}
      {points > 0 && <p className="text-xs text-muted-foreground">{t("{amount} paid with points", { amount: rupees(points) })}</p>}
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        <PrintBill billId={bill.id} />
        <Button size="tall" onClick={() => setSharing(true)}>
          <QrCode aria-hidden /> {t("Share receipt (QR)")}
        </Button>
        <Button size="tall" kind="main" onClick={onDone}>
          {label}
        </Button>
      </div>
      {sharing && <ShareReceipt billId={bill.id} onClose={() => setSharing(false)} />}
    </div>
  );
}

/** The guest takes the bill along on their own phone. */
export function ShareReceipt({ billId, onClose }: { billId: number; onClose: () => void }) {
  const { data, error } = useLive<{ link: string; qr: string; whatsapp: string }>(`bills/${billId}/guest-link`);
  const [copied, setCopied] = useState(false);
  return (
    <Dialog title={t("Share receipt")} about={t("The customer scans this code to see and save their bill.")} onClose={onClose}>
      {!data ? (
        <Loading error={error} />
      ) : (
        <div className="flex flex-col items-center gap-3">
          <img src={data.qr} alt={t("QR code of the bill")} className="size-52 rounded-lg bg-white p-2" />
          <div className="flex flex-wrap justify-center gap-2">
            <a className={asButton()} href={data.link} target="_blank" rel="noreferrer">
              <Share2 aria-hidden /> {t("Open")}
            </a>
            <Button onClick={() => void navigator.clipboard?.writeText(data.link).then(() => setCopied(true))}>{copied ? t("Copied") : t("Copy link")}</Button>
            {data.whatsapp && (
              <a className={asButton()} href={data.whatsapp} target="_blank" rel="noreferrer">
                {t("WhatsApp")}
              </a>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}

export function PickCustomer({ orderId, customer, locked }: { orderId: number; customer: Known | null; locked: boolean }) {
  const [text, setText] = useState("");
  const [adding, setAdding] = useState(false);
  const give = useAct(
    (id: number | null) => call("PUT", `orders/${orderId}/customer`, { customer_id: id }),
    () => setText(""),
  );
  if (customer)
    return (
      <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="flex items-center gap-2">
            <UserRound className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="truncate font-medium">{customer.name || customer.phone}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{t("{points} pts", { points: customer.points })}</span>
          </span>
          {customer.phone && <span className="text-xs text-muted-foreground">{customer.phone}</span>}
        </div>
        {!locked && (
          <button type="button" aria-label={t("Remove")} className="text-muted-foreground hover:text-destructive" onClick={() => give.mutate(null)}>
            <X className="size-4" />
          </button>
        )}
      </div>
    );
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <input
          className="control flex-1"
          aria-label={t("Attach customer")}
          placeholder={t("Attach customer (name or phone)…")}
          autoComplete="off"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Button onClick={() => setAdding(true)}>{t("Add customer")}</Button>
      </div>
      <Matches text={text} empty onPick={(one: Customer) => give.mutate(one.id)} />
      <Problem error={give.error} />
      {/* In the page itself, because a browser cannot send a form that stands in another one, here the payment. */}
      {adding && createPortal(<AddCustomer start={text} onClose={() => setAdding(false)} onDone={(one) => give.mutate(one.id)} />, document.body)}
    </div>
  );
}

export function AddCustomer({ start = "", onClose, onDone }: { start?: string; onClose: () => void; onDone: (one: Customer) => void }) {
  const isNumber = /^[+\d][\d -]*$/.test(start.trim());
  const add = useAct(
    (values: Record<string, string>) => post<Customer>("customers", values),
    (one) => (onDone(one), onClose()),
  );
  return (
    <Dialog title={t("Add customer")} onClose={onClose}>
      <Form className="flex flex-col gap-4" onSubmit={(values) => add.mutate(values)}>
        <Field label={t("Name")} name="name" defaultValue={isNumber ? "" : start} autoComplete="off" autoFocus error={add.error} />
        <Field label={t("Phone")} name="phone" type="tel" defaultValue={isNumber ? start : ""} autoComplete="off" error={add.error} />
        <Field label={t("Email (optional)")} name="email" type="email" autoComplete="off" error={add.error} />
        <Problem error={add.error} />
        <Button type="submit" kind="main" disabled={add.isPending}>
          {add.isPending ? t("Saving…") : t("Add customer")}
        </Button>
      </Form>
    </Dialog>
  );
}

function BuyerDetails({ order }: { order: Order }) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const [values, setValues] = useState({ gstin: "", firm: "" });
  const save = useAct(
    async () => {
      const bill = await post<Bill>(`orders/${order.id}/bill`);
      await call("PUT", `bills/${bill.id}`, {
        customer_name: bill.customer_name,
        customer_phone: bill.customer_phone,
        customer_gstin: values.gstin,
        customer_firm: values.firm,
        with_service_charge: bill.with_service_charge,
      });
    },
    () => (setSaved(true), setOpen(false)),
  );
  if (!open)
    return (
      <div className="flex flex-col gap-2">
        {saved && <Note kind="success">{t("GST details saved on the bill")}</Note>}
        <Button size="small" className="self-start" onClick={() => setOpen(true)}>
          {t("Add buyer GSTIN (business invoice)")}
        </Button>
      </div>
    );
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border p-3">
      <p className="font-medium">{t("Business invoice (B2B)")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label={t("Buyer GSTIN")}
          name="customer_gstin"
          value={values.gstin}
          maxLength={15}
          autoComplete="off"
          onChange={(event) => setValues({ ...values, gstin: event.target.value.toUpperCase() })}
          error={save.error}
        />
        <Field
          label={t("Buyer legal name")}
          name="customer_firm"
          value={values.firm}
          maxLength={120}
          autoComplete="off"
          onChange={(event) => setValues({ ...values, firm: event.target.value })}
          error={save.error}
        />
      </div>
      <Problem error={save.error} />
      <Button size="small" kind="main" className="self-end" disabled={save.isPending || values.gstin.length !== 15} onClick={() => save.mutate()}>
        {t("Save on bill")}
      </Button>
    </div>
  );
}

export function PayDialog({ orderId, number, onClose }: { orderId: number; number: string; onClose: () => void }) {
  return (
    <Dialog
      size="large"
      title={t("Record a payment for bill #{number}", { number })}
      about={t("Enter what the customer is paying now. Anything left stays on their account.")}
      onClose={onClose}
    >
      <Checkout orderId={orderId} onDone={onClose} doneLabel={t("Done")} />
    </Dialog>
  );
}
