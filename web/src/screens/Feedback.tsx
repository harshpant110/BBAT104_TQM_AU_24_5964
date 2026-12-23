import { useState } from "react";
import { Link } from "react-router";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { Actions, Button, Choice, Dialog, Field, Form, Loading, PageHead, post, Problem, Segments, when } from "../ui";
import { Pages } from "./Orders";

type Average = { count: number; average: number | null };
type Ratings = { all: Average; recent: Average; spread: { stars: number; count: number }[]; ratings: { id: number; order_id: number; place: string; stars: number; text: string; at: string }[]; more: boolean };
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

/** What guests think: complaints that need someone, and stars. */
export function FeedbackScreen() {
  const [which, setWhich] = useState<"open" | "solved" | "ratings">("open");
  const [noting, setNoting] = useState(false);
  return (
    <>
      <PageHead title="Feedback">
        <Button onClick={() => setNoting(true)}>Note a complaint</Button>
      </PageHead>
      <div className="mb-6 max-w-md">
        <Segments
          label="Which feedback"
          value={which}
          onChange={setWhich}
          options={[
            { value: "open", name: "Complaints" },
            { value: "solved", name: "Solved" },
            { value: "ratings", name: "Ratings" },
          ]}
        />
      </div>
      {which === "ratings" ? <RatingList /> : <Issues key={which} solved={which === "solved"} />}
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
      {data.issues.length === 0 && <p className="text-quiet">{solved ? "Nothing was solved yet." : "No open complaints."}</p>}
      <ul className="grid gap-4">
        {data.issues.map((issue) => (
          <li key={issue.id} className="rounded-lg border border-line bg-panel p-4">
            <p className="text-quiet">
              {issue.kind_name}, {when(issue.at)}, from {[issue.name, issue.contact].filter(Boolean).join(", ") || issue.from}
              {issue.order_id && (
                <>
                  ,{" "}
                  <Link to={`/orders/${issue.order_id}`} className="text-accent underline">
                    order #{issue.order_id}
                  </Link>
                </>
              )}
            </p>
            <p className="mt-1 text-lg whitespace-pre-line">{issue.text}</p>
            {issue.solved_at ? (
              <p className="mt-3">
                {issue.answer} <span className="text-quiet">{issue.solved_by}, {when(issue.solved_at)}</span>
              </p>
            ) : (
              <Button className="mt-3" onClick={() => setSolving(issue)}>
                Solved
              </Button>
            )}
          </li>
        ))}
      </ul>
      {(page > 1 || data.more) && <Pages page={page} more={data.more} onChange={setPage} />}
      {solving && (
        <Dialog title="What did you do?" onClose={close}>
          <Form className="grid gap-4" onSubmit={(values) => solve.mutate(values)}>
            <Field label="Answer" name="answer" maxLength={300} autoComplete="off" error={solve.error} hint="The guest reads it on the website." />
            <Problem error={solve.error} />
            <Actions onClose={close} busy={solve.isPending} label="Solved" />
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
    <Dialog title="Note a complaint" onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Choice label="About" name="kind" error={save.error}>
          <option value="food">Food or drink</option>
          <option value="service">Service</option>
          <option value="bill">Bill or payment</option>
          <option value="booking">Booking</option>
          <option value="other">Something else</option>
        </Choice>
        <Field label="What happened" name="text" maxLength={1000} autoComplete="off" error={save.error} />
        <Field label="Guest’s name (optional)" name="name" maxLength={120} autoComplete="off" error={save.error} />
        <Field label="Phone or email (optional)" name="contact" autoComplete="off" error={save.error} />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label="Save" />
      </Form>
    </Dialog>
  );
}

function RatingList() {
  const [stars, setStars] = useState(0);
  const [page, setPage] = useState(1);
  const { data, error } = useLive<Ratings>(`ratings?page=${page}${stars ? `&stars=${stars}` : ""}`, { keep: true });
  if (!data) return <Loading error={error} />;
  const most = Math.max(1, ...data.spread.map((row) => row.count));
  return (
    <>
      <div className="mb-8 grid items-center gap-8 md:grid-cols-[auto_1fr]">
        <p>
          <span className="block text-5xl font-semibold tabular-nums">{data.all.average ?? "–"}</span>
          <span className="block text-quiet">
            of 5, from {data.all.count} {data.all.count === 1 ? "rating" : "ratings"}
          </span>
          {data.recent.average !== null && <span className="block text-quiet">{data.recent.average} in the last 30 days</span>}
        </p>
        <ul className="grid max-w-md gap-1">
          {data.spread.map((row) => (
            <li key={row.stars}>
              <button
                type="button"
                aria-pressed={stars === row.stars}
                onClick={() => {
                  setStars(stars === row.stars ? 0 : row.stars);
                  setPage(1);
                }}
                className="grid min-h-9 w-full grid-cols-[4.5rem_1fr_3rem] items-center gap-3 rounded px-2 text-left hover:bg-raised aria-pressed:text-accent"
              >
                <span>
                  {row.stars} {row.stars === 1 ? "star" : "stars"}
                </span>
                <span className="h-2 rounded-full bg-raised">
                  <span className="block h-2 rounded-full bg-accent" style={{ width: `${(row.count / most) * 100}%` }} />
                </span>
                <span className="text-right tabular-nums">{row.count}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      {data.ratings.length === 0 && <p className="text-quiet">No ratings yet. Guests can give one after they paid.</p>}
      <ul className="divide-y divide-line">
        {data.ratings.map((rating) => (
          <li key={rating.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-3">
            <span>
              <strong>{rating.stars} of 5</strong> {rating.text && <span className="ml-1">“{rating.text}”</span>}
            </span>
            <Rated rating={rating} />
          </li>
        ))}
      </ul>
      {(page > 1 || data.more) && <Pages page={page} more={data.more} onChange={setPage} />}
    </>
  );
}

function Rated({ rating }: { rating: Ratings["ratings"][number] }) {
  const me = useMe();
  const text = `${rating.place}, ${when(rating.at)}`;
  return me.permissions.includes("watch_service") ? (
    <Link to={`/orders/${rating.order_id}`} className="text-quiet underline">
      {text}
    </Link>
  ) : (
    <span className="text-quiet">{text}</span>
  );
}
