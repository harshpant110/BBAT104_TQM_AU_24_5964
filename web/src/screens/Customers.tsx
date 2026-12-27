import { ArrowLeft, CreditCard, Gift, GitMerge, type LucideIcon, MapPin, Pencil, Plus, Star, Trash2 } from "lucide-react";
import { type MouseEvent, type ReactNode, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { call, type Method } from "../api";
import { type Customer, pointsText } from "../customers";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { say, sayWhy } from "../toast";
import { Actions, Button, Card, Check, Choice, Dialog, dayName, Field, Form, Loading, Mark, Problem, post, Rows, rupees, Skeleton, when } from "../ui";
import { dateOf, said, t } from "../words";

type GiftCard = {
  id: number;
  ending: string;
  value: number;
  left: number;
  is_on: boolean;
  at: string;
  by: string;
  paid_by: Method | "";
  note: string;
  customer: { id: number; name: string } | null;
};
type Row = Customer & { pincode: string; visits: number; last_visit: string | null };
type Address = { name: string; line: string; street: string; landmark: string; city: string; state: string; pincode: string; note: string };
export type Move = {
  id: number;
  what: "points" | "credit" | "card";
  why: string;
  change: number;
  after: number;
  note: string;
  at: string;
  by: string;
  bill: { id: number; number: string } | null;
};
type Person = Row & {
  birthday: string | null;
  anniversary: string | null;
  /** Private: only shown on this page. */
  allergies: string;
  note: string;
  address: string;
  /** The first one is used unless another is chosen. */
  addresses: Address[];
  no_adverts: boolean;
  since: string;
  spent: number;
  worth: number;
  /** What the points can buy, in round steps. */
  rewards: { points: number; off: number }[];
  owes: number;
  bills: { id: number; order_id: number; order_number: string; number: string; day: string; place: string; total: number; due: number }[];
  moves: Move[];
  vouchers: { code: string; times: number; off: number }[];
  gift_cards: GiftCard[];
  friends_on: boolean;
  friend_code: string;
  brought_by: string | null;
  /** When both got their points. */
  brought_at: string | null;
  brought: number;
  brought_paid: number;
  brought_points: number;
  /** Other records with the same number. */
  twins: { id: number; name: string }[];
};

const dayAndMonth = { day: "numeric", month: "long" } as const;
const dots = (parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" · ");

export const BackTo = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={to} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
    <ArrowLeft className="size-3.5" aria-hidden /> {children}
  </Link>
);

/** Asks first, then deletes the person with everything the law does not keep. */
function useDelete(done?: () => void) {
  const remove = useAct((one: Customer) => post(`customers/${one.id}/delete`));
  return (one: Customer) =>
    confirm(t("Delete {value}? This cannot be undone.", { value: one.name })) &&
    remove.mutate(one, { onSuccess: () => (say(t("{value} deleted", { value: one.name })), done?.()), onError: sayWhy });
}

