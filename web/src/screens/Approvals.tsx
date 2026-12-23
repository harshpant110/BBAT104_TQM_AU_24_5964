import { useState } from "react";
import { Link } from "react-router";
import type { Approval } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { Actions, Button, Dialog, Field, Form, Loading, Mark, MoneyField, PageHead, paise, post, Problem, rupees, Segments, type Tone, when } from "../ui";
import { Pages } from "./Orders";

const ANSWERS: Record<Approval["status"], [string, Tone]> = { waiting: ["Waiting", "accent"], approved: ["Approved", "good"], rejected: ["Rejected", "bad"], withdrawn: ["Withdrawn", "quiet"] };

/** Requests of others that this person may decide, and what was decided before. */
export function ApprovalsScreen() {
  const me = useMe();
  const [which, setWhich] = useState<"waiting" | "decided">("waiting");
  const [page, setPage] = useState(1);
  const { data, error } = useLive<{ approvals: Approval[]; more: boolean }>(`approvals?status=${which}&page=${page}`, { keep: true });
  const [refusing, setRefusing] = useState<Approval | null>(null);
  const [asking, setAsking] = useState(false);
  const approve = useAct((id: number) => post(`approvals/${id}/decide`, { approve: true }));
  const limit = useLive<{ refund_limit: number }>("refund-limit", { on: me.role === "manager" });
  return (
    <>
      <PageHead title="Approvals">
        <Segments
          label="Which requests"
          value={which}
          onChange={(value) => {
            setWhich(value);
            setPage(1);
          }}
          options={[
            { value: "waiting", name: "Waiting" },
            { value: "decided", name: "Decided" },
          ]}
        />
      </PageHead>
      <Problem error={approve.error} />
      {!data ? (
        <Loading error={error} />
      ) : (
        <ul className="grid gap-3">
          {data.approvals.map((approval) => (
            <li key={approval.id} className="grid items-center gap-x-6 gap-y-3 rounded-lg border border-line bg-panel p-4 md:grid-cols-[1fr_auto]">
              <What approval={approval} />
              {approval.status === "waiting" ? (
                approval.can_decide ? (
                  <div className="flex gap-2">
                    <Button onClick={() => setRefusing(approval)} aria-label={`Reject: ${approval.summary}`}>
                      Reject
                    </Button>
                    <Button kind="main" disabled={approve.isPending} onClick={() => approve.mutate(approval.id)} aria-label={`Approve: ${approval.summary}`}>
                      Approve
                    </Button>
                  </div>
                ) : (
                  <p className="text-quiet">{approval.asked_by.id === me.id ? "Your own request. Someone else decides." : "Only the Owner can decide this."}</p>
                )
              ) : (
                <Answer approval={approval} />
              )}
            </li>
          ))}
          {data.approvals.length === 0 && <li className="text-quiet">{which === "waiting" ? "Nothing is waiting for you." : "Nothing was decided yet."}</li>}
        </ul>
      )}
      {data && (page > 1 || data.more) && <Pages page={page} more={data.more} onChange={setPage} />}
      <p className="mt-10 text-quiet">
        {limit.data && (
          <>
            Cashiers may refund up to {rupees(limit.data.refund_limit)} on a bill without asking.{" "}
            <button type="button" className="text-accent underline" onClick={() => setAsking(true)}>
              Ask the Owner to change this
            </button>
            .{" "}
          </>
        )}
        {me.has_pin ? "With your PIN you can also approve on a cashier’s or waiter’s screen." : "Choose a PIN to approve on a cashier’s or waiter’s screen."}{" "}
        <Link to="/me" className="text-accent underline">
          {me.has_pin ? "Change your PIN" : "Choose a PIN"}
        </Link>
        .
      </p>
      {refusing && <Refuse approval={refusing} onClose={() => setRefusing(null)} />}
      {asking && <AskLimit now={limit.data?.refund_limit ?? 0} onClose={() => setAsking(false)} />}
    </>
  );
}

