import { useState } from "react";
import { Link } from "react-router";
import { type Approval, call, type Method, newKey } from "../api";
import { useAct, useLive } from "../live";
import { OnTheSpot, onTheSpot } from "../OnTheSpot";
import { useDrawer } from "../printing";
import { useMe } from "../session";
import { linkLook } from "../sheet";
import { Actions, Button, BY_HAND, Choice, Dialog, Field, Form, inRupees, METHODS, MoneyField, paise, post, Problem, rupees, when } from "../ui";
import { Asked } from "./Approvals";
import type { Booking } from "./Bookings";
import { said, t } from "../words";

export type Deposit = {
  asked: number;
  received: number;
  held: number;
  due: number;
  state: "asked" | "part_paid" | "paid" | "used" | "returned";
  rows: { id: number; why: string; why_name: string; method: Method | ""; change: number; reference: string; reason: string; at: string; by: string }[];
};
const STATES = { asked: t("asked for"), part_paid: t("partly paid"), paid: t("paid"), used: t("used"), returned: t("given back") };
export const depositText = ({ asked, received, held, due, state }: Deposit) =>
  due > 0 ? t("{received} of {asked} deposit received", { received: rupees(received), asked: rupees(asked) }) : held > 0 ? t("{held} deposit held", { held: rupees(held) }) : t("Deposit {STATES}", { STATES: STATES[state] });

/** Money a guest leaves ahead. It comes off the bill, or goes back to them. */
export function DepositPart({ booking }: { booking: Booking }) {
  const me = useMe();
  const { data } = useLive<{ deposit: Deposit | null; waiting: Approval[] }>(`bookings/${booking.id}/deposit`);
  const [doing, setDoing] = useState<"" | "ask" | "take" | "back">("");
  if (!data) return null;
  const { deposit } = data;
  const open = ["asked", "confirmed"].includes(booking.status);
  if (!deposit && !open) return null;
  const close = () => setDoing("");
  return (
    <section aria-label={t("Deposit")} className="mb-5 grid gap-3 rounded-lg border border-line p-4">
      <p className="font-medium">{deposit ? depositText(deposit) : t("No deposit asked for.")}</p>
      {deposit && deposit.rows.length > 0 && (
        <ul className="grid gap-2">
          {deposit.rows.map((row) => (
            <li key={row.id} className="flex justify-between gap-4 text-base">
              <span>
                {said(row.why_name)}
                {row.method && `, ${said(METHODS[row.method])}`}
                <span className="block text-quiet">{[when(row.at), row.by, row.reference, row.reason].filter(Boolean).join(" · ")}</span>
              </span>
              <span className="whitespace-nowrap tabular-nums">{rupees(row.change)}</span>
            </li>
          ))}
        </ul>
      )}
      {data.waiting.map((approval) => (
        <Asked key={approval.id} approval={approval} />
      ))}
      <div className="flex flex-wrap gap-2">
        {deposit && deposit.due > 0 && <Button onClick={() => setDoing("take")}>{t("Record money received")}</Button>}
        {open && <Button onClick={() => setDoing("ask")}>{deposit ? t("Change the amount") : t("Ask for a deposit")}</Button>}
        {deposit && deposit.held > 0 && me.permissions.includes("give_refunds") && <Button onClick={() => setDoing("back")}>{t("Give it back")}</Button>}
        {deposit && deposit.held > 0 && booking.order_id && me.permissions.includes("take_payments") && (
          <Link to={`/billing/${booking.order_id}`} className={linkLook}>
            {t("Use it on the bill")}
          </Link>
        )}
      </div>
      {doing === "ask" && <AskFor booking={booking} deposit={deposit} onClose={close} />}
      {doing === "take" && <Take booking={booking} due={deposit!.due} onClose={close} />}
      {doing === "back" && <GiveBack booking={booking} held={deposit!.held} onClose={close} />}
    </section>
  );
}

function AskFor({ booking, deposit, onClose }: { booking: Booking; deposit: Deposit | null; onClose: () => void }) {
  const ask = useAct((values: Record<string, string>) => call("PUT", `bookings/${booking.id}/deposit`, { amount: paise(values.amount || "0") }), onClose);
  return (
    <Dialog title={t("Ask for a deposit")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => ask.mutate(values)}>
        <MoneyField label={t("Amount")} name="amount" defaultValue={inRupees(deposit?.asked || null)} error={ask.error} hint={t("The guest reads it on the booking page and in the reminder. Nothing is charged by itself. 0 asks for nothing.")} />
        <Problem error={ask.error} />
        <Actions onClose={onClose} busy={ask.isPending} label={t("Ask for it")} />
      </Form>
    </Dialog>
  );
}

function Way({ error }: { error: ReturnType<typeof useAct>["error"] }) {
  return (
    <Choice label={t("How")} name="method" defaultValue="upi" error={error}>
      {BY_HAND.map((method) => (
        <option key={method} value={method}>
          {said(METHODS[method])}
        </option>
      ))}
    </Choice>
  );
}

function Take({ booking, due, onClose }: { booking: Booking; due: number; onClose: () => void }) {
  const [key] = useState(newKey);
  const openDrawer = useDrawer();
  const take = useAct((values: Record<string, string>) => post(`bookings/${booking.id}/deposit/payments`, { key, method: values.method, amount: paise(values.amount), reference: values.reference }), () => {
    openDrawer();
    onClose();
  });
  return (
    <Dialog title={t("Deposit received")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => take.mutate(values)}>
        <MoneyField label={t("Amount")} name="amount" defaultValue={inRupees(due)} error={take.error} />
        <Way error={take.error} />
        <Field label={t("Reference (optional)")} name="reference" maxLength={60} autoComplete="off" error={take.error} hint={t("Such as the UPI transaction number.")} />
        <p className="text-quiet">{t("Check that the money has arrived first. Cash goes into your till.")}</p>
        <Problem error={take.error} />
        <Actions onClose={onClose} busy={take.isPending} label={t("Record it")} />
      </Form>
    </Dialog>
  );
}

function GiveBack({ booking, held, onClose }: { booking: Booking; held: number; onClose: () => void }) {
  const [key] = useState(newKey);
  const openDrawer = useDrawer();
  const give = useAct(
    (values: Record<string, string>) => post(`bookings/${booking.id}/deposit/refunds`, { key, method: values.method, amount: paise(values.amount), reason: values.reason, ...onTheSpot(values) }),
    () => {
      openDrawer();
      onClose();
    },
  );
  return (
    <Dialog title={t("Give the deposit back")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => give.mutate(values)}>
        <MoneyField label={t("Amount")} name="amount" defaultValue={inRupees(held)} error={give.error} />
        <Way error={give.error} />
        <Field label={t("Reason")} name="reason" maxLength={300} autoComplete="off" error={give.error} />
        <OnTheSpot error={give.error} />
        <Problem error={give.error} />
        <Actions onClose={onClose} busy={give.isPending} label={t("Give it back")} kind="danger" />
      </Form>
    </Dialog>
  );
}

