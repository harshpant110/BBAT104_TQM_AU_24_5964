import { useState } from "react";
import { Link } from "react-router";
import { call, type OnlineRefund } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { Actions, Button, Check, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, rupees, Section, Segments, type Tone, when } from "../ui";
import { Pages } from "./Orders";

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
          <Mark tone={TONES[payment.status]}>{payment.status_name}</Mark>
          {!payment.is_live && <span className="text-quiet">Test, no real money</span>}
        </p>
        <p className="text-quiet">
          {payment.method} with {payment.provider}, {when(payment.made_at)},{" "}
          {payment.bill_id ? (
            <Link to={`/bills/${payment.bill_id}`} className="text-accent underline">
              {payment.bill}
            </Link>
          ) : (
            `${payment.place}, order #${payment.order_id}`
          )}
          {payment.paid_ref && <span className="block break-all">Reference {payment.paid_ref}</span>}
        </p>
        {payment.problem && <p className={payment.status === "odd" && !payment.solved_by ? "text-bad" : ""}>{payment.problem}</p>}
        {payment.solved_by && (
          <p className="text-quiet">
            Settled by {payment.solved_by}: {payment.solved_note}
          </p>
        )}
        {payment.refunds.map((refund) => (
          <p key={refund.id}>
            Back to the guest: {rupees(refund.amount)}, {refund.status_name.toLowerCase()} {refund.problem && <span className="text-bad">{refund.problem}</span>}
          </p>
        ))}
      </div>
      <div className="flex items-center gap-2">
        {payment.status === "open" && may("take_payments") && (
          <Button disabled={ask.isPending} onClick={() => ask.mutate(payment.id)}>
            Did it arrive?
          </Button>
        )}
        {payment.status === "odd" && !payment.solved_by && may("give_refunds") && (
          <Button kind="main" onClick={() => setSolving(payment)}>
            Settle
          </Button>
        )}
      </div>
    </li>
  );
  const list = "divide-y divide-line rounded-lg border bg-panel";
  return (
    <>
      <PageHead title="Online payments" />
      <Problem error={ask.error} />
      {data.odd.length > 0 && (
        <Section title="Needs a look">
          <ul className={`${list} border-bad`}>{data.odd.map(row)}</ul>
        </Section>
      )}
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Segments
          label="Which payments"
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
          options={[
            { value: "", name: "All" },
            { value: "paid", name: "Paid" },
            { value: "open", name: "Open" },
            { value: "closed", name: "Not paid" },
            { value: "returned", name: "Given back" },
          ]}
        />
        <div className="min-w-48 flex-1">
          <Field
            label="Reference, bill or order number"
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
      {data.payments.length ? <ul className={`${list} border-line`}>{data.payments.map(row)}</ul> : <p className="text-quiet">No online payments found.</p>}
      {(page > 1 || data.more) && <Pages page={page} more={data.more} onChange={setPage} />}
      {solving && <Settle payment={solving} onClose={() => setSolving(null)} />}
    </>
  );
}