export function CustomersScreen() {
  const can = useMe().permissions;
  const [text, setText] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<"new" | number | null>(null);
  const remove = useDelete();
  const { data, error } = useLive<{ customers: Row[]; more: boolean }>(`customers?${new URLSearchParams({ text: text.trim(), page: String(page) })}`, {
    keep: true,
  });
  // The buttons stand inside the link to the profile.
  const only = (act: () => void) => (event: MouseEvent) => {
    event.preventDefault();
    act();
  };
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[32px] leading-normal">{t("Customers")}</h1>
          <p className="flex gap-4 text-sm">
            {can.includes("read_feedback") && (
              <Link to="/customers/ratings" className="underline underline-offset-4">
                {t("Customer ratings")}
              </Link>
            )}
            {(can.includes("take_payments") || can.includes("see_sales")) && (
              <Link to="/customers/dues" className="underline underline-offset-4">
                {t("Customer dues")}
              </Link>
            )}
          </p>
          <p className="text-sm text-muted-foreground">{t("Profiles, loyalty, and order history")}</p>
        </div>
        <Button kind="main" size="small" onClick={() => setOpen("new")}>
          {t("New customer")}
        </Button>
      </header>
      <input
        type="search"
        className="control max-w-sm"
        aria-label={t("Search customers")}
        placeholder={t("Search by name, phone, or email…")}
        value={text}
        maxLength={60}
        onChange={(event) => (setText(event.target.value), setPage(1))}
      />
      <Card className="gap-4! divide-y divide-border px-2!">
        {!data ? (
          error ? (
            <Loading error={error} />
          ) : (
            <div className="flex flex-col gap-2 p-4">
              {[1, 2, 3, 4].map((n) => (
                <Skeleton key={n} className="h-14 rounded-lg!" />
              ))}
            </div>
          )
        ) : data.customers.length ? (
          data.customers.map((one) => (
            <Link key={one.id} to={`/customers/${one.id}`} className="flex items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-secondary">
              <span className="flex min-w-0 flex-col wrap-break-word">
                <span className="font-medium">{one.name}</span>
                <span className="text-xs text-muted-foreground">
                  {dots([one.phone, one.email, one.pincode, !one.is_active && t("Inactive")]) || t("No contact info")}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-4 text-xs text-muted-foreground">
                <span className="flex items-center gap-1">
                  <Star className="size-3.5" aria-hidden />
                  {t("{points} pts", { points: one.points })}
                </span>
                {one.credit > 0 && (
                  <span className="flex items-center gap-1">
                    <Gift className="size-3.5" aria-hidden />
                    {rupees(one.credit)}
                  </span>
                )}
                <span className="flex gap-0.5">
                  <Button
                    kind="ghost"
                    size="icon"
                    className="hover:text-primary"
                    title={t("Edit customer")}
                    aria-label={t("Edit customer {name}", { name: one.name })}
                    onClick={only(() => setOpen(one.id))}
                  >
                    <Pencil />
                  </Button>
                  <Button
                    kind="ghost"
                    size="icon"
                    className="hover:text-destructive"
                    title={t("Delete customer")}
                    aria-label={t("Delete customer {name}", { name: one.name })}
                    onClick={only(() => remove(one))}
                  >
                    <Trash2 />
                  </Button>
                </span>
              </span>
            </Link>
          ))
        ) : (
          <div className="flex flex-col items-center gap-2 py-16 text-center">
            <p className="font-medium">{t("No customers yet")}</p>
            <p className="text-muted-foreground">{t("Add a profile to start tracking loyalty and order history.")}</p>
          </div>
        )}
      </Card>
      {data && (page > 1 || data.more) && (
        <div className="flex justify-center gap-2">
          <Button size="small" disabled={page === 1} onClick={() => setPage(page - 1)}>
            {t("Previous")}
          </Button>
          <Button size="small" disabled={!data.more} onClick={() => setPage(page + 1)}>
            {t("Next")}
          </Button>
        </div>
      )}
      {open === "new" && <PersonDialog onClose={() => setOpen(null)} />}
      {typeof open === "number" && <EditPerson id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function EditPerson({ id, onClose }: { id: number; onClose: () => void }) {
  const { data, error } = useLive<Person>(`customers/${id}`);
  if (data) return <PersonDialog person={data} onClose={onClose} />;
  return (
    <Dialog size="small" title={t("Edit customer")} onClose={onClose}>
      <Loading error={error} />
    </Dialog>
  );
}

function PersonDialog({ person, onClose }: { person?: Person; onClose: () => void }) {
  const { data: rules } = useLive<{ friends_on: boolean }>("customers/rules", { on: !person });
  const save = useAct(
    ({ friend_code = "", ...values }: Record<string, string>) => {
      const body = {
        ...values,
        is_active: values.status === "active",
        no_adverts: "no_adverts" in values,
        birthday: values.birthday || null,
        anniversary: values.anniversary || null,
      };
      return person ? call<Person>("PUT", `customers/${person.id}`, body) : post<Person>("customers", { ...body, friend_code });
    },
    (one) => {
      say(person ? t("{value} updated", { value: one.name }) : t("{value} added", { value: one.name }));
      onClose();
    },
  );
  const { error } = save;
  const locked = person?.has_account;
  return (
    <Dialog size="small" title={person ? t("Edit customer") : t("New customer")} onClose={onClose}>
      <Form className="flex flex-col gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Name")} name="name" defaultValue={person?.name} maxLength={120} autoComplete="off" autoFocus error={error} />
        <Field
          label={t("Phone")}
          name="phone"
          type="tel"
          defaultValue={person?.phone}
          autoComplete="off"
          readOnly={locked}
          hint={locked && t("They sign in with it on the website, so only they change it.")}
          error={error}
        />
        <Field label={t("Email")} name="email" type="email" defaultValue={person?.email} autoComplete="off" readOnly={locked} error={error} />
        <Field label={t("Address")} name="address" defaultValue={person?.address} maxLength={300} autoComplete="off" error={error} />
        <div className="grid grid-cols-2 items-start gap-3">
          <Field label={t("PIN code")} name="pincode" defaultValue={person?.pincode} maxLength={20} inputMode="numeric" autoComplete="off" error={error} />
          <Choice label={t("Status")} name="status" defaultValue={person && !person.is_active ? "inactive" : "active"}>
            <option value="active">{t("Active")}</option>
            <option value="inactive">{t("Inactive")}</option>
          </Choice>
        </div>
        {person && (
          <>
            <Field label={t("Allergies")} name="allergies" defaultValue={person.allergies} maxLength={300} autoComplete="off" error={error} />
            <Field label={t("Notes")} name="note" defaultValue={person.note} maxLength={500} autoComplete="off" error={error} />
            <Check name="no_adverts" label={t("Do not send marketing messages to this customer")} defaultChecked={person.no_adverts} />
          </>
        )}
        <details
          className="rounded-lg border border-border p-3"
          open={Boolean(error?.fields.birthday || error?.fields.anniversary || error?.fields.friend_code) || undefined}
        >
          <summary className="cursor-pointer text-sm font-medium">{t("More details")}</summary>
          <div className="mt-3 grid gap-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("Birthday")} name="birthday" type="date" defaultValue={person?.birthday ?? ""} error={error} />
              <Field label={t("Anniversary")} name="anniversary" type="date" defaultValue={person?.anniversary ?? ""} error={error} />
            </div>
            {rules?.friends_on && (
              <Field
                label={t("Code of a friend")}
                name="friend_code"
                autoComplete="off"
                autoCapitalize="characters"
                maxLength={12}
                error={error}
                hint={t("Only for somebody who never paid here before.")}
              />
            )}
          </div>
        </details>
        <Problem error={error} />
        <Button type="submit" kind="main" disabled={save.isPending}>
          {save.isPending ? t("Saving…") : person ? t("Save changes") : t("Add customer")}
        </Button>
      </Form>
    </Dialog>
  );
}

