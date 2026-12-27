import { useState } from "react";
import { Link } from "react-router";
import { useAct, useLive } from "../live";
import { Actions, Button, Card, Choice, Dialog, Field, Form, Loading, PageHead, Problem, post, Segments, when } from "../ui";
import { many, said, t, workingDay } from "../words";

type Ratings = {
  count: number;
  average: number | null;
  spread: { stars: number; count: number }[];
  ratings: { id: number; number: string; guest: string; stars: number; text: string; at: string }[];
};
type Issue = {
  id: number;
  kind_name: string;
  text: string;
  at: string;
  order_id: number | null;
  name: string;
  contact: string;
  from: string;
  solved_at: string | null;
  solved_by: string | null;
  answer: string;
};

/** The stars guests gave after they paid. */
export function RatingsScreen() {
  const [days, setDays] = useState({ since: workingDay(-29), until: workingDay() });
  const { data, error } = useLive<Ratings>(`ratings?${new URLSearchParams(Object.entries(days).filter(([, value]) => value))}`, { keep: true });
  const { data: told } = useLive<{ issues: Issue[] }>("issues");
  const most = Math.max(1, ...(data?.spread.map((row) => row.count) ?? []));
  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-[32px] leading-normal">{t("Customer ratings")}</h1>
        <p className="text-sm text-muted-foreground">{t("Left by guests after a paid table order. One rating per order.")}</p>
        {told && told.issues.length > 0 && (
          <Link to="/customers/complaints" className="text-sm underline underline-offset-4">
            {many(told.issues.length, "{n} open complaint", "{n} open complaints")}
          </Link>
        )}
      </header>
      <Card className="grid! grid-cols-2 sm:max-w-md">
        <Field label={t("From")} name="since" type="date" value={days.since} onChange={(event) => setDays({ ...days, since: event.target.value })} />
        <Field label={t("To")} name="until" type="date" value={days.until} onChange={(event) => setDays({ ...days, until: event.target.value })} />
      </Card>
      {!data ? (
        <Loading error={error} />
      ) : data.count === 0 ? (
        <Card className="py-14! text-center text-muted-foreground">{t("No ratings in this period yet.")}</Card>
      ) : (
        <>
          <Card className="grid! gap-4! sm:grid-cols-[auto_1fr] sm:items-center">
            <p className="text-center text-muted-foreground sm:px-6">
              <span className="block text-4xl font-semibold text-foreground tabular-nums">{data.average?.toFixed(1)}</span>
              {many(data.count, "average of {n} rating", "average of {n} ratings")}
            </p>
            <ul className="flex flex-col gap-1.5">
              {data.spread.map((row) => (
                <li key={row.stars} className="grid grid-cols-[3rem_1fr_2rem] items-center gap-2">
                  <span>{row.stars} ★</span>
                  <span
                    className="h-2 rounded-full"
                    style={{ background: `linear-gradient(to right, var(--color-primary) ${(row.count / most) * 100}%, var(--color-muted) 0)` }}
                  />
                  <span className="text-right tabular-nums">{row.count}</span>
                </li>
              ))}
            </ul>
          </Card>
          <ul className="flex flex-col gap-2">
            {data.ratings.map((one) => (
              <li key={one.id}>
                <Card className="gap-1! px-3!">
                  <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                    <span role="img" aria-label={many(one.stars, "{n} star", "{n} stars")} className="font-semibold">
                      <span className="text-primary">{"★".repeat(one.stars)}</span>
                      {"★".repeat(5 - one.stars)}
                    </span>
                    {[t("Order #{number}", { number: one.number }), one.guest, when(one.at)].filter(Boolean).join(" · ")}
                  </div>
                  {one.text && <p>{one.text}</p>}
                </Card>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** Complaints that need someone. */
export function ComplaintsScreen() {
  const [which, setWhich] = useState<"open" | "solved">("open");
  const [noting, setNoting] = useState(false);
  return (
    <>
      <PageHead title={t("Complaints")}>
        <Button onClick={() => setNoting(true)}>{t("Note a complaint")}</Button>
      </PageHead>
      <div className="mb-6 max-w-md">
        <Segments
          label={t("Which complaints")}
          value={which}
          onChange={setWhich}
          options={[
            { value: "open", name: t("Open") },
            { value: "solved", name: t("Solved") },
          ]}
        />
      </div>
      <Issues key={which} solved={which === "solved"} />
      {noting && <NoteIssue onClose={() => setNoting(false)} />}
    </>
  );
}

function Issues({ solved }: { solved: boolean }) {
  const [page, setPage] = useState(1);
  const { data, error } = useLive<{ issues: Issue[]; more: boolean }>(`issues?solved=${solved}&page=${page}`, { keep: true });
  const [solving, setSolving] = useState<Issue | null>(null);
  const close = () => setSolving(null);
  const solve = useAct((values: Record<string, string>) => post(`issues/${solving!.id}/solve`, values), close);
  if (!data) return <Loading error={error} />;
  return (
    <>
      {data.issues.length === 0 && <p className="text-muted-foreground">{solved ? t("Nothing was solved yet.") : t("No open complaints.")}</p>}
      <ul className="grid gap-4">
        {data.issues.map((issue) => (
          <li key={issue.id} className="rounded-lg border border-border bg-card p-4">
            <p className="text-muted-foreground">
              {t("{kind_name}, {at}, from {from}", {
                kind_name: said(issue.kind_name),
                at: when(issue.at),
                from: [issue.name, issue.contact].filter(Boolean).join(", ") || issue.from,
              })}
              {issue.order_id && (
                <>
                  ,{" "}
                  <Link to={`/orders/${issue.order_id}`} className="text-primary underline">
                    {t("order #{order_id}", { order_id: issue.order_id })}
                  </Link>
                </>
              )}
            </p>
            <p className="mt-1 text-base whitespace-pre-line">{issue.text}</p>
            {issue.solved_at ? (
              <p className="mt-3">
                {issue.answer}{" "}
                <span className="text-muted-foreground">
                  {issue.solved_by}, {when(issue.solved_at)}
                </span>
              </p>
            ) : (
              <Button className="mt-3" onClick={() => setSolving(issue)}>
                {t("Solved")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {(page > 1 || data.more) && <Pages page={page} more={data.more} onChange={setPage} />}
      {solving && (
        <Dialog title={t("What did you do?")} onClose={close}>
          <Form className="grid gap-4" onSubmit={(values) => solve.mutate(values)}>
            <Field label={t("Answer")} name="answer" maxLength={300} autoComplete="off" error={solve.error} hint={t("The guest reads it on the website.")} />
            <Problem error={solve.error} />
            <Actions onClose={close} busy={solve.isPending} label={t("Solved")} />
          </Form>
        </Dialog>
      )}
    </>
  );
}

/** Also used on an order, for a waiter whose guests complain at the table. */
export function NoteIssue({ orderId, onClose }: { orderId?: number; onClose: () => void }) {
  const save = useAct((values: Record<string, string>) => post("issues", { ...values, order_id: orderId ?? null }), onClose);
  return (
    <Dialog title={t("Note a complaint")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Choice label={t("About")} name="kind" error={save.error}>
          <option value="food">{t("Food or drink")}</option>
          <option value="service">{t("Service")}</option>
          <option value="bill">{t("Bill or payment")}</option>
          <option value="booking">{t("Booking")}</option>
          <option value="other">{t("Something else")}</option>
        </Choice>
        <Field label={t("What happened")} name="text" maxLength={1000} autoComplete="off" error={save.error} />
        <Field label={t("Guest’s name (optional)")} name="name" maxLength={120} autoComplete="off" error={save.error} />
        <Field label={t("Phone or email (optional)")} name="contact" autoComplete="off" error={save.error} />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

function Pages({ page, more, onChange }: { page: number; more: boolean; onChange: (page: number) => void }) {
  return (
    <div className="mt-4 flex items-center justify-center gap-4">
      <Button disabled={page === 1} onClick={() => onChange(page - 1)}>
        {t("Newer")}
      </Button>
      <span className="text-muted-foreground">{t("Page {page}", { page })}</span>
      <Button disabled={!more} onClick={() => onChange(page + 1)}>
        {t("Older")}
      </Button>
    </div>
  );
}
