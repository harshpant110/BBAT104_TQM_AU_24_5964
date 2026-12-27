import { CircleCheck, CircleDashed, Copy, ExternalLink, FlaskConical, TriangleAlert, Zap } from "lucide-react";
import { type ReactNode, useState } from "react";
import { call, type OnlineRefund } from "../api";
import { BrandMark, hasMark } from "../brand";
import { useAct, useLive } from "../live";
import { may } from "../nav";
import { useMe } from "../session";
import { say, sayWhy } from "../toast";
import {
  Actions,
  Button,
  Card,
  Check,
  Dialog,
  exactly,
  Field,
  Foot,
  Form,
  Mark,
  PageHead,
  PasswordField,
  Problem,
  post,
  rupees,
  Skeleton,
  Switch,
} from "../ui";
import { many, said, t } from "../words";

type Payment = {
  id: number;
  order_id: number;
  place: string;
  provider: string;
  is_live: boolean;
  method: string;
  amount: number;
  status: "open" | "paid" | "closed" | "odd" | "returned";
  status_name: string;
  made_at: string;
  paid_amount: number | null;
  paid_ref: string;
  problem: string;
  solved_by: string;
  solved_note: string;
  refunds: OnlineRefund[];
};
type Refused = { id: number; amount: number; provider: string; provider_ref: string; problem: string; at: string; is_counted: boolean };

const PILL = "inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-sm font-medium";

/** Every payment guests started on their phone. Money that does not fit comes first. */
export const OnlinePaymentsScreen = () => (
  <>
    <PageHead title={t("Online payments")} />
    <div className="flex flex-col gap-5">
      <RecentPayments />
    </div>
  </>
);