const amount = (move: Move) =>
  move.what === "points"
    ? `${move.change > 0 ? "+" : "−"}${pointsText(Math.abs(move.change))}`
    : `${move.change > 0 ? "+" : "−"}${rupees(Math.abs(move.change))}`;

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
          {move.bill && `, ${move.bill.number}`}
          {move.note && <span className="block text-xs text-muted-foreground">{move.note}</span>}
        </span>,
        amount(move),
        move.what === "points" ? move.after : rupees(move.after),
        move.by || t("By itself"),
      ])}
    />
  );
}

const Figure = ({ icon: Icon, tone, label, value }: { icon: LucideIcon; tone: string; label: string; value: string | number }) => (
  <Card className="items-center px-5!">
    <span className={`flex size-10 items-center justify-center rounded-xl ${tone}`}>
      <Icon className="size-5" aria-hidden />
    </span>
    <span>
      <span className="block text-xs text-muted-foreground">{label}</span>
      <span className="block text-xl font-semibold tabular-nums">{value}</span>
    </span>
  </Card>
);
const Block = ({ title, icon: Icon, side, children }: { title: string; icon?: LucideIcon; side?: ReactNode; children: ReactNode }) => (
  <Card className="px-5!">
    <div className="flex items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-[18px] font-medium">
        {Icon && <Icon className="size-4 text-muted-foreground" aria-hidden />}
        {title}
      </h2>
      {side}
    </div>
    {children}
  </Card>
);

