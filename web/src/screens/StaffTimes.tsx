import { useState } from "react";
import { Link } from "react-router";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { iso, type Period, PeriodPicker, thisWeek } from "../period";
import { useMe } from "../session";
import { Actions, Button, Choice, clock, dayName, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, Rows, Section, when } from "../ui";
import { timeOf } from "../words";
import { type Attendance, days, type Leave, LEAVE_TONE, PauseField, type Shift, span, SpanFields, type Stint, Times } from "./MyWork";

/* For whoever plans the staff: who is here, what they worked, their leave, and the plan. */

export type Now = { in: { id: number; name: string; role: string; since: string; on_break: boolean; too_long: boolean }[]; missing: { id: number; name: string; role: string; since: string }[] };
type Someone = { id: number; name: string; role_name: string; department: string };
type Overview = { now: Now; people: Someone[]; attendance: Attendance[]; times: Stint[]; count: number; waiting: Leave[]; leave: Leave[] };

export function NowList({ now }: { now: Now }) {
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
      {!now.in.length && !now.missing.length && <li className="px-4 py-2.5 text-quiet">Nobody is clocked in.</li>}
      {now.missing.map((one) => (
        <li key={`m${one.id}`} className="flex flex-wrap justify-between gap-x-4 px-4 py-2.5">
          <span>
            {one.name} <span className="text-quiet">{one.role}</span>
          </span>
          <span className="text-accent">Should be here since {clock(one.since)}</span>
        </li>
      ))}
      {now.in.map((one) => (
        <li key={one.id} className="flex flex-wrap justify-between gap-x-4 px-4 py-2.5">
          <span>
            {one.name} <span className="text-quiet">{one.role}</span>
          </span>
          <span className={one.too_long ? "text-bad" : "text-quiet"}>
            {one.on_break && "On a break, "}
            {one.too_long ? `In since ${when(one.since)}, probably forgot to clock out` : `in since ${clock(one.since)}`}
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
      <PageHead title="Working times">
        <Button onClick={() => setOpen({ what: "add" })}>Add a time</Button>
      </PageHead>
      <div className="grid gap-x-12 md:grid-cols-2">
        <Section title="Here now">
          <NowList now={data.now} />
        </Section>
        {data.waiting.length > 0 && (
          <Section title="Asking for leave">
            <ul className="divide-y divide-line rounded-lg border border-accent bg-panel">
              {data.waiting.map((leave) => (
                <li key={leave.id} className="px-4 py-3">
                  <p className="font-semibold">{leave.name}</p>
                  <p>
                    {days(leave)}, {leave.kind_name.toLowerCase()}
                  </p>
                  <p className="text-quiet">{leave.reason}</p>
                  {leave.person !== me.id ? (
                    <div className="mt-2 flex gap-2">
                      <Button kind="main" disabled={approve.isPending} onClick={() => approve.mutate(leave.id)} aria-label={`Approve the leave of ${leave.name}`}>
                        Approve
                      </Button>
                      <Button onClick={() => setOpen({ what: "refuse", leave })} aria-label={`Refuse the leave of ${leave.name}`}>
                        Refuse
                      </Button>
                    </div>
                  ) : (
                    <p className="text-quiet">Someone else decides about this.</p>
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
        <Choice label="Person" name="person" value={person} onChange={(event) => setPerson(event.target.value)}>
          <option value="">Everyone</option>
          <People people={data.people} />
        </Choice>
      </div>
      <Section title="Attendance">
        <Rows
          head={["Person", "Days", "Hours", "Planned", "Missed", "Late", "On time", "Leave"]}
          right={[1, 2, 3, 4, 5, 6, 7]}
          rows={data.attendance.map((row) => [
            row.name,
            row.days,
            row.hours,
            row.planned || "",
            row.missed ? <span className="text-bad">{row.missed}</span> : "",
            row.late ? `${row.late}, ${row.late_minutes} min` : "",
            row.on_time === null ? "" : `${row.on_time}%`,
            row.leave || "",
          ])}
          empty="Nobody worked or was planned on these days."
        />
      </Section>
      {data.leave.length > 0 && (
        <Section title="Leave">
          <Rows
            head={["Person", "Days", "Kind", "Reason", "Answer"]}
            rows={data.leave.map((leave) => [leave.name, days(leave), leave.kind_name, leave.reason, <Mark tone={LEAVE_TONE[leave.status]}>{leave.answer ? `${leave.status_name}: ${leave.answer}` : leave.status_name}</Mark>])}
          />
        </Section>
      )}
      <Section title="Times">
        <Times
          rows={data.times}
          named
          empty="No times on these days."
          act={(stint) =>
            stint.person !== me.id && (
              <span className="flex gap-2">
                <Button onClick={() => setOpen({ what: "change", stint })} aria-label={`Correct ${stint.name}, ${dayName(stint.day)}`}>
                  Correct
                </Button>
                <Button onClick={() => setOpen({ what: "remove", stint })} aria-label={`Remove ${stint.name}, ${dayName(stint.day)}`}>
                  Remove
                </Button>
              </span>
            )
          }
        />
        {data.count > data.times.length && <p className="mt-2 text-quiet">The newest {data.times.length} of {data.count}. Choose fewer days or one person to see the rest.</p>}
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
      {one.name}, {one.role_name}
    </option>
  ));
}

function TimeForm({ stint, people, onClose }: { stint?: Stint; people: Someone[]; onClose: () => void }) {
  const save = useAct((values: Record<string, string>) => {
    const body = { ...span(values), pause: Number(values.pause), note: values.note };
    return stint ? call("PUT", `staff-times/${stint.id}`, body) : post("staff-times", { ...body, person: Number(values.person) });
  }, onClose);
  return (
    <Dialog title={stint ? `Correct the time of ${stint.name}` : "Add a time"} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        {!stint && (
          <Choice label="Person" name="person" error={save.error}>
            <People people={people} />
          </Choice>
        )}
        <SpanFields from={stint?.started_at} until={stint?.ended_at} error={save.error} />
        <PauseField value={stint?.pause} error={save.error} />
        <Field label="Why" name="note" autoComplete="off" error={save.error} hint="They can read it. The old times stay in the audit log." />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={stint ? "Correct" : "Add"} />
      </Form>
    </Dialog>
  );
}

function RemoveTime({ stint, onClose }: { stint: Stint; onClose: () => void }) {
  const remove = useAct((values: Record<string, string>) => post(`staff-times/${stint.id}/remove`, values), onClose);
  return (
    <Dialog title={`Remove this time of ${stint.name}?`} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => remove.mutate(values)}>
        <p>
          {dayName(stint.day)}, {clock(stint.started_at)} {stint.ended_at && `to ${clock(stint.ended_at)}`}
        </p>
        <Field label="Reason" name="reason" autoComplete="off" error={remove.error} hint="This goes in the audit log." />
        <Problem error={remove.error} />
        <Actions onClose={onClose} busy={remove.isPending} label="Remove" kind="danger" />
      </Form>
    </Dialog>
  );
}

function Refuse({ leave, onClose }: { leave: Leave; onClose: () => void }) {
  const refuse = useAct((values: Record<string, string>) => post(`leave/${leave.id}/decide`, { approve: false, answer: values.answer }), onClose);
  return (
    <Dialog title={`Refuse the leave of ${leave.name}?`} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => refuse.mutate(values)}>
        <Field label="Why" name="answer" autoComplete="off" error={refuse.error} hint="They can read it." />
        <Problem error={refuse.error} />
        <Actions onClose={onClose} busy={refuse.isPending} label="Refuse" kind="danger" />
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
      <PageHead title="Shift plan">
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => setMonday(move(monday, -7))} aria-label="The week before">
            ←
          </Button>
          <p className="min-w-44 text-center font-semibold" aria-live="polite">
            {dayName(monday, { day: "numeric", month: "short" })} to {dayName(week[6]!)}
          </p>
          <Button onClick={() => setMonday(move(monday, 7))} aria-label="The week after">
            →
          </Button>
          <Button kind="main" onClick={() => setOpen({})}>
            Plan a shift
          </Button>
        </div>
      </PageHead>
      {people.length ? (
        <div className="overflow-x-auto rounded-lg border border-line bg-panel">
          <table className="w-full min-w-[54rem] table-fixed text-left">
            <thead className="text-base text-quiet">
              <tr>
                <th scope="col" className="sticky left-0 z-10 w-40 bg-panel px-4 py-2.5 font-medium">
                  Person
                </th>
                {week.map((day) => (
                  <th key={day} scope="col" className="px-2 py-2.5 font-medium">
                    {dayName(day, { weekday: "short", day: "numeric" })}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {people.map((person) => (
                <tr key={person.id} className="border-t border-line align-top">
                  <th scope="row" className="sticky left-0 z-10 bg-panel px-4 py-2 font-medium">
                    {person.name}
                    <span className="block text-base font-normal text-quiet">{person.department || person.role_name}</span>
                  </th>
                  {week.map((day) => {
                    const shifts = data.shifts.filter((shift) => shift.person === person.id && shift.day === day);
                    const away = data.leave.find((leave) => leave.person === person.id && leave.since <= day && day <= leave.until);
                    return (
                      <td key={day} className="px-1 py-2">
                        {away && <Mark tone="quiet">{away.kind_name}</Mark>}
                        {shifts.map((shift) => (
                          <button
                            key={shift.id}
                            type="button"
                            onClick={() => setOpen({ shift })}
                            className="mb-1 block w-full rounded border border-line bg-raised px-2 py-1 text-left text-base tabular-nums hover:border-accent"
                            aria-label={`${person.name}, ${dayName(day)}, ${clock(shift.starts_at)} to ${clock(shift.ends_at)}`}
                          >
                            {clock(shift.starts_at)} to {clock(shift.ends_at)}
                            {shift.note && <span className="block text-quiet">{shift.note}</span>}
                          </button>
                        ))}
                        {!away && !shifts.length && (
                          <button type="button" onClick={() => setOpen({ person, day })} aria-label={`Plan ${person.name}, ${dayName(day)}`} className="min-h-11 w-full rounded border border-dashed border-line text-quiet hover:text-ink">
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
          There is nobody to plan yet. Add people under{" "}
          <Link to="/team" className="underline">
            Team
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
    <Dialog title={shift ? "Change a shift" : "Plan a shift"} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Choice label="Person" name="person" defaultValue={shift?.person ?? person?.id} error={save.error}>
          <People people={people} />
        </Choice>
        <Field label="Day" name="day" type="date" defaultValue={shift?.day ?? day} error={save.error} />
        <div className="grid grid-cols-2 gap-4">
          <Field label="From" name="started_at" type="time" defaultValue={shift ? timeOf(shift.starts_at) : "10:00"} error={save.error} />
          <Field label="Until" name="ended_at" type="time" defaultValue={shift ? timeOf(shift.ends_at) : "18:00"} error={save.error} />
        </div>
        <Field label="Note (optional)" name="note" defaultValue={shift?.note} autoComplete="off" error={save.error} hint="Such as the section or a task." />
        <Problem error={save.error ?? remove.error} />
        <div className="flex flex-wrap justify-between gap-2">
          {shift ? (
            <Button kind="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
              Take off the plan
            </Button>
          ) : (
            <span />
          )}
          <Actions onClose={onClose} busy={save.isPending} label={shift ? "Save" : "Plan"} />
        </div>
      </Form>
    </Dialog>
  );
}
