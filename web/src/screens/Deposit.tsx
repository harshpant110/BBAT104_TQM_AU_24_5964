import { type ReactNode, useState } from "react";
import { type Approval, call, type Method, newKey, type OrderRow } from "../api";
import { useAct, useLive } from "../live";
import { useDrawer } from "../printing";
import { useMe } from "../session";
import { say, sayWhy } from "../toast";
import { Button, BY_HAND, Mark, METHODS, Problem, paise, post, rupees } from "../ui";
import { said, t } from "../words";
import type { Booking } from "./Bookings";

export type Deposit = {
  asked: number;
  received: number;
  held: number;
  due: number;
  state: "asked" | "part_paid" | "paid" | "used" | "returned";
  rows: { id: number; why: string; why_name: string; method: Method | ""; change: number; reference: string; reason: string }[];
};
type Answer = { deposit: Deposit | null; waiting: Approval[]; asked: { status: string } | null };
const STATES = { asked: t("Requested"), part_paid: t("Partially paid"), paid: t("Paid"), used: t("Applied"), returned: t("Refunded") };
const box =
  "h-8 min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

const Amount = ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
  <input
    inputMode="decimal"
    placeholder={t("Amount")}
    aria-label={t("Amount")}
    value={value}
    onChange={(event) => onChange(event.target.value)}
    className={`${box} flex-1`}
  />
);
const Row = ({ children }: { children: ReactNode }) => <div className="flex gap-2 [&_button]:h-7">{children}</div>;

/** Money a guest leaves ahead. It comes off their bill, or goes back to them. */
export function DepositPart({ booking, heading }: { booking: Booking; heading: string }) {
  const may = useMe().permissions;
  const path = `bookings/${booking.id}/deposit`;
  const { data } = useLive<Answer>(path);
  const openDrawer = useDrawer();
  const [key, setKey] = useState(newKey);
  const [method, setMethod] = useState<Method>("cash");
  const [part, setPart] = useState("");
  const [back, setBack] = useState("");
  const [reason, setReason] = useState("");
  const [wanted, setWanted] = useState("");
  const act = useAct((run: () => Promise<Answer>) => run());
  if (!data) return null;
  const { deposit } = data;
  const comes = ["asked", "confirmed", "seated"].includes(booking.status);
  const held = deposit?.held ?? 0;
  const go = (run: () => Promise<Answer>, after: (answer: Answer) => void) =>
    act.mutate(run, { onError: sayWhy, onSuccess: (answer) => (setKey(newKey()), after(answer)) });
  const take = () =>
    go(
      () => post(`${path}/payments`, { key, method, amount: paise(part), reference: "" }),
      () => {
        say(t("Deposit payment recorded"));
        setPart("");
        if (method === "cash") openDrawer();
      },
    );
  const giveBack = () =>
    go(
      () => post(`${path}/refunds`, { key, method, amount: paise(back), reason: reason.trim() }),
      ({ asked }) => {
        const waits = asked?.status === "waiting";
        say(waits ? t("Sent for approval") : t("Deposit refunded"));
        setBack("");
        setReason("");
        if (method === "cash" && !waits) openDrawer();
      },
    );
  const ask = () =>
    go(
      () => call("PUT", path, { amount: paise(wanted) }),
      () => {
        say(t("Deposit amount saved"));
        setWanted("");
      },
    );
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h3 className={heading}>{t("Deposit")}</h3>
        <Mark>{deposit ? STATES[deposit.state] : t("None")}</Mark>
      </div>
      <p className="text-xs text-muted-foreground tabular-nums">
        {t("Requested {asked} · Received {received} · Held {held}", {
          asked: deposit?.asked ? rupees(deposit.asked) : "—",
          received: rupees(deposit?.received ?? 0),
          held: rupees(held),
        })}
      </p>
      {deposit && deposit.rows.length > 0 && (
        <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
          {deposit.rows.toReversed().map((row) => (
            <li key={row.id} className="flex items-center justify-between gap-3 tabular-nums">
              <span>{[said(row.why_name), row.method && said(METHODS[row.method]), row.reference, row.reason].filter(Boolean).join(" · ")}</span>
              <span className="whitespace-nowrap">
                {row.change < 0 ? "−" : "+"}
                {rupees(Math.abs(row.change))}
              </span>
            </li>
          ))}
        </ul>
      )}
      {data.waiting.map((approval) => (
        <Asked key={approval.id} approval={approval} />
      ))}
      {(comes || held > 0) && (
        <Row>
          {comes && <Amount value={part} onChange={setPart} />}
          <select value={method} onChange={(event) => setMethod(event.target.value as Method)} aria-label={t("Payment method")} className={box}>
            {BY_HAND.map((one) => (
              <option key={one} value={one}>
                {said(METHODS[one])}
              </option>
            ))}
          </select>
          {comes && (
            <Button kind="main" size="small" disabled={act.isPending || !paise(part)} onClick={take}>
              {t("Record payment")}
            </Button>
          )}
        </Row>
      )}
      {held > 0 && may.includes("give_refunds") && (
        <Row>
          <Amount value={back} onChange={setBack} />
          <input
            placeholder={t("Refund reason")}
            aria-label={t("Refund reason")}
            maxLength={300}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className={`${box} flex-1`}
          />
          <Button size="small" disabled={act.isPending || !paise(back) || !reason.trim()} onClick={giveBack}>
            {t("Refund deposit")}
          </Button>
        </Row>
      )}
      {held > 0 &&
        (booking.order_id && comes ? (
          <p className="text-xs text-muted-foreground">{t("Bill #{number} takes it off when it is paid.", { number: booking.order_number })}</p>
        ) : (
          <PutOnBill path={path} held={held} />
        ))}
      {comes && !deposit?.asked && (
        <Row>
          <Amount value={wanted} onChange={setWanted} />
          <Button kind="soft" size="small" disabled={act.isPending || !paise(wanted)} onClick={ask}>
            {t("Set requested amount")}
          </Button>
        </Row>
      )}
    </section>
  );
}

