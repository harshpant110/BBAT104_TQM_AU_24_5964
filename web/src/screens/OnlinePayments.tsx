import { useState } from "react";
import { Link } from "react-router";
import { call, type OnlineRefund } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { Actions, Button, Check, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, rupees, Section, Segments, type Tone, when } from "../ui";
import { Pages } from "./Orders";
import { said, t } from "../words";

type Status = "open" | "paid" | "closed" | "odd" | "returned";
type Payment = {
  id: number;
  order_id: number;
  place: string;
  bill_id: number | null;
  bill: string;
  provider: string;
  is_live: boolean;
  method: string;
  amount: number;
  status: Status;
  status_name: string;
  made_at: string;
  paid_at: string | null;
  paid_amount: number | null;
  paid_ref: string;
  problem: string;
  solved_by: string;
  solved_note: string;
  refunds: OnlineRefund[];
};
const TONES: Record<Status, Tone> = { open: "plain", paid: "good", closed: "quiet", odd: "bad", returned: "quiet" };

/** Every payment guests started on their phone. Money that does not fit comes first. */
export function OnlinePaymentsScreen() {
  const me = useMe();
  const [status, setStatus] = useState<Status | "">("");
  const [text, setText] = useState("");
  const [page, setPage] = useState(1);
  const [solving, setSolving] = useState<Payment | null>(null);
  const query = new URLSearchParams(Object.entries({ status, text, page: String(page) }).filter(([, value]) => value));
  const { data, error } = useLive<{ odd: Payment[]; payments: Payment[]; more: boolean }>(`online-payments?${query}`, { keep: true });
  const ask = useAct((id: number) => post(`online-payments/${id}/ask`));
  if (!data) return <Loading error={error} />;
  const may = (code: string) => me.permissions.includes(code);
  const row = (payment: Payment) => (
    <li key={payment.id} className="grid gap-x-6 gap-y-2 px-4 py-3 sm:grid-cols-[1fr_auto]">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <strong className="text-lg tabular-nums">{rupees(payment.amount)}</strong>
          <Mark tone={TONES[payment.status]}>{said(payment.status_name)}</Mark>
          {!payment.is_live && <span className="text-quiet">{t("Test, no real money")}</span>}
        </p>
        <p className="text-quiet">
          {t("{method} with {provider}, {made_at}, ", { method: payment.method, provider: payment.provider, made_at: when(payment.made_at) })}
          {payment.bill_id ? (
            <Link to={`/bills/${payment.bill_id}`} className="text-accent underline">
              {payment.bill}
            </Link>
          ) : (
            t("{place}, order #{order_id}", { place: said(payment.place), order_id: payment.order_id })
          )}
          {payment.paid_ref && <span className="block break-all">{t("Reference {paid_ref}", { paid_ref: payment.paid_ref })}</span>}
        </p>
        {payment.problem && <p className={payment.status === "odd" && !payment.solved_by ? "text-bad" : ""}>{said(payment.problem)}</p>}
        {payment.solved_by && (
          <p className="text-quiet">
            {t("Settled by {solved_by}: {solved_note}", { solved_by: payment.solved_by, solved_note: payment.solved_note })}
          </p>
        )}
        {payment.refunds.map((refund) => (
          <p key={refund.id}>
            {t("Back to the guest: {amount}, {status_name}", { amount: rupees(refund.amount), status_name: said(refund.status_name).toLowerCase() })} {refund.problem && <span className="text-bad">{said(refund.problem)}</span>}
          </p>
        ))}
      </div>
      <div className="flex items-center gap-2">
        {payment.status === "open" && may("take_payments") && (
          <Button disabled={ask.isPending} onClick={() => ask.mutate(payment.id)}>
            {t("Did it arrive?")}
          </Button>
        )}
        {payment.status === "odd" && !payment.solved_by && may("give_refunds") && (
          <Button kind="main" onClick={() => setSolving(payment)}>
            {t("Settle")}
          </Button>
        )}
      </div>
    </li>
  );
  const list = "divide-y divide-line rounded-lg border bg-panel";
  return (
    <>
      <PageHead title={t("Online payments")} />
      <Problem error={ask.error} />
      {data.odd.length > 0 && (
        <Section title={t("Needs a look")}>
          <ul className={`${list} border-bad`}>{data.odd.map(row)}</ul>
        </Section>
      )}
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Segments
          label={t("Which payments")}
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
          options={[
            { value: "", name: t("All") },
            { value: "paid", name: t("Paid") },
            { value: "open", name: t("Open") },
            { value: "closed", name: t("Not paid") },
            { value: "returned", name: t("Given back") },
          ]}
        />
        <div className="min-w-48 flex-1">
          <Field
            label={t("Reference, bill or order number")}
            name="text"
            type="search"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setPage(1);
            }}
          />
        </div>
      </div>
      {data.payments.length ? <ul className={`${list} border-line`}>{data.payments.map(row)}</ul> : <p className="text-quiet">{t("No online payments found.")}</p>}
      {(page > 1 || data.more) && <Pages page={page} more={data.more} onChange={setPage} />}
      {solving && <Settle payment={solving} onClose={() => setSolving(null)} />}
    </>
  );
}

