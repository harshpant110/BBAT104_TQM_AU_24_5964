import { useState } from "react";
import { Link } from "react-router";
import { type ApiError, call } from "./api";
import { useAct, useLive } from "./live";
import { Button, Dialog, Field, Form, post, Problem, rupees, Section } from "./ui";
import { t } from "./words";

/* Guests the restaurant knows, wherever an order or a bill needs one. */

export type Customer = { id: number; name: string; phone: string; email: string; points: number; credit: number; is_active: boolean; has_account: boolean };
export type OnBill = { id: number; name: string; points: number; worth: number; credit: number };

export const pointsText = (points: number) => t(points === 1 ? "{points} point" : "{points} points", { points: points.toLocaleString("en-IN") });
const holds = (one: Customer) => [one.phone || one.email, one.points > 0 && pointsText(one.points), one.credit > 0 && t("{credit} credit", { credit: rupees(one.credit) })].filter(Boolean).join(", ");

/** Calls the guest, or opens WhatsApp with a message that only has to be sent. */
export function Reach({ phone, whatsapp }: { phone: string; whatsapp: string }) {
  if (!phone) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-4">
      <a href={`tel:${phone.replace(/[^+\d]/g, "")}`} className="underline">
        {phone}
      </a>
      <a href={whatsapp} target="_blank" rel="noreferrer" className="underline">
        WhatsApp
      </a>
    </span>
  );
}

/** Known guests who fit what is typed, from the third letter or digit on. */
export function Matches({ text, onPick, empty }: { text: string; onPick: (customer: Customer) => void; empty?: boolean }) {
  const typed = text.trim();
  const { data } = useLive<{ customers: Customer[] }>(`customers/find?${new URLSearchParams({ text: typed })}`, { on: typed.length >= 3, keep: true });
  if (typed.length < 3 || !data) return null;
  if (!data.customers.length) return empty ? <p className="text-quiet">{t("Nobody we know.")}</p> : null;
  return (
    <ul aria-label={t("Known guests")} className="divide-y divide-line rounded-md border border-line">
      {data.customers.map((one) => (
        <li key={one.id}>
          <button type="button" className="w-full px-3 py-2 text-left hover:bg-raised" onClick={() => onPick(one)}>
            <span className="font-medium">{one.name}</span>
            <span className="block text-base text-quiet">{holds(one)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Who an order belongs to: found by number or name, or written down on the spot. */
export function WhoseOrder({ orderId, now, onClose }: { orderId: number; now: { id: number; name: string } | null; onClose: () => void }) {
  const [text, setText] = useState("");
  const [adding, setAdding] = useState(false);
  const give = useAct((id: number | null) => call("PUT", `orders/${orderId}/customer`, { customer_id: id }), onClose);
  const add = useAct((values: Record<string, string>) => post<Customer>("customers", values).then((one) => call("PUT", `orders/${orderId}/customer`, { customer_id: one.id })), onClose);
  const { data: rules } = useLive<{ friends_on: boolean }>("customers/rules");
  const isNumber = /^[+\d][\d -]*$/.test(text.trim());
  return (
    <Dialog title={t("Whose order is it?")} onClose={onClose}>
      {adding ? (
        <Form className="grid gap-4" onSubmit={(values) => add.mutate(values)}>
          <Field label={t("Name")} name="name" defaultValue={isNumber ? "" : text} autoComplete="off" autoFocus error={add.error} />
          <Field label={t("Phone")} name="phone" type="tel" defaultValue={isNumber ? text : ""} autoComplete="off" error={add.error} />
          <Field label={t("Email (optional)")} name="email" type="email" autoComplete="off" error={add.error} />
          {rules?.friends_on && <Field label={t("Code of a friend (optional)")} name="friend_code" autoComplete="off" autoCapitalize="characters" maxLength={12} error={add.error} />}
          <Problem error={add.error} />
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={() => setAdding(false)}>{t("Back")}</Button>
            <Button type="submit" kind="main" disabled={add.isPending}>
              {t("Write them down")}
            </Button>
          </div>
        </Form>
      ) : (
        <div className="grid gap-4">
          <Field label={t("Phone number or name")} name="text" value={text} autoComplete="off" autoFocus onChange={(event) => setText(event.target.value)} />
          <Matches text={text} empty onPick={(one) => give.mutate(one.id)} />
          <Problem error={give.error} />
          <div className="flex flex-wrap justify-end gap-2">
            {now && (
              <Button disabled={give.isPending} onClick={() => give.mutate(null)}>
                {t("Not {name}", { name: now.name })}
              </Button>
            )}
            <Button onClick={onClose}>{t("Close")}</Button>
            <Button onClick={() => setAdding(true)}>{t("Somebody new")}</Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

/** On a bill: who it is and what they have here. */
export function CustomerOnBill({ orderId, customer, canChange }: { orderId: number; customer: OnBill | null; canChange: boolean }) {
  const [open, setOpen] = useState(false);
  if (!customer && !canChange) return null;
  return (
    <Section
      title={t("Customer")}
      side={canChange && <Button onClick={() => setOpen(true)}>{customer ? t("Change") : t("Find or add")}</Button>}
    >
      {customer ? (
        <p>
          <Link to={`/customers/${customer.id}`} className="font-medium text-accent underline">
            {customer.name}
          </Link>
          <span className="block text-quiet">
            {pointsText(customer.points)}
            {customer.points > 0 && t(" worth {worth}", { worth: rupees(customer.worth) })}
            {customer.credit > 0 && t(", {credit} store credit", { credit: rupees(customer.credit) })}
          </span>
        </p>
      ) : (
        <p className="text-quiet">{t("Nobody yet. A known guest collects points and can pay with them.")}</p>
      )}
      {open && <WhoseOrder orderId={orderId} now={customer} onClose={() => setOpen(false)} />}
    </Section>
  );
}

/** Name and phone of a new takeaway. Whoever looks after customers gets known guests offered while typing. */
export function NameAndPhone({ labels, looks, error, onPick }: { labels: [name: string, phone: string]; looks: boolean; error?: ApiError | null; onPick: (id: number | null) => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [picked, setPicked] = useState<Customer | null>(null);
  const [last, setLast] = useState<"name" | "phone">("phone");
  const pick = (one: Customer | null) => {
    setPicked(one);
    onPick(one?.id ?? null);
    if (one) {
      setName(one.name);
      setPhone(one.phone);
    }
  };
  const type = (field: "name" | "phone", value: string) => {
    (field === "name" ? setName : setPhone)(value);
    setLast(field);
    if (picked) pick(null);
  };
  return (
    <>
      <Field label={labels[0]} name="guest_name" autoComplete="off" value={name} onChange={(event) => type("name", event.target.value)} error={error} />
      <Field label={labels[1]} name="guest_phone" type="tel" autoComplete="off" value={phone} onChange={(event) => type("phone", event.target.value)} error={error} />
      {looks && (picked ? <p className="text-good">{t("A guest we know{points}.", { points: picked.points > 0 && t(", with {points}", { points: pointsText(picked.points) }) })}</p> : <Matches text={last === "name" ? name : phone} onPick={pick} />)}
    </>
  );
}