function What({ approval }: { approval: Approval }) {
  return (
    <div>
      <p className="font-semibold">{approval.summary}</p>
      <p>“{approval.reason}”</p>
      <p className="text-base text-quiet">
        {approval.kind_name} · {approval.asked_by.name} · {when(approval.asked_at)}
        {approval.needs_owner && " · needs the Owner"}
      </p>
    </div>
  );
}

function Answer({ approval }: { approval: Approval }) {
  const [name, tone] = ANSWERS[approval.status];
  return (
    <div className="md:max-w-xs md:text-right">
      <Mark tone={tone}>{name}</Mark>
      {approval.decided_by && (
        <p className="text-base text-quiet">
          {approval.decided_by.name}, {when(approval.decided_at!)}
        </p>
      )}
      {approval.note && <p className="text-base">“{approval.note}”</p>}
    </div>
  );
}

function Refuse({ approval, onClose }: { approval: Approval; onClose: () => void }) {
  const refuse = useAct((values: Record<string, string>) => post(`approvals/${approval.id}/decide`, { approve: false, note: values.note }), onClose);
  return (
    <Dialog title="Reject this request" onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => refuse.mutate(values)}>
        <p>{approval.summary}</p>
        <Field label="Why" name="note" autoComplete="off" error={refuse.error} hint={`${approval.asked_by.name} sees this.`} />
        <Problem error={refuse.error} />
        <Actions onClose={onClose} busy={refuse.isPending} label="Reject" kind="danger" />
      </Form>
    </Dialog>
  );
}

function AskLimit({ now, onClose }: { now: number; onClose: () => void }) {
  const ask = useAct((values: Record<string, string>) => post("refund-limit/ask", { amount: paise(values.amount), reason: values.reason }), onClose);
  return (
    <Dialog title="Ask for another refund limit" onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => ask.mutate(values)}>
        <MoneyField label="New limit per bill" name="amount" defaultValue={now / 100} error={ask.error} />
        <Field label="Reason" name="reason" autoComplete="off" error={ask.error} />
        <Problem error={ask.error} />
        <Actions onClose={onClose} busy={ask.isPending} label="Ask the Owner" />
      </Form>
    </Dialog>
  );
}

/** One of your own requests that is still waiting. */
export function Asked({ approval }: { approval: Approval }) {
  const me = useMe();
  const withdraw = useAct(() => post(`approvals/${approval.id}/withdraw`));
  return (
    <div className="mb-6 rounded-lg border border-accent p-4">
      <p className="font-semibold">Waiting for {approval.needs_owner ? "the Owner" : "a Manager"}</p>
      <p>{approval.summary}</p>
      <Problem error={withdraw.error} />
      {approval.asked_by.id === me.id && (
        <Button className="mt-3" disabled={withdraw.isPending} onClick={() => withdraw.mutate()}>
          Withdraw
        </Button>
      )}
    </div>
  );
}

export function RequestsScreen() {
  const { data, error } = useLive<{ approvals: Approval[] }>("approvals/mine");
  const withdraw = useAct((id: number) => post(`approvals/${id}/withdraw`));
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead title="My requests" />
      <Problem error={withdraw.error} />
      <ul className="grid gap-3">
        {data.approvals.map((approval) => (
          <li key={approval.id} className="grid items-center gap-x-6 gap-y-3 rounded-lg border border-line bg-panel p-4 md:grid-cols-[1fr_auto]">
            <What approval={approval} />
            <div className="flex items-center gap-3 md:justify-end">
              <Answer approval={approval} />
              {approval.status === "waiting" && (
                <Button disabled={withdraw.isPending} onClick={() => withdraw.mutate(approval.id)} aria-label={`Withdraw: ${approval.summary}`}>
                  Withdraw
                </Button>
              )}
            </div>
          </li>
        ))}
        {data.approvals.length === 0 && <li className="text-quiet">You have not asked for anything yet. Discounts, refunds and cancellations above your limit show up here.</li>}
      </ul>
    </>
  );
}
