import { useState } from "react";
import { Link } from "react-router";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { iso, type Period, PeriodPicker, thisWeek } from "../period";
import { useMe } from "../session";
import { Actions, Button, Choice, clock, dayName, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, Rows, Section, when } from "../ui";
import { said, t, timeOf } from "../words";
import { type Attendance, days, type Leave, LEAVE_TONE, PauseField, type Shift, span, SpanFields, type Stint, Times } from "./MyWork";

/* For whoever plans the staff: who is here, what they worked, their leave, and the plan. */

export type Now = { in: { id: number; name: string; role: string; since: string; on_break: boolean; too_long: boolean }[]; missing: { id: number; name: string; role: string; since: string }[] };
type Someone = { id: number; name: string; role_name: string; department: string };
type Overview = { now: Now; people: Someone[]; attendance: Attendance[]; times: Stint[]; count: number; waiting: Leave[]; leave: Leave[] };

export function NowList({ now }: { now: Now }) {
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
      {!now.in.length && !now.missing.length && <li className="px-4 py-2.5 text-quiet">{t("Nobody is clocked in.")}</li>}
      {now.missing.map((one) => (
        <li key={`m${one.id}`} className="flex flex-wrap justify-between gap-x-4 px-4 py-2.5">
          <span>
            {one.name} <span className="text-quiet">{said(one.role)}</span>
          </span>
          <span className="text-accent">{t("Should be here since {since}", { since: clock(one.since) })}</span>
        </li>
      ))}
      {now.in.map((one) => (
        <li key={one.id} className="flex flex-wrap justify-between gap-x-4 px-4 py-2.5">
          <span>
            {one.name} <span className="text-quiet">{said(one.role)}</span>
          </span>
          <span className={one.too_long ? "text-bad" : "text-quiet"}>
            {one.on_break && t("On a break, ")}
            {one.too_long ? t("In since {since}, probably forgot to clock out", { since: when(one.since) }) : t("in since {since}", { since: clock(one.since) })}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function StaffTimesScreen() {
  const me = useMe();
  const [period, setPeriod] = useState<Period>(thisWeek);
  const [person, setPerson] = useState("");
  const { data, error } = useLive<Overview>(`staff-times?since=${period.since}&until=${period.until}${person && `&person=${person}`}`, { keep: true });
  const [open, setOpen] = useState<{ what: "add" } | { what: "change" | "remove"; stint: Stint } | { what: "refuse"; leave: Leave } | null>(null);
  const approve = useAct((id: number) => post(`leave/${id}/decide`, { approve: true }));
  if (!data) return <Loading error={error} />;
  const close = () => setOpen(null);
  return (
    <>
      <PageHead title={t("Working times")}>
        <Button onClick={() => setOpen({ what: "add" })}>{t("Add a time")}</Button>
      </PageHead>
      <div className="grid gap-x-12 md:grid-cols-2">
        <Section title={t("Here now")}>
          <NowList now={data.now} />
        </Section>
        {data.waiting.length > 0 && (
          <Section title={t("Asking for leave")}>
            <ul className="divide-y divide-line rounded-lg border border-accent bg-panel">
              {data.waiting.map((leave) => (
                <li key={leave.id} className="px-4 py-3">
                  <p className="font-semibold">{leave.name}</p>
                  <p>
                    {days(leave)}, {said(leave.kind_name).toLowerCase()}
                  </p>
                  <p className="text-quiet">{leave.reason}</p>
                  {leave.person !== me.id ? (
                    <div className="mt-2 flex gap-2">
                      <Button kind="main" disabled={approve.isPending} onClick={() => approve.mutate(leave.id)} aria-label={t("Approve the leave of {name}", { name: leave.name })}>
                        {t("Approve")}
                      </Button>
                      <Button onClick={() => setOpen({ what: "refuse", leave })} aria-label={t("Refuse the leave of {name}", { name: leave.name })}>
                        {t("Refuse")}
                      </Button>
                    </div>
                  ) : (
                    <p className="text-quiet">{t("Someone else decides about this.")}</p>
                  )}
                </li>
              ))}
            </ul>
            <div className="mt-2 empty:hidden">
              <Problem error={approve.error} />
            </div>
          </Section>
        )}
      </div>

      <PeriodPicker value={period} onChange={setPeriod} error={error} />
      <div className="mb-6 max-w-xs">
        <Choice label={t("Person")} name="person" value={person} onChange={(event) => setPerson(event.target.value)}>
          <option value="">{t("Everyone")}</option>
          <People people={data.people} />
        </Choice>
      </div>
      <Section title={t("Attendance")}>
        <Rows
          head={[t("Person"), t("Days"), t("Hours"), t("Planned"), t("Missed"), t("Late"), t("On time"), t("Leave")]}
          right={[1, 2, 3, 4, 5, 6, 7]}
          rows={data.attendance.map((row) => [
            row.name,
            row.days,
            row.hours,
            row.planned || "",
            row.missed ? <span className="text-bad">{row.missed}</span> : "",
            row.late ? t("{late}, {late_minutes} min", { late: row.late, late_minutes: row.late_minutes }) : "",
            row.on_time === null ? "" : `${row.on_time}%`,
            row.leave || "",
          ])}
          empty={t("Nobody worked or was planned on these days.")}
        />
      </Section>
      {data.leave.length > 0 && (
        <Section title={t("Leave")}>
          <Rows
            head={[t("Person"), t("Days"), t("Kind"), t("Reason"), t("Answer")]}
            rows={data.leave.map((leave) => [leave.name, days(leave), said(leave.kind_name), leave.reason, <Mark tone={LEAVE_TONE[leave.status]}>{leave.answer ? `${said(leave.status_name)}: ${leave.answer}` : said(leave.status_name)}</Mark>])}
          />
        </Section>
      )}
      <Section title={t("Times")}>
        <Times
          rows={data.times}
          named
          empty={t("No times on these days.")}
          act={(stint) =>
            stint.person !== me.id && (
              <span className="flex gap-2">
                <Button onClick={() => setOpen({ what: "change", stint })} aria-label={t("Correct {name}, {day}", { name: stint.name, day: dayName(stint.day) })}>
                  {t("Correct")}
                </Button>
                <Button onClick={() => setOpen({ what: "remove", stint })} aria-label={t("Remove {name}, {day}", { name: stint.name, day: dayName(stint.day) })}>
                  {t("Remove")}
                </Button>
              </span>
            )
          }
        />
        {data.count > data.times.length && <p className="mt-2 text-quiet">{t("The newest {times} of {count}. Choose fewer days or one person to see the rest.", { times: data.times.length, count: data.count })}</p>}
      </Section>
      {open?.what === "add" && <TimeForm people={data.people.filter((one) => one.id !== me.id)} onClose={close} />}
      {open?.what === "change" && <TimeForm stint={open.stint} people={data.people} onClose={close} />}
      {open?.what === "remove" && <RemoveTime stint={open.stint} onClose={close} />}
      {open?.what === "refuse" && <Refuse leave={open.leave} onClose={close} />}
    </>
  );
}

function People({ people }: { people: Someone[] }) {
  return people.map((one) => (
    <option key={one.id} value={one.id}>
      {one.name}, {said(one.role_name)}
    </option>
  ));
}

function TimeForm({ stint, people, onClose }: { stint?: Stint; people: Someone[]; onClose: () => void }) {
  const save = useAct((values: Record<string, string>) => {
    const body = { ...span(values), pause: Number(values.pause), note: values.note };
    return stint ? call("PUT", `staff-times/${stint.id}`, body) : post("staff-times", { ...body, person: Number(values.person) });
  }, onClose);
  return (
    <Dialog title={stint ? t("Correct the time of {name}", { name: stint.name }) : t("Add a time")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        {!stint && (
          <Choice label={t("Person")} name="person" error={save.error}>
            <People people={people} />
          </Choice>
        )}
        <SpanFields from={stint?.started_at} until={stint?.ended_at} error={save.error} />
        <PauseField value={stint?.pause} error={save.error} />
        <Field label={t("Why")} name="note" autoComplete="off" error={save.error} hint={t("They can read it. The old times stay in the audit log.")} />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={stint ? t("Correct") : t("Add")} />
      </Form>
    </Dialog>
  );
}

function RemoveTime({ stint, onClose }: { stint: Stint; onClose: () => void }) {
  const remove = useAct((values: Record<string, string>) => post(`staff-times/${stint.id}/remove`, values), onClose);
  return (
    <Dialog title={t("Remove this time of {name}?", { name: stint.name })} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => remove.mutate(values)}>
        <p>
          {dayName(stint.day)}, {clock(stint.started_at)} {stint.ended_at && t("to {ended_at}", { ended_at: clock(stint.ended_at) })}
        </p>
        <Field label={t("Reason")} name="reason" autoComplete="off" error={remove.error} hint={t("This goes in the audit log.")} />
        <Problem error={remove.error} />
        <Actions onClose={onClose} busy={remove.isPending} label={t("Remove")} kind="danger" />
      </Form>
    </Dialog>
  );
}

function Refuse({ leave, onClose }: { leave: Leave; onClose: () => void }) {
  const refuse = useAct((values: Record<string, string>) => post(`leave/${leave.id}/decide`, { approve: false, answer: values.answer }), onClose);
  return (
    <Dialog title={t("Refuse the leave of {name}?", { name: leave.name })} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => refuse.mutate(values)}>
        <Field label={t("Why")} name="answer" autoComplete="off" error={refuse.error} hint={t("They can read it.")} />
        <Problem error={refuse.error} />
        <Actions onClose={onClose} busy={refuse.isPending} label={t("Refuse")} kind="danger" />
      </Form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- the plan

const move = (day: string, by: number) => {
  const date = new Date(`${day}T12:00:00`);
  date.setDate(date.getDate() + by);
  return iso(date);
};

/** One week: a row for each person, a column for each day. */
export function ShiftPlanScreen() {
  const [monday, setMonday] = useState(() => thisWeek().since);
  const week = Array.from({ length: 7 }, (_, i) => move(monday, i));
  const { data, error } = useLive<{ people: Someone[]; shifts: Shift[]; leave: Leave[] }>(`shifts?since=${monday}&until=${week[6]}`, { keep: true });
  const [open, setOpen] = useState<{ shift?: Shift; person?: Someone; day?: string } | null>(null);
  if (!data) return <Loading error={error} />;
  const people = data.people.toSorted((a, b) => a.department.localeCompare(b.department) || a.role_name.localeCompare(b.role_name) || a.name.localeCompare(b.name));
  return (
    <>
      <PageHead title={t("Shift plan")}>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => setMonday(move(monday, -7))} aria-label={t("The week before")}>
            ←
          </Button>
          <p className="min-w-44 text-center font-semibold" aria-live="polite">
            {t("{monday} to {week}", { monday: dayName(monday, { day: "numeric", month: "short" }), week: dayName(week[6]!) })}
          </p>
          <Button onClick={() => setMonday(move(monday, 7))} aria-label={t("The week after")}>
            →
          </Button>
          <Button kind="main" onClick={() => setOpen({})}>
            {t("Plan a shift")}
          </Button>
        </div>
      </PageHead>
      {people.length ? (
        <div className="overflow-x-auto rounded-lg border border-line bg-panel">
          <table className="w-full min-w-[54rem] table-fixed">
            <thead className="text-base text-quiet">
              <tr>
                <th scope="col" className="sticky left-0 z-10 w-40 bg-panel px-4 py-2.5 text-left font-medium">
                  {t("Person")}
                </th>
                {week.map((day) => (
                  <th key={day} scope="col" className="px-2 py-2.5 text-left font-medium">
                    {dayName(day, { weekday: "short", day: "numeric" })}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {people.map((person) => (
                <tr key={person.id} className="border-t border-line align-top">
                  <th scope="row" className="sticky left-0 z-10 bg-panel px-4 py-2 text-left font-medium">
                    {person.name}
                    <span className="block text-base font-normal text-quiet">{person.department || said(person.role_name)}</span>
                  </th>
                  {week.map((day) => {
                    const shifts = data.shifts.filter((shift) => shift.person === person.id && shift.day === day);
                    const away = data.leave.find((leave) => leave.person === person.id && leave.since <= day && day <= leave.until);
                    return (
                      <td key={day} className="px-1 py-2">
                        {away && <Mark tone="quiet">{said(away.kind_name)}</Mark>}
                        {shifts.map((shift) => (
                          <button
                            key={shift.id}
                            type="button"
                            onClick={() => setOpen({ shift })}
                            className="mb-1 block w-full rounded border border-line bg-raised px-2 py-1 text-left text-base tabular-nums hover:border-accent"
                            aria-label={t("{name}, {day}, {starts_at} to {ends_at}", { name: person.name, day: dayName(day), starts_at: clock(shift.starts_at), ends_at: clock(shift.ends_at) })}
                          >
                            {t("{starts_at} to {ends_at}", { starts_at: clock(shift.starts_at), ends_at: clock(shift.ends_at) })}
                            {shift.note && <span className="block text-quiet">{shift.note}</span>}
                          </button>
                        ))}
                        {!away && !shifts.length && (
                          <button type="button" onClick={() => setOpen({ person, day })} aria-label={t("Plan {name}, {day}", { name: person.name, day: dayName(day) })} className="min-h-11 w-full rounded border border-dashed border-line text-quiet hover:text-ink">
                            +
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-quiet">
          {t("There is nobody to plan yet. Add people under ")}
          <Link to="/team" className="underline">
            {t("Team")}
          </Link>
          .
        </p>
      )}
      {open && <ShiftForm {...open} people={people} onClose={() => setOpen(null)} />}
    </>
  );
}

function ShiftForm({ shift, person, day, people, onClose }: { shift?: Shift; person?: Someone; day?: string; people: Someone[]; onClose: () => void }) {
  const save = useAct((values: Record<string, string>) => {
    const { started_at, ended_at } = span(values);
    const body = { person: Number(values.person), starts_at: started_at, ends_at: ended_at, note: values.note };
    return shift ? call("PUT", `shifts/${shift.id}`, body) : post("shifts", body);
  }, onClose);
  const remove = useAct(() => post(`shifts/${shift!.id}/remove`), onClose);
  return (
    <Dialog title={shift ? t("Change a shift") : t("Plan a shift")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Choice label={t("Person")} name="person" defaultValue={shift?.person ?? person?.id} error={save.error}>
          <People people={people} />
        </Choice>
        <Field label={t("Day")} name="day" type="date" defaultValue={shift?.day ?? day} error={save.error} />
        <div className="grid grid-cols-2 gap-4">
          <Field label={t("From")} name="started_at" type="time" defaultValue={shift ? timeOf(shift.starts_at) : "10:00"} error={save.error} />
          <Field label={t("Until")} name="ended_at" type="time" defaultValue={shift ? timeOf(shift.ends_at) : "18:00"} error={save.error} />
        </div>
        <Field label={t("Note (optional)")} name="note" defaultValue={shift?.note} autoComplete="off" error={save.error} hint={t("Such as the section or a task.")} />
        <Problem error={save.error ?? remove.error} />
        <div className="flex flex-wrap justify-between gap-2">
          {shift ? (
            <Button kind="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
              {t("Take off the plan")}
            </Button>
          ) : (
            <span />
          )}
          <Actions onClose={onClose} busy={save.isPending} label={shift ? t("Save") : t("Plan")} />
        </div>
      </Form>
    </Dialog>
  );
}

