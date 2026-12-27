import { Clock, HandCoins, Inbox, ShieldCheck, UsersRound } from "lucide-react";
import { useState } from "react";
import type { Approval, OrderRow } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { ago, Button, Fit, Lines, Mark, Panel, Problem, post, rupees } from "../ui";
import { said, t } from "../words";
import type { Now, Work } from "./Attendance";
import { PayDialog } from "./Checkout";
import { KindMark } from "./OrderDialog";

/* Parts that the first pages of several roles share. */

export type Limits = { refund: number; cancel: number; discount_percent: string };

/** The number of an order, how it is eaten, and where. */
export const OrderName = ({ order, place = order.place }: { order: Pick<OrderRow, "number" | "kind" | "place">; place?: string }) => (
  <span className="flex min-w-0 flex-wrap items-center gap-x-2">
    <span className="font-medium">#{order.number}</span>
    <KindMark order={order} />
    <span className="truncate text-muted-foreground">{said(place)}</span>
  </span>
);

export type OpenBill = OrderRow & {
  bill: { id: number; status: "draft" | "issued"; cashier: string; is_mine: boolean; due: number; total: number; received: number } | null;
};
/** What is still to be paid: a bill has its own sum, an order without one comes to its dishes. */
export const dueOf = ({ bill, total }: OpenBill) => (bill?.status === "issued" ? bill.due : total);

