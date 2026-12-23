import { useState } from "react";
import { Link } from "react-router";
import type { Order, OrderRow } from "../api";
import { useAct, useLive, useTick } from "../live";
import { useMe } from "../session";
import { linkLook } from "../sheet";
import { Actions, Button, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, rupees, type Tone } from "../ui";
import { forHowLong } from "./Tables";
import { said, t } from "../words";

type WaitsFor = Order["tickets"][number]["waits_for"];
type Row = OrderRow & {
  phone: string;
  note: string;
  stage: "waiting" | "to_pay" | "received" | "accepted" | "cooking" | "ready" | "served" | "collected" | "nothing";
  ticket_id: number | null;
  waits_for: WaitsFor;
  dishes: { name: string; quantity: number; options: { name: string }[]; note: string }[];
};
const STAGE: Record<Row["stage"], [string, Tone]> = {
  waiting: [t("Accept or decline"), "accent"],
  to_pay: [t("Waiting for the payment"), "quiet"],
  received: [t("In the kitchen"), "plain"],
  accepted: [t("In the kitchen"), "plain"],
  cooking: [t("Cooking"), "plain"],
  ready: [t("Ready to hand over"), "good"],
  served: [t("Handed over"), "quiet"],
  collected: [t("Handed over"), "quiet"],
  nothing: [t("Empty"), "quiet"],
};

