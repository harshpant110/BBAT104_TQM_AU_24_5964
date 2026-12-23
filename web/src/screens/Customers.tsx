import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { call } from "../api";
import { type Customer, Matches, pointsText } from "../customers";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { linkLook } from "../sheet";
import { Actions, Button, Check, dayName, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, Rows, rupees, Section, Segments, when } from "../ui";
import { dateOf } from "../words";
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
      <PageHead title="Customers">
        <Button kind="main" onClick={() => setAdding(true)}>
          Write down a customer
        </Button>
      </PageHead>
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <Field
          label="Name, phone or email"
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
          label="Which customers"
          value={state}
          onChange={(next) => {
            setState(next);
            setPage(1);
          }}
          options={[
            { value: "active", name: "Active" },
            { value: "closed", name: "Not active" },
          ]}
        />
      </div>
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          <Rows
            head={["Name", "Phone", "Visits", "Last visit", "Points", "Credit"]}
            right={[2, 4, 5]}
            rows={data.customers.map((one) => [
              <Link key="name" to={`/customers/${one.id}`} className="font-medium text-accent underline">
                {one.name}
              </Link>,
              one.phone || one.email,
              one.visits,
              one.last_visit ? dayName(dateOf(one.last_visit)) : "",
              one.points,
              one.credit ? rupees(one.credit) : "",
            ])}
            empty={text ? "Nobody fits." : "Nobody is written down yet."}
          />
          <div className="mt-4 flex gap-3">
            {page > 1 && <Button onClick={() => setPage(page - 1)}>Back</Button>}
            {data.more && <Button onClick={() => setPage(page + 1)}>More</Button>}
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
    <Dialog title={customer ? "Change the record" : "Write down a customer"} onClose={onClose} wide>
      <Form className="grid gap-4 sm:grid-cols-2" onSubmit={(values) => save.mutate(values)}>
        <Field label="Name" name="name" defaultValue={customer?.name} autoComplete="off" error={save.error} />
        <Field label="Phone" name="phone" type="tel" defaultValue={customer?.phone} autoComplete="off" readOnly={customer?.has_account} hint={customer?.has_account ? "Their website account uses it, so only they change it." : undefined} error={save.error} />
        <Field label="Email" name="email" type="email" defaultValue={customer?.email} autoComplete="off" readOnly={customer?.has_account} error={save.error} />
        {rules?.friends_on && <Field label="Code of a friend" name="friend_code" autoComplete="off" autoCapitalize="characters" maxLength={12} error={save.error} hint="Only for somebody who never paid here before." />}
        <Field label="Birthday" name="birthday" type="date" defaultValue={customer?.birthday ?? ""} error={save.error} />
        <Field label="Anniversary" name="anniversary" type="date" defaultValue={customer?.anniversary ?? ""} error={save.error} />
        <div className="sm:col-span-2">
          <Field label="Allergies" name="allergies" defaultValue={customer?.allergies} maxLength={300} autoComplete="off" error={save.error} hint="Private: it only shows on this page, never on a ticket. Ask again with every order." />
        </div>
        <div className="sm:col-span-2">
          <Field label="Note" name="note" defaultValue={customer?.note} maxLength={500} autoComplete="off" error={save.error} />
        </div>
        <fieldset className="grid gap-3 sm:col-span-2">
          <legend className="mb-2 font-medium">Addresses</legend>
          {addresses.map((one, i) => (
            <div key={i} className="grid items-end gap-3 sm:grid-cols-[9rem_1fr_auto]">
              <Field label="Called" name={`address_name_${i}`} value={one.name} maxLength={40} onChange={(event) => edit(i, { name: event.target.value })} />
              <Field label="Address" name={`address_${i}`} value={one.text} maxLength={300} onChange={(event) => edit(i, { text: event.target.value })} />
              <Button onClick={() => setAddresses(addresses.filter((_, at) => at !== i))} aria-label={`Remove the address ${one.name || i + 1}`}>
                Remove
              </Button>
            </div>
          ))}
          {addresses.length < 10 && (
            <Button className="justify-self-start" onClick={() => setAddresses([...addresses, { name: "", text: "" }])}>
              Add an address
            </Button>
          )}
        </fieldset>
        <div className="grid gap-2 sm:col-span-2">
          <Check name="no_adverts" label="No advertising" hint="They never get messages about offers." defaultChecked={customer?.no_adverts} />
          {customer && <Check name="is_active" label="Active" hint="Switched off, nobody finds them while taking an order." defaultChecked={customer.is_active} />}
          <Problem error={save.error} />
          <Actions onClose={onClose} busy={save.isPending} label="Save" />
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
      head={["When", "What", "Change", "After", "By"]}
      right={[2, 3]}
      rows={moves.map((move) => [
        when(move.at),
        <span key="why">
          {move.why}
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
        move.by || "By itself",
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
    one.birthday && `Birthday ${dayName(one.birthday, day)}`,
    one.anniversary && `Anniversary ${dayName(one.anniversary, day)}`,
    one.no_adverts && "No advertising",
    one.has_account && "Has a website account",
  ].filter(Boolean);
  return (
    <>
      <PageHead title={one.name}>{!one.is_active && <Mark>Not active</Mark>}</PageHead>
      <div className="mb-8 grid gap-x-12 gap-y-6 md:grid-cols-2">
        <div>
          <p className="text-lg">{[one.phone, one.email].filter(Boolean).join(", ")}</p>
          <p className="text-quiet">{facts.join(" · ")}</p>
          {one.allergies && (
            <p className="mt-3 rounded-md border border-bad px-3 py-2">
              <span className="font-semibold text-bad">Allergies: </span>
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
            <Button onClick={() => setOpen("change")}>Change</Button>
            {manages && <Button onClick={() => setOpen("join")}>Join with another record</Button>}
            {manages && (
              <Button kind="danger" onClick={() => setOpen("delete")}>
                Delete
              </Button>
            )}
          </div>
        </div>
        <dl className="grid content-start gap-1.5">
          {[
            ["Visits", one.visits],
            ["Spent", rupees(one.spent)],
            one.owes > 0 && ["Still owes", rupees(one.owes)],
            ["Points", one.points > 0 ? `${one.points}, worth ${rupees(one.worth)}` : 0],
            ["Store credit", rupees(one.credit)],
            ["Known since", dayName(dateOf(one.since))],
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
              Correct the points
            </Button>
          )}
        </dl>
      </div>

      {one.twins.length > 0 && (
        <p className="mb-8 rounded-lg border border-accent p-4">
          The same phone number stands on another record:{" "}
          {one.twins.map((twin, i) => (
            <span key={twin.id}>
              {i > 0 && ", "}
              <Link to={`/customers/${twin.id}`} className="text-accent underline">
                {twin.name}
              </Link>
            </span>
          ))}
          . If this is one person, {manages ? "join the two records." : "a Manager can join the two records."}
        </p>
      )}
      {one.friends_on && one.is_active && (
        <Section title="Bring a friend">
          <p>
            Their code to share: <strong className="tracking-widest">{one.friend_code}</strong>. {one.brought > 0 && `${one.brought} ${one.brought === 1 ? "guest" : "guests"} came with it.`}
          </p>
          {one.brought_by ? (
            <p className="text-quiet">
              Came through {one.brought_by}. {one.brought_at ? "Both got their points." : "The points come with the first order that is large enough."}
            </p>
          ) : (
            one.visits === 0 && (
              <Button className="mt-2" onClick={() => setOpen("friend")}>
                They have a friend’s code
              </Button>
            )
          )}
        </Section>
      )}
      <Section title="Bills">
        <Rows
          head={["Bill", "Day", "Where", "Total", "Still open"]}
          right={[3, 4]}
          rows={one.bills.map((bill) => [
            <Link key="bill" to={`/bills/${bill.id}`} className="text-accent underline">
              {bill.number}
            </Link>,
            dayName(bill.day),
            bill.place,
            rupees(bill.total),
            bill.due > 0 ? rupees(bill.due) : "",
          ])}
          empty="No bills yet."
        />
      </Section>
      {one.moves.length > 0 && (
        <Section title="Points and credit">
          <Moves moves={one.moves} />
        </Section>
      )}
      {(one.vouchers.length > 0 || one.gift_cards.length > 0) && (
        <Section title="Vouchers and gift cards">
          <ul className="divide-y divide-line">
            {one.vouchers.map((voucher) => (
              <li key={voucher.code} className="flex justify-between gap-4 py-2">
                <span>
                  {voucher.code}, {voucher.times === 1 ? "used once" : `used ${voucher.times} times`}
                </span>
                <span className="tabular-nums">{rupees(voucher.off)} off</span>
              </li>
            ))}
            {one.gift_cards.map((card) => (
              <li key={card.id} className="flex justify-between gap-4 py-2">
                <span>Gift card …{card.ending}</span>
                <span className="tabular-nums">
                  {rupees(card.left)} of {rupees(card.value)} left
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Link to="/customers" className={linkLook}>
        All customers
      </Link>

      {open === "change" && <CustomerForm customer={one} onClose={close} />}
      {open === "points" && <PointsForm one={one} onClose={close} />}
      {open === "friend" && <FriendForm one={one} onClose={close} />}
      {open === "join" && <JoinForm one={one} busy={join.isPending} error={join.error} onJoin={(id) => join.mutate(id)} onClose={close} />}
      {open === "delete" && (
        <Dialog title={`Delete ${one.name}?`} onClose={close}>
          <p className="mb-4">
            Name, number, birthday, notes and addresses go, everywhere. Their points{one.credit > 0 && ` and ${rupees(one.credit)} of store credit`} are lost. Issued bills keep the name that stands on them, because the tax law asks for it. This cannot be undone.
          </p>
          <Problem error={remove.error} />
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button onClick={close}>Close</Button>
            <Button kind="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
              Delete everything about them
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
    <Dialog title="Correct the points" onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <p className="text-quiet">
          {one.name} has {pointsText(one.points)}.
        </p>
        <Field label="Add or take off" name="change" type="number" step={1} error={save.error} hint="With a minus sign to take points off." />
        <Field label="Why" name="reason" maxLength={300} autoComplete="off" error={save.error} />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label="Save" />
      </Form>
    </Dialog>
  );
}

function FriendForm({ one, onClose }: { one: Person; onClose: () => void }) {
  const save = useAct((values: Record<string, string>) => post(`customers/${one.id}/friend`, values), onClose);
  return (
    <Dialog title="A friend’s code" onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label="Code of the friend" name="friend_code" autoComplete="off" autoCapitalize="characters" maxLength={12} error={save.error} hint="Only for somebody who never paid here before, and only once." />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label="Use the code" />
      </Form>
    </Dialog>
  );
}

function JoinForm({ one, busy, error, onJoin, onClose }: { one: Person; busy: boolean; error: Error | null; onJoin: (id: number) => void; onClose: () => void }) {
  const [text, setText] = useState(one.twins.length ? one.phone : "");
  const [other, setOther] = useState<Customer | null>(null);
  return (
    <Dialog title="Join with another record" onClose={onClose}>
      <div className="grid gap-4">
        {other ? (
          <>
            <p>
              Orders, points, store credit, addresses and bookings of <strong>{other.name}</strong> ({other.phone || other.email}) move to <strong>{one.name}</strong>. The other record is closed. This cannot be undone.
            </p>
            <Problem error={error} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button onClick={() => setOther(null)}>Back</Button>
              <Button kind="danger" disabled={busy} onClick={() => onJoin(other.id)}>
                Join the two
              </Button>
            </div>
          </>
        ) : (
          <>
            <Field label="Find the other record" name="text" value={text} autoComplete="off" onChange={(event) => setText(event.target.value)} />
            <Matches text={text} empty onPick={(found) => found.id !== one.id && setOther(found)} />
            <Button className="justify-self-end" onClick={onClose}>
              Close
            </Button>
          </>
        )}
      </div>
    </Dialog>
  );
}