function RecentPayments() {
  const me = useMe();
  const { data, error } = useLive<{ refused: Refused[]; odd: Payment[]; payments: Payment[] }>("online-payments");
  const [solving, setSolving] = useState<Payment | null>(null);
  const ask = useAct((id: number) => post(`online-payments/${id}/ask`));
  if (error) return <Problem error={error} />;
  if (!data) return <Skeleton className="h-24" />;
  const row = (payment: Payment) => {
    const odd = payment.status === "odd" && !payment.solved_by;
    return (
      <li key={payment.id} className="flex flex-col gap-1 py-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <span className="font-medium tabular-nums">{rupees(payment.amount)}</span>
          <span
            className={`${PILL} ${odd ? "bg-destructive/10 text-destructive" : payment.status === "paid" ? "bg-success/10 text-success" : "bg-secondary text-muted-foreground"}`}
          >
            {odd && <TriangleAlert className="size-3.5" aria-hidden />}
            {payment.status === "paid" && <CircleCheck className="size-3.5" aria-hidden />}
            {said(payment.status_name)}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          {[
            payment.provider,
            payment.is_live ? t("Live payment") : t("Test payment, no real money"),
            exactly(payment.made_at),
            said(payment.place),
            payment.paid_ref,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {payment.problem && <p className={odd ? "" : "text-muted-foreground"}>{said(payment.problem)}</p>}
        {payment.solved_by && (
          <p className="text-muted-foreground">
            {t("Settled by {solved_by}: {solved_note}", { solved_by: payment.solved_by, solved_note: payment.solved_note })}
          </p>
        )}
        {payment.refunds.map((refund) => (
          <p key={refund.id} className="text-muted-foreground">
            {t("Back to the guest: {amount}, {status_name}", { amount: rupees(refund.amount), status_name: said(refund.status_name).toLowerCase() })}
          </p>
        ))}
        {odd && may(me, "give_refunds edit_money_rules") && (
          <Button size="small" className="mt-1 self-start" onClick={() => setSolving(payment)}>
            {t("Settle…")}
          </Button>
        )}
        {payment.status === "open" && may(me, "take_payments") && (
          <Button size="small" className="mt-1 self-start" disabled={ask.isPending} onClick={() => ask.mutate(payment.id, { onError: sayWhy })}>
            {t("Did it arrive?")}
          </Button>
        )}
      </li>
    );
  };
  const review = (title: string, about: string, rows: ReactNode) => (
    <Card role="region" aria-label={title} className="gap-2! px-5!">
      <h2 className="flex items-center gap-2 text-[18px] font-medium">
        <TriangleAlert className="size-5 text-destructive" aria-hidden /> {title}
      </h2>
      <p className="text-muted-foreground">{about}</p>
      <ul className="divide-y divide-border">{rows}</ul>
    </Card>
  );
  return (
    <>
      {data.refused.length > 0 &&
        review(
          many(data.refused.length, "{n} refund needs review", "{n} refunds need review"),
          t("Check each one in the provider dashboard before trying again. Refunding twice returns the customer's money twice."),
          data.refused.map((refund) => <RefusedRow key={refund.id} refund={refund} />),
        )}
      {data.odd.length > 0 &&
        review(
          many(data.odd.length, "{n} payment needs review", "{n} payments need review"),
          t(
            "Money reached the gateway but the bill could not be closed, or the amount did not match. Nothing was applied automatically. Check it in the provider dashboard, then settle or refund it.",
          ),
          data.odd.map(row),
        )}
      <Card className="gap-1! px-5!">
        <h2 className="text-[18px] font-medium">{t("Recent online payments")}</h2>
        {data.payments.length ? (
          <ul className="divide-y divide-border">{data.payments.map(row)}</ul>
        ) : (
          <p className="text-muted-foreground">
            {t("No online payments yet. When a guest or a cashier starts one, it appears here with its status and whether it was a test.")}
          </p>
        )}
      </Card>
      {solving && <Settle payment={solving} onClose={() => setSolving(null)} />}
    </>
  );
}

function RefusedRow({ refund }: { refund: Refused }) {
  const me = useMe();
  const solve = useAct((values: Record<string, string>) => post(`online-refunds/${refund.id}/solve`, values));
  return (
    <li className="flex flex-col gap-1 py-3">
      <span className="font-medium tabular-nums">{[rupees(refund.amount), refund.provider, refund.provider_ref].filter(Boolean).join(" · ")}</span>
      {refund.problem && <span className="text-muted-foreground">{said(refund.problem)}</span>}
      {may(me, "give_refunds edit_money_rules") && (
        <Form className="mt-1 flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(values) => solve.mutate(values)}>
          <div className="flex-1">
            <Field
              label={refund.is_counted ? t("How was the customer paid back?") : t("What did you check in the provider dashboard?")}
              name="note"
              maxLength={300}
              autoComplete="off"
              error={solve.error}
            />
          </div>
          <Button type="submit" disabled={solve.isPending}>
            {refund.is_counted ? t("Mark as settled outside the gateway") : t("No refund exists there: close it")}
          </Button>
        </Form>
      )}
    </li>
  );
}

function Settle({ payment, onClose }: { payment: Payment; onClose: () => void }) {
  const solve = useAct(
    (values: Record<string, string>) => post(`online-payments/${payment.id}/solve`, { give_back: values.what === "back", note: values.note }),
    onClose,
  );
  return (
    <Dialog
      title={t("{paid_amount} that does not fit", { paid_amount: rupees(payment.paid_amount ?? payment.amount) })}
      about={said(payment.problem)}
      onClose={onClose}
    >
      <Form className="flex flex-col gap-4" onSubmit={(values) => solve.mutate(values)}>
        <div className="flex flex-col gap-2">
          <Check
            type="radio"
            name="what"
            value="back"
            defaultChecked
            label={t("Give it back to the guest")}
            hint={t("It goes back the way it came. Banks take a few days.")}
          />
          <Check type="radio" name="what" value="keep" label={t("It is settled another way")} hint={t("Nothing moves. This only closes the question.")} />
        </div>
        <Field label={t("Note")} name="note" autoComplete="off" maxLength={300} error={solve.error} />
        <Problem error={solve.error} />
        <Actions onClose={onClose} busy={solve.isPending} label={t("Settle")} />
      </Form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- which gateway

type Mode = "test" | "live";
type Side = { saved: boolean; checked_at: string | null };
type Provider = { code: string; name: string; fields: { code: string; name: string; hint: string }[]; how: string; limits: string[]; docs: string } & Record<
  Mode,
  Side
>;
type Other = { name: string; url: string; own?: boolean };
type State = { provider: string; is_live: boolean; is_ready: boolean; practice_server: boolean; address: string; providers: Provider[]; others: Other[] };

/** What else there is in India. No payments go through them. */
const OTHERS: Other[] = [
  { name: "BillDesk", url: "https://www.billdesk.com" },
  { name: "CCAvenue", url: "https://www.ccavenue.com" },
  { name: "PayU", url: "https://docs.payu.in" },
];
const LIVE = "ENABLE LIVE PAYMENTS";

/** The Owner connects their own account with a payment company. Until then guests pay here, not on their phone. */
export function PaymentProviderScreen() {
  const { data } = useLive<State>("payment-provider");
  const [open, setOpen] = useState("");
  const [adding, setAdding] = useState(false);
  const card = (name: string) => ({ open: open === name, onToggle: () => setOpen(open === name ? "" : name) });
  // The usual two for India. Stripe takes new accounts here by invitation only, so it is shown to whoever has one.
  const shown = data?.providers.filter((one) => one.code !== "stripe" || one.test.saved || one.live.saved).sort((a, b) => a.name.localeCompare(b.name)) ?? [];
  const known = data?.providers.filter((one) => !shown.includes(one)).map((one) => one.name) ?? [];
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h1 className="text-[24px] font-semibold">{t("Payment gateways")}</h1>
        <p className="text-sm text-muted-foreground">{t("Take card, UPI and wallet payments online. Customers pay on the provider's own secure page.")}</p>
      </header>
      <Card className="px-5!">
        <h2 className="text-[18px] font-medium">{t("1. Where is your business based?")}</h2>
        <select className="control h-11! bg-background! px-3! text-base!" aria-label={t("Business country")}>
          <option>{t("India")}</option>
        </select>
        <p className="text-xs text-muted-foreground">
          {t(
            "RestroFlow is made for restaurants in India. Merchant approval, payment methods and settlement depend on the provider's current rules and your merchant account.",
          )}
        </p>
      </Card>
      <section className="flex flex-col gap-3">
        <h2 className="text-[18px] font-medium">{t("2. Choose a gateway")}</h2>
        {!data ? (
          <Skeleton className="h-32" />
        ) : (
          <>
            <p className="text-xs text-muted-foreground">{t("Listed in no particular order; integrated gateways come first.")}</p>
            {shown.map((one) => (
              <Gateway key={one.code} one={one} state={data} {...card(one.code)} />
            ))}
            {[...OTHERS, ...data.others.map((one) => ({ ...one, own: true }))].map((one, i) => (
              <OtherGateway key={i} one={one} state={data} {...card(`other-${i}`)} />
            ))}
            <p className="rounded-lg bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">
              {t(
                "BillDesk, CCAvenue and PayU are listed so you can see what exists, but RestroFlow has no integration for them yet and they never take credentials.",
              )}{" "}
              {known.length > 0 && t("{names} can be used too, but takes new accounts in India by invitation only.", { names: known.join(", ") })}{" "}
              {known.length > 0 && !open && (
                <button type="button" className="underline" onClick={() => setOpen("stripe")}>
                  {t("I have an account")}
                </button>
              )}
            </p>
            {open === "stripe" && known.length > 0 && <Gateway one={data.providers.find((one) => one.code === "stripe")!} state={data} {...card("stripe")} />}
            <div>
              <Button onClick={() => setAdding(true)}>{t("Custom provider…")}</Button>
            </div>
          </>
        )}
      </section>
      <RecentPayments />
      {adding && data && <AddOther others={data.others} onClose={() => setAdding(false)} />}
    </div>
  );
}

type CardProps = { state: State; open: boolean; onToggle: () => void };

function Gateway({ one, state, open, onToggle }: { one: Provider } & CardProps) {
  const [mode, setMode] = useState<Mode>("test");
  const [going, setGoing] = useState(false);
  const choose = useAct(
    (body: { provider: string; is_live?: boolean; confirm?: string }) => call("PUT", "payment-provider", body),
    () => setGoing(false),
  );
  const forget = useAct(() => call("DELETE", `payment-provider/${one.code}/all`));
  const practice = !one.fields.length;
  const saved = practice || one.test.saved || one.live.saved;
  const isOn = state.provider === one.code;
  const live = isOn && state.is_live;
  const use = (is_live: boolean) => choose.mutate({ provider: one.code, is_live }, { onError: sayWhy });
  const status = !saved ? (
    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
      <CircleDashed className="size-4" aria-hidden />
      {t("Not set up")}
    </span>
  ) : !isOn ? (
    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
      <CircleDashed className="size-4" aria-hidden />
      {t("Saved, not switched on")}
    </span>
  ) : live ? (
    <span className={`${PILL} bg-success/10 text-success`}>
      <Zap className="size-4" aria-hidden />
      {t("Live: customers are charged real money")}
    </span>
  ) : (
    <span className={`${PILL} bg-warning/10 text-warning`}>
      <FlaskConical className="size-4" aria-hidden />
      {t("On in Test mode: no real money moves")}
    </span>
  );
  return (
    <Card className="gap-4! px-5!">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-[18px] font-medium">
            {hasMark(one.code) && <BrandMark of={one.code} />}
            {said(one.name)}
          </h3>
          {status}
        </div>
        <div className="flex flex-wrap items-center gap-3 sm:shrink-0">
          {saved && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              {t("Accept online payments")}
              <Switch
                label={t("Accept online payments")}
                on={isOn}
                disabled={choose.isPending || (!practice && !one.test.saved && !isOn)}
                onChange={(on) => (on ? use(false) : choose.mutate({ provider: "" }, { onError: sayWhy }))}
              />
            </div>
          )}
          {!practice && (
            <Button size="small" kind={open ? "plain" : "main"} aria-expanded={open} onClick={onToggle}>
              {open ? t("Close") : saved ? t("Manage") : t("Set up")}
            </Button>
          )}
        </div>
      </div>
      {practice ? (
        <p className="text-muted-foreground">{t("For trying things out on this demo server. No money moves.")}</p>
      ) : !open ? (
        <p className="text-muted-foreground">{said(one.how)}</p>
      ) : (
        <>
          <div className="flex flex-col gap-1 text-muted-foreground">
            <p>{t("How it works: {how}. The customer pays on the provider's own page; card details never touch RestroFlow.", { how: said(one.how) })}</p>
            {one.limits.map((limit) => (
              <p key={limit}>• {said(limit)}</p>
            ))}
          </div>
          <div role="tablist" aria-label={t("Credential mode")} className="flex h-8 w-full rounded-lg bg-muted p-[3px]">
            {(["test", "live"] as const).map((side) => (
              <button
                key={side}
                type="button"
                role="tab"
                aria-selected={mode === side}
                className="flex flex-1 items-center justify-center gap-2 rounded-md border border-transparent font-medium text-muted-foreground aria-selected:border-input aria-selected:bg-input/30 aria-selected:text-foreground"
                onClick={() => setMode(side)}
              >
                {side === "test" ? t("Test credentials") : t("Live credentials")}
                {isOn && live === (side === "live") && <Mark>{t("in use")}</Mark>}
              </button>
            ))}
          </div>
          <Credentials key={mode} one={one} mode={mode} address={state.address + one.code} />
          {isOn && (
            <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
              <p className="font-medium">{t("Mode for customer payments")}</p>
              {live ? (
                <>
                  <p className="text-muted-foreground">
                    <strong>{t("Live mode")}</strong>. {t("Real money is charged and a paid link settles the bill.")}
                  </p>
                  <div>
                    <Button size="small" disabled={choose.isPending || !one.test.saved} onClick={() => use(false)}>
                      {t("Back to Test mode")}
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-muted-foreground">
                    <strong>{t("Test mode.")}</strong> {t("Uses your Test credentials. A test payment verifies the setup without moving real money.")}{" "}
                    <em>
                      {state.practice_server
                        ? t("This server is set up as a demo, so a test payment also completes the order.")
                        : t("Guests cannot pay online until you switch to Live.")}
                    </em>
                  </p>
                  <div>
                    <Button size="small" disabled={!one.live.saved} onClick={() => setGoing(true)}>
                      {t("Switch to Live…")}
                    </Button>
                    {!one.live.saved && <span className="ms-2 text-xs text-muted-foreground">{t("Save all Live credentials first.")}</span>}
                  </div>
                </>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Docs name={one.name} url={one.docs} />
            {saved && (
              <Button
                size="small"
                kind="ghost"
                className="text-destructive"
                disabled={forget.isPending}
                onClick={() =>
                  confirm(t("Remove {name} and delete all its saved credentials?", { name: one.name })) && forget.mutate(undefined, { onError: sayWhy })
                }
              >
                {t("Remove gateway")}
              </Button>
            )}
          </div>
        </>
      )}
      {going && (
        <GoLive
          name={one.name}
          busy={choose.isPending}
          error={choose.error}
          onSend={(confirm) => choose.mutate({ provider: one.code, is_live: true, confirm })}
          onClose={() => setGoing(false)}
        />
      )}
    </Card>
  );
}

const Docs = ({ name, url }: { name: string; url: string }) => (
  <a className="inline-flex items-center gap-1 font-medium underline underline-offset-2" href={url} target="_blank" rel="noopener noreferrer">
    {t("{name} setup documentation", { name })} <ExternalLink className="size-3.5" aria-hidden />
  </a>
);

function Credentials({ one, mode, address }: { one: Provider; mode: Mode; address: string }) {
  const [turn, setTurn] = useState(0);
  const side = one[mode];
  const isLive = mode === "live";
  const save = useAct(
    (keys: Record<string, string>) => call("PUT", "payment-provider/keys", { provider: one.code, is_live: isLive, keys }),
    () => {
      setTurn(turn + 1);
      say(isLive ? t("Live credentials saved") : t("Test credentials saved"));
    },
  );
  const check = useAct(
    () => post(`payment-provider/${one.code}/${mode}/check`),
    () => say(t("{name} accepted these credentials", { name: one.name })),
  );
  const forget = useAct(
    () => call("DELETE", `payment-provider/${one.code}/${mode}`),
    () => say(t("Credentials deleted")),
  );
  return (
    <Form
      key={turn}
      className="flex flex-col gap-4"
      onSubmit={(values) => {
        const typed = Object.fromEntries(Object.entries(values).filter(([, value]) => value.trim()));
        if (Object.keys(typed).length) save.mutate(typed);
        else say(t("Nothing new to save"));
      }}
    >
      {isLive && (
        <p className="flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 text-warning" role="note">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t("These are your Live keys. Payments taken with them are real.")}
        </p>
      )}
      {one.fields.map((field) => (
        <div key={field.code} className="flex flex-col gap-1.5">
          <PasswordField
            label={said(field.name)}
            name={field.code}
            autoComplete="off"
            maxLength={300}
            placeholder={side.saved ? t("Saved. Leave blank to keep") : ""}
            error={save.error}
            hint={field.hint && said(field.hint)}
          />
          {side.saved && (
            <p className="inline-flex items-center gap-1 text-xs text-success">
              <CircleCheck className="size-3.5" aria-hidden /> {t("Saved")}
            </p>
          )}
        </div>
      ))}
      {side.saved && (
        <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-secondary/40 p-3 text-xs">
          <p className="font-medium">{t("Webhook URL")}</p>
          <p className="text-muted-foreground">
            {t(
              "Add this URL to the webhooks of your {name} account. It must be reachable from the internet (a Cloudflare Tunnel works). Without it, payments are found by asking, which takes a little longer.",
              { name: one.name },
            )}
          </p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 rounded bg-background px-2 py-1 break-all">{address}</code>
            <Button size="small" onClick={() => void navigator.clipboard?.writeText(address).then(() => say(t("Copied")))}>
              <Copy aria-hidden />
              {t("Copy")}
            </Button>
          </div>
        </div>
      )}
      <Problem error={save.error} />
      <div className="flex flex-wrap items-center gap-2">
        <Button kind="main" type="submit" disabled={save.isPending}>
          {save.isPending ? t("Checking…") : t("Save credentials")}
        </Button>
        {side.saved && (
          <>
            <Button disabled={check.isPending} onClick={() => check.mutate(undefined, { onError: sayWhy })}>
              {check.isPending ? t("Checking…") : t("Test connection")}
            </Button>
            <Button
              kind="ghost"
              className="text-destructive"
              disabled={forget.isPending}
              onClick={() =>
                confirm(
                  isLive
                    ? t("Delete the saved Live credentials for {name}?", { name: one.name })
                    : t("Delete the saved Test credentials for {name}?", { name: one.name }),
                ) && forget.mutate(undefined, { onError: sayWhy })
              }
            >
              {t("Delete credentials")}
            </Button>
          </>
        )}
      </div>
      {side.checked_at && <p className="text-xs text-muted-foreground">{t("Last accepted: {when}", { when: exactly(side.checked_at) })}</p>}
    </Form>
  );
}

function GoLive({
  name,
  busy,
  error,
  onSend,
  onClose,
}: {
  name: string;
  busy: boolean;
  error: Parameters<typeof Problem>[0]["error"];
  onSend: (confirm: string) => void;
  onClose: () => void;
}) {
  const [word, setWord] = useState("");
  const facts = [
    [t("What changes"), t("New payments use your Live {name} account. Customers are charged real money, and a paid link closes the bill.", { name })],
    [t("What stays the same"), t("Your Test credentials, past test payments and every bill already paid.")],
    [t("Can I undo it?"), t("Yes. Switch back to Test mode at any time. Money already collected is not reversed; refund it from the order.")],
    [t("Before switching"), t("We check that {name} accepts your Live credentials. If it does not, nothing changes.", { name })],
  ];
  return (
    <Dialog title={t("Switch {name} to Live mode?", { name })} onClose={onClose}>
      <Form className="flex flex-col gap-3" onSubmit={() => onSend(word)}>
        <dl className="grid gap-2 rounded-lg border border-border bg-secondary/40 p-3">
          {facts.map(([question, answer]) => (
            <div key={question}>
              <dt className="font-medium">{question}</dt>
              <dd className="text-muted-foreground">{answer}</dd>
            </div>
          ))}
        </dl>
        <Field
          label={t("Type {word} to confirm", { word: LIVE })}
          name="confirm"
          autoComplete="off"
          value={word}
          onChange={(event) => setWord(event.target.value)}
        />
        <Problem error={error} />
        <Foot>
          <Button onClick={onClose}>{t("Stay in Test mode")}</Button>
          <Button kind="main" type="submit" disabled={word !== LIVE || busy}>
            {busy ? t("Checking credentials…") : t("Switch to Live mode")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

function OtherGateway({ one, state, open, onToggle }: { one: Other } & CardProps) {
  const remove = useAct(
    () => call("PUT", "payment-provider/others", { others: state.others.filter((other) => other.name !== one.name || other.url !== one.url) }),
    onToggle,
  );
  return (
    <Card className="gap-4! px-5!">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[18px] font-medium">{one.name}</h3>
          <span className="text-muted-foreground">{t("Not integrated with RestroFlow yet")}</span>
        </div>
        <Button size="small" aria-expanded={open} onClick={onToggle}>
          {open ? t("Close") : t("Details")}
        </Button>
      </div>
      {!open ? (
        <p className="text-muted-foreground">{t("Hosted checkout")}</p>
      ) : (
        <>
          <p className="rounded-lg bg-secondary/60 px-3 py-2 text-muted-foreground">
            {t("RestroFlow cannot take payments through {name} yet, so no credentials are collected for it.", { name: one.name })}{" "}
            {one.own && t("This is a provider you added.")}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Docs name={one.name} url={one.url} />
            {one.own && (
              <Button
                size="small"
                kind="ghost"
                className="text-destructive"
                disabled={remove.isPending}
                onClick={() => remove.mutate(undefined, { onError: sayWhy })}
              >
                {t("Delete this custom entry")}
              </Button>
            )}
          </div>
        </>
      )}
    </Card>
  );
}

function AddOther({ others, onClose }: { others: Other[]; onClose: () => void }) {
  const add = useAct(({ name, url }: Record<string, string>) => call("PUT", "payment-provider/others", { others: [...others, { name, url }] }), onClose);
  return (
    <Dialog
      title={t("Add a custom provider")}
      about={t(
        "Adds a provider to the list as a reference, with a link to its documentation. It cannot take payments, because RestroFlow has no integration for it.",
      )}
      onClose={onClose}
    >
      <Form className="flex flex-col gap-3" onSubmit={(values) => add.mutate(values)}>
        <Field label={t("Provider name")} name="name" maxLength={60} autoComplete="off" />
        <Field label={t("Documentation link (https://)")} name="url" type="url" placeholder="https://" maxLength={300} autoComplete="off" />
        <Problem error={add.error} />
        <Actions onClose={onClose} busy={add.isPending} label={t("Add provider")} />
      </Form>
    </Dialog>
  );
}
