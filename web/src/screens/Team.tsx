import { type FormEvent, useState } from "react";
import { useSearchParams } from "react-router";
import type { Member, Team } from "../api";
import { useAct, useLive } from "../live";
import { iso } from "../period";
import { useMe } from "../session";
import { dayBefore } from "../stock";
import { say, sayWhy } from "../toast";
import { Button, Card, clock, dayName, Loading, Mark, PageHead, post, rupees, Skeleton, Tabs } from "../ui";
import { said, t } from "../words";
import { KIND, type Leave, STATUS, short, span } from "./Attendance";
import { Payroll } from "./Payroll";

type Tab = "staff" | "schedule" | "leave" | "payroll" | "performance";
const TABS: { value: Tab; name: string; needs: string }[] = [
  { value: "staff", name: t("Staff"), needs: "manage_team" },
  { value: "schedule", name: t("Schedule"), needs: "plan_staff" },
  { value: "leave", name: t("Leave"), needs: "plan_staff" },
  { value: "payroll", name: t("Payroll"), needs: "pay_wages" },
  { value: "performance", name: t("Performance"), needs: "plan_staff" },
];

export function TeamScreen() {
  const mine = useMe().permissions;
  const [query, setQuery] = useSearchParams();
  const tabs = TABS.filter((one) => mine.includes(one.needs));
  const tab = (tabs.find((one) => one.value === query.get("tab")) ?? tabs[0])?.value;
  return (
    <>
      <PageHead title={t("Team")} about={t("Staff directory, schedules, leave, payroll and performance")} />
      <div className="flex flex-col gap-6">
        {tab && <Tabs label={t("Team")} small value={tab} options={tabs} onChange={(next) => setQuery({ tab: next })} />}
        {tab === "staff" && <Directory />}
        {tab === "schedule" && <Schedule />}
        {tab === "leave" && <LeaveRequests />}
        {tab === "payroll" && <Payroll />}
        {tab === "performance" && <Performance />}
      </div>
    </>
  );
}

export const contactOf = (member: Member, between = " · ") => [member.email, member.phone].filter(Boolean).join(between) || "—";
const Nothing = ({ children }: { children: string }) => <p className="p-6 text-center text-sm text-muted-foreground">{children}</p>;

