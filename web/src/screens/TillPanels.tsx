import { Banknote, ClipboardCheck, Download, History, Wallet } from "lucide-react";
import { useState } from "react";
import { api, type Figures, type Shift } from "../api";
import { useAct, useLive } from "../live";
import { Button, BY_HAND, Card, Form, Line, Lines, Mark, MoneyField, Panel, Problem, paise, post, rupees, Stat, Stats, TextArea, when } from "../ui";
import { t } from "../words";
import { PayWith } from "./Checkout";

type Till = {
  shift: Shift | null;
  handed_over: { from: string; amount: number } | null;
  open_orders: number;
  /** Cash that somebody still has to approve before it leaves the drawer. */
  asked_out: number;
  cashiers: { id: number; name: string }[];
  today: Figures;
};
type Count = Shift["counts"][number];

const STATES: Record<Shift["status"], string> = {
  open: t("Open"),
  counted: t("Waiting for approval"),
  recount: t("Rejected, recount needed"),
  closed: t("Approved"),
};
const Gap = ({ of }: { of: number }) => <Mark tone={of ? "bad" : "quiet"}>{rupees(of)}</Mark>;
const Settlement = ({ till }: { till: Shift }) => (
  <a href={`${api}tills/${till.id}/settlement.xlsx`} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
    <Download className="size-3" aria-hidden /> {t("Download settlement")}
  </a>
);

/** What went into the drawer and out of it, and what was taken by other means. */
function Drawer({ till, expected = till.expected_cash }: { till: Shift; expected?: number }) {
  const { cash } = till.by_method;
  const ways = BY_HAND.filter((way) => till.by_method[way].count || way === "cash");
  const row = (name: string, amount: number, strong = false) => (
    <div key={name} className={`contents ${strong ? "font-medium" : ""}`}>
      <dt className={strong ? "" : "text-muted-foreground"}>{name}</dt>
      <dd className={`text-right tabular-nums ${strong ? "font-semibold" : ""}`}>{rupees(amount)}</dd>
    </div>
  );
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
      {row(till.taken_over ? t("Opening float, from {name}", { name: till.taken_over.from }) : t("Opening float"), till.opening_cash)}
      {row(t("Cash taken"), cash.taken + cash.tips)}
      {till.cash_in > 0 && row(t("Cash put in"), till.cash_in)}
      {row(t("Cash refunds"), -cash.refunded)}
      {row(t("Approved cash payouts"), -till.cash_out)}
      {row(t("Expected in drawer"), expected, true)}
      <dt className="col-span-2 mt-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">{t("Settlement")}</dt>
      {ways.map((way) => row(t("Taken by {method}", { method: PayWith[way][0] }), till.by_method[way].taken))}
      {BY_HAND.filter((way) => till.by_method[way].refunded).map((way) =>
        row(t("Refunded by {method}", { method: PayWith[way][0] }), -till.by_method[way].refunded),
      )}
      {row(t("Discounts on {count} bills", { count: till.discounts.count }), till.discounts.amount)}
      {row(t("{count} bills cancelled", { count: till.cancelled.count }), till.cancelled.amount)}
    </dl>
  );
}

function OpenTill({ from }: { from: Till["handed_over"] }) {
  const open = useAct((values: Record<string, string>) => post("till/open", { opening_cash: paise(values.opening_cash) }));
  return (
    <Form key={from?.amount} className="flex flex-wrap items-start gap-2" onSubmit={(values) => open.mutate(values)}>
      {from && (
        <p className="w-full">
          {t("{from} hands you the drawer with {amount} in it, and the bills that are still open. Count the cash before you say yes.", {
            from: from.from,
            amount: rupees(from.amount),
          })}
        </p>
      )}
      <div className="w-36">
        <MoneyField label={t("Opening float")} name="opening_cash" placeholder="" defaultValue={from ? String(from.amount / 100) : ""} error={open.error} />
      </div>
      <Button type="submit" kind="main" className="mt-6.5" disabled={open.isPending}>
        {t("Open my shift")}
      </Button>
      {open.error && !open.error.fields.opening_cash && <Problem error={open.error} />}
    </Form>
  );
}

