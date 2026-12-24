import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { call } from "../api";
import { type Customer, Matches, pointsText } from "../customers";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { linkLook } from "../sheet";
import { Actions, Button, Check, dayName, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, Rows, rupees, Section, Segments, when } from "../ui";
import { dateOf, said, t } from "../words";
import type { GiftCard } from "./GiftCards";

type Row = Customer & { visits: number; last_visit: string | null };
type Address = { name: string; text: string };
export type Move = { id: number; what: "points" | "credit" | "card"; why: string; change: number; after: number; note: string; at: string; by: string; bill: { id: number; number: string } | null };
type Person = Row & {
  birthday: string | null;
  anniversary: string | null;
  /** Private: only shown on this page. */
  allergies: string;
  note: string;
  addresses: Address[];
  no_adverts: boolean;
  since: string;
  spent: number;
  worth: number;
  owes: number;
  bills: { id: number; number: string; day: string; place: string; total: number; due: number }[];
  moves: Move[];
  vouchers: { code: string; times: number; off: number }[];
  gift_cards: GiftCard[];
  friends_on: boolean;
  friend_code: string;
  brought_by: string | null;
  /** When both got their points. */
  brought_at: string | null;
  brought: number;
  /** Other records with the same number. */
  twins: { id: number; name: string }[];
};

const day = { day: "numeric", month: "long" } as const;

export function CustomersScreen() {
  const go = useNavigate();
  const [text, setText] = useState("");
  const [state, setState] = useState<"active" | "closed">("active");
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const { data, error } = useLive<{ customers: Row[]; more: boolean }>(`customers?${new URLSearchParams({ text, state, page: String(page) })}`, { keep: true });
  return (
    <>
      <PageHead title={t("Customers")}>
        <Button kind="main" onClick={() => setAdding(true)}>
          {t("Write down a customer")}
        </Button>
      </PageHead>
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <Field
          label={t("Name, phone or email")}
          name="text"
          value={text}
          maxLength={60}
          autoComplete="off"
          onChange={(event) => {
            setText(event.target.value);
            setPage(1);
          }}
        />
        <Segments
          label={t("Which customers")}
          value={state}
          onChange={(next) => {
            setState(next);
            setPage(1);
          }}
          options={[
            { value: "active", name: t("Active") },
            { value: "closed", name: t("Not active") },
          ]}
        />
      </div>
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          <Rows
            head={[t("Name"), t("Phone"), t("Visits"), t("Last visit"), t("Points"), t("Credit")]}
            right={[2, 4, 5]}
            rows={data.customers.map((one) => [
              <Link key="name" to={`/customers/${one.id}`} className="font-medium text-accent underline">
                {one.name}
              </Link>,
              one.phone || one.email,
              one.visits,
              one.last_visit && <span className="whitespace-nowrap">{dayName(dateOf(one.last_visit))}</span>,
              one.points,
              one.credit ? rupees(one.credit) : "",
            ])}
            empty={text ? t("Nobody fits.") : t("Nobody is written down yet.")}
          />
          <div className="mt-4 flex gap-3">
            {page > 1 && <Button onClick={() => setPage(page - 1)}>{t("Back")}</Button>}
            {data.more && <Button onClick={() => setPage(page + 1)}>{t("More")}</Button>}
          </div>
        </>
      )}
      {adding && <CustomerForm onClose={() => setAdding(false)} onDone={(one) => go(`/customers/${one.id}`)} />}
    </>
  );
}

