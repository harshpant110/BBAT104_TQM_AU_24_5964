import { useQuery } from "@tanstack/react-query";
import {
  Ban,
  ChefHat,
  Download,
  HandCoins,
  Minus,
  Pencil,
  Phone,
  Plus,
  RotateCcw,
  Send,
  ShieldCheck,
  ShoppingBag,
  Check as Tick,
  Trash2,
  X,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import {
  type ApiError,
  type Approval,
  api,
  type Bill,
  call,
  type Method,
  newKey,
  type Order,
  type OrderLine,
  type OrderRow,
  type Table,
  type Waiters,
} from "../api";
import { BrandMark } from "../brand";
import { DishPicture } from "../catalogue";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { say } from "../toast";
import {
  asButton,
  Button,
  Check,
  Choice,
  Dialog,
  Field,
  Foot,
  Form,
  inRupees,
  Labelled,
  Loading,
  Mark,
  MoneyField,
  Note,
  PasswordField,
  Problem,
  paise,
  post,
  rupees,
} from "../ui";
import { said, t } from "../words";
import { PayDialog, PayWith } from "./Checkout";

export const KIND_NAMES = { dine_in: t("Dine-in"), takeaway: t("Takeaway") };
export const orderLines = (order: Order) =>
  order.tickets
    .flatMap((ticket) => ticket.lines.map((line) => ({ ...line, waits: ticket.waits_for })))
    .filter((line) => (line.status !== "cancelled" || order.status === "cancelled") && !line.part_of);
const STARTED = ["cooking", "ready", "served"];

export const SourceMark = ({ online }: { online: boolean }) => (
  <span className={`rounded-full px-2 py-0.5 text-xs font-normal ${online ? "bg-primary/10 text-primary" : "bg-secondary text-muted-foreground"}`}>
    {online ? t("Online") : t("Offline")}
  </span>
);
export const KindMark = ({ order }: { order: Pick<OrderRow, "kind"> }) => (
  <Mark light tone={order.kind === "dine_in" ? "plain" : "quiet"}>
    {KIND_NAMES[order.kind]}
  </Mark>
);
export const stateOf = (order: OrderRow, waits = false) =>
  waits ? t("Awaiting acceptance") : order.status === "cancelled" ? t("Cancelled") : order.is_paid ? t("Paid") : t("Open");

/* ---------------------------------------------------------------- somebody else has to agree */

type Approver = { id: number; name: string; is_owner: boolean; has_pin: boolean };
/** A Manager says yes on this very screen, with their PIN or their password. Without it the request waits for one of them. */
export function ApprovalHere({ error }: { error?: ApiError | null }) {
  const [who, setWho] = useState("");
  const { data } = useLive<{ approvers: Approver[] }>("approvers");
  const chosen = data?.approvers.find((one) => String(one.id) === who);
  return (
    <fieldset className="flex flex-col gap-3 rounded-lg border border-warning/40 bg-warning/5 p-3">
      <legend className="flex items-center gap-1.5 px-1 text-sm font-medium">
        <ShieldCheck className="size-4 text-warning" aria-hidden />
        {t("Approval needed")}
      </legend>
      {data && !data.approvers.length ? (
        <p role="alert" className="text-destructive">
          {t("Nobody else can approve this. Ask the Owner to change the limit or your permissions.")}
        </p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {t("This is above your limit. Ask a manager to approve it here with their PIN or password, or send it to them.")}
          </p>
          <Choice label={t("Approved by")} name="approver_id" value={who} onChange={(event) => setWho(event.target.value)} error={error}>
            <option value="">{t("Nobody here: send it to a manager")}</option>
            {data?.approvers.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </Choice>
          {chosen &&
            (chosen.has_pin ? (
              <Field label={t("Approver's PIN")} name="pin" type="password" inputMode="numeric" autoComplete="off" maxLength={8} error={error} />
            ) : (
              <PasswordField label={t("Approver's password")} name="pin" autoComplete="off" error={error} />
            ))}
        </>
      )}
    </fieldset>
  );
}

/** What became of a request to a Manager. */
export function RequestNote({ request }: { request?: Approval }) {
  if (!request || request.status === "withdrawn") return null;
  const tone =
    request.status === "rejected"
      ? "bg-destructive/10 text-destructive"
      : request.status === "approved"
        ? "bg-success/10 text-success"
        : "bg-warning/10 text-warning";
  return (
    <p role="status" className={`rounded-lg px-3 py-2 text-xs ${tone}`}>
      {request.status === "waiting"
        ? t("Waiting for a manager to decide.")
        : request.status === "approved"
          ? t("Approved by {name}.", { name: request.decided_by?.name ?? "" })
          : t("Rejected by {name}: {reason}", { name: request.decided_by?.name ?? "", reason: request.note })}
    </p>
  );
}

/** A reason with quick answers, and what it does. Used wherever something is refused or taken back. */
export function ReasonDialog({
  title,
  about,
  warning,
  usual = [],
  label,
  keep = t("Go back"),
  hint = t("Why?"),
  needsApproval,
  children,
  onSend,
  onClose,
}: {
  title: ReactNode;
  about: string;
  warning?: string;
  usual?: string[];
  label: string;
  keep?: string;
  hint?: string;
  needsApproval?: boolean;
  children?: ReactNode;
  onSend: (values: Record<string, string>) => Promise<unknown>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const send = useAct(onSend, onClose);
  return (
    <Dialog title={title} about={about} onClose={onClose}>
      <Form className="flex flex-col gap-4" onSubmit={(values) => send.mutate(values)}>
        {warning && <Note kind="warning">{warning}</Note>}
        <div className="flex flex-col gap-2">
          <Field
            label={t("Reason")}
            name="reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={300}
            placeholder={hint}
            autoComplete="off"
            autoFocus
            error={send.error}
          />
          {usual.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {usual.map((one) => (
                <Button key={one} size="small" onClick={() => setReason(one)}>
                  {one}
                </Button>
              ))}
            </div>
          )}
        </div>
        {children}
        {needsApproval && <ApprovalHere error={send.error} />}
        <Problem error={send.error} />
        <Foot>
          <Button size="tall" onClick={onClose}>
            {keep}
          </Button>
          <Button type="submit" size="tall" kind="danger" disabled={send.isPending || reason.trim().length < 3}>
            {send.isPending ? t("Working…") : label}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}
export const approvedBy = (values: Record<string, string>) => (values.approver_id ? { approver_id: Number(values.approver_id), pin: values.pin ?? "" } : {});

/* ---------------------------------------------------------------- the dialogs of one order */

const LEFT = [t("Guest left"), t("Wrong order"), t("Duplicate order"), t("Out of stock")];
export function CancelOrder({ order, onClose, onDone }: { order: Order; onClose: () => void; onDone?: () => void }) {
  const me = useMe();
  const lines = orderLines(order);
  const direct = me.permissions.includes("manage_orders") || !lines.some((line) => !line.waits);
  const started = lines.filter((line) => STARTED.includes(line.status));
  return (
    <ReasonDialog
      title={t("Cancel order #{number}?", { number: order.number })}
      about={t(
        "The kitchen tickets are withdrawn and the table is freed. Nothing has been paid or taken from stock yet. The order stays in History with your reason and name.",
      )}
      warning={started.length ? t("The kitchen has already started: {dishes}.", { dishes: started.map((line) => line.name).join(", ") }) : undefined}
      usual={LEFT}
      hint={t("Why is this order cancelled?")}
      keep={t("Keep order")}
      label={started.length ? t("Cancel anyway") : t("Cancel order")}
      needsApproval={!direct}
      onClose={onClose}
      onSend={async (values) => {
        const reason = values.by_guest ? t("Asked by the guest: {reason}", { reason: values.reason }) : values.reason;
        if (direct) await post(`orders/${order.id}/cancel`, { reason });
        else
          await post(`orders/${order.id}/ask-to-cancel`, {
            whole: true,
            items: lines.map((line) => ({ line_id: line.id, quantity: line.quantity })),
            reason,
            ...approvedBy(values),
          });
        onDone?.();
      }}
    >
      <Check name="by_guest" label={t("The guest asked to cancel")} />
    </ReasonDialog>
  );
}

export function EditBill({ orderId, onClose, onAdd }: { orderId: number; onClose: () => void; onAdd?: () => void }) {
  const go = useNavigate();
  const { data: order, error } = useLive<Order>(`orders/${orderId}`);
  const tables = useLive<{ tables: Table[] }>("tables", { on: order?.kind === "dine_in" });
  const [removing, setRemoving] = useState<number | null>(null);
  const me = useMe();
  const direct = me.permissions.includes("manage_orders");
  const cut = useAct(
    ({ line, quantity, reason }: { line: OrderLine; quantity: number; reason: string }) =>
      post(`orders/${orderId}/${direct ? "cancel-dishes" : "ask-to-cancel"}`, { items: [{ line_id: line.id, quantity }], reason }),
    (_, { line, quantity }) => {
      setRemoving(null);
      if (direct && quantity === line.quantity) say(t("{name} removed from the bill", { name: line.name }));
    },
  );
  const move = useAct(
    (table_id: number) => post(`orders/${orderId}/table`, { table_id }),
    () => say(t("Bill moved. Both tables are updated.")),
  );
  const details = useAct(
    (values: Record<string, string>) => call("PUT", `orders/${orderId}/details`, values),
    () => say(t("Bill details saved")),
  );
  const lines = order ? orderLines(order) : [];
  const free = tables.data?.tables.filter((table) => table.state === "free") ?? [];
  return (
    <Dialog
      size="large"
      title={`${t("Edit bill")}${order ? ` #${order.number}` : ""}`}
      about={t("Totals and tax update automatically. Every change is recorded in the audit log.")}
      onClose={onClose}
    >
      {!order ? (
        <Loading error={error} />
      ) : order.status !== "open" || order.is_billed ? (
        <p className="rounded-lg bg-secondary/60 px-3 py-2 text-muted-foreground">
          {order.is_paid ? t("This bill is paid, so it can't be edited. Use Refund to correct it.") : t("Only open bills can be edited.")}
        </p>
      ) : (
        <div className="flex min-w-0 flex-col gap-5">
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
            {lines.map((line) => {
              const locked = STARTED.includes(line.status) && !direct;
              return (
                <li key={line.id} className="flex flex-col gap-2 px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <DishPicture src={line.photo ?? null} icon="size-4" className="size-9 rounded-lg border border-border/40" />
                      <div className="min-w-0">
                        <p className="truncate font-medium">
                          {line.quantity}× {line.name}
                        </p>
                        {line.options.length > 0 && <p className="truncate text-xs text-muted-foreground">{line.options.map((one) => one.name).join(", ")}</p>}
                        {STARTED.includes(line.status) && (
                          <p className="text-xs text-warning">
                            {locked ? t("Kitchen has started this and can't change it") : t("The kitchen has started this")}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <span className="mr-2 tabular-nums">{rupees(line.amount)}</span>
                      <Button
                        size="icon"
                        aria-label={t("One fewer {name}", { name: line.name })}
                        disabled={locked || line.quantity < 2 || cut.isPending}
                        onClick={() => cut.mutate({ line, quantity: 1, reason: t("One fewer on the bill") })}
                      >
                        <Minus className="size-3.5" />
                      </Button>
                      <Button
                        size="icon"
                        className="text-destructive"
                        aria-label={t("Remove {name}", { name: line.name })}
                        disabled={locked || lines.length < 2}
                        onClick={() => setRemoving(line.id)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                  {removing === line.id && (
                    <Form
                      className="flex flex-col gap-2 rounded-lg bg-destructive/5 p-2"
                      onSubmit={(values) => cut.mutate({ line, quantity: line.quantity, reason: values.reason ?? "" })}
                    >
                      <Field
                        label={t("Remove {quantity}× {name}? Reason", { quantity: line.quantity, name: line.name })}
                        name="reason"
                        maxLength={200}
                        autoFocus
                        autoComplete="off"
                        placeholder={t("e.g. guest changed their mind")}
                        error={cut.error}
                      />
                      {cut.error && !cut.error.fields.reason && <Problem error={cut.error} />}
                      <div className="flex justify-end gap-2">
                        <Button size="small" onClick={() => setRemoving(null)}>
                          {t("Keep")}
                        </Button>
                        <Button size="small" kind="danger" type="submit" disabled={cut.isPending}>
                          {cut.isPending ? t("Removing…") : t("Remove item")}
                        </Button>
                      </div>
                    </Form>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="flex flex-col gap-2">
            <Button className="w-full" onClick={() => (onAdd ? (onClose(), onAdd()) : void go(`/pos?order=${orderId}`))}>
              <ShoppingBag aria-hidden /> {t("Add items in POS")}
            </Button>
            <p className="text-xs text-muted-foreground">{t("Added food fires a new kitchen ticket on this same bill.")}</p>
          </div>
          <div className="flex items-center justify-between rounded-lg bg-secondary/40 px-3 py-2">
            <span className="text-muted-foreground">{t("Total (incl. tax)")}</span>
            <span className="font-semibold tabular-nums">{rupees(order.total)}</span>
          </div>
          {order.kind === "dine_in" && (
            <Labelled label={t("Move to another table")} name="table">
              {(ids) => (
                <select
                  className="control"
                  value=""
                  disabled={move.isPending || !free.length}
                  onChange={(event) => event.target.value && move.mutate(Number(event.target.value))}
                  {...ids}
                >
                  <option value="">
                    {free.length ? t("Currently {table}. Choose a free table", { table: said(order.place) }) : t("No free table available")}
                  </option>
                  {free.map((table) => (
                    <option key={table.id} value={table.id}>
                      {t("Table {name}", { name: table.name })}
                    </option>
                  ))}
                </select>
              )}
            </Labelled>
          )}
          <Form className="flex flex-col gap-3" onSubmit={(values) => details.mutate(values)}>
            <Field label={t("Guest name")} name="guest_name" defaultValue={order.guest_name} maxLength={80} autoComplete="off" error={details.error} />
            <Field label={t("Note")} name="note" defaultValue={order.note} maxLength={300} autoComplete="off" error={details.error} />
            <Button type="submit" disabled={details.isPending}>
              {details.isPending ? t("Saving…") : t("Save details")}
            </Button>
          </Form>
          <Problem error={cut.error && removing === null ? cut.error : (move.error ?? details.error)} />
          {cut.data !== undefined && !direct && (cut.data as Approval | null)?.status === "waiting" && (
            <Note>{t("Sent to a manager. The dish stays on the bill until they agree.")}</Note>
          )}
        </div>
      )}
    </Dialog>
  );
}

/** Which dishes, and how many of each. */
function Picked({ lines, counts, setCounts }: { lines: OrderLine[]; counts: Record<number, number>; setCounts: (next: Record<number, number>) => void }) {
  const step = (line: OrderLine, by: number) => setCounts({ ...counts, [line.id]: Math.min(line.quantity, Math.max(0, (counts[line.id] ?? 0) + by)) });
  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {lines.map((line) => (
        <li key={line.id} className="flex items-center justify-between gap-2 px-3 py-2">
          <span className="min-w-0">
            <span className="font-medium">{line.name}</span>
            <span className="block text-xs text-muted-foreground">
              {t("{quantity} on this bill · {amount}", { quantity: line.quantity, amount: rupees(line.amount) })}
            </span>
          </span>
          <span className="flex items-center gap-1">
            <Button size="icon" aria-label={t("Move one fewer {name}", { name: line.name })} onClick={() => step(line, -1)}>
              <Minus />
            </Button>
            <output className="w-6 text-center tabular-nums">{counts[line.id] ?? 0}</output>
            <Button size="icon" aria-label={t("Move one more {name}", { name: line.name })} onClick={() => step(line, 1)}>
              <Plus />
            </Button>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function SplitOrMove({ order, move, onClose, onDone }: { order: Order; move?: boolean; onClose: () => void; onDone: (orderId: number) => void }) {
  const [counts, setCounts] = useState<Record<number, number>>({});
  const [to, setTo] = useState("");
  const [key] = useState(newKey);
  const { data } = useLive<{ orders: OrderRow[] }>("orders?status=open", { on: Boolean(move) });
  const lines = orderLines(order);
  const picked = lines.filter((line) => counts[line.id]);
  const moving = picked.reduce((sum, line) => sum + counts[line.id]!, 0);
  const all = lines.reduce((sum, line) => sum + line.quantity, 0);
  const others = data?.orders.filter((one) => one.id !== order.id && !one.is_billed) ?? [];
  const target = others.find((one) => String(one.id) === to);
  const act = useAct(
    () =>
      post<Order>(`orders/${order.id}/${move ? "move-dishes" : "split"}`, {
        ...(move ? { to: Number(to) } : { key }),
        items: picked.map((line) => ({ line_id: line.id, quantity: counts[line.id] })),
      }),
    (result) => onDone(result.id),
  );
  return (
    <Dialog
      title={move ? t("Transfer items") : t("Split this bill")}
      about={
        move
          ? t("Choose what moves and which bill receives it. Both bills stay open and are paid on their own.")
          : t("Choose what goes on the new bill. Each bill is paid on its own, with any payment method.")
      }
      onClose={onClose}
    >
      <div className="flex flex-col gap-4">
        {move && (
          <Choice label={t("Destination bill")} name="to" value={to} onChange={(event) => setTo(event.target.value)}>
            <option value="">{t("Destination bill")}</option>
            {others.map((one) => (
              <option key={one.id} value={one.id}>
                #{one.number} · {said(one.place)} · {rupees(one.total)}
              </option>
            ))}
          </Choice>
        )}
        <Picked lines={lines} counts={counts} setCounts={setCounts} />
        <Problem error={act.error} />
        <Button kind="main" disabled={act.isPending || !moving || moving >= all || (move && !target)} onClick={() => act.mutate()}>
          {!moving
            ? t("Choose items to move")
            : moving >= all
              ? t("Leave at least one item")
              : !move
                ? t("Move {moving} to a new bill", { moving })
                : target
                  ? t("Move {moving} to bill #{number}", { moving, number: target.number })
                  : t("Transfer items")}
        </Button>
      </div>
    </Dialog>
  );
}

export function ChangeWaiter({ order, onClose }: { order: Order; onClose: () => void }) {
  const { data } = useLive<Waiters>("waiters");
  const direct = useMe().permissions.includes("manage_orders");
  const give = useAct(
    (values: Record<string, string>) =>
      post(`orders/${order.id}/${direct ? "waiter" : "ask-to-hand-over"}`, { waiter_id: Number(values.waiter_id), reason: values.reason }),
    onClose,
  );
  return (
    <Dialog title={t("Change waiter")} about={t("The new waiter sees and serves this order. Who took it stays on record.")} onClose={onClose}>
      <Form className="flex flex-col gap-4" onSubmit={(values) => give.mutate(values)}>
        <Choice label={t("New waiter")} name="waiter_id" error={give.error}>
          <option value="">{t("Choose a waiter")}</option>
          {data?.waiters
            .filter((one) => one.id !== order.waiter.id)
            .map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
        </Choice>
        <Field label={t("Reason")} name="reason" maxLength={300} autoComplete="off" error={give.error} />
        <Problem error={give.error} />
        <Foot>
          <Button size="tall" onClick={onClose}>
            {t("Close")}
          </Button>
          <Button size="tall" kind="main" type="submit" disabled={give.isPending}>
            {t("Save")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

const BACK_BY: Method[] = ["cash", "card", "upi", "other", "credit"];
export function RefundDialog({ billId, onClose }: { billId: number; onClose: () => void }) {
  const me = useMe();
  const { data: bill, error } = useLive<Bill>(`bills/${billId}`);
  const limits = useLive<{ limits: { refund: number } | null }>("workspace").data?.limits;
  const [key] = useState(newKey);
  const [picked, setMethod] = useState<Method | null>(null);
  const [typed, setAmount] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const refund = useAct(
    (body: Record<string, unknown>) => post<{ asked: Approval | null }>(`bills/${billId}/refunds`, body),
    ({ asked }, { amount }) => {
      if (asked?.status === "waiting") return;
      say(t("Refunded {amount} on order #{number}", { amount: rupees(Number(amount)), number: bill!.order.number }));
      onClose();
    },
  );
  if (!bill)
    return (
      <Dialog title={t("Refund")} onClose={onClose}>
        <Loading error={error} />
      </Dialog>
    );
  const left = (method: Method) =>
    bill.payments.filter((p) => p.method === method).reduce((sum, p) => sum + p.amount, 0) -
    bill.refunds.filter((r) => (r.instead_of || r.method) === method).reduce((sum, r) => sum + r.amount, 0);
  const paid = (Object.keys(PayWith) as Method[]).filter((method) => left(method) > 0);
  const method = picked ?? paid[0] ?? "cash";
  // Store credit takes the place of whatever was paid with money.
  const from = method === "credit" && left("credit") <= 0 ? (paid.find((one) => one !== "points" && one !== "gift") ?? paid[0]) : method;
  const most = from ? left(from) : 0;
  const amount = typed ?? inRupees(most);
  const settled = bill.due <= 0;
  const above =
    me.role !== "owner" &&
    !me.permissions.includes("approve_requests") &&
    (paise(amount) ?? 0) + bill.refunds.reduce((sum, r) => sum + r.amount, 0) > (limits?.refund ?? 0);
  return (
    <Dialog title={t("Refund order #{number}", { number: bill.order.number })} onClose={onClose}>
      {refund.data?.asked?.status === "waiting" ? (
        <div className="flex flex-col gap-4">
          <RequestNote request={refund.data.asked} />
          <Button kind="main" size="tall" onClick={onClose}>
            {t("Close")}
          </Button>
        </div>
      ) : (
        <Form
          className="flex flex-col gap-4"
          onSubmit={(values) =>
            refund.mutate({
              key,
              method: from,
              amount: paise(amount),
              lowers_bill: settled,
              as_credit: method === "credit" && from !== "credit",
              reason,
              ...approvedBy(values),
            })
          }
        >
          <MoneyField
            label={t("Amount (max {most})", { most: rupees(most) })}
            name="amount"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            error={refund.error}
          />
          <div className="flex flex-col gap-2">
            <span className="font-medium">{t("Refund method")}</span>
            <PayButtons
              label={t("Refund method")}
              methods={[...new Set([...paid, ...BACK_BY.filter((one) => one === "credit" && bill.customer && settled)])]}
              value={method}
              onChange={setMethod}
            />
            <p className="text-xs text-muted-foreground">{t("Money goes back the way it came in. For a known guest it can stay here as store credit.")}</p>
          </div>
          <Field
            label={t("Reason")}
            name="reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={300}
            autoComplete="off"
            placeholder={t("Why is this refund given?")}
            error={refund.error}
          />
          <p className="text-xs text-muted-foreground">
            {settled
              ? t("The bill gets smaller and a credit note is made. A refund alone does not change stock.")
              : t("The money is put back on the balance due of this bill.")}
          </p>
          {above && <ApprovalHere error={refund.error} />}
          <Problem error={refund.error} />
          <Foot>
            <Button type="submit" kind="danger" disabled={refund.isPending || reason.trim().length < 3 || !most}>
              {refund.isPending ? t("Refunding…") : t("Issue refund")}
            </Button>
          </Foot>
        </Form>
      )}
    </Dialog>
  );
}

export function PayButtons({
  methods,
  value,
  onChange,
  label = t("Payment method"),
}: {
  methods: Method[];
  value: Method;
  onChange: (method: Method) => void;
  label?: string;
}) {
  return (
    <div role="group" aria-label={label} className={`grid gap-2 ${methods.length > 4 ? "grid-cols-3" : "grid-cols-4"}`}>
      {methods.map((method) => {
        const [name, Icon] = PayWith[method];
        return (
          <button
            key={method}
            type="button"
            aria-pressed={value === method}
            onClick={() => onChange(method)}
            className="flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-xl border border-border px-1 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-foreground aria-pressed:shadow-sm"
          >
            <Icon className="size-[18px] shrink-0" aria-hidden />
            <span className="max-w-full truncate">{name}</span>
          </button>
        );
      })}
    </div>
  );
}

export function VoidBill({ billId, number, onClose, onDone }: { billId: number; number: string; onClose: () => void; onDone?: () => void }) {
  const direct = useMe().permissions.includes("cancel_bills");
  return (
    <ReasonDialog
      title={
        <span className="flex items-center gap-2">
          <Ban className="size-5 text-destructive" aria-hidden /> {t("Void bill #{number}?", { number })}
        </span>
      }
      about={t("The bill stays on record, marked as void, with your reason and name. A paid bill must be fully refunded first. This cannot be undone.")}
      hint={t("Why is this bill voided?")}
      keep={t("Keep bill")}
      label={t("Void bill")}
      needsApproval={!direct}
      onClose={onClose}
      onSend={(values) =>
        post(`bills/${billId}/cancel`, { reason: values.reason, ...approvedBy(values) }).then(() => (say(t("Bill #{number} voided", { number })), onDone?.()))
      }
    />
  );
}

/* ---------------------------------------------------------------- the whole order */

const cap = "text-xs font-medium tracking-wide text-muted-foreground uppercase";
const grey = "rounded-lg bg-secondary/40 px-3 py-2 text-xs text-muted-foreground";
const REFUSE = [t("Closing soon"), t("Out of stock"), t("Too busy")];

/** Everything about one order, over the page it was opened from. */
/** Opens an order over the page one is on. The address holds it, so a link or a message can lead there as well. */
export function useOrderWindow() {
  const [, setAsked] = useSearchParams();
  return (orderId: number) => setAsked((asked) => (asked.set("see", String(orderId)), asked));
}
export function OrderWindow() {
  const [asked, setAsked] = useSearchParams();
  const orderId = Number(asked.get("see"));
  const see = (id?: number) => setAsked((now) => (id ? now.set("see", String(id)) : now.delete("see"), now), { replace: true });
  return orderId > 0 ? <OrderDialog key={orderId} orderId={orderId} onOpen={see} onClose={() => see()} /> : null;
}

export function OrderDialog({ orderId, onClose, onOpen }: { orderId: number; onClose: () => void; onOpen?: (orderId: number) => void }) {
  const me = useMe();
  const can = (what: string) => me.permissions.includes(what);
  const { data: order, error } = useLive<Order>(`orders/${orderId}`);
  const bill = useQuery<{ bill: Bill | null }, ApiError>({
    queryKey: ["live", `orders/${orderId}/bill`],
    queryFn: () => call("GET", `orders/${orderId}/bill`),
    enabled: Boolean(order?.is_billed) && (can("take_payments") || can("see_sales")),
  }).data?.bill;
  const mine = useLive<{ approvals: Approval[] }>("approvals/mine", { on: can("take_orders") && !can("manage_orders") }).data?.approvals.find(
    (one) => one.order_id === orderId && one.kind.startsWith("cancel"),
  );
  const [open, setOpen] = useState<"" | "cancel" | "edit" | "split" | "move" | "pay" | "refund" | "void" | "waiter" | "refuse">("");
  const [sending, setSending] = useState(false);
  const ask = useAct(
    () => post(`orders/${orderId}/ask-bill`),
    () => {
      setSending(false);
      say(t("Bill #{number} sent to the cashier.", { number: order!.number }));
    },
  );
  const withdraw = useAct((id: number) => post(`approvals/${id}/withdraw`));
  const waits = order?.tickets.find((ticket) => ticket.waits_for === "staff" || ticket.waits_for === "payment");
  const pending = Boolean(waits && order?.status === "open");
  const answer = useAct(
    (body: { accept: boolean; without_payment?: boolean }) => post<Order>(`tickets/${waits!.id}/answer`, body),
    ({ tickets }) => (
      say(
        tickets.some((ticket) => ticket.waits_for === "payment")
          ? t("Order accepted. It goes to the kitchen when the guest has paid.")
          : t("Order accepted and sent to the kitchen"),
      ),
      onClose()
    ),
  );
  const lines = order ? orderLines(order) : [];
  const close = () => setOpen("");
  const received = bill && bill.status === "issued" && bill.due > 0 ? bill.received : 0;
  const isOpen = order?.status === "open" && !order.is_paid;
  const billState = order?.is_paid ? "done" : bill?.cashier ? "taken" : order?.bill_asked ? "sent" : "not";
  return (
    <>
      <Dialog
        title={
          <span className="flex items-center gap-2">
            {order ? t("Order #{number}", { number: order.number }) : t("Order details")}
            {order && <SourceMark online={order.is_online} />}
          </span>
        }
        onClose={onClose}
      >
        {!order ? (
          <Loading error={error} />
        ) : (
          <div className="flex flex-col gap-4">
            <Problem error={ask.error ?? answer.error ?? withdraw.error} />
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <KindMark order={order} />
              <Mark>{stateOf(order, pending)}</Mark>
              {order.table_id && <span>{said(order.place)}</span>}
            </div>
            <section className="flex flex-col gap-1">
              <h3 className={cap}>{t("Items")}</h3>
              <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
                {lines.map((line) => (
                  <li key={line.id} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="flex min-w-0 items-center gap-2.5">
                      <DishPicture src={line.photo ?? null} icon="size-4" className="size-10 rounded-lg border border-border/40" />
                      <span className="flex min-w-0 flex-col">
                        <span className="font-medium">
                          {line.quantity}× {line.name}
                        </span>
                        {line.options.length > 0 && <span className="text-xs text-muted-foreground">{line.options.map((one) => one.name).join(", ")}</span>}
                      </span>
                    </span>
                    <span className="shrink-0 tabular-nums">{rupees(line.amount)}</span>
                  </li>
                ))}
              </ul>
            </section>
            <OrderSums order={order} bill={bill} received={received} />
            <section className="flex flex-col gap-2">
              <h3 className={cap}>{t("Customer")}</h3>
              <span className="font-medium">{order.guest_name || t("Walk-in guest")}</span>
              {order.guest_phone ? (
                <>
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <Phone className="size-4" aria-hidden /> {order.guest_phone}
                  </span>
                  <span className="flex gap-2">
                    <a href={`tel:${order.guest_phone}`} className={`${asButton("main", "small")} flex-1`}>
                      <Phone aria-hidden /> {t("Call")}
                    </a>
                    <a href={order.whatsapp} target="_blank" rel="noreferrer" className={`${asButton("plain", "small")} flex-1`}>
                      <BrandMark of="whatsapp" className="size-4" /> {t("WhatsApp")}
                    </a>
                  </span>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">{t("No phone number on file.")}</p>
              )}
            </section>
            {order.note && <p className={grey}>{t("Note: {note}", { note: order.note })}</p>}
            {pending &&
              (order.can_change || can("handle_guest_orders") ? (
                <div className="flex gap-2">
                  <Button
                    kind="main"
                    size="tall"
                    className="flex-1"
                    disabled={answer.isPending}
                    onClick={() => answer.mutate({ accept: true, without_payment: waits!.waits_for === "payment" })}
                  >
                    <Tick aria-hidden /> {t("Accept order")}
                  </Button>
                  <Button kind="danger" size="tall" className="flex-1" onClick={() => setOpen("refuse")}>
                    <X aria-hidden /> {t("Decline")}
                  </Button>
                </div>
              ) : (
                <p className={grey}>{t("Waiting for someone with permission to accept or decline orders.")}</p>
              ))}
            {order.status === "cancelled" && (
              <p className={grey}>{order.cancel_reason ? t("Cancelled: {reason}", { reason: said(order.cancel_reason) }) : t("Cancelled")}</p>
            )}
            {bill?.is_void && (
              <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">{t("Voided: {reason}", { reason: said(bill.cancel_reason) })}</p>
            )}
            {order.is_paid && !bill?.is_void && (
              <p className={grey}>
                {t(
                  "A paid bill is never edited or deleted. Correct it with a refund (each refund is recorded with its reason); a fully refunded bill can then be voided.",
                )}
              </p>
            )}
            {bill && (
              <a className={`${asButton("plain", "large")} w-full`} href={`${api}bills/${bill.id}/invoice.pdf`} target="_blank" rel="noreferrer">
                <Download aria-hidden /> {t("Download PDF")}
              </a>
            )}
            {isOpen && !pending && (
              <section className="flex flex-col gap-2 rounded-lg border border-border bg-secondary/30 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className={cap}>{t("Cashier bill request")}</h3>
                  <Mark tone={billState === "sent" ? "warn" : billState === "taken" ? "good" : "plain"}>
                    {billState === "taken" ? t("Being processed") : billState === "sent" ? t("Sent to Cashier") : t("Not sent")}
                  </Mark>
                </div>
                {billState === "sent" && (
                  <p className="text-xs text-muted-foreground">
                    {t("Requested by {name}. Waiting for a cashier to process it.", { name: said(order.waiter.name) })}
                  </p>
                )}
                {billState === "taken" && <p className="text-xs text-muted-foreground">{t("Taken by {name}.", { name: bill!.cashier!.name })}</p>}
                {billState === "not" && order.can_change && !sending && (
                  <>
                    <Button
                      kind={can("take_payments") ? "plain" : "main"}
                      size="large"
                      className="w-full"
                      disabled={!lines.length}
                      onClick={() => setSending(true)}
                    >
                      <Send aria-hidden /> {t("Send Bill to Cashier")}
                    </Button>
                    {!lines.length && <p className="text-xs text-muted-foreground">{t("Add items before sending this bill to the cashier.")}</p>}
                  </>
                )}
                {billState === "not" && sending && (
                  <div className="flex flex-col gap-2 rounded-md border border-border bg-background p-2.5">
                    <p className="text-xs">{t("Send Order #{number} to the Cashier for billing?", { number: order.number })}</p>
                    <div className="flex gap-2">
                      <Button size="small" kind="main" className="flex-1" disabled={ask.isPending} onClick={() => ask.mutate()}>
                        {ask.isPending ? t("Sending…") : t("Confirm & send")}
                      </Button>
                      <Button size="small" onClick={() => setSending(false)}>
                        {t("Cancel")}
                      </Button>
                    </div>
                  </div>
                )}
              </section>
            )}
            {received > 0 && (
              <p className={grey}>
                {t("Part-paid: {amount} received so far. A refund gives back money actually received and puts it back on the balance due.", {
                  amount: rupees(received),
                })}
              </p>
            )}
            {bill && bill.status === "issued" && !bill.is_void && (can("give_refunds") || can("cancel_bills")) && (
              <div className="flex flex-wrap gap-2">
                {can("give_refunds") && bill.received > 0 && (
                  <Button size="tall" onClick={() => setOpen("refund")}>
                    <RotateCcw aria-hidden /> {bill.due > 0 ? t("Refund part payment") : t("Refund")}
                  </Button>
                )}
                {can("cancel_bills") && (
                  <Button size="tall" className="border-destructive/40 text-destructive" onClick={() => setOpen("void")}>
                    {t("Void bill")}
                  </Button>
                )}
              </div>
            )}
            {can("take_payments") && isOpen && !pending && (
              <Button kind="main" size="tall" className="w-full" onClick={() => setOpen("pay")}>
                <HandCoins aria-hidden /> {t("Bill & take payment")}
              </Button>
            )}
            {isOpen && !pending && !order.is_billed && order.can_change && (
              <div className="flex flex-wrap gap-2">
                <Button className="flex-1" onClick={() => setOpen("edit")}>
                  <Pencil aria-hidden /> {t("Edit bill")}
                </Button>
                {lines.length > 0 && (
                  <Button className="flex-1" onClick={() => setOpen("split")}>
                    {t("Split bill")}
                  </Button>
                )}
                {lines.reduce((sum, line) => sum + line.quantity, 0) > 1 && (
                  <Button className="flex-1" onClick={() => setOpen("move")}>
                    {t("Transfer items")}
                  </Button>
                )}
                {can("manage_orders") ? (
                  <Button kind="danger" className="flex-1" onClick={() => setOpen("cancel")}>
                    <X aria-hidden /> {t("Cancel order")}
                  </Button>
                ) : (
                  <span className="flex flex-1 flex-col gap-2">
                    <RequestNote request={mine} />
                    {mine?.status === "waiting" ? (
                      <Button disabled={withdraw.isPending} onClick={() => withdraw.mutate(mine.id)}>
                        {t("Withdraw cancel request")}
                      </Button>
                    ) : (
                      <Button className="border-destructive/40 text-destructive" onClick={() => setOpen("cancel")}>
                        {t("Ask a manager to cancel")}
                      </Button>
                    )}
                  </span>
                )}
              </div>
            )}
            {isOpen && !pending && can("manage_orders") && order.source === "staff" && <Button onClick={() => setOpen("waiter")}>{t("Change waiter")}</Button>}
          </div>
        )}
      </Dialog>
      {order && open === "cancel" && <CancelOrder order={order} onClose={close} />}
      {order && open === "edit" && <EditBill orderId={order.id} onClose={close} />}
      {order && (open === "split" || open === "move") && (
        <SplitOrMove order={order} move={open === "move"} onClose={close} onDone={(id) => (close(), onOpen ? onOpen(id) : onClose())} />
      )}
      {order && open === "waiter" && <ChangeWaiter order={order} onClose={close} />}
      {order && open === "pay" && <PayDialog orderId={order.id} number={order.number} onClose={close} />}
      {bill && open === "refund" && <RefundDialog billId={bill.id} onClose={close} />}
      {bill && open === "void" && <VoidBill billId={bill.id} number={bill.order.number} onClose={close} />}
      {order && waits && open === "refuse" && (
        <ReasonDialog
          title={t("Decline order #{number}?", { number: order.number })}
          about={t("The guest's order is not made. It stays in History with your reason and name, and nothing is charged.")}
          usual={REFUSE}
          label={t("Decline order")}
          onClose={close}
          onSend={(values) => post(`tickets/${waits.id}/answer`, { accept: false, reason: values.reason }).then(() => say(t("Order declined")))}
        />
      )}
    </>
  );
}

/** Before there is a bill, the sums are what the server would put on it. */
function OrderSums({ order, bill, received }: { order: Order; bill?: Bill | null; received: number }) {
  const { data } = useLive<{ items_total: number; tax: number; service_charge: number; total: number }>(`orders/${order.id}/sums`, { on: !bill });
  const row = (name: string, value: string, look = "text-muted-foreground") => (
    <div className={`flex items-center justify-between ${look}`}>
      <span>{name}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
  const f = bill?.figures;
  const tax = bill ? bill.taxes.reduce((sum, one) => sum + one.cgst + one.sgst + one.igst, 0) : (data?.tax ?? 0);
  const total = f?.total ?? data?.total ?? order.total;
  const service = f?.service_charge ?? data?.service_charge ?? 0;
  return (
    <div className="flex flex-col gap-1 rounded-lg bg-secondary/40 px-3 py-2">
      {row(t("Subtotal"), rupees(f?.items_total ?? data?.items_total ?? order.total))}
      {f && f.discount > 0 && row(t("Discount"), `−${rupees(f.discount)}`)}
      {row(t("Tax"), rupees(tax))}
      {service > 0 && row(t("Service charge"), rupees(service))}
      {row(t("Total"), rupees(total), "font-medium text-foreground")}
      {received > 0 && row(t("Paid so far"), rupees(received), "text-xs text-muted-foreground")}
      {received > 0 && row(t("Balance due"), rupees(bill!.due), "font-semibold text-warning")}
    </div>
  );
}

export const Cooking = ({ order }: { order: Order }) => {
  const { kitchen, ready, served, waiting } = order.progress;
  const text = order.tickets.some((ticket) => ticket.lines.some((line) => line.status === "cooking" || line.status === "accepted"))
    ? t("Being prepared")
    : kitchen
      ? t("Waiting for the kitchen")
      : ready
        ? t("Ready to serve")
        : served
          ? t("Served")
          : waiting
            ? t("Waiting")
            : "";
  return text ? (
    <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium">
      <ChefHat className="size-3.5 text-muted-foreground" aria-hidden />
      {text}
    </p>
  ) : null;
};