export function CustomerScreen() {
  const { customerId } = useParams();
  const go = useNavigate();
  const { data: one, error } = useLive<Person>(`customers/${customerId}`);
  const [open, setOpen] = useState<"edit" | "merge" | null>(null);
  const remove = useDelete(() => go("/customers", { replace: true }));
  if (!one)
    return error ? (
      <Loading error={error} />
    ) : (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-40 rounded-xl!" />
      </div>
    );
  const paid = one.bills.filter((bill) => bill.due <= 0);
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <BackTo to="/customers">{t("Customers")}</BackTo>
          <h1 className="mt-2 text-[32px] [overflow-wrap:anywhere]">
            {one.name}
            {!one.is_active && (
              <span className="ml-3 inline-block align-middle">
                <Mark>{t("Inactive")}</Mark>
              </span>
            )}
          </h1>
          <p className="text-sm text-muted-foreground">
            {dots([one.phone, one.email, [one.address, one.pincode].filter(Boolean).join(" – ")]) || t("No contact info on file")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="small" onClick={() => setOpen("edit")}>
            <Pencil />
            {t("Edit")}
          </Button>
          <Button size="small" onClick={() => setOpen("merge")}>
            <GitMerge />
            {t("Merge duplicate profile")}
          </Button>
          <Button size="small" className="text-destructive" onClick={() => remove(one)}>
            <Trash2 />
            {t("Delete")}
          </Button>
        </div>
      </header>
      <div className="grid gap-4 sm:grid-cols-3">
        <Figure icon={Star} tone="bg-warning/10 text-warning" label={t("Loyalty points")} value={one.points} />
        <Figure icon={Gift} tone="bg-success/10 text-success" label={t("Store credit")} value={rupees(one.credit)} />
        <Figure icon={CreditCard} tone="bg-primary/10 text-primary" label={t("Gift cards")} value={one.gift_cards.length} />
      </div>
      {one.allergies && (
        <Card className="gap-1! px-5!">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t("Allergies")}</p>
          <p className="text-destructive">{one.allergies}</p>
        </Card>
      )}
      <Rewards one={one} />
      <Addresses one={one} />
      {one.gift_cards.length > 0 && (
        <Block title={t("Gift cards")}>
          <ul className="divide-y divide-border">
            {one.gift_cards.map((card) => (
              <li key={card.id} className="flex items-center justify-between py-2">
                <span className="font-mono text-muted-foreground">…{card.ending}</span>
                <span className="font-medium tabular-nums">
                  {rupees(card.left)} / {rupees(card.value)}
                </span>
              </li>
            ))}
          </ul>
        </Block>
      )}
      <Block title={t("Order history")}>
        {paid.length ? (
          <ul className="divide-y divide-border">
            {paid.map((bill) => (
              <li key={bill.id} className="flex items-center justify-between py-2.5">
                <span className="flex flex-col gap-0.5">
                  <span className="font-medium">#{bill.order_number}</span>
                  <Mark tone="quiet">{dayName(bill.day)}</Mark>
                </span>
                <span className="font-medium tabular-nums">{rupees(bill.total)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-4 text-muted-foreground">{t("No paid orders yet.")}</p>
        )}
      </Block>
      <More one={one} />
      {open === "edit" && <PersonDialog person={one} onClose={() => setOpen(null)} />}
      {open === "merge" && <Merge one={one} onClose={() => setOpen(null)} />}
    </div>
  );
}

const REASONS: Record<string, string> = {
  Earned: t("Earned on a bill"),
  "Used to pay": t("Redeemed on a bill"),
  "Brought a friend": t("Friend's first order"),
  "Came through a friend": t("Welcome reward"),
};

function Rewards({ one }: { one: Person }) {
  const points = one.moves.filter((move) => move.what === "points").slice(0, 20);
  const facts: [string, ReactNode][] = [
    [
      t("Referral code"),
      <span key="code" className="font-mono">
        {one.friend_code}
      </span>,
    ],
    [t("Friends invited / ordered"), `${one.brought} / ${one.brought_paid}`],
    [t("Points from referrals"), one.brought_points],
  ];
  if (one.brought_by) facts.push([t("Referred by a friend"), one.brought_at ? t("Reward paid") : t("Waiting for first paid order")]);
  return (
    <Block title={t("Points and rewards")} icon={Gift}>
      <p>
        <span className="text-2xl font-semibold tabular-nums">{one.points}</span> {t("points")}{" "}
        <span className="text-muted-foreground">{t("· worth {amount}", { amount: rupees(one.worth) })}</span>
      </p>
      {one.rewards.length ? (
        <ul className="flex flex-wrap gap-2 text-xs">
          {one.rewards.map((step) => (
            <li key={step.points} className="rounded-full border border-border px-3 py-1">
              {t("{points} pts = {amount} off", { points: step.points, amount: rupees(step.off) })}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">{t("No rewards available yet.")}</p>
      )}
      {one.friends_on && one.friend_code && (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
          {facts.map(([name, value]) => (
            <div key={name} className="contents">
              <dt className="text-muted-foreground">{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {points.length > 0 && (
        <ul className="max-h-40 divide-y divide-border overflow-y-auto rounded-lg border border-border text-xs">
          {points.map((move) => (
            <li key={move.id} className="flex justify-between gap-2 p-2">
              <span className="text-muted-foreground">{dayName(dateOf(move.at))}</span>
              <span className="min-w-0 flex-1 truncate">{REASONS[move.why] ?? said(move.why)}</span>
              <span className={move.change > 0 ? "text-success" : "text-destructive"}>
                {move.change > 0 && "+"}
                {move.change}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Block>
  );
}

const NOWHERE: Address = { name: "", line: "", street: "", landmark: "", city: "", state: "", pincode: "", note: "" };

function Addresses({ one }: { one: Person }) {
  const [open, setOpen] = useState<number | null>(null);
  const save = useAct((addresses: Address[]) => call("PUT", `customers/${one.id}/addresses`, { addresses }));
  const others = (i: number) => one.addresses.filter((_, at) => at !== i);
  return (
    <Block
      title={t("Delivery addresses")}
      side={
        <Button size="small" disabled={one.addresses.length >= 10} onClick={() => setOpen(one.addresses.length)}>
          <Plus />
          {t("Add address")}
        </Button>
      }
    >
      {one.addresses.length === 0 && (
        <p className="py-4 text-muted-foreground">{t("No saved addresses yet. Add one to pick it quickly on delivery orders.")}</p>
      )}
      <ul className="divide-y divide-border">
        {one.addresses.map((address, i) => (
          <li key={i} className="flex items-start justify-between gap-3 py-3">
            <span className="flex min-w-0 gap-3">
              <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-2 font-medium">
                  {address.name || t("Address")}
                  {i === 0 && <Mark tone="quiet">{t("Default")}</Mark>}
                </span>
                <span className="block [overflow-wrap:anywhere] text-muted-foreground">
                  {[address.line, address.street, address.landmark, address.city, address.state].filter(Boolean).join(", ")}
                  {address.pincode && ` – ${address.pincode}`}
                </span>
                {address.note && <span className="block text-xs text-muted-foreground">{t("Note: {note}", { note: address.note })}</span>}
              </span>
            </span>
            <span className="flex shrink-0 gap-0.5">
              {i > 0 && (
                <Button
                  kind="ghost"
                  size="icon"
                  title={t("Make default")}
                  aria-label={t("Make default address")}
                  disabled={save.isPending}
                  onClick={() => save.mutate([address, ...others(i)], { onSuccess: () => say(t("Default address updated")), onError: sayWhy })}
                >
                  <Star />
                </Button>
              )}
              <Button kind="ghost" size="icon" title={t("Edit address")} aria-label={t("Edit address")} onClick={() => setOpen(i)}>
                <Pencil />
              </Button>
              <Button
                kind="ghost"
                size="icon"
                className="text-muted-foreground hover:text-destructive"
                title={t("Delete address")}
                aria-label={t("Delete address")}
                disabled={save.isPending}
                onClick={() =>
                  confirm(t("Delete this address? Past orders keep the address they were sent to.")) &&
                  save.mutate(others(i), { onSuccess: () => say(t("Address deleted")), onError: sayWhy })
                }
              >
                <Trash2 />
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {open !== null && (
        <AddressDialog
          now={one.addresses[open]}
          onSave={(address) =>
            call("PUT", `customers/${one.id}/addresses`, { addresses: [...one.addresses.slice(0, open), address, ...one.addresses.slice(open + 1)] })
          }
          onClose={() => setOpen(null)}
        />
      )}
    </Block>
  );
}

function AddressDialog({ now, onSave, onClose }: { now?: Address; onSave: (address: Address) => Promise<unknown>; onClose: () => void }) {
  const [typed, setTyped] = useState(now ?? NOWHERE);
  const save = useAct(
    () => onSave(typed),
    () => {
      say(now ? t("Address updated") : t("Address added"));
      onClose();
    },
  );
  const field = (name: keyof Address, label: string, most: number, more = {}) => (
    <Field
      label={label}
      name={name}
      value={typed[name]}
      maxLength={most}
      autoComplete="off"
      onChange={(event) => setTyped({ ...typed, [name]: event.target.value })}
      {...more}
    />
  );
  return (
    <Dialog title={now ? t("Edit address") : t("Add address")} onClose={onClose}>
      <Form className="flex flex-col gap-3" onSubmit={() => save.mutate()}>
        <div className="grid grid-cols-2 gap-3">
          {field("name", t("Label"), 40, { placeholder: t("Home, Office") })}
          {field("pincode", t("PIN / postal code"), 10, { inputMode: "numeric" })}
        </div>
        {field("line", t("House / flat / building *"), 200, { required: true })}
        {field("street", t("Street / locality"), 200)}
        {field("landmark", t("Landmark"), 200)}
        <div className="grid grid-cols-2 gap-3">
          {field("city", t("City"), 100)}
          {field("state", t("State"), 100)}
        </div>
        {field("note", t("Delivery instructions"), 300)}
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending || !typed.line.trim()} label={save.isPending ? t("Saving…") : t("Save address")} />
      </Form>
    </Dialog>
  );
}

function Merge({ one, onClose }: { one: Person; onClose: () => void }) {
  const [text, setText] = useState("");
  const [other, setOther] = useState<number | null>(null);
  const typed = text.trim();
  const { data } = useLive<{ customers: Row[] }>(`customers?${new URLSearchParams({ text: typed })}`, { on: typed.length >= 2, keep: true });
  const merge = useAct(
    () => post(`customers/${one.id}/join`, { other_id: other }),
    () => {
      say(t("Profiles merged"));
      onClose();
    },
  );
  const twin = (row: Row) => Number(Boolean(one.phone) && row.phone === one.phone);
  const found =
    typed.length < 2
      ? []
      : (data?.customers ?? [])
          .filter((row) => row.id !== one.id)
          .sort((a, b) => twin(b) - twin(a))
          .slice(0, 8);
  return (
    <Dialog
      title={t("Merge duplicate profile")}
      about={t(
        "Orders, loyalty points, wallet, gift cards and saved addresses move to this profile. The duplicate is retired (inactive) and this cannot be undone.",
      )}
      onClose={onClose}
    >
      <Form className="flex flex-col gap-3" onSubmit={() => merge.mutate()}>
        <input
          className="control"
          aria-label={t("Attach customer (name or phone)…")}
          placeholder={t("Attach customer (name or phone)…")}
          value={text}
          maxLength={60}
          autoComplete="off"
          onChange={(event) => (setText(event.target.value), setOther(null))}
        />
        <div role="group" aria-label={t("Customers")} className="flex flex-col gap-1 empty:hidden">
          {found.map((row) => (
            <button
              key={row.id}
              type="button"
              aria-pressed={other === row.id}
              onClick={() => setOther(row.id)}
              className="flex flex-col items-start rounded-md border border-border bg-card px-2.5 py-1.5 text-left text-xs transition-colors hover:border-primary/50 hover:bg-secondary aria-pressed:border-primary/60 aria-pressed:bg-secondary"
            >
              <span className="font-medium">{row.name}</span>
              <span className="text-muted-foreground">{dots([row.phone, t("{points} pts", { points: row.points })])}</span>
            </button>
          ))}
        </div>
        <Problem error={merge.error} />
        <Actions onClose={onClose} busy={merge.isPending || !found.some((row) => row.id === other)} label={t("Merge profiles")} />
      </Form>
    </Dialog>
  );
}

/** What this build knows beyond the profile, folded away. */
function More({ one }: { one: Person }) {
  const manages = useMe().permissions.includes("manage_offers");
  const [open, setOpen] = useState<"points" | "friend" | null>(null);
  const unpaid = one.bills.filter((bill) => bill.due > 0);
  const facts: [string, string | number | false | null][] = [
    [t("Visits"), one.visits],
    [t("Spent"), rupees(one.spent)],
    [t("Still owes"), one.owes > 0 && rupees(one.owes)],
    [t("Known since"), dayName(dateOf(one.since))],
    [t("Birthday"), one.birthday && dayName(one.birthday, dayAndMonth)],
    [t("Anniversary"), one.anniversary && dayName(one.anniversary, dayAndMonth)],
    [t("Marketing messages"), one.no_adverts && t("Not wanted")],
    [t("Website account"), one.has_account && t("Yes")],
    [t("Notes"), one.note],
    [t("Coupons used"), one.vouchers.map((voucher) => `${voucher.code} × ${voucher.times}`).join(", ")],
    [t("Unpaid bills"), unpaid.map((bill) => `${bill.number}: ${rupees(bill.due)}`).join(", ")],
  ];
  return (
    <Card className="px-5!">
      <details>
        <summary className="cursor-pointer text-[18px] font-medium">{t("More details")}</summary>
        <div className="mt-4 flex flex-col gap-4">
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5">
            {facts.map(
              ([name, value]) =>
                value !== false &&
                value !== null &&
                value !== "" && (
                  <div key={name} className="contents">
                    <dt className="text-muted-foreground">{name}</dt>
                    <dd className="whitespace-pre-line">{value}</dd>
                  </div>
                ),
            )}
          </dl>
          {one.twins.length > 0 && (
            <p className="text-muted-foreground">
              {t("The same phone number stands on another record: ")}
              {one.twins.map((twin, i) => (
                <span key={twin.id}>
                  {i > 0 && ", "}
                  <Link to={`/customers/${twin.id}`} className="text-primary underline">
                    {twin.name}
                  </Link>
                </span>
              ))}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {manages && (
              <Button size="small" onClick={() => setOpen("points")}>
                {t("Correct the points")}
              </Button>
            )}
            {one.friends_on && one.is_active && !one.brought_by && one.visits === 0 && (
              <Button size="small" onClick={() => setOpen("friend")}>
                {t("They have a friend’s code")}
              </Button>
            )}
          </div>
          {one.moves.length > 0 && <Moves moves={one.moves} />}
        </div>
      </details>
      {open === "points" && <PointsForm one={one} onClose={() => setOpen(null)} />}
      {open === "friend" && <FriendForm one={one} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function PointsForm({ one, onClose }: { one: Person; onClose: () => void }) {
  const save = useAct(
    (values: Record<string, string>) => post(`customers/${one.id}/points`, { change: Math.round(Number(values.change || 0)), reason: values.reason }),
    onClose,
  );
  return (
    <Dialog title={t("Correct the points")} about={t("{name} has {points}.", { name: one.name, points: pointsText(one.points) })} onClose={onClose}>
      <Form className="flex flex-col gap-4" onSubmit={(values) => save.mutate(values)}>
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
      <Form className="flex flex-col gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field
          label={t("Code of the friend")}
          name="friend_code"
          autoComplete="off"
          autoCapitalize="characters"
          maxLength={12}
          error={save.error}
          hint={t("Only for somebody who never paid here before, and only once.")}
        />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Use the code")} />
      </Form>
    </Dialog>
  );
}
