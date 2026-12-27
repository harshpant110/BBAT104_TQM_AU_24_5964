/* Selling, collecting, refunding, noting expenses, counting the till and cooking without a connection.
   Nothing here asks the server: it works from the pack in ../kept, also when the app is opened while there is no connection. */
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { api, type KitchenTicket, type Me } from "../api";
import { priceOf, put } from "../dishes";
import { isOver, type Kept, keep, type Pack, putAside, sendAgain, ticketsNow, useKept, usePack } from "../kept";
import { useAct, useTick } from "../live";
import { billSum } from "../sums";
import { Actions, Button, clock, Dialog, Field, Form, Mark, METHODS, MoneyField, PageHead, paise, rupees, Section, Segments, Sum, UpiCode, when } from "../ui";
import { many, said, setZone, t } from "../words";
import { box, CartLine, DishGrid, fresh, type Item, useDrafts } from "./Pos";

type Way = "cash" | "upi" | "card";
type Doing = "sell" | "kitchen" | "collect" | "refund" | "expense" | "count";

/** Whether the server answers. Any answer will do, also “sign in first”. */
function useReachable() {
  const [is, setIs] = useState(false);
  useEffect(() => {
    let over = false;
    let timer = 0;
    async function ask() {
      const answer = await fetch(`${api}pulse`, { headers: { "X-Background": "1" } }).catch(() => null);
      if (over) return;
      setIs(answer !== null && answer.status < 500);
      timer = window.setTimeout(ask, 2000);
    }
    void ask();
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, []);
  return is;
}

/** `me` is whoever is signed in. Nobody is known when the app was opened without a connection. */
export function OfflineScreen({ me }: { me?: Me }) {
  const pack = usePack();
  const kept = useKept();
  const isReachable = useReachable();
  const [doing, setDoing] = useState<Doing | null>(null);
  if (!pack) {
    return (
      <>
        <PageHead title={t("Without a connection")} />
        <p className="text-muted-foreground">{t("Nothing is ready on this device yet. It gets ready by itself while you are signed in and connected.")}</p>
        <Waiting kept={kept} me={me} isReachable={isReachable} />
      </>
    );
  }
  setZone(pack.zone, pack.day_starts_at);
  const mine = kept.filter((entry) => entry.person_id === pack.person_id);
  const props = { pack, mine, isSure: Boolean(me), onClose: () => setDoing(null) };
  if (doing === "sell") return <Sell {...props} />;
  if (doing === "kitchen") return <Kitchen {...props} />;
  const tables = toCollect(pack, mine).length;
  const tasks: [Doing, string, ReactNode][] = [
    ["sell", t("Sell"), pack.sell && t("From the menu, paid at once")],
    ["collect", t("Collect"), pack.collect && (tables ? t("{n} still to pay", { n: tables }) : t("Nothing to collect"))],
    ["kitchen", t("Kitchen"), pack.kitchen && many(ticketsNow(pack, mine).filter((ticket) => !ticket.lines.every(isOver)).length, "{n} ticket", "{n} tickets")],
    ["refund", t("Refund"), pack.refund && t("Bills of today and yesterday")],
    ["expense", t("Expense"), pack.expense && t("Paid from the till or the box")],
    [
      "count",
      t("Count the till"),
      pack.till && (isCounted(mine) ? t("Counted") : pack.till.is_open ? t("At the end of your shift") : t("Your till is not open")),
    ],
  ];
  return (
    <>
      <PageHead title={t("Without a connection")} />
      {isReachable ? (
        <div className="mb-6 flex flex-wrap items-center gap-3">
          <p className="text-success">{me ? t("The connection is back. Go on with the usual screens, they know more.") : t("The connection is back.")}</p>
          {!me && <GoOn />}
        </div>
      ) : (
        <p className="mb-6">{t("Go on here. Everything is kept on this device and sent once the connection is back.")}</p>
      )}
      <ul className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-3">
        {tasks.map(
          ([what, name, about]) =>
            about && (
              <li key={what}>
                <button
                  type="button"
                  disabled={what === "count" && (!pack.till!.is_open || isCounted(mine))}
                  onClick={() => setDoing(what)}
                  className="h-full w-full rounded-lg border border-border bg-card p-4 text-left hover:bg-secondary disabled:opacity-60"
                >
                  <span className="block text-base font-semibold">{name}</span>
                  <span className="block text-xs text-muted-foreground">{about}</span>
                </button>
              </li>
            ),
        )}
      </ul>
      <p className="mb-8 text-xs text-muted-foreground">
        {t("As {person} saw it on {when}. What others did since is not here.", { person: pack.person, when: when(pack.now) })}
      </p>
      <Waiting kept={kept} me={me} isReachable={isReachable} />
      {doing === "collect" && <Collect {...props} />}
      {doing === "refund" && <Refund {...props} />}
      {doing === "expense" && <Expense {...props} />}
      {doing === "count" && <Count {...props} />}
    </>
  );
}

function GoOn() {
  const queries = useQueryClient();
  return (
    <Button kind="main" onClick={() => queries.refetchQueries({ queryKey: ["session"] })}>
      {t("Go on with the usual screens")}
    </Button>
  );
}

// ---------------------------------------------------------------- what is kept

function Waiting({ kept, me, isReachable }: { kept: Kept[]; me?: Me; isReachable: boolean }) {
  const [aside, setAside] = useState<Kept | null>(null);
  if (!kept.length) return null;
  const unsure = kept.filter((entry) => entry.person_id === me?.id && !entry.sure && !entry.refused);
  const others = [...new Set(kept.filter((entry) => entry.person_id !== me?.id).map((entry) => entry.person))];
  return (
    <Section
      title={t("Kept on this device")}
      side={
        unsure.length > 0 && (
          <Button kind="main" onClick={() => sendAgain(unsure)}>
            {t("All of this is mine, send it")}
          </Button>
        )
      }
    >
      {me && unsure.length > 0 && (
        <p className="mb-3">{t("These were made while nobody was signed in here. Look at them before they are sent in your name.")}</p>
      )}
      {me && others.length > 0 && <p className="mb-3">{t("What {names} kept here is sent once they sign in on this device.", { names: others.join(", ") })}</p>}
      <ul className="divide-y divide-border">
        {kept.map((entry) => (
          <li key={entry.key} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <span className="min-w-0">
              <span className="block font-medium">{entry.what}</span>
              <span className="block text-xs text-muted-foreground">
                {entry.person_id === me?.id ? when(entry.made_at) : `${entry.person}, ${when(entry.made_at)}`}
              </span>
              {entry.refused && <span className="block text-xs text-destructive">{t("Refused: {reason}", { reason: said(entry.refused) })}</span>}
            </span>
            {entry.person_id !== me?.id ? (
              <Mark tone="quiet">{t("Waiting")}</Mark>
            ) : entry.refused || !entry.sure ? (
              <span className="flex flex-wrap gap-2">
                <Button onClick={() => sendAgain([entry])}>{entry.refused ? t("Try again") : t("Send")}</Button>
                <Button disabled={!isReachable} onClick={() => setAside(entry)}>
                  {t("Set aside")}
                </Button>
              </span>
            ) : (
              <Mark tone="quiet">{isReachable ? (entry.kind === "count" ? t("Waits for the others") : t("Sending…")) : t("Waiting")}</Mark>
            )}
          </li>
        ))}
      </ul>
      {aside && <SetAside entry={aside} onClose={() => setAside(null)} />}
    </Section>
  );
}

/** It leaves this device, but not unseen: the Managers are told, and it is in the audit log. */
function SetAside({ entry, onClose }: { entry: Kept; onClose: () => void }) {
  const send = useAct((reason: string) => putAside(entry, reason), onClose);
  return (
    <Dialog title={t("Set aside: {what}", { what: entry.what })} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={({ reason }) => send.mutate(reason!)}>
        <p>{t("It will not be sent. The Managers are told, with your reason. Do this only if it is already in the system or never happened.")}</p>
        <Field label={t("Why")} name="reason" required minLength={3} maxLength={300} autoComplete="off" error={send.error} />
        <Actions onClose={onClose} busy={send.isPending} label={t("Set aside")} kind="danger" />
      </Form>
    </Dialog>
  );
}

/** Above every screen while something kept here needs a person. */
export const needsALook = (kept: Kept[], me: number) => kept.filter((entry) => entry.person_id === me && (entry.refused || !entry.sure)).length;

// ---------------------------------------------------------------- money

type Props = { pack: Pack; mine: Kept[]; isSure: boolean; onClose: () => void };
const isCounted = (mine: Kept[]) => mine.some((entry) => entry.kind === "count");
const isTillOpen = (pack: Pack, mine: Kept[]) => Boolean(pack.till?.is_open) && !isCounted(mine);
/** Cash needs an open till, if the restaurant wants that. */
const takesCash = (pack: Pack, mine: Kept[]) => isTillOpen(pack, mine) || !pack.till?.is_needed;
const paidIds = (mine: Kept[], kind: Kept["kind"]) => new Set(mine.filter((entry) => entry.kind === kind).map((entry) => entry.id));
const toCollect = (pack: Pack, mine: Kept[]) => (pack.collect ?? []).filter((one) => !paidIds(mine, "payment").has(one.order_id));

type Paid = { method: Way; tendered: number | null; reference: string };
/** How the guest pays. A UPI code without a connection has no amount in it, so the guest types that. */
function PayForm({
  total,
  pack,
  mine,
  children,
  onPaid,
  onClose,
}: {
  total: number;
  pack: Pack;
  mine: Kept[];
  children?: ReactNode;
  onPaid: (paid: Paid, values: Record<string, string>) => void;
  onClose: () => void;
}) {
  const cash = takesCash(pack, mine);
  const [method, setMethod] = useState<Way>(cash ? "cash" : "upi");
  const [given, setGiven] = useState("");
  const tendered = method === "cash" ? paise(given) : null;
  const tooLittle = tendered !== null && tendered < total;
  const ways: Way[] = cash ? ["cash", "upi", "card"] : ["upi", "card"];
  return (
    <Form className="grid gap-4" onSubmit={(values) => tooLittle || onPaid({ method, tendered, reference: values.reference ?? "" }, values)}>
      {children}
      <Segments label={t("Paid by")} value={method} onChange={setMethod} options={ways.map((value) => ({ value, name: said(METHODS[value]) }))} />
      {!cash && <p className="text-xs text-muted-foreground">{t("Cash needs your till to be open.")}</p>}
      {method === "cash" && (
        <MoneyField
          label={t("Cash given (optional)")}
          name="given"
          value={given}
          onChange={(event) => setGiven(event.target.value)}
          hint={
            tendered === null ? undefined : tooLittle ? t("That is less than the amount to pay.") : t("Change: {amount}", { amount: rupees(tendered - total) })
          }
        />
      )}
      {method === "upi" && pack.upi && (
        <>
          <UpiCode upi={{ ...pack.upi, amount: total }} />
          <p className="text-center">{t("The guest types in the amount.")}</p>
        </>
      )}
      {method !== "cash" && <Field label={t("Reference (optional)")} name="reference" autoComplete="off" maxLength={60} />}
      <p className="text-xs text-muted-foreground">{t("Check that the money has arrived first.")}</p>
      <Actions onClose={onClose} label={t("{total} received by {METHODS}", { total: rupees(total), METHODS: said(METHODS[method]) })} />
    </Form>
  );
}
const paidBody = (paid: Paid, total: number) => ({ total, method: paid.method, tendered: paid.tendered, reference: paid.reference });

function Sell({ pack, mine, isSure, onClose }: Props) {
  const [drafts, save] = useDrafts();
  const { items } = drafts.offline ?? fresh();
  const setItems = (next: Item[]) => save("offline", { ...fresh(), items: next });
  const [paying, setPaying] = useState(false);
  const [done, setDone] = useState<{ total: number; change: number } | null>(null);
  const sell = pack.sell!;
  const dishes = new Map(sell.menu.categories.flatMap((category) => category.dishes).map((dish) => [dish.id, dish]));
  const known = items.filter((item) => dishes.has(item.dish_id));
  const sums = billSum(
    known.map((item) => ({ amount: priceOf(dishes.get(item.dish_id), item), rate: sell.rates[item.dish_id] ?? "0" })),
    sell.is_igst,
    sell.round_to_rupee,
    sell.with_gst,
  );
  return (
    <>
      <PageHead title={t("Sell without a connection")}>
        <Button onClick={onClose}>{t("Back")}</Button>
      </PageHead>
      <div className="grid gap-6 lg:h-[calc(100dvh-13rem)] lg:grid-cols-[minmax(0,1fr)_22.5rem]">
        <div className={`${box} flex h-[60dvh] min-h-0 min-w-0 flex-col overflow-hidden p-3 sm:p-5 lg:h-auto`}>
          <DishGrid menu={sell.menu} seats={false} onPick={(dish, chosen) => setItems(put(items, dish, chosen, 99))} />
        </div>
        <div className={`${box} flex min-h-0 flex-col gap-3 p-4 text-sm lg:px-5`}>
          <ul className="flex min-h-0 flex-1 flex-col divide-y divide-border overflow-y-auto">
            {items.map((item) => (
              <CartLine
                key={item.id}
                plain
                item={item}
                dish={dishes.get(item.dish_id)}
                onChange={(values) => setItems(items.flatMap((one) => (one.id !== item.id ? [one] : values ? [{ ...one, ...values }] : [])))}
              />
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">{t("The kitchen does not get this. Call out what has to be cooked.")}</p>
          <Button kind="main" size="tall" disabled={known.length < items.length || !sums.total} onClick={() => setPaying(true)}>
            {t("Take the payment")}
          </Button>
        </div>
      </div>
      {paying && (
        <Dialog title={t("Take the payment")} onClose={() => setPaying(false)}>
          <PayForm
            total={sums.total}
            pack={pack}
            mine={mine}
            onClose={() => setPaying(false)}
            onPaid={(paid, { note = "" }) => {
              keep(
                {
                  kind: "sale",
                  amount: sums.total,
                  about: "",
                  path: "offline/sales",
                  body: { ...paidBody(paid, sums.total), prices: sell.prices, items: items.map(({ id: _, ...item }) => item), note },
                  what: t("Sale, {amount} by {method}", { amount: rupees(sums.total), method: said(METHODS[paid.method]) }),
                },
                isSure,
              );
              setItems([]);
              setPaying(false);
              setDone({ total: sums.total, change: paid.tendered === null ? 0 : paid.tendered - sums.total });
            }}
          >
            <Sum
              parts={[
                [t("Dishes"), rupees(sums.items_total)],
                sums.gst > 0 && [sell.with_gst ? t("GST, inside the prices") : "GST", rupees(sums.gst)],
                sums.rounding !== 0 && [t("Rounding"), rupees(sums.rounding)],
              ]}
              total={[t("To pay"), rupees(sums.total)]}
            />
            <Field label={t("For whom (optional)")} name="note" maxLength={60} autoComplete="off" placeholder={t("Table 5")} />
          </PayForm>
        </Dialog>
      )}
      {done && (
        <Dialog title={t("Kept, {total}", { total: rupees(done.total) })} onClose={() => setDone(null)}>
          <div className="grid gap-4">
            {done.change > 0 && <p className="text-lg font-semibold">{t("Change: {amount}", { amount: rupees(done.change) })}</p>}
            <p>{t("The bill gets its number once the connection is back. Then you find it under Orders.")}</p>
            <Button kind="main" onClick={() => setDone(null)}>
              {t("Next order")}
            </Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

/** A list to choose from, then the form for the one that was chosen. */
function Pick<T>({
  title,
  rows,
  none,
  name,
  side,
  children,
  onClose,
}: {
  title: string;
  rows: T[];
  none: string;
  name: (row: T) => ReactNode;
  side: (row: T) => ReactNode;
  children: (row: T) => ReactNode;
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState<T | null>(null);
  return (
    <Dialog title={title} onClose={onClose}>
      {chosen ? (
        children(chosen)
      ) : (
        <div className="grid gap-4">
          {rows.length === 0 && <p className="text-muted-foreground">{none}</p>}
          <ul className="divide-y divide-border">
            {rows.map((row, i) => (
              <li key={i}>
                <button
                  type="button"
                  onClick={() => setChosen(row)}
                  className="flex min-h-9 w-full items-center justify-between gap-4 px-1 py-2 text-left hover:bg-secondary"
                >
                  <span className="font-medium">{name(row)}</span>
                  <span className="tabular-nums">{side(row)}</span>
                </button>
              </li>
            ))}
          </ul>
          <Button onClick={onClose}>{t("Close")}</Button>
        </div>
      )}
    </Dialog>
  );
}

function Collect({ pack, mine, isSure, onClose }: Props) {
  return (
    <Pick
      title={t("Collect")}
      rows={toCollect(pack, mine)}
      none={t("Nothing to collect")}
      name={(row) => t("{place}, order {id}", { place: said(row.place), id: row.order_id })}
      side={(row) => rupees(row.due)}
      onClose={onClose}
    >
      {(row) => (
        <PayForm
          total={row.due}
          pack={pack}
          mine={mine}
          onClose={onClose}
          onPaid={(paid) => {
            keep(
              {
                kind: "payment",
                amount: row.due,
                about: `${row.place}, order ${row.order_id}`,
                id: row.order_id,
                path: `offline/orders/${row.order_id}/collect`,
                body: { ...paidBody(paid, row.due), seen_at: pack.now },
                what: t("{place} paid {amount} by {method}", { place: said(row.place), amount: rupees(row.due), method: said(METHODS[paid.method]) }),
              },
              isSure,
            );
            onClose();
          }}
        >
          <Sum parts={[]} total={[said(row.place), rupees(row.due)]} />
          <p className="text-xs text-muted-foreground">
            {t("If they ordered more since {when}, the server refuses this and says so.", { when: clock(pack.now) })}
          </p>
        </PayForm>
      )}
    </Pick>
  );
}

function Refund({ pack, mine, isSure, onClose }: Props) {
  const { bills, limit } = pack.refund!;
  const back = (billId: number, way?: string) =>
    mine.filter((entry) => entry.kind === "refund" && entry.id === billId && (!way || entry.body.method === way)).reduce((sum, entry) => sum + entry.amount, 0);
  const most = (bill: (typeof bills)[number], way: string) =>
    Math.max(0, Math.min((bill.left[way as Way] ?? 0) - back(bill.bill_id, way), limit === null ? Infinity : limit - bill.refunded - back(bill.bill_id)));
  const waysOf = (bill: (typeof bills)[number]) => Object.keys(bill.left).filter((way) => most(bill, way) > 0 && (way !== "cash" || takesCash(pack, mine)));
  return (
    <Pick
      title={t("Refund")}
      rows={bills.filter((bill) => waysOf(bill).length)}
      none={limit === 0 ? t("Your refunds need an approval, and that needs a connection.") : t("There is no bill that you can refund without a connection.")}
      name={(bill) => `${bill.bill}, ${said(bill.place)}`}
      side={(bill) => rupees(Object.values(bill.left).reduce((sum, amount) => sum + amount, 0) - back(bill.bill_id))}
      onClose={onClose}
    >
      {(bill) => (
        <RefundForm
          ways={waysOf(bill)}
          most={(way) => most(bill, way)}
          title={bill.bill}
          onClose={onClose}
          onDone={(method, amount, reason) => {
            keep(
              {
                kind: "refund",
                amount,
                about: `bill ${bill.bill}`,
                id: bill.bill_id,
                path: `bills/${bill.bill_id}/refunds`,
                body: { method, amount, lowers_bill: true, reason },
                what: t("{amount} back on bill {bill}, by {method}", { amount: rupees(amount), bill: bill.bill, method: said(METHODS[method as Way]) }),
              },
              isSure,
            );
            onClose();
          }}
        />
      )}
    </Pick>
  );
}

function RefundForm({
  ways,
  most,
  title,
  onDone,
  onClose,
}: {
  ways: string[];
  most: (way: string) => number;
  title: string;
  onDone: (method: string, amount: number, reason: string) => void;
  onClose: () => void;
}) {
  const [method, setMethod] = useState(ways[0]!);
  const [typed, setTyped] = useState("");
  const amount = paise(typed);
  const isWrong = amount !== null && (amount < 1 || amount > most(method));
  return (
    <Form className="grid gap-4" onSubmit={({ reason }) => amount !== null && !isWrong && onDone(method, amount, reason!)}>
      <p className="font-medium">{title}</p>
      <Segments label={t("Given back by")} value={method} onChange={setMethod} options={ways.map((value) => ({ value, name: said(METHODS[value as Way]) }))} />
      <MoneyField
        label={t("Amount")}
        name="amount"
        required
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        hint={
          isWrong ? (
            <span className="text-destructive">{t("At most {amount} without a connection.", { amount: rupees(most(method)) })}</span>
          ) : (
            t("At most {amount} without a connection.", { amount: rupees(most(method)) })
          )
        }
      />
      <Field label={t("Why")} name="reason" required minLength={3} maxLength={300} autoComplete="off" />
      <p className="text-xs text-muted-foreground">{t("The bill gets smaller and a credit note is made.")}</p>
      <Actions onClose={onClose} label={t("Give it back")} />
    </Form>
  );
}

function Expense({ pack, mine, isSure, onClose }: Props) {
  const hasTill = isTillOpen(pack, mine);
  const [from, setFrom] = useState<"till" | "box">(hasTill ? "till" : "box");
  const [problem, setProblem] = useState(false);
  return (
    <Dialog title={t("Expense")} onClose={onClose}>
      <Form
        className="grid gap-4"
        onSubmit={({ category = "", amount: typed, note }) => {
          const amount = paise(typed);
          if (!amount) return setProblem(true);
          keep(
            {
              kind: "expense",
              amount,
              about: category,
              path: "offline/expenses",
              body: { category, amount, paid_from: from, note },
              what: t("Expense of {amount}, {name}", { amount: rupees(amount), name: category }),
            },
            isSure,
          );
          onClose();
        }}
      >
        <Field label={t("What for")} name="category" list="known-expenses" required maxLength={60} autoComplete="off" />
        <datalist id="known-expenses">
          {pack.expense!.categories.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <MoneyField
          label={t("Amount")}
          name="amount"
          required
          hint={problem && <span className="text-destructive">{t("Type an amount, for example 120.50")}</span>}
        />
        {hasTill && (
          <Segments
            label={t("Paid from")}
            value={from}
            onChange={setFrom}
            options={[
              { value: "till", name: t("My till") },
              { value: "box", name: t("Petty cash box") },
            ]}
          />
        )}
        <Field label={t("Note")} name="note" required minLength={3} maxLength={300} autoComplete="off" />
        <Actions onClose={onClose} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

function Count({ isSure, onClose }: Props) {
  const [problem, setProblem] = useState(false);
  return (
    <Dialog title={t("Count the till")} onClose={onClose}>
      <Form
        className="grid gap-4"
        onSubmit={({ counted: typed, note = "" }) => {
          const counted = paise(typed);
          if (counted === null) return setProblem(true);
          keep(
            {
              kind: "count",
              amount: counted,
              about: "",
              path: "till/count",
              body: { counted, note },
              what: t("Till counted, {amount}", { amount: rupees(counted) }),
            },
            isSure,
          );
          onClose();
        }}
      >
        <p>{t("It is sent after everything else that is kept here. After the count, this device takes no more cash.")}</p>
        <MoneyField
          label={t("Cash you counted")}
          name="counted"
          required
          hint={problem && <span className="text-destructive">{t("Type an amount, for example 120.50")}</span>}
        />
        <Field label={t("Note (optional)")} name="note" maxLength={300} autoComplete="off" />
        <Actions onClose={onClose} label={t("Keep the count")} />
      </Form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- the kitchen

const NEXT = { new: ["accepted", "cooking"], accepted: ["cooking"], cooking: ["ready"], ready: ["cooking"] } as const;
const NAMES = { new: t("New"), accepted: t("Accepted"), cooking: t("Cooking"), ready: t("Ready") };
type Step = keyof typeof NEXT;

function Kitchen({ pack, mine, isSure, onClose }: Props) {
  useTick(20_000);
  const tickets = ticketsNow(pack, mine).filter((ticket) => !ticket.lines.every(isOver));
  const LABELS = { accepted: t("Accept"), cooking: t("Start cooking"), ready: t("All ready") };
  /** A ticket stands where its slowest dish stands. */
  const stepOf = (ticket: KitchenTicket) => (Object.keys(NEXT) as Step[]).find((step) => ticket.lines.some((line) => line.status === step))!;
  const move = (ticket: KitchenTicket, to: "accepted" | "cooking" | "ready") => {
    const place = `KOT ${ticket.number}, ${ticket.place}`;
    const was = Object.fromEntries(ticket.lines.filter((line) => !isOver(line)).map((line) => [line.id, line.status]));
    keep(
      {
        kind: "ticket",
        amount: 0,
        about: place,
        id: ticket.id,
        path: `kitchen/tickets/${ticket.id}/move`,
        body: { to, was },
        what: `${said(place)}: ${NAMES[to]}`,
      },
      isSure,
    );
  };
  return (
    <>
      <PageHead title={t("Kitchen without a connection")}>
        <Button onClick={onClose}>{t("Back")}</Button>
      </PageHead>
      <p className="mb-4 text-muted-foreground">{t("New orders do not arrive here now. Ask the waiters.")}</p>
      <ul className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tickets.map((ticket) => {
          const step = stepOf(ticket);
          return (
            <li key={ticket.id}>
              <article aria-label={`KOT ${ticket.number}`} className="ticket !px-4">
                <header className="mb-2 flex justify-between gap-2">
                  <span>
                    <span className="block text-xl font-semibold">{said(ticket.place)}</span>
                    {t("KOT {number}{station}", { number: ticket.number, station: ticket.station && `, ${ticket.station}` })}
                  </span>
                  <span className="text-right">
                    <span className="block text-lg font-semibold tabular-nums">
                      {t("{minutes} min", { minutes: Math.max(0, Math.floor((Date.now() + pack.ahead - Date.parse(ticket.sent_at)) / 60_000)) })}
                    </span>
                    {NAMES[step]}
                  </span>
                </header>
                {ticket.is_priority && <p className="mb-2 font-semibold">{t("Priority")}</p>}
                {ticket.note && <p className="mb-2 rounded border border-current px-2 py-1 font-semibold">{ticket.note}</p>}
                {ticket.allergy && (
                  <p className="mb-2 rounded bg-destructive px-2 py-1 font-semibold text-white">
                    {t("Allergy at this table: {allergy}", { allergy: ticket.allergy })}
                  </p>
                )}
                <ul className="mb-3 divide-y divide-background/20">
                  {ticket.lines.map((line) => (
                    <li key={line.id} className={`py-2 text-base leading-snug ${isOver(line) ? "line-through opacity-60" : ""}`}>
                      <span className="font-semibold">
                        {line.quantity} × {line.name}
                      </span>
                      {line.options.length > 0 && <span className="block text-xs">{line.options.join(", ")}</span>}
                      {line.allergy && line.allergy !== ticket.allergy && (
                        <span className="block font-semibold">{t("Allergy: {allergy}", { allergy: line.allergy })}</span>
                      )}
                      {line.note && <span className="block text-xs font-semibold">{line.note}</span>}
                    </li>
                  ))}
                </ul>
                <div className="flex gap-2">
                  {NEXT[step].map((to) => (
                    <button
                      key={to}
                      type="button"
                      onClick={() => move(ticket, to)}
                      className="min-h-9 flex-1 rounded-md border border-current px-2 font-semibold"
                    >
                      {step === "ready" ? t("Back to cooking") : LABELS[to]}
                    </button>
                  ))}
                </div>
              </article>
            </li>
          );
        })}
      </ul>
      {tickets.length === 0 && <p className="text-muted-foreground">{t("There was no ticket when the connection broke.")}</p>}
    </>
  );
}