function Settle({ payment, onClose }: { payment: Payment; onClose: () => void }) {
  const solve = useAct((values: Record<string, string>) => post(`online-payments/${payment.id}/solve`, { give_back: values.what === "back", note: values.note }), onClose);
  return (
    <Dialog title={`${rupees(payment.paid_amount ?? payment.amount)} that does not fit`} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => solve.mutate(values)}>
        <p>{payment.problem}</p>
        <div>
          <Check type="radio" name="what" value="back" defaultChecked label="Give it back to the guest" hint="It goes back the way it came. Banks take a few days." />
          <Check type="radio" name="what" value="keep" label="It is settled another way" hint="Nothing moves. This only closes the question." />
        </div>
        <Field label="Note" name="note" autoComplete="off" maxLength={300} error={solve.error} />
        <Problem error={solve.error} />
        <Actions onClose={onClose} busy={solve.isPending} label="Settle" />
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
      <PageHead title="Payment provider">
        {!now ? <Mark tone="quiet">Off</Mark> : data.is_live ? <Mark tone="good">Real payments</Mark> : <Mark tone="accent">Test payments</Mark>}
      </PageHead>
      <p className="mb-6 max-w-2xl text-quiet">
        Guests pay by UPI or card on the provider’s own page, and the money goes straight to your account with them. Card numbers never reach this system. An order counts as paid only after the
        provider confirms it.
      </p>
      <Problem error={going ? null : choose.error} />
      <div className="grid gap-4 md:grid-cols-2">
        {data.providers.map((provider) => (
          <section key={provider.code} aria-label={provider.name} className={`grid content-start gap-3 rounded-lg border bg-panel p-4 ${provider.code === data.provider ? "border-accent" : "border-line"}`}>
            <h2>{provider.name}</h2>
            {provider.fields.length === 0 && <p className="text-quiet">For trying things out on this demo server. No money moves.</p>}
            {provider.fields.length > 0 &&
              ([false, true] as const).map((live) => {
                const side = provider[live ? "live" : "test"];
                return (
                  <p key={String(live)} className="flex items-center justify-between gap-3">
                    <span>
                      {live ? "Live keys" : "Test keys"}
                      <span className="block text-base text-quiet">{side.saved ? `Saved${side.checked_at ? `, accepted ${when(side.checked_at)}` : ""}` : "Not saved yet"}</span>
                    </span>
                    <Button onClick={() => setKeys({ provider, is_live: live })} aria-label={`${side.saved ? "Replace" : "Enter"} the ${live ? "live" : "test"} keys of ${provider.name}`}>
                      {side.saved ? "Replace" : "Enter"}
                    </Button>
                  </p>
                );
              })}
            {provider.code !== data.provider && (provider.fields.length === 0 || provider.test.saved) && (
              <Button kind="main" disabled={choose.isPending} onClick={() => choose.mutate({ provider: provider.code })}>
                Use it with test payments
              </Button>
            )}
            {provider.code === data.provider && !data.is_live && provider.live.saved && (
              <Button kind="main" onClick={() => setGoing(true)}>
                Take real payments
              </Button>
            )}
            {provider.code === data.provider && data.is_live && provider.test.saved && (
              <Button disabled={choose.isPending} onClick={() => choose.mutate({ provider: provider.code })}>
                Back to test payments
              </Button>
            )}
          </section>
        ))}
      </div>
      {now && (
        <div className="mt-6 grid max-w-2xl gap-4">
          {now.fields.length > 0 && (
            <p>
              Give this address to {now.name} for its messages (webhooks), so payments show at once: <code className="break-all">{data.address + now.code}</code>
            </p>
          )}
          <Button className="justify-self-start" disabled={choose.isPending} onClick={() => choose.mutate({ provider: "" })}>
            Switch online payments off
          </Button>
        </div>
      )}
      {keys && <Keys {...keys} onClose={() => setKeys(null)} />}
      {going && now && (
        <Dialog title="Take real payments?" onClose={() => setGoing(false)}>
          <Form className="grid gap-4" onSubmit={({ confirm }) => choose.mutate({ provider: now.code, is_live: true, confirm })}>
            <p>From now on guests pay with their own money, through your {now.name} account.</p>
            <Field label="Type GO LIVE" name="confirm" autoComplete="off" error={choose.error} />
            <Problem error={choose.error} />
            <Actions onClose={() => setGoing(false)} busy={choose.isPending} label="Take real payments" />
          </Form>
        </Dialog>
      )}
    </>
  );
}

function Keys({ provider, is_live, onClose }: { provider: Provider; is_live: boolean; onClose: () => void }) {
  const save = useAct((keys: Record<string, string>) => call("PUT", "payment-provider/keys", { provider: provider.code, is_live, keys }), onClose);
  return (
    <Dialog title={`${is_live ? "Live" : "Test"} keys of ${provider.name}`} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <p className="text-quiet">You find them in your {provider.name} account. They are stored encrypted and never shown again. We ask {provider.name} whether they work before saving.</p>
        {provider.fields.map((field) => (
          <Field key={field.code} label={field.name} name={field.code} type="password" autoComplete="off" maxLength={300} error={save.error} />
        ))}
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label="Check and save" />
      </Form>
    </Dialog>
  );
}
