import { useState } from "react";
import { call } from "../api";
import { useAct, useLive, useTick } from "../live";
import { iso } from "../period";
import { useMe } from "../session";
import { dayBefore } from "../stock";
import { say, sayWhy } from "../toast";
import { Actions, Button, Card, clock, Dialog, dayName, Field, Form, Mark, PageHead, Problem, post, Skeleton } from "../ui";
import { dateOf, t, timeOf } from "../words";

export type Stint = {
  id: number;
  person: number;
  name: string;
  day: string;
  started_at: string;
  ended_at: string | null;
  pause: number;
  on_break: boolean;
  minutes: number;
  note: string;
  added_later: boolean;
};
export type Leave = {
  id: number;
  person: number;
  name: string;
  kind: "yearly" | "sick" | "unpaid" | "other";
  since: string;
  until: string;
  reason: string;
  status: "waiting" | "approved" | "refused" | "withdrawn";
  answer: string;
};
export type Work = { clock: Stint | null; leave: Leave[] };
/** Who is here right now, and who should be. */
export type Now = {
  in: { id: number; name: string; role: string; since: string; on_break: boolean; too_long: boolean }[];
  missing: { id: number; name: string; role: string; since: string }[];
};

export const KIND = { yearly: t("Annual"), sick: t("Sick"), unpaid: t("Unpaid"), other: t("Other") };
export const STATUS = { waiting: t("Pending"), approved: t("Approved"), refused: t("Rejected"), withdrawn: t("Cancelled") };
export const short = (day: string) => dayName(day, { day: "numeric", month: "short" });
const lasted = (minutes: number) => t("{hours}h {minutes}m", { hours: Math.floor(minutes / 60), minutes: minutes % 60 });

/** A day and two times as moments. When the second is not later, it means the next morning. */
export function span({ day = "", started_at = "", ended_at = "" }: Record<string, string>) {
  const last = new Date(`${day}T12:00:00`);
  if (ended_at && ended_at <= started_at) last.setDate(last.getDate() + 1);
  return { started_at: `${day}T${started_at}`, ended_at: ended_at && day ? `${iso(last)}T${ended_at}` : null };
}

export function AttendanceScreen() {
  const me = useMe();
  const works = me.permissions.includes("keep_time");
  return (
    <>
      <PageHead
        title={t("Attendance")}
        about={works ? t("Clock in and out of your shift") : t("Who worked when. As the Owner you do not clock in or request leave.")}
      />
      <div className="flex flex-col gap-6">
        {works && <Mine />}
        {me.permissions.includes("plan_staff") && <Everybody />}
      </div>
    </>
  );
}

function Mine() {
  const { data } = useLive<Work>("my-work");
  useTick(30_000);
  const go = useAct((way: "in" | "out") => post(`clock/${way}`, way === "out" ? {} : undefined));
  const press = (way: "in" | "out", done: string) => go.mutate(way, { onSuccess: () => say(done), onError: sayWhy });
  const stint = data?.clock;
  return (
    <>
      <Card className="items-center gap-4! px-5! text-center">
        {!data ? (
          <Skeleton className="h-10 w-48" />
        ) : stint ? (
          <>
            <div>
              <p className="text-sm font-medium">{t("On shift since {time}", { time: clock(stint.started_at) })}</p>
              <p className="text-xs text-muted-foreground">
                {t("{duration} so far", { duration: lasted(Math.max(0, Math.round((Date.now() - Date.parse(stint.started_at)) / 60_000) - stint.pause)) })}
              </p>
            </div>
            <Button disabled={go.isPending} onClick={() => press("out", t("Clocked out"))}>
              {t("Clock out")}
            </Button>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{t("You are not clocked in.")}</p>
            <Button kind="main" disabled={go.isPending} onClick={() => press("in", t("Clocked in"))}>
              {t("Clock in")}
            </Button>
          </>
        )}
      </Card>
      <AskLeave past={data?.leave ?? []} />
    </>
  );
}