function CustomerForm({ customer, onClose, onDone }: { customer?: Person; onClose: () => void; onDone?: (one: Person) => void }) {
  const { data: rules } = useLive<{ friends_on: boolean }>("customers/rules", { on: !customer });
  const [addresses, setAddresses] = useState<Address[]>(customer?.addresses ?? []);
  const save = useAct(
    (values: Record<string, string>) => {
      const { friend_code, ...more } = values;
      const body = {
        ...more,
        birthday: values.birthday || null,
        anniversary: values.anniversary || null,
        addresses: addresses.filter((one) => one.text.trim()),
        is_active: customer ? "is_active" in values : true,
        no_adverts: "no_adverts" in values,
      };
      return customer ? call<Person>("PUT", `customers/${customer.id}`, body) : post<Person>("customers", { ...body, friend_code: friend_code ?? "" });
    },
    (one) => {
      onClose();
      onDone?.(one);
    },
  );
  const edit = (i: number, change: Partial<Address>) => setAddresses(addresses.map((one, at) => (at === i ? { ...one, ...change } : one)));
  return (
    <Dialog title={customer ? t("Change the record") : t("Write down a customer")} onClose={onClose} wide>
      <Form className="grid gap-4 sm:grid-cols-2" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Name")} name="name" defaultValue={customer?.name} autoComplete="off" error={save.error} />
        <Field label={t("Phone")} name="phone" type="tel" defaultValue={customer?.phone} autoComplete="off" readOnly={customer?.has_account} hint={customer?.has_account ? t("Their website account uses it, so only they change it.") : undefined} error={save.error} />
        <Field label={t("Email")} name="email" type="email" defaultValue={customer?.email} autoComplete="off" readOnly={customer?.has_account} error={save.error} />
        {rules?.friends_on && <Field label={t("Code of a friend")} name="friend_code" autoComplete="off" autoCapitalize="characters" maxLength={12} error={save.error} hint={t("Only for somebody who never paid here before.")} />}
        <Field label={t("Birthday")} name="birthday" type="date" defaultValue={customer?.birthday ?? ""} error={save.error} />
        <Field label={t("Anniversary")} name="anniversary" type="date" defaultValue={customer?.anniversary ?? ""} error={save.error} />
        <div className="sm:col-span-2">
          <Field label={t("Allergies")} name="allergies" defaultValue={customer?.allergies} maxLength={300} autoComplete="off" error={save.error} hint={t("Private: it only shows on this page, never on a ticket. Ask again with every order.")} />
        </div>
        <div className="sm:col-span-2">
          <Field label={t("Note")} name="note" defaultValue={customer?.note} maxLength={500} autoComplete="off" error={save.error} />
        </div>
        <fieldset className="grid gap-3 sm:col-span-2">
          <legend className="mb-2 font-medium">{t("Addresses")}</legend>
          {addresses.map((one, i) => (
            <div key={i} className="grid items-end gap-3 sm:grid-cols-[9rem_1fr_auto]">
              <Field label={t("Called")} name={`address_name_${i}`} value={one.name} maxLength={40} onChange={(event) => edit(i, { name: event.target.value })} />
              <Field label={t("Address")} name={`address_${i}`} value={one.text} maxLength={300} onChange={(event) => edit(i, { text: event.target.value })} />
              <Button onClick={() => setAddresses(addresses.filter((_, at) => at !== i))} aria-label={t("Remove the address {name}", { name: one.name || i + 1 })}>
                {t("Remove")}
              </Button>
            </div>
          ))}
          {addresses.length < 10 && (
            <Button className="justify-self-start" onClick={() => setAddresses([...addresses, { name: "", text: "" }])}>
              {t("Add an address")}
            </Button>
          )}
        </fieldset>
        <div className="grid gap-2 sm:col-span-2">
          <Check name="no_adverts" label={t("No advertising")} hint={t("They never get messages about offers.")} defaultChecked={customer?.no_adverts} />
          {customer && <Check name="is_active" label={t("Active")} hint={t("Switched off, nobody finds them while taking an order.")} defaultChecked={customer.is_active} />}
          <Problem error={save.error} />
          <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
        </div>
      </Form>
    </Dialog>
  );
}

const amount = (move: Move) => (move.what === "points" ? `${move.change > 0 ? "+" : "−"}${pointsText(Math.abs(move.change))}` : `${move.change > 0 ? "+" : "−"}${rupees(Math.abs(move.change))}`);

/** Every change of points, credit or a gift card. */
export function Moves({ moves }: { moves: Move[] }) {
  return (
    <Rows
      head={[t("When"), t("What"), t("Change"), t("After"), t("By")]}
      right={[2, 3]}
      rows={moves.map((move) => [
        when(move.at),
        <span key="why">
          {said(move.why)}
          {move.bill && (
            <>
              {", "}
              <Link to={`/bills/${move.bill.id}`} className="text-accent underline">
                {move.bill.number}
              </Link>
            </>
          )}
          {move.note && <span className="block text-base text-quiet">{move.note}</span>}
        </span>,
        amount(move),
        move.what === "points" ? move.after : rupees(move.after),
        move.by || t("By itself"),
      ])}
    />
  );
}