/** Bills the waiters passed on. Whoever takes one has it, so two cashiers never work on the same. */
export function BillsFromWaiters() {
  const asked = useLive<{ orders: OpenBill[] }>("billing");
  const [paying, setPaying] = useState<OrderRow | null>(null);
  const take = useAct((order: OrderRow) => post(`orders/${order.id}/bill`).then(() => order), setPaying);
  const rows = asked.data?.orders.filter((order) => order.bill_asked && !order.is_paid) ?? [];
  return (
    <>
      <Panel
        title={t("Bills waiters sent to the till")}
        icon={HandCoins}
        asked={asked}
        empty={!rows.length && t("No bills waiting. Waiters' bill requests appear here.")}
        action={rows.length > 0 && <Mark tone="accent">{rows.length}</Mark>}
      >
        <Problem error={take.error} />
        <Lines>
          {rows.map((order) => {
            const { bill } = order;
            return (
              <li key={order.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <OrderName order={order} />
                  <span className="text-xs text-muted-foreground">
                    {t("Asked by {name}, {when}", { name: said(order.waiter.name), when: ago(order.bill_asked_at!) })}
                    {bill?.cashier && ` · ${t("taken by {name}", { name: bill.is_mine ? t("you") : bill.cashier })}`}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-right tabular-nums">
                    <span className="block font-semibold">{rupees(dueOf(order))}</span>
                    {bill && bill.received > 0 && (
                      <span className="block text-xs text-muted-foreground">{t("{amount} received", { amount: rupees(bill.received) })}</span>
                    )}
                  </span>
                  {bill?.is_mine ? (
                    <Button kind="main" size="small" onClick={() => setPaying(order)}>
                      {t("Settle")}
                    </Button>
                  ) : bill?.cashier ? (
                    <Button size="small" disabled>
                      {t("Taken")}
                    </Button>
                  ) : (
                    <Button kind="main" size="small" disabled={take.isPending} onClick={() => take.mutate(order)}>
                      {t("Take and settle")}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </Lines>
      </Panel>
      {paying && <PayDialog orderId={paying.id} number={paying.number} onClose={() => setPaying(null)} />}
    </>
  );
}

/** What others may not do alone. Nobody decides on their own request. */
export function RequestsToApprove() {
  const me = useMe();
  const asked = useLive<{ approvals: Approval[] }>("approvals?status=waiting");
  const [refusing, setRefusing] = useState(0);
  const [why, setWhy] = useState("");
  const [missing, setMissing] = useState(false);
  const decide = useAct(
    ({ id, approve }: { id: number; approve: boolean }) => post(`approvals/${id}/decide`, { approve, note: approve ? "" : why.trim() }),
    () => setRefusing(0),
  );
  const rows = asked.data?.approvals ?? [];
  return (
    <Panel
      title={t("Requests to approve")}
      icon={Inbox}
      asked={asked}
      empty={!rows.length && t("No requests are waiting.")}
      action={rows.length > 0 && <Mark tone="accent">{rows.length}</Mark>}
    >
      {missing ? (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-destructive">
          {t("Give a reason for the rejection.")}
        </p>
      ) : (
        <Problem error={decide.error} />
      )}
      <Lines>
        {rows.map((one) => (
          <li key={one.id} className="flex flex-col gap-2 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="flex min-w-0 flex-col">
                <span className="font-medium">{said(one.summary)}</span>
                <span className="text-xs text-muted-foreground">{[said(one.kind_name), one.asked_by.name, ago(one.asked_at)].join(" · ")}</span>
                <span className="text-xs">{one.reason}</span>
              </span>
              {one.can_decide ? (
                <span className="flex gap-2">
                  <Button
                    kind="main"
                    size="small"
                    disabled={decide.isPending}
                    aria-label={t("Approve: {summary}", { summary: said(one.summary) })}
                    onClick={() => decide.mutate({ id: one.id, approve: true })}
                  >
                    {t("Approve")}
                  </Button>
                  <Button
                    size="small"
                    aria-expanded={refusing === one.id}
                    aria-label={t("Reject: {summary}", { summary: said(one.summary) })}
                    onClick={() => {
                      setWhy("");
                      setMissing(false);
                      setRefusing(refusing === one.id ? 0 : one.id);
                    }}
                  >
                    {t("Reject")}
                  </Button>
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">
                  {one.asked_by.id === me.id ? t("Your own request: another manager decides") : t("Only the Owner can decide this.")}
                </span>
              )}
            </div>
            {refusing === one.id && (
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  setMissing(!why.trim());
                  if (why.trim()) decide.mutate({ id: one.id, approve: false });
                }}
              >
                <input
                  className="control"
                  autoFocus
                  aria-label={t("Reason for the rejection")}
                  placeholder={t("Reason for the rejection")}
                  maxLength={300}
                  value={why}
                  onChange={(event) => setWhy(event.target.value)}
                />
                <Button type="submit" kind="danger" disabled={decide.isPending}>
                  {t("Reject")}
                </Button>
              </form>
            )}
          </li>
        ))}
      </Lines>
    </Panel>
  );
}

export function StaffOnShift() {
  const asked = useLive<Now>("staff-now");
  const rows = asked.data?.in ?? [];
  return (
    <Panel
      title={t("Staff on shift")}
      icon={UsersRound}
      to="/attendance"
      asked={asked}
      empty={!rows.length && t("Nobody is clocked in right now.")}
      action={rows.length > 0 && <Mark>{rows.length}</Mark>}
    >
      <ul className="flex flex-wrap gap-2">
        {rows.map((one) => (
          <li key={one.id} className="rounded-full bg-muted px-3 py-1 text-xs">
            {[one.name, said(one.role)].join(" · ")}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** What a cashier may do without asking. Only the Owner changes it. */
export function ApprovalLimits() {
  const asked = useLive<{ limits: Limits }>("workspace");
  const owner = useMe().permissions.includes("edit_money_rules");
  const limits = asked.data?.limits;
  const box = (name: string, value: string, note?: string | false) => (
    <div className="flex min-w-0 flex-col rounded-lg bg-muted/40 px-3 py-2">
      <dt className="text-xs text-muted-foreground">{name}</dt>
      <dd className="font-semibold">
        <Fit value={value} max={1} />
      </dd>
      {note && <dd className="text-xs text-muted-foreground">{note}</dd>}
    </div>
  );
  return (
    <Panel title={t("Approval limits")} icon={ShieldCheck} to={owner ? "/settings/finance" : undefined} link={t("Change in Settings")} asked={asked}>
      {limits && (
        <dl className="grid gap-1.5 sm:grid-cols-3">
          {box(t("Refunds above"), rupees(limits.refund), limits.refund === 0 && t("Every refund by a cashier needs approval"))}
          {box(t("Cancellations above"), rupees(limits.cancel), limits.cancel === 0 && t("Every cancellation needs approval"))}
          {box(t("Manual discount up to"), `${Number(limits.discount_percent)}%`)}
        </dl>
      )}
      {!owner && <p className="text-xs text-muted-foreground">{t("Only the Owner can change these limits. Ask the Owner if a limit should change.")}</p>}
    </Panel>
  );
}

export function MyShift() {
  const asked = useLive<Work>("my-work");
  const now = asked.data?.clock;
  return (
    <Panel title={t("My shift")} icon={Clock} to="/attendance" link={t("Clock in or out")} asked={asked}>
      <p>{now ? t("Clocked in {when}", { when: ago(now.started_at) }) : t("You are not clocked in.")}</p>
    </Panel>
  );
}