function Directory() {
  const { data, error } = useLive<Team>("team");
  if (!data) return error ? <Loading error={error} /> : <Skeleton className="h-64 rounded-xl!" />;
  return (
    <Card className="overflow-x-auto px-0!">
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            {[t("Name"), t("Role"), t("Contact"), t("Branch"), t("Status")].map((name) => (
              <th key={name} scope="col" className="px-4 py-3 font-medium">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {data.members.map((member) => (
            <tr key={member.id} className="text-muted-foreground *:px-4 *:py-3">
              <td className="font-medium text-foreground">{member.full_name}</td>
              <td>{said(member.role_name)}</td>
              <td>{contactOf(member)}</td>
              <td>{t("Main Branch")}</td>
              <td>{member.is_active ? <Mark>{t("Active")}</Mark> : <Mark tone="quiet">{t("Inactive")}</Mark>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

type Shift = { id: number; person: number; name: string; day: string; starts_at: string; ends_at: string; note: string };
type Plan = { people: { id: number; name: string }[]; shifts: Shift[] };
const later = (day: string, by: number) => {
  const date = new Date(`${day}T12:00:00`);
  date.setDate(date.getDate() + by);
  return iso(date);
};

/** Seven days of planned work, and a line above to plan more of it. */
function Schedule() {
  const [from, setFrom] = useState(() => iso(new Date()));
  const until = later(from, 6);
  const { data } = useLive<Plan>(`shifts?since=${from}&until=${until}`, { keep: true });
  const [ask, setAsk] = useState({ person: "", day: iso(new Date()), started_at: "09:00", ended_at: "17:00" });
  const add = useAct(
    () => {
      const { started_at, ended_at } = span(ask);
      return post("shifts", { person: Number(ask.person), starts_at: started_at, ends_at: ended_at });
    },
    () => say(t("Shift added")),
  );
  const remove = useAct((id: number) => post(`shifts/${id}/remove`));
  const field = (key: keyof typeof ask, label: string, type: string) => (
    <input type={type} aria-label={label} className="control" value={ask[key]} onChange={(event) => setAsk({ ...ask, [key]: event.target.value })} />
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ask.person) add.mutate(undefined, { onError: sayWhy });
    else say(t("Pick a staff member"), true);
  };
  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4">
        <form noValidate onSubmit={submit} className="grid gap-3 sm:grid-cols-5">
          <select
            aria-label={t("Staff")}
            className="control field h-[38px]"
            value={ask.person}
            onChange={(event) => setAsk({ ...ask, person: event.target.value })}
          >
            <option value="">{t("Staff…")}</option>
            {data?.people.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </select>
          {field("day", t("Day"), "date")}
          {field("started_at", t("From"), "time")}
          {field("ended_at", t("Until"), "time")}
          <Button type="submit" kind="main" disabled={add.isPending}>
            {t("Add shift")}
          </Button>
        </form>
      </Card>
      <div className="flex items-center gap-2 text-sm">
        <Button size="small" onClick={() => setFrom(later(from, -7))}>
          {t("← Prev")}
        </Button>
        <span className="text-muted-foreground" aria-live="polite">
          {short(from)} – {short(until)}
        </span>
        <Button size="small" onClick={() => setFrom(later(from, 7))}>
          {t("Next →")}
        </Button>
      </div>
      <Card className="divide-y divide-border px-2!">
        {!data && <Skeleton className="m-4 h-12" />}
        {data?.shifts.map((shift) => (
          <div key={shift.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
            <span className="font-medium">{shift.name}</span>
            <span className="text-muted-foreground">
              {short(shift.day)} · {clock(shift.starts_at)} – {clock(shift.ends_at)}
            </span>
            <Button
              size="small"
              disabled={remove.isPending}
              aria-label={t("Remove the shift of {name}, {day}", { name: shift.name, day: dayName(shift.day) })}
              onClick={() => remove.mutate(shift.id, { onError: sayWhy })}
            >
              {t("Remove")}
            </Button>
          </div>
        ))}
        {data && !data.shifts.length && <Nothing>{t("No shifts this week.")}</Nothing>}
      </Card>
    </div>
  );
}

function LeaveRequests() {
  const { data } = useLive<Leave[]>("leave");
  const decide = useAct(({ id, approve }: { id: number; approve: boolean }) => post(`leave/${id}/decide`, { approve }));
  return (
    <Card className="divide-y divide-border px-2!">
      {!data && <Skeleton className="m-4 h-12" />}
      {data?.map((one) => (
        <div key={one.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
          <div>
            <p className="font-medium">
              {one.name} · {KIND[one.kind]}
            </p>
            <p className="text-xs text-muted-foreground">{[`${short(one.since)} – ${short(one.until)}`, one.reason].filter(Boolean).join(" · ")}</p>
          </div>
          {one.status === "waiting" ? (
            <div className="flex gap-2">
              <Button
                size="small"
                kind="main"
                disabled={decide.isPending}
                aria-label={t("Approve the leave of {name}", { name: one.name })}
                onClick={() => decide.mutate({ id: one.id, approve: true }, { onError: sayWhy })}
              >
                {t("Approve")}
              </Button>
              <Button
                size="small"
                disabled={decide.isPending}
                aria-label={t("Reject the leave of {name}", { name: one.name })}
                onClick={() => decide.mutate({ id: one.id, approve: false }, { onError: sayWhy })}
              >
                {t("Reject")}
              </Button>
            </div>
          ) : (
            <span className="text-xs text-muted-foreground">{STATUS[one.status]}</span>
          )}
        </div>
      ))}
      {data && !data.length && <Nothing>{t("No leave requests.")}</Nothing>}
    </Card>
  );
}

type Performed = { id: number; name: string; orders: number; sales: number; tips: number; hours: number; per_hour: number | null };

function Performance() {
  const [since, setSince] = useState(() => dayBefore(29));
  const [until, setUntil] = useState(() => dayBefore(0));
  const { data, error } = useLive<Performed[]>(`staff-performance?since=${since}&until=${until}`, { keep: true, on: Boolean(since && until) });
  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-2">
        <input type="date" className="control w-40" aria-label={t("From date")} value={since} onChange={(event) => setSince(event.target.value)} />
        <input type="date" className="control w-40" aria-label={t("To date")} value={until} onChange={(event) => setUntil(event.target.value)} />
      </div>
      <Card className="overflow-x-auto p-4">
        {!data ? (
          error ? (
            <Loading error={error} />
          ) : (
            <Skeleton className="h-16" />
          )
        ) : (
          <table className="w-full text-sm whitespace-nowrap [&_:is(td,th):not(:last-child)]:pr-4">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="*:font-bold">
                <th scope="col" className="py-1">
                  {t("Staff")}
                </th>
                {[t("Orders"), t("Sales"), t("Tips"), t("Hours")].map((name) => (
                  <th key={name} scope="col">
                    {name}
                  </th>
                ))}
                <th scope="col" className="text-right">
                  {t("Sales / hour")}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.map((row) => (
                <tr key={row.id} className="border-t border-border">
                  <td className="py-1.5">{row.name}</td>
                  <td>{row.orders}</td>
                  <td>{rupees(row.sales)}</td>
                  <td>{rupees(row.tips)}</td>
                  <td>{row.hours}</td>
                  <td className="text-right">{row.per_hour === null ? "—" : rupees(row.per_hour)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