function AskLeave({ past }: { past: Leave[] }) {
  const today = iso(new Date());
  const [ask, setAsk] = useState({ kind: "yearly", since: today, until: today, reason: "" });
  const send = useAct(
    () => post("my-leave", ask),
    () => say(t("Leave requested")),
  );
  const set = (key: keyof typeof ask) => ({
    value: ask[key],
    onChange: (event: { target: { value: string } }) => setAsk({ ...ask, [key]: event.target.value }),
  });
  return (
    <Card className="gap-3! px-5!">
      <h2 className="text-sm font-medium">{t("Request leave")}</h2>
      <div className="flex flex-wrap gap-2">
        <select aria-label={t("Leave type")} className="control field w-auto" {...set("kind")}>
          {Object.entries(KIND).map(([kind, name]) => (
            <option key={kind} value={kind}>
              {name}
            </option>
          ))}
        </select>
        <input type="date" aria-label={t("Leave start date")} className="control field w-auto" {...set("since")} />
        <input type="date" aria-label={t("Leave end date")} className="control field w-auto" {...set("until")} />
        <input
          aria-label={t("Reason (optional)")}
          placeholder={t("Reason (optional)")}
          maxLength={300}
          className="control field w-auto min-w-40 flex-1"
          {...set("reason")}
        />
        <Button size="small" kind="main" disabled={send.isPending} onClick={() => send.mutate(undefined, { onError: sayWhy })}>
          {t("Request")}
        </Button>
      </div>
      {past.length > 0 && (
        <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
          {past.slice(0, 5).map((one) => (
            <li key={one.id}>
              {dayName(one.since, {})} → {dayName(one.until, {})} · {KIND[one.kind]} · {STATUS[one.status]}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** For whoever plans the staff: one day, or a stretch of days. */
function Everybody() {
  const [view, setView] = useState<"day" | "history">("day");
  const [day, setDay] = useState(() => iso(new Date()));
  const [range, setRange] = useState(() => ({ since: dayBefore(6), until: dayBefore(0) }));
  const { since, until } = view === "day" ? { since: day, until: day } : range;
  const { data, error } = useLive<{ times: Stint[]; count: number }>(`staff-times?since=${since}&until=${until}`, { on: Boolean(since && until) });
  const [open, setOpen] = useState<Stint | null>(null);
  const rows = data?.times ?? [];
  const pick = (name: string, value: string, set: (day: string) => void) => (
    <input type="date" aria-label={name} className="control field w-fit px-3!" value={value} onChange={(event) => set(event.target.value)} />
  );
  const facts: [string, string | number][] = [
    [t("Shifts"), data?.count ?? 0],
    [t("On shift"), rows.filter((row) => !row.ended_at).length],
    [t("Total hours"), lasted(rows.reduce((sum, row) => sum + row.minutes, 0))],
  ];
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label={t("Days to show")} className="flex gap-1 rounded-lg border border-border p-1">
          {(
            [
              ["day", t("Day")],
              ["history", t("History")],
            ] as const
          ).map(([value, name]) => (
            <button
              key={value}
              type="button"
              aria-pressed={view === value}
              onClick={() => setView(value)}
              className="rounded-md px-3 py-1 text-sm text-muted-foreground hover:bg-secondary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
            >
              {name}
            </button>
          ))}
        </div>
        {view === "day" ? (
          pick(t("Date"), day, setDay)
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {pick(t("From date"), range.since, (next) => setRange({ ...range, since: next }))}
            <span className="text-sm text-muted-foreground">–</span>
            {pick(t("To date"), range.until, (next) => setRange({ ...range, until: next }))}
          </div>
        )}
      </div>
      <div className="grid grid-cols-3 gap-3">
        {facts.map(([name, value]) => (
          <Card key={name} className="p-4">
            <p className="text-xs text-muted-foreground">{name}</p>
            <p className="text-2xl font-semibold tabular-nums">{value}</p>
          </Card>
        ))}
      </div>
      <Card className="divide-y divide-border px-2!">
        {error && !data && (
          <p role="alert" className="p-6 text-center text-sm text-destructive">
            {t("Could not load attendance records. Try again.")}
          </p>
        )}
        {!error && !data && <Skeleton className="m-4 h-14" />}
        {rows.map((row) => (
          <div key={row.id} className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 text-sm">
            <div className="flex flex-col">
              <button type="button" title={t("Correct this time")} onClick={() => setOpen(row)} className="text-left font-medium">
                {row.name}
              </button>
              <span className="text-xs text-muted-foreground">{[dayName(row.day, {}), row.note].filter(Boolean).join(" · ")}</span>
            </div>
            <div className="flex items-center gap-3">
              {row.ended_at ? <Mark>{t("Completed")}</Mark> : <Mark tone="accent">{t("On shift")}</Mark>}
              <span className="text-muted-foreground tabular-nums">
                {clock(row.started_at)} – {row.ended_at ? clock(row.ended_at) : t("now")} · {lasted(row.minutes)}
              </span>
            </div>
          </div>
        ))}
        {data && !rows.length && (
          <p className="p-6 text-center text-sm text-muted-foreground">
            {view === "day" ? t("No attendance records for this day.") : t("No attendance records in this date range.")}
          </p>
        )}
      </Card>
      {open && <Correct stint={open} onClose={() => setOpen(null)} />}
    </>
  );
}

/** Somebody forgot to clock out, or clocked in by mistake. */
function Correct({ stint, onClose }: { stint: Stint; onClose: () => void }) {
  const save = useAct(
    (values: Record<string, string>) => call("PUT", `staff-times/${stint.id}`, { ...span(values), pause: Number(values.pause), note: values.note }),
    onClose,
  );
  const remove = useAct((reason: string) => post(`staff-times/${stint.id}/remove`, { reason }), onClose);
  return (
    <Dialog
      title={t("Correct the time of {name}", { name: stint.name })}
      about={t("They can read the reason. The old times stay in the audit log.")}
      onClose={onClose}
    >
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Day")} name="day" type="date" defaultValue={dateOf(stint.started_at)} error={save.error} />
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Field label={t("From")} name="started_at" type="time" defaultValue={timeOf(stint.started_at)} error={save.error} />
          <Field label={t("Until")} name="ended_at" type="time" defaultValue={stint.ended_at ? timeOf(stint.ended_at) : ""} error={save.error} />
          <Field label={t("Break (min)")} name="pause" type="number" min={0} defaultValue={stint.pause} error={save.error} />
        </div>
        <Field label={t("Why")} name="note" autoComplete="off" error={save.error ?? remove.error} />
        <Button
          kind="link"
          className="justify-self-start text-destructive"
          disabled={remove.isPending}
          onClick={(event) => remove.mutate(new FormData(event.currentTarget.form!).get("note") as string)}
        >
          {t("Remove this time")}
        </Button>
        <Problem error={save.error ?? remove.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
    </Dialog>
  );
}
