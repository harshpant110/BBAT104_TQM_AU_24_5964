import { type ReactNode, useState } from "react";
import { type ApiError } from "../api";
import { useAct, useLive, useTick } from "../live";
import { type Period, PeriodPicker, thisWeek } from "../period";
import { Actions, Button, Choice, clock, dayName, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, Rows, rupees, Section, Sum, when } from "../ui";
import { dateOf, said, t, timeOf } from "../words";

export type Stint = { id: number; person: number; name: string; day: string; started_at: string; ended_at: string | null; pause: number; on_break: boolean; minutes: number; note: string; added_later: boolean };
export type Shift = { id: number; person: number; name: string; day: string; starts_at: string; ends_at: string; note: string };
export type Leave = { id: number; person: number; name: string; kind: string; kind_name: string; since: string; until: string; reason: string; status: "waiting" | "approved" | "refused" | "withdrawn"; status_name: string; answer: string };
export type Attendance = { id: number; name: string; role: string; is_in: boolean; days: number; hours: number; planned: number; missed: number; late: number; late_minutes: number; leave: number; on_time: number | null };
type Figures = { orders: number; completed: number; cancelled: number; cancelled_share: string | null; guests: number; sales: number; average: number | null; minutes: number | null; rating: number | null; ratings: number; tips: number; hours: number; per_hour: number | null };
type Work = { since: string; until: string; clock: Stint | null; figures: Figures | null; attendance: Attendance | null; times: Stint[]; shifts: Shift[]; leave: Leave[] };

export const hours = (minutes: number) => t("{minutes} h {minutes2} min", { minutes: Math.floor(minutes / 60), minutes2: String(minutes % 60).padStart(2, "0") });
export const days = (leave: Leave) => (leave.since === leave.until ? dayName(leave.since) : t("{since} to {until}", { since: dayName(leave.since, { day: "numeric", month: "short" }), until: dayName(leave.until) }));
export const LEAVE_TONE = { waiting: "accent", approved: "good", refused: "bad", withdrawn: "quiet" } as const;
const weekday = { weekday: "short", day: "numeric", month: "short" } as const;

/** A day and two times. When the second is not later, it means the next morning. */
export function SpanFields({ from, until, error }: { from?: string; until?: string | null; error: ApiError | null }) {
  return (
    <>
      <Field label={t("Day")} name="day" type="date" defaultValue={from ? dateOf(from) : ""} error={error} />
      <div className="grid grid-cols-2 gap-4">
        <Field label={t("From")} name="started_at" type="time" defaultValue={from ? timeOf(from) : ""} error={error} />
        <Field label={t("Until")} name="ended_at" type="time" defaultValue={until ? timeOf(until) : ""} error={error} />
      </div>
    </>
  );
}

export function span({ day, started_at, ended_at }: Record<string, string>) {
  const next = new Date(`${day}T12:00:00`);
  if (ended_at && started_at && ended_at <= started_at) next.setDate(next.getDate() + 1);
  const last = day && `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-${String(next.getDate()).padStart(2, "0")}`;
  return { started_at: `${day}T${started_at}`, ended_at: ended_at ? `${last}T${ended_at}` : null };
}

export function PauseField({ value = 0, error }: { value?: number; error: ApiError | null }) {
  return <Field label={t("Break, in minutes")} name="pause" type="number" inputMode="numeric" min={0} defaultValue={value} error={error} />;
}

