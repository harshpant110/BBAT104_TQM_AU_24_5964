import { useState } from "react";
import { Link } from "react-router";
import type { Approval } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { Reason } from "../ready";
import { Actions, Button, Dialog, Field, Form, Loading, Mark, MoneyField, PageHead, paise, post, Problem, rupees, Segments, type Tone, when } from "../ui";
import { Pages } from "./Orders";
import { said, t } from "../words";

const ANSWERS: Record<Approval["status"], [string, Tone]> = { waiting: [t("Waiting"), "accent"], approved: [t("Approved"), "good"], rejected: [t("Rejected"), "bad"], withdrawn: [t("Withdrawn"), "quiet"] };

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
      <PageHead title={t("Approvals")}>
        <Segments
          label={t("Which requests")}
          value={which}
          onChange={(value) => {
            setWhich(value);
            setPage(1);
          }}
          options={[
            { value: "waiting", name: t("Waiting") },
            { value: "decided", name: t("Decided") },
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
                    <Button onClick={() => setRefusing(approval)} aria-label={t("Reject: {summary}", { summary: said(approval.summary) })}>
                      {t("Reject")}
                    </Button>
                    <Button kind="main" disabled={approve.isPending} onClick={() => approve.mutate(approval.id)} aria-label={t("Approve: {summary}", { summary: said(approval.summary) })}>
                      {t("Approve")}
                    </Button>
                  </div>
                ) : (
                  <p className="text-quiet">{approval.asked_by.id === me.id ? t("Your own request. Someone else decides.") : t("Only the Owner can decide this.")}</p>
                )
              ) : (
                <Answer approval={approval} />
              )}
            </li>
          ))}
          {data.approvals.length === 0 && <li className="text-quiet">{which === "waiting" ? t("Nothing is waiting for you.") : t("Nothing was decided yet.")}</li>}
        </ul>
      )}
      {data && (page > 1 || data.more) && <Pages page={page} more={data.more} onChange={setPage} />}
      <p className="mt-10 text-quiet">
        {limit.data && (
          <>
            {t("Cashiers may refund up to {refund_limit} on a bill without asking. ", { refund_limit: rupees(limit.data.refund_limit) })}
            <button type="button" className="text-accent underline" onClick={() => setAsking(true)}>
              {t("Ask the Owner to change this")}
            </button>
            .{" "}
          </>
        )}
        {me.has_pin ? t("With your PIN you can also approve on a cashier’s or waiter’s screen.") : t("Choose a PIN to approve on a cashier’s or waiter’s screen.")}{" "}
        <Link to="/me" className="text-accent underline">
          {me.has_pin ? t("Change your PIN") : t("Choose a PIN")}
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
      <p className="font-semibold">{said(approval.summary)}</p>
      <p>“{approval.reason}”</p>
      <p className="text-base text-quiet">
        {said(approval.kind_name)} · {approval.asked_by.name} · {when(approval.asked_at)}
        {approval.needs_owner && t(" · needs the Owner")}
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
    <Dialog title={t("Reject this request")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => refuse.mutate(values)}>
        <p>{said(approval.summary)}</p>
        <Reason label={t("Why")} name="note" usual={[t("Not needed"), t("Too much"), t("Talk to me first")]} error={refuse.error} hint={t("{name} sees this.", { name: approval.asked_by.name })} />
        <Problem error={refuse.error} />
        <Actions onClose={onClose} busy={refuse.isPending} label={t("Reject")} kind="danger" />
      </Form>
    </Dialog>
  );
}

function AskLimit({ now, onClose }: { now: number; onClose: () => void }) {
  const ask = useAct((values: Record<string, string>) => post("refund-limit/ask", { amount: paise(values.amount), reason: values.reason }), onClose);
  return (
    <Dialog title={t("Ask for another refund limit")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => ask.mutate(values)}>
        <MoneyField label={t("New limit per bill")} name="amount" defaultValue={now / 100} error={ask.error} />
        <Field label={t("Reason")} name="reason" autoComplete="off" error={ask.error} />
        <Problem error={ask.error} />
        <Actions onClose={onClose} busy={ask.isPending} label={t("Ask the Owner")} />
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
      <p className="font-semibold">{t("Waiting for {a}", { a: approval.needs_owner ? t("the Owner") : t("a Manager") })}</p>
      <p>{said(approval.summary)}</p>
      <Problem error={withdraw.error} />
      {approval.asked_by.id === me.id && (
        <Button className="mt-3" disabled={withdraw.isPending} onClick={() => withdraw.mutate()}>
          {t("Withdraw")}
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
      <PageHead title={t("My requests")} />
      <Problem error={withdraw.error} />
      <ul className="grid gap-3">
        {data.approvals.map((approval) => (
          <li key={approval.id} className="grid items-center gap-x-6 gap-y-3 rounded-lg border border-line bg-panel p-4 md:grid-cols-[1fr_auto]">
            <What approval={approval} />
            <div className="flex items-center gap-3 md:justify-end">
              <Answer approval={approval} />
              {approval.status === "waiting" && (
                <Button disabled={withdraw.isPending} onClick={() => withdraw.mutate(approval.id)} aria-label={t("Withdraw: {summary}", { summary: said(approval.summary) })}>
                  {t("Withdraw")}
                </Button>
              )}
            </div>
          </li>
        ))}
        {data.approvals.length === 0 && <li className="text-quiet">{t("You have not asked for anything yet. Discounts, refunds and cancellations above your limit show up here.")}</li>}
      </ul>
    </>
  );
}