/** Orders from the website, the kiosk, delivery apps and other software, from the first look to the bag on the counter. */
export function GuestOrdersScreen() {
  useTick(30_000);
  const takes = useMe().permissions.includes("take_payments");
  const { data, error } = useLive<{ orders: Row[]; is_paused: boolean; not_taken: { id: number; platform: string; number: string; why: string; at: string }[] }>("guest-orders");
  const pause = useAct((paused: boolean) => post("guest-orders/pause", { paused }));
  const hand = useAct((id: number) => post(`orders/${id}/serve`, { line_ids: null }));
  const seen = useAct((id: number) => post(`orders-from/not-taken/${id}/seen`));
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead title={t("Guest orders")}>
        <Button kind={data.is_paused ? "main" : "plain"} disabled={pause.isPending} onClick={() => pause.mutate(!data.is_paused)}>
          {data.is_paused ? t("Take guest orders again") : t("Pause guest orders")}
        </Button>
      </PageHead>
      {data.is_paused && <p className="mb-5 font-medium text-bad">{t("Paused: guests cannot order on the website, on their phones at the tables or at the kiosk. Waiters can.")}</p>}
      <Problem error={pause.error ?? hand.error ?? seen.error} />
      {data.not_taken.length > 0 && (
        <ul className="mb-5 divide-y divide-line rounded-lg border border-bad bg-panel">
          {data.not_taken.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <span>
                <span className="font-semibold">
                  {t("{platform} {number} was not taken, {at} ago.", { platform: row.platform, number: row.number, at: forHowLong(row.at) })}
                </span>{" "}
                {t("{why} Tell {platform}, or the guest waits for nothing.", { why: said(row.why), platform: row.platform })}
              </span>
              <Button disabled={seen.isPending} onClick={() => seen.mutate(row.id)}>
                {t("Done")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {data.orders.length === 0 && <p className="text-quiet">{t("No open orders from guests.")}</p>}
      <ul className="grid gap-4 lg:grid-cols-2">
        {data.orders.map((order) => (
          <li key={order.id} className={`flex flex-col gap-3 rounded-lg border bg-panel p-4 ${order.waits_for === "staff" ? "border-accent" : "border-line"}`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <Link to={`/orders/${order.id}`} className="text-xl font-semibold hover:text-accent">
                  {order.source === "kiosk" ? t("Order {id}, {place}", { id: order.id, place: said(order.place).toLowerCase() }) : order.source === "platform" ? said(order.place) : order.guest_name || t("Guest")}
                </Link>
                <p className="text-quiet">
                  {t("{kiosk}{guest_name}, {opened_at} ago", { kiosk: order.source === "kiosk" ? t("Kiosk") : `#${order.id}`, guest_name: order.source === "platform" ? order.guest_name && `, ${order.guest_name}` : order.came_from && t(", from {came_from}", { came_from: order.came_from }), opened_at: forHowLong(order.opened_at) })}
                  {order.phone && (
                    <>
                      ,{" "}
                      <a href={`tel:${order.phone.replace(/[^+\d]/g, "")}`} className="underline">
                        {order.phone}
                      </a>
                    </>
                  )}
                </p>
              </div>
              <div className="grid justify-items-end gap-1">
                <Mark tone={STAGE[order.stage][1]}>{STAGE[order.stage][0]}</Mark>
                <span className="tabular-nums">
                  {rupees(order.total)} {order.is_paid && <span className="text-good">{t("paid")}</span>}
                </span>
              </div>
            </div>
            <ul>
              {order.dishes.map((dish, i) => (
                <li key={i}>
                  <span className="font-semibold tabular-nums">{dish.quantity} ×</span> {dish.name}
                  {dish.options.length > 0 && <span className="text-quiet"> {dish.options.map((option) => option.name).join(", ")}</span>}
                  {dish.note && <span className="block text-base">“{dish.note}”</span>}
                </li>
              ))}
            </ul>
            {order.note && <p className="font-medium">“{order.note}”</p>}
            <div className="mt-auto flex flex-wrap gap-2">
              {order.ticket_id && <AnswerTicket ticketId={order.ticket_id} waitsFor={order.waits_for} />}
              {["kiosk", "software", "platform"].includes(order.source) && !order.is_paid && takes && (
                <Link to={`/billing/${order.id}`} className={linkLook}>
                  {t("Bill and payment")}
                </Link>
              )}
              {order.stage === "ready" && (
                <Button kind="main" disabled={hand.isPending} onClick={() => hand.mutate(order.id)}>
                  {t("Handed over")}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** What a guest ordered by phone, before the kitchen sees it. */
export function AnswerTicket({ ticketId, waitsFor }: { ticketId: number; waitsFor: WaitsFor }) {
  const [refusing, setRefusing] = useState(false);
  const answer = useAct((body: { accept: boolean; reason?: string; without_payment?: boolean }) => post(`tickets/${ticketId}/answer`, body), () => setRefusing(false));
  const unpaid = waitsFor === "payment";
  return (
    <>
      <Button kind={unpaid ? "plain" : "main"} disabled={answer.isPending} onClick={() => answer.mutate({ accept: true, without_payment: unpaid })}>
        {unpaid ? t("Start without the payment") : t("Accept")}
      </Button>
      <Button onClick={() => setRefusing(true)}>{t("Decline")}</Button>
      {!refusing && <Problem error={answer.error} />}
      {refusing && (
        <Dialog title={t("Decline this order?")} onClose={() => setRefusing(false)}>
          <Form className="grid gap-4" onSubmit={({ reason }) => answer.mutate({ accept: false, reason })}>
            <Field label={t("Reason")} name="reason" autoComplete="off" maxLength={300} error={answer.error} hint={t("It is for the guest. For example: we are out of paneer today.")} />
            <Problem error={answer.error} />
            <Actions onClose={() => setRefusing(false)} busy={answer.isPending} label={t("Decline")} kind="danger" />
          </Form>
        </Dialog>
      )}
    </>
  );
}

type Visit = { code: string; locked: boolean; qr: string; phones: { id: number; name: string; way: string; joined_at: string }[] };
/** How the guests at a table join its order. The code in the picture changes every half minute, so a photo of it is worthless later. */
export function Phones({ orderId, onClose }: { orderId: number; onClose: () => void }) {
  const path = `orders/${orderId}/phones`;
  const { data, error } = useLive<Visit>(path, { every: 15 });
  const reset = useAct(() => post(`${path}/reset`));
  return (
    <Dialog title={t("Guests’ phones")} onClose={onClose}>
      {!data ? (
        <Loading error={error} />
      ) : (
        <div className="grid justify-items-center gap-4 text-center">
          <img src={data.qr} alt={t("Code to scan for this table")} className="w-60 rounded-lg bg-white p-3" />
          <p>
            {t("Let the guests scan this, or say the code")} <strong className="block text-3xl tracking-[0.2em]">{data.code}</strong>
          </p>
          {data.locked && <p className="font-medium text-bad">{t("Someone tried too many wrong codes. Only scanning works now, until you make a new code.")}</p>}
          <div className="w-full text-left">
            <h3 className="mb-1 font-semibold">{data.phones.length ? t("Joined: {phones}", { phones: data.phones.length }) : t("Nobody has joined yet")}</h3>
            <ul>
              {data.phones.map((phone) => (
                <li key={phone.id}>
                  {phone.name || t("Guest")} <span className="text-quiet">{phone.way.toLowerCase()}</span>
                </li>
              ))}
            </ul>
          </div>
          <Problem error={reset.error} />
          <div className="flex w-full flex-wrap justify-between gap-2">
            <Button disabled={reset.isPending} onClick={() => reset.mutate()}>
              {t("New code, everyone joins again")}
            </Button>
            <Button onClick={onClose}>{t("Close")}</Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