function Settle({ payment, onClose }: { payment: Payment; onClose: () => void }) {
  const solve = useAct((values: Record<string, string>) => post(`online-payments/${payment.id}/solve`, { give_back: values.what === "back", note: values.note }), onClose);
  return (
    <Dialog title={t("{paid_amount} that does not fit", { paid_amount: rupees(payment.paid_amount ?? payment.amount) })} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => solve.mutate(values)}>
        <p>{said(payment.problem)}</p>
        <div>
          <Check type="radio" name="what" value="back" defaultChecked label={t("Give it back to the guest")} hint={t("It goes back the way it came. Banks take a few days.")} />
          <Check type="radio" name="what" value="keep" label={t("It is settled another way")} hint={t("Nothing moves. This only closes the question.")} />
        </div>
        <Field label={t("Note")} name="note" autoComplete="off" maxLength={300} error={solve.error} />
        <Problem error={solve.error} />
        <Actions onClose={onClose} busy={solve.isPending} label={t("Settle")} />
      </Form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- which provider

type Side = { saved: boolean; checked_at: string | null };
type Provider = { code: string; name: string; fields: { code: string; name: string }[]; test: Side; live: Side };
type State = { provider: string; is_live: boolean; is_ready: boolean; practice_server: boolean; address: string; providers: Provider[] };

/** The Owner connects their own account with a payment company. Until then guests pay here, not on their phone. */
export function PaymentProviderScreen() {
  const { data, error } = useLive<State>("payment-provider");
  const [keys, setKeys] = useState<{ provider: Provider; is_live: boolean } | null>(null);
  const [going, setGoing] = useState(false);
  const choose = useAct((body: { provider: string; is_live?: boolean; confirm?: string }) => call("PUT", "payment-provider", body), () => setGoing(false));
  if (!data) return <Loading error={error} />;
  const now = data.providers.find((provider) => provider.code === data.provider);
  return (
    <>
      <PageHead title={t("Payment provider")}>
        {!now ? <Mark tone="quiet">{t("Off")}</Mark> : data.is_live ? <Mark tone="good">{t("Real payments")}</Mark> : <Mark tone="accent">{t("Test payments")}</Mark>}
      </PageHead>
      <p className="mb-6 max-w-2xl text-quiet">
        {t("Guests pay by UPI or card on the provider’s own page, and the money goes straight to your account with them. Card numbers never reach this system. An order counts as paid only after the provider confirms it.")}
      </p>
      <Problem error={going ? null : choose.error} />
      <div className="grid gap-4 md:grid-cols-2">
        {data.providers.map((provider) => (
          <section key={provider.code} aria-label={said(provider.name)} className={`grid content-start gap-3 rounded-lg border bg-panel p-4 ${provider.code === data.provider ? "border-accent" : "border-line"}`}>
            <h2>{said(provider.name)}</h2>
            {provider.fields.length === 0 && <p className="text-quiet">{t("For trying things out on this demo server. No money moves.")}</p>}
            {provider.fields.length > 0 &&
              ([false, true] as const).map((live) => {
                const side = provider[live ? "live" : "test"];
                return (
                  <p key={String(live)} className="flex items-center justify-between gap-3">
                    <span>
                      {live ? t("Live keys") : t("Test keys")}
                      <span className="block text-base text-quiet">{side.saved ? t("Saved{checked_at}", { checked_at: side.checked_at ? t(", accepted {checked_at}", { checked_at: when(side.checked_at) }) : "" }) : t("Not saved yet")}</span>
                    </span>
                    <Button onClick={() => setKeys({ provider, is_live: live })} aria-label={t("{enter} the {test} keys of {name}", { enter: side.saved ? t("Replace") : t("Enter"), test: live ? t("live") : t("test"), name: provider.name })}>
                      {side.saved ? t("Replace") : t("Enter")}
                    </Button>
                  </p>
                );
              })}
            {provider.code !== data.provider && (provider.fields.length === 0 || provider.test.saved) && (
              <Button kind="main" disabled={choose.isPending} onClick={() => choose.mutate({ provider: provider.code })}>
                {t("Use it with test payments")}
              </Button>
            )}
            {provider.code === data.provider && !data.is_live && provider.live.saved && (
              <Button kind="main" onClick={() => setGoing(true)}>
                {t("Take real payments")}
              </Button>
            )}
            {provider.code === data.provider && data.is_live && provider.test.saved && (
              <Button disabled={choose.isPending} onClick={() => choose.mutate({ provider: provider.code })}>
                {t("Back to test payments")}
              </Button>
            )}
          </section>
        ))}
      </div>
      {now && (
        <div className="mt-6 grid max-w-2xl gap-4">
          {now.fields.length > 0 && (
            <p>
              {t("Give this address to {name} for its messages (webhooks), so payments show at once:", { name: now.name })} <code className="break-all">{data.address + now.code}</code>
            </p>
          )}
          <Button className="justify-self-start" disabled={choose.isPending} onClick={() => choose.mutate({ provider: "" })}>
            {t("Switch online payments off")}
          </Button>
        </div>
      )}
      {keys && <Keys {...keys} onClose={() => setKeys(null)} />}
      {going && now && (
        <Dialog title={t("Take real payments?")} onClose={() => setGoing(false)}>
          <Form className="grid gap-4" onSubmit={({ confirm }) => choose.mutate({ provider: now.code, is_live: true, confirm })}>
            <p>{t("From now on guests pay with their own money, through your {name} account.", { name: now.name })}</p>
            <Field label={t("Type GO LIVE")} name="confirm" autoComplete="off" error={choose.error} />
            <Problem error={choose.error} />
            <Actions onClose={() => setGoing(false)} busy={choose.isPending} label={t("Take real payments")} />
          </Form>
        </Dialog>
      )}
    </>
  );
}

function Keys({ provider, is_live, onClose }: { provider: Provider; is_live: boolean; onClose: () => void }) {
  const save = useAct((keys: Record<string, string>) => call("PUT", "payment-provider/keys", { provider: provider.code, is_live, keys }), onClose);
  return (
    <Dialog title={t("{test} keys of {name}", { test: is_live ? t("Live") : t("Test"), name: provider.name })} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <p className="text-quiet">{t("You find them in your {name} account. They are stored encrypted and never shown again. We ask {name} whether they work before saving.", { name: provider.name })}</p>
        {provider.fields.map((field) => (
          <Field key={field.code} label={field.name} name={field.code} type="password" autoComplete="off" maxLength={300} error={save.error} />
        ))}
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Check and save")} />
      </Form>
    </Dialog>
  );
}