function PutOnBill({ path, held }: { path: string; held: number }) {
  const { data } = useLive<{ orders: OrderRow[] }>("orders?status=open");
  const [chosen, setChosen] = useState("");
  const [sure, setSure] = useState(false);
  const put = useAct(
    () => post(`${path}/apply`, { order_id: Number(chosen) }),
    () => say(t("Deposit applied to bill")),
  );
  const orders = data?.orders ?? [];
  if (data && !orders.length) return <p className="text-xs text-muted-foreground">{t("No open bills to apply this deposit to.")}</p>;
  const order = orders.find((one) => String(one.id) === chosen);
  return (
    <Row>
      <select value={chosen} onChange={(event) => (setChosen(event.target.value), setSure(false))} aria-label={t("Choose a bill")} className={`${box} flex-1`}>
        <option value="">{t("Choose a bill")}</option>
        {orders.map((one) => (
          <option key={one.id} value={one.id}>
            #{one.number} · {rupees(one.total)}
            {one.place && ` · ${said(one.place)}`}
          </option>
        ))}
      </select>
      {sure && order ? (
        <>
          <Button kind="main" size="small" disabled={put.isPending} onClick={() => put.mutate(undefined, { onError: sayWhy })}>
            {t("Apply {amount} to bill #{orderNumber}?", { amount: rupees(held), orderNumber: order.number })}
          </Button>
          <Button size="small" onClick={() => setSure(false)}>
            {t("Cancel")}
          </Button>
        </>
      ) : (
        <Button size="small" disabled={!order} onClick={() => setSure(true)}>
          {t("Apply to bill")}
        </Button>
      )}
    </Row>
  );
}

/** One of your own requests that is still waiting. */
function Asked({ approval }: { approval: Approval }) {
  const me = useMe();
  const withdraw = useAct(() => post(`approvals/${approval.id}/withdraw`));
  return (
    <div className="rounded-lg border border-warning/40 bg-warning/5 p-3">
      <p className="font-semibold">{t("Waiting for {a}", { a: approval.needs_owner ? t("the Owner") : t("a Manager") })}</p>
      <p>{said(approval.summary)}</p>
      <Problem error={withdraw.error} />
      {approval.asked_by.id === me.id && (
        <Button className="mt-3" disabled={withdraw.isPending} onClick={() => withdraw.mutate()}>
          {t("Withdraw")}
        </Button>
      )}
    </div>
  );
}