function CountTill({ again, cashiers }: { again: boolean; cashiers: Till["cashiers"] }) {
  const count = useAct(({ counted, note = "", fixed = "", next = "" }: Record<string, string>) =>
    post("till/count", { counted: paise(counted), note: [fixed.trim(), note.trim()].filter(Boolean).join(". "), next_cashier_id: Number(next) || null }),
  );
  const [missing, setMissing] = useState(false);
  return (
    <Form
      className="flex flex-col items-start gap-2 *:w-full"
      onSubmit={(values) => {
        setMissing(again && !values.fixed!.trim());
        if (!again || values.fixed!.trim()) count.mutate(values);
      }}
    >
      <div className="max-w-40">
        <MoneyField label={t("Cash counted in the drawer")} name="counted" placeholder="" error={count.error} />
      </div>
      {again && (
        <TextArea
          label={t("What did you correct?")}
          name="fixed"
          maxLength={140}
          rows={2}
          hint={missing && <span className="text-destructive">{t("Say what you corrected before counting again.")}</span>}
        />
      )}
      <TextArea label={t("Note (optional)")} name="note" maxLength={150} rows={2} error={count.error} />
      {cashiers.length > 0 && !again && (
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {t("Who takes the drawer over (optional)")}
          <select name="next" className="control font-normal" defaultValue="">
            <option value="">{t("Nobody")}</option>
            {cashiers.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <Problem error={count.error} />
      <Button type="submit" kind="main" className="w-fit!" disabled={count.isPending}>
        {again ? t("Submit the recount") : t("Count and close my shift")}
      </Button>
    </Form>
  );
}

const Compared = ({ count }: { count: Count }) => (
  <Stats>
    <Stat label={t("Expected in drawer")} value={rupees(count.expected)} />
    <Stat label={t("Counted")} value={rupees(count.counted)} />
    <Stat
      label={count.difference < 0 ? t("Short") : count.difference > 0 ? t("Over") : t("Difference")}
      value={rupees(count.difference)}
      tone={count.difference < 0 ? "danger" : count.difference > 0 ? "warning" : "success"}
    />
  </Stats>
);

/** The cashier's own drawer: opened with the cash in it, counted at the end. */
export function MyTill() {
  const asked = useLive<Till>("till");
  const shift = asked.data?.shift;
  const last = shift?.counts.at(-1);
  const waits = asked.data && asked.data.asked_out > 0 && (
    <p className="text-xs text-warning">
      {t("{amount} of cash payouts still wait for approval and are not deducted yet.", { amount: rupees(asked.data.asked_out) })}
    </p>
  );
  const opening = asked.data && <OpenTill from={asked.data.handed_over} />;
  return (
    <Panel title={t("My till shift")} icon={Banknote} asked={asked} action={shift && <Mark tone="quiet">{STATES[shift.status]}</Mark>}>
      {!shift && (
        <>
          <p className="text-muted-foreground">{t("Open a shift with the cash in the drawer before you start taking payments.")}</p>
          {opening}
        </>
      )}
      {shift?.status === "open" && (
        <>
          <p className="text-xs text-muted-foreground">{t("Opened {when}", { when: when(shift.opened_at) })}</p>
          <Drawer till={shift} />
          {waits}
          {asked.data!.open_orders > 0 && (
            <p className="rounded-lg bg-warning/10 px-3 py-2 text-xs">
              {t("Before closing: {count} bills are still open in this branch. Settle or hand them over first.", { count: asked.data!.open_orders })}
            </p>
          )}
          <CountTill key="count" again={false} cashiers={asked.data!.cashiers} />
        </>
      )}
      {shift && shift.status !== "open" && last && (
        <>
          <p className="text-xs text-muted-foreground">{t("{opened} to {closed}", { opened: when(shift.opened_at), closed: when(last.counted_at) })}</p>
          <Compared count={last} />
          <Settlement till={shift} />
          {shift.status === "counted" ? (
            <>
              <p className="text-muted-foreground">{t("A manager will check your count. You can open your next shift meanwhile.")}</p>
              {opening}
            </>
          ) : (
            <>
              <div className="rounded-lg bg-destructive/10 px-3 py-2">
                <p className="font-medium text-destructive">{t("Rejected by {name}", { name: last.reviewed_by })}</p>
                <p>{last.review_note}</p>
              </div>
              <Drawer till={shift} />
              <CountTill key="again" again cashiers={[]} />
            </>
          )}
        </>
      )}
    </Panel>
  );
}

function Review({ till }: { till: Shift }) {
  const last = till.counts.at(-1)!;
  const [why, setWhy] = useState("");
  const [found, setFound] = useState("");
  const [missing, setMissing] = useState("");
  const decide = useAct((approve: boolean) => post(`tills/counts/${last.id}/decide`, { approve, note: [why.trim(), found.trim()].filter(Boolean).join(". ") }));
  const answer = (approve: boolean) => {
    const needed = !why.trim() && (!approve || last.difference !== 0);
    setMissing(!needed ? "" : approve ? t("Give a reason to approve a count that does not match.") : t("Give a reason for the rejection."));
    if (!needed) decide.mutate(approve);
  };
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-muted/40 p-3">
      {till.counts.map((count, i) => (
        <div key={count.id} className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">
            {t("Count {attempt}", { attempt: i + 1 })}
            {count.is_approved === false && ` · ${t("Rejected by {name}", { name: count.reviewed_by })}`}
          </span>
          <Compared count={count} />
          {count.note && <span className="text-muted-foreground">{count.note}</span>}
          {count.review_note && <span className="text-muted-foreground">{count.review_note}</span>}
          {count.next_cashier && <span>{t("{next_cashier} takes the drawer and the open bills over.", { next_cashier: count.next_cashier })}</span>}
        </div>
      ))}
      <Drawer till={till} expected={last.expected} />
      <Settlement till={till} />
      <TextArea
        label={last.difference ? t("Reason (needed)") : t("Reason (needed to reject)")}
        name="why"
        maxLength={140}
        rows={2}
        value={why}
        onChange={(event) => setWhy(event.target.value)}
      />
      <TextArea
        label={t("Investigation notes (optional)")}
        name="found"
        maxLength={150}
        rows={2}
        value={found}
        onChange={(event) => setFound(event.target.value)}
      />
      {missing ? (
        <p role="alert" className="text-destructive">
          {missing}
        </p>
      ) : (
        <Problem error={decide.error} />
      )}
      <div className="flex gap-2">
        <Button kind="main" size="small" disabled={decide.isPending} onClick={() => answer(true)}>
          {t("Approve")}
        </Button>
        <Button kind="danger" size="small" disabled={decide.isPending} onClick={() => answer(false)}>
          {t("Reject")}
        </Button>
      </div>
    </div>
  );
}

/** Drawers that were counted and wait for a second pair of eyes. */
export function CountsToApprove() {
  const asked = useLive<{ running: Shift[] }>("tills");
  const [open, setOpen] = useState(0);
  const rows = asked.data?.running.filter((till) => till.status === "counted") ?? [];
  return (
    <Panel
      title={t("Till counts to approve")}
      icon={ClipboardCheck}
      asked={asked}
      empty={!rows.length && t("No till counts are waiting for approval.")}
      action={rows.length > 0 && <Mark tone="accent">{rows.length}</Mark>}
    >
      <Lines>
        {rows.map((till) => {
          const last = till.counts.at(-1)!;
          return (
            <li key={till.id} className="flex flex-col gap-2 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium">
                    {till.cashier}
                    {till.counts.length > 1 && (
                      <span className="ml-2 text-xs text-muted-foreground">{t("Recount {attempt}", { attempt: till.counts.length })}</span>
                    )}
                  </span>
                  <span className="text-xs text-muted-foreground">{t("Counted {when}", { when: when(last.counted_at) })}</span>
                </span>
                <span className="flex items-center gap-3">
                  <span className="text-right text-xs text-muted-foreground">
                    {t("{counted} counted of {expected}", { counted: rupees(last.counted), expected: rupees(last.expected) })}
                  </span>
                  <Gap of={last.difference} />
                  {till.can_decide ? (
                    <Button size="small" onClick={() => setOpen(open === last.id ? 0 : last.id)}>
                      {open === last.id ? t("Close") : t("Review")}
                    </Button>
                  ) : (
                    <span className="text-xs text-muted-foreground">{t("Your own shift: another manager decides")}</span>
                  )}
                </span>
              </div>
              {open === last.id && till.can_decide && <Review till={till} />}
            </li>
          );
        })}
      </Lines>
    </Panel>
  );
}

/** The drawers of a time, with what was short and what was over. */
export function TillHistory({ since, until }: { since: string; until: string }) {
  const asked = useLive<{ closed: Shift[] }>(`tills?since=${since}&until=${until}`, { keep: true });
  const rows = asked.data?.closed ?? [];
  const sum = (sign: 1 | -1) => rows.reduce((all, till) => all + (Math.sign(till.difference ?? 0) === sign ? till.difference! : 0), 0);
  return (
    <Panel title={t("Till shift history")} icon={History} asked={asked} empty={!rows.length && t("No till shifts in this period.")}>
      <Stats>
        <Stat label={t("Approved shifts")} value={rows.length} />
        <Stat label={t("Total short")} value={rupees(sum(-1))} tone={sum(-1) < 0 && "danger"} />
        <Stat label={t("Total over")} value={rupees(sum(1))} tone={sum(1) > 0 && "warning"} />
      </Stats>
      <Lines>
        {rows.slice(0, 15).map((till) => (
          <Line key={till.id} className="flex-wrap py-2">
            <span className="flex min-w-0 flex-col">
              <span className="font-medium">{till.cashier}</span>
              <span className="text-xs text-muted-foreground">
                {[when(till.opened_at), STATES[till.status], till.counts.at(-1)?.review_note].filter(Boolean).join(" · ")}
              </span>
            </span>
            <span className="flex items-center gap-3">
              <Settlement till={till} />
              <Gap of={till.difference ?? 0} />
            </span>
          </Line>
        ))}
      </Lines>
    </Panel>
  );
}

type Collected = {
  collected: number;
  by_me: number;
  settled: number;
  tax: number;
  refunds: { count: number; amount: number };
  net: number;
  part_paid: { count: number; due: number };
  methods: { method: keyof typeof PayWith; count: number; amount: number }[];
};
/** What came in today. The sum always shows, the rest on a tap. */
export function TodayAtTheTill() {
  const { data } = useLive<Collected>("till/today");
  const [open, setOpen] = useState(false);
  if (!data) return null;
  const items: [string, string][] = [
    [t("Collected by you"), rupees(data.by_me)],
    [t("Bills settled"), String(data.settled)],
    [t("Tax on settled bills"), rupees(data.tax)],
    [t("Refunds"), `${data.refunds.count} · ${rupees(data.refunds.amount)}`],
    [t("Net collected"), rupees(data.net)],
    [t("Part-paid bills"), t("{count} · {amount} due", { count: data.part_paid.count, amount: rupees(data.part_paid.due) })],
    ...data.methods.map((way): [string, string] => [PayWith[way.method][0], `${way.count} · ${rupees(way.amount)}`]),
  ];
  return (
    <Card>
      <button type="button" aria-expanded={open} className="flex items-center justify-between gap-3 text-left" onClick={() => setOpen(!open)}>
        <span className="flex items-center gap-2 font-medium">
          <Wallet className="size-4 text-muted-foreground" aria-hidden /> {t("Today at the till")}
        </span>
        <span className="tabular-nums">
          {t("Collected {amount}", { amount: rupees(data.collected) })}
          <span aria-hidden className="ml-2 text-muted-foreground">
            {open ? "▾" : "▸"}
          </span>
        </span>
      </button>
      {open && (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-3">
          {items.map(([name, value]) => (
            <div key={name} className="flex items-center justify-between gap-3 border-b border-border/60 py-1">
              <dt className="text-muted-foreground">{name}</dt>
              <dd className="tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </Card>
  );
}