export function CustomerScreen() {
  const { customerId } = useParams();
  const go = useNavigate();
  const me = useMe();
  const manages = me.permissions.includes("manage_offers");
  const { data: one, error } = useLive<Person>(`customers/${customerId}`);
  const [open, setOpen] = useState<"change" | "points" | "join" | "delete" | "friend" | null>(null);
  const close = () => setOpen(null);
  const join = useAct((other: number) => post(`customers/${customerId}/join`, { other_id: other }), close);
  const remove = useAct(() => post(`customers/${customerId}/delete`), () => go("/customers", { replace: true }));
  if (!one) return <Loading error={error} />;
  const facts = [
    one.birthday && t("Birthday {birthday}", { birthday: dayName(one.birthday, day) }),
    one.anniversary && t("Anniversary {anniversary}", { anniversary: dayName(one.anniversary, day) }),
    one.no_adverts && t("No advertising"),
    one.has_account && t("Has a website account"),
  ].filter(Boolean);
  return (
    <>
      <PageHead title={one.name}>{!one.is_active && <Mark>{t("Not active")}</Mark>}</PageHead>
      <div className="mb-8 grid gap-x-12 gap-y-6 md:grid-cols-2">
        <div>
          <p className="text-lg">{[one.phone, one.email].filter(Boolean).join(", ")}</p>
          <p className="text-quiet">{facts.join(" · ")}</p>
          {one.allergies && (
            <p className="mt-3 rounded-md border border-bad px-3 py-2">
              <span className="font-semibold text-bad">{t("Allergies:")} </span>
              {one.allergies}
            </p>
          )}
          {one.note && <p className="mt-3 whitespace-pre-line">{one.note}</p>}
          {one.addresses.map((address, i) => (
            <p key={i} className="mt-3">
              {address.name && <span className="block text-base text-quiet">{address.name}</span>}
              {address.text}
            </p>
          ))}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={() => setOpen("change")}>{t("Change")}</Button>
            {manages && <Button onClick={() => setOpen("join")}>{t("Join with another record")}</Button>}
            {manages && (
              <Button kind="danger" onClick={() => setOpen("delete")}>
                {t("Delete")}
              </Button>
            )}
          </div>
        </div>
        <dl className="grid content-start gap-1.5">
          {[
            [t("Visits"), one.visits],
            [t("Spent"), rupees(one.spent)],
            one.owes > 0 && [t("Still owes"), rupees(one.owes)],
            [t("Points"), one.points > 0 ? t("{points}, worth {worth}", { points: one.points, worth: rupees(one.worth) }) : 0],
            [t("Store credit"), rupees(one.credit)],
            [t("Known since"), dayName(dateOf(one.since))],
          ]
            .filter((row): row is [string, string | number] => Boolean(row))
            .map(([name, value]) => (
              <div key={name} className="flex justify-between gap-6">
                <dt className="text-quiet">{name}</dt>
                <dd className="font-medium tabular-nums">{value}</dd>
              </div>
            ))}
          {manages && (
            <Button className="mt-2 justify-self-end" onClick={() => setOpen("points")}>
              {t("Correct the points")}
            </Button>
          )}
        </dl>
      </div>

      {one.twins.length > 0 && (
        <p className="mb-8 rounded-lg border border-accent p-4">
          {t("The same phone number stands on another record: ")}
          {one.twins.map((twin, i) => (
            <span key={twin.id}>
              {i > 0 && ", "}
              <Link to={`/customers/${twin.id}`} className="text-accent underline">
                {twin.name}
              </Link>
            </span>
          ))}
          {t(". If this is one person, {a}", { a: manages ? t("join the two records.") : t("a Manager can join the two records.") })}
        </p>
      )}
      {one.friends_on && one.is_active && (
        <Section title={t("Bring a friend")}>
          <p>
            {t("Their code to share:")} <strong className="tracking-widest">{one.friend_code}</strong>. {one.brought > 0 && t("{brought} {guests} came with it.", { brought: one.brought, guests: one.brought === 1 ? t("guest") : t("guests") })}
          </p>
          {one.brought_by ? (
            <p className="text-quiet">
              {t("Came through {brought_by}. {the}", { brought_by: one.brought_by, the: one.brought_at ? t("Both got their points.") : t("The points come with the first order that is large enough.") })}
            </p>
          ) : (
            one.visits === 0 && (
              <Button className="mt-2" onClick={() => setOpen("friend")}>
                {t("They have a friend’s code")}
              </Button>
            )
          )}
        </Section>
      )}
      <Section title={t("Bills")}>
        <Rows
          head={[t("Bill"), t("Day"), t("Where"), t("Total"), t("Still open")]}
          right={[3, 4]}
          rows={one.bills.map((bill) => [
            <Link key="bill" to={`/bills/${bill.id}`} className="text-accent underline">
              {bill.number}
            </Link>,
            dayName(bill.day),
            said(bill.place),
            rupees(bill.total),
            bill.due > 0 ? rupees(bill.due) : "",
          ])}
          empty={t("No bills yet.")}
        />
      </Section>
      {one.moves.length > 0 && (
        <Section title={t("Points and credit")}>
          <Moves moves={one.moves} />
        </Section>
      )}
      {(one.vouchers.length > 0 || one.gift_cards.length > 0) && (
        <Section title={t("Vouchers and gift cards")}>
          <ul className="divide-y divide-line">
            {one.vouchers.map((voucher) => (
              <li key={voucher.code} className="flex justify-between gap-4 py-2">
                <span>
                  {voucher.code}, {voucher.times === 1 ? t("used once") : t("used {times} times", { times: voucher.times })}
                </span>
                <span className="tabular-nums">{t("{off} off", { off: rupees(voucher.off) })}</span>
              </li>
            ))}
            {one.gift_cards.map((card) => (
              <li key={card.id} className="flex justify-between gap-4 py-2">
                <span>{t("Gift card …{ending}", { ending: card.ending })}</span>
                <span className="tabular-nums">
                  {t("{left} of {value} left", { left: rupees(card.left), value: rupees(card.value) })}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Link to="/customers" className={linkLook}>
        {t("All customers")}
      </Link>

      {open === "change" && <CustomerForm customer={one} onClose={close} />}
      {open === "points" && <PointsForm one={one} onClose={close} />}
      {open === "friend" && <FriendForm one={one} onClose={close} />}
      {open === "join" && <JoinForm one={one} busy={join.isPending} error={join.error} onJoin={(id) => join.mutate(id)} onClose={close} />}
      {open === "delete" && (
        <Dialog title={t("Delete {name}?", { name: one.name })} onClose={close}>
          <p className="mb-4">
            {t("Name, number, birthday, notes and addresses go, everywhere. Their points{credit} are lost. Issued bills keep the name that stands on them, because the tax law asks for it. This cannot be undone.", { credit: one.credit > 0 && t(" and {credit} of store credit", { credit: rupees(one.credit) }) })}
          </p>
          <Problem error={remove.error} />
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button onClick={close}>{t("Close")}</Button>
            <Button kind="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
              {t("Delete everything about them")}
            </Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

function PointsForm({ one, onClose }: { one: Person; onClose: () => void }) {
  const save = useAct((values: Record<string, string>) => post(`customers/${one.id}/points`, { change: Math.round(Number(values.change || 0)), reason: values.reason }), onClose);
  return (
    <Dialog title={t("Correct the points")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <p className="text-quiet">
          {t("{name} has {points}.", { name: one.name, points: pointsText(one.points) })}
        </p>
        <Field label={t("Add or take off")} name="change" type="number" step={1} error={save.error} hint={t("With a minus sign to take points off.")} />
        <Field label={t("Why")} name="reason" maxLength={300} autoComplete="off" error={save.error} />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

function FriendForm({ one, onClose }: { one: Person; onClose: () => void }) {
  const save = useAct((values: Record<string, string>) => post(`customers/${one.id}/friend`, values), onClose);
  return (
    <Dialog title={t("A friend’s code")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Code of the friend")} name="friend_code" autoComplete="off" autoCapitalize="characters" maxLength={12} error={save.error} hint={t("Only for somebody who never paid here before, and only once.")} />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Use the code")} />
      </Form>
    </Dialog>
  );
}

function JoinForm({ one, busy, error, onJoin, onClose }: { one: Person; busy: boolean; error: Error | null; onJoin: (id: number) => void; onClose: () => void }) {
  const [text, setText] = useState(one.twins.length ? one.phone : "");
  const [other, setOther] = useState<Customer | null>(null);
  return (
    <Dialog title={t("Join with another record")} onClose={onClose}>
      <div className="grid gap-4">
        {other ? (
          <>
            <p>
              {t("Orders, points, store credit, addresses and bookings of")} <strong>{other.name}</strong> {t("({phone}) move to", { phone: other.phone || other.email })} <strong>{one.name}</strong>{t(". The other record is closed. This cannot be undone.")}
            </p>
            <Problem error={error} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button onClick={() => setOther(null)}>{t("Back")}</Button>
              <Button kind="danger" disabled={busy} onClick={() => onJoin(other.id)}>
                {t("Join the two")}
              </Button>
            </div>
          </>
        ) : (
          <>
            <Field label={t("Find the other record")} name="text" value={text} autoComplete="off" onChange={(event) => setText(event.target.value)} />
            <Matches text={text} empty onPick={(found) => found.id !== one.id && setOther(found)} />
            <Button className="justify-self-end" onClick={onClose}>
              {t("Close")}
            </Button>
          </>
        )}
      </div>
    </Dialog>
  );
}