export function MyWorkScreen() {
  const [period, setPeriod] = useState<Period>(thisWeek);
  const { data, error } = useLive<Work>(`my-work?since=${period.since}&until=${period.until}`, { keep: true });
  const [open, setOpen] = useState<"time" | "leave" | null>(null);
  const back = useAct((id: number) => post(`my-leave/${id}/take-back`));
  if (!data) return <Loading error={error} />;
  const close = () => setOpen(null);
  return (
    <>
      <PageHead title={t("My work")} />
      <Clock stint={data.clock} />
      <div className="grid gap-x-12 md:grid-cols-2">
        <Section title={t("My shifts")}>
          <Rows
            head={[t("Day"), t("From"), t("Until"), t("Note")]}
            rows={data.shifts.map((shift) => [dayName(shift.day, weekday), clock(shift.starts_at), clock(shift.ends_at), shift.note])}
            empty={t("Nothing is planned for you in the next 30 days.")}
          />
        </Section>
        <Section title={t("Leave")} side={<Button onClick={() => setOpen("leave")}>{t("Ask for leave")}</Button>}>
          {!data.leave.length && <p className="text-quiet">{t("You have not asked for any days.")}</p>}
          <ul className="divide-y divide-line rounded-lg border border-line bg-panel empty:hidden">
            {data.leave.map((leave) => (
              <li key={leave.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5">
                <span>
                  {days(leave)}, {said(leave.kind_name).toLowerCase()}
                  <span className="block text-base text-quiet">{leave.answer ? t("Answer: {answer}", { answer: leave.answer }) : leave.reason}</span>
                </span>
                <span className="flex items-center gap-3">
                  <Mark tone={LEAVE_TONE[leave.status]}>{said(leave.status_name)}</Mark>
                  {(leave.status === "waiting" || (leave.status === "approved" && leave.since > dateOf(new Date().toISOString()))) && (
                    <Button disabled={back.isPending} onClick={() => back.mutate(leave.id)} aria-label={t("Take back the leave from {since}", { since: dayName(leave.since) })}>
                      {t("Take back")}
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <Problem error={back.error} />
        </Section>
      </div>

      <PeriodPicker value={period} onChange={setPeriod} error={error} />
      <div className="grid gap-x-12 md:grid-cols-2">
        {data.figures && <MyFigures figures={data.figures} />}
        <Section title={t("My attendance")}>
          {data.attendance ? <AttendanceSum row={data.attendance} /> : <p className="text-quiet">{t("Nothing in these days.")}</p>}
        </Section>
      </div>
      <Section title={t("My times")} side={<Button onClick={() => setOpen("time")}>{t("Add a forgotten time")}</Button>}>
        <Times rows={data.times} empty={t("You did not clock in on these days.")} />
      </Section>
      {open === "time" && <ForgottenTime onClose={close} />}
      {open === "leave" && <AskLeave onClose={close} />}
    </>
  );
}

export function Times({ rows, named, act, empty }: { rows: Stint[]; named?: boolean; act?: (stint: Stint) => ReactNode; empty: string }) {
  return (
    <Rows
      head={[t("Day"), ...(named ? [t("Person")] : []), t("From"), t("Until"), t("Break"), t("Worked"), t("Note"), ...(act ? [""] : [])]}
      rows={rows.map((row) => [
        dayName(row.day, weekday),
        ...(named ? [row.name] : []),
        clock(row.started_at),
        row.ended_at ? clock(row.ended_at) : <Mark tone="good">{row.on_break ? t("On a break") : t("Still in")}</Mark>,
        row.pause ? t("{pause} min", { pause: row.pause }) : "",
        hours(row.minutes),
        <>
          {row.note}
          {row.added_later && <span className="text-quiet"> {t("(added later)")}</span>}
        </>,
        ...(act ? [act(row)] : []),
      ])}
      empty={empty}
    />
  );
}

/** Clock in and out, on another screen than My work. */
export function ClockCard() {
  const { data } = useLive<Work>("my-work");
  return data ? <Clock stint={data.clock} /> : null;
}

function Clock({ stint }: { stint: Stint | null }) {
  useTick(30_000);
  const [earlier, setEarlier] = useState(false);
  const go = useAct((to: "in" | "out" | "break" | "back") => post(`clock/${to === "back" ? "break" : to}`, to === "break" || to === "back" ? { on: to === "break" } : {}));
  // The server counted until its answer; the minutes since then are added here.
  const [seen, setSeen] = useState({ stint, at: Date.now() });
  if (seen.stint !== stint) setSeen({ stint, at: Date.now() });
  const minutes = stint ? stint.minutes + (stint.on_break ? 0 : Math.floor((Date.now() - seen.at) / 60_000)) : 0;
  return (
    <section aria-label={t("Clock")} className="mb-10 rounded-lg border border-line bg-panel px-5 py-4">
      {stint ? (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <p className="text-2xl font-semibold">
            {stint.on_break ? t("On a break") : t("You are in")}
            <span className="block text-base font-normal text-quiet">{t("Since {started_at}, {minutes} worked so far", { started_at: when(stint.started_at), minutes: hours(minutes) })}</span>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button kind="main" disabled={go.isPending} onClick={() => go.mutate("out")}>
              {t("Clock out")}
            </Button>
            <Button disabled={go.isPending} onClick={() => go.mutate(stint.on_break ? "back" : "break")}>
              {stint.on_break ? t("Back from the break") : t("Take a break")}
            </Button>
            <Button onClick={() => setEarlier(true)}>{t("I left earlier")}</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <p className="text-2xl font-semibold">{t("You are not clocked in")}</p>
          <Button kind="main" disabled={go.isPending} onClick={() => go.mutate("in")}>
            {t("Clock in")}
          </Button>
        </div>
      )}
      <div className="mt-3 empty:hidden">
        <Problem error={go.error} />
      </div>
      {earlier && stint && <LeftEarlier stint={stint} onClose={() => setEarlier(false)} />}
    </section>
  );
}

function LeftEarlier({ stint, onClose }: { stint: Stint; onClose: () => void }) {
  const out = useAct((values: Record<string, string>) => post("clock/out", { ended_at: span({ day: dateOf(stint.started_at), started_at: timeOf(stint.started_at), ended_at: values.ended_at! }).ended_at }), onClose);
  return (
    <Dialog title={t("When did you leave?")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => out.mutate(values)}>
        <p className="text-quiet">{t("You came at {started_at}. It goes in the audit log that you entered this later.", { started_at: when(stint.started_at) })}</p>
        <Field label={t("Left at")} name="ended_at" type="time" required error={out.error} />
        <Problem error={out.error} />
        <Actions onClose={onClose} busy={out.isPending} label={t("Clock out")} />
      </Form>
    </Dialog>
  );
}

function ForgottenTime({ onClose }: { onClose: () => void }) {
  const add = useAct((values: Record<string, string>) => post("my-times", { ...span(values), pause: Number(values.pause), note: values.note }), onClose);
  return (
    <Dialog title={t("Add a forgotten time")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => add.mutate(values)}>
        <p className="text-quiet">{t("For the last 14 days. Your Manager sees that it was added later.")}</p>
        <SpanFields error={add.error} />
        <PauseField error={add.error} />
        <Field label={t("Why was it not clocked?")} name="note" autoComplete="off" error={add.error} />
        <Problem error={add.error} />
        <Actions onClose={onClose} busy={add.isPending} label={t("Add")} />
      </Form>
    </Dialog>
  );
}

function AskLeave({ onClose }: { onClose: () => void }) {
  const ask = useAct((values: Record<string, string>) => post("my-leave", { ...values, until: values.until || values.since }), onClose);
  return (
    <Dialog title={t("Ask for leave")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => ask.mutate(values)}>
        <Choice label={t("Kind")} name="kind" error={ask.error}>
          <option value="yearly">{t("Yearly leave")}</option>
          <option value="sick">{t("Sick")}</option>
          <option value="unpaid">{t("Unpaid")}</option>
          <option value="other">{t("Other")}</option>
        </Choice>
        <div className="grid grid-cols-2 gap-4">
          <Field label={t("First day")} name="since" type="date" error={ask.error} />
          <Field label={t("Last day")} name="until" type="date" error={ask.error} />
        </div>
        <Field label={t("Reason")} name="reason" autoComplete="off" error={ask.error} hint={t("Your Manager reads this.")} />
        <Problem error={ask.error} />
        <Actions onClose={onClose} busy={ask.isPending} label={t("Ask")} />
      </Form>
    </Dialog>
  );
}

function MyFigures({ figures: f }: { figures: Figures }) {
  return (
    <Section title={t("My orders")}>
      <Sum
        parts={[
          [t("Orders"), f.orders],
          [t("Completed"), f.completed],
          [t("Cancelled"), f.cancelled ? `${f.cancelled} (${f.cancelled_share}%)` : 0],
          [t("Guests ordered for"), rupees(f.sales)],
          f.average !== null && [t("Average order"), rupees(f.average)],
          f.minutes !== null && [t("From order to table"), t("{minutes} min", { minutes: f.minutes })],
          f.rating !== null && [t("Stars from guests"), t("{rating} of 5, from {ratings}", { rating: f.rating, ratings: f.ratings })],
          f.tips > 0 && [t("Tips on my bills"), rupees(f.tips)],
          f.per_hour !== null && [t("In an hour of work"), rupees(f.per_hour)],
        ]}
      />
    </Section>
  );
}

function AttendanceSum({ row }: { row: Attendance }) {
  return (
    <Sum
      parts={[
        [t("Days worked"), row.days],
        [t("Hours"), row.hours],
        row.planned > 0 && [t("Shifts planned until now"), row.planned],
        row.missed > 0 && [t("Missed"), row.missed],
        row.late > 0 && [t("Late"), t("{late} times, {late_minutes} minutes", { late: row.late, late_minutes: row.late_minutes })],
        row.on_time !== null && [t("On time"), `${row.on_time}%`],
        row.leave > 0 && [t("Days of leave"), row.leave],
      ]}
    />
  );
}

