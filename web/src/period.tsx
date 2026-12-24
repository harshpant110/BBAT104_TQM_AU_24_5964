import type { ApiError } from "./api";
import { Button, Choice, Field } from "./ui";
import { t, workingDay } from "./words";

export const iso = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
export type Period = { since: string; until: string; step: "day" | "week" | "month" };

function presets(): [string, Period][] {
  const now = new Date(`${workingDay()}T12:00:00`);
  const day = (back: number) => iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back));
  const month = (back: number) => iso(new Date(now.getFullYear(), now.getMonth() - back, 1));
  const april = now.getFullYear() - (now.getMonth() < 3 ? 1 : 0); // the financial year starts on 1 April
  return [
    [t("Today"), { since: day(0), until: day(0), step: "day" }],
    [t("Yesterday"), { since: day(1), until: day(1), step: "day" }],
    [t("Last 7 days"), { since: day(6), until: day(0), step: "day" }],
    [t("Last 15 days"), { since: day(14), until: day(0), step: "day" }],
    [t("Last 30 days"), { since: day(29), until: day(0), step: "day" }],
    [t("Last 90 days"), { since: day(89), until: day(0), step: "week" }],
    [t("This week"), { since: day((now.getDay() + 6) % 7), until: day(0), step: "day" }],
    [t("This month"), { since: month(0), until: day(0), step: "day" }],
    [t("Last month"), { since: month(1), until: iso(new Date(now.getFullYear(), now.getMonth(), 0)), step: "day" }],
    [t("Last 12 months"), { since: month(11), until: day(0), step: "month" }],
    [t("This financial year"), { since: iso(new Date(april, 3, 1)), until: day(0), step: "month" }],
    [t("Last financial year"), { since: iso(new Date(april - 1, 3, 1)), until: iso(new Date(april, 2, 31)), step: "month" }],
  ];
}

const preset = (name: string) => presets().find(([one]) => one === t(name))![1];
export const thisWeek = () => preset("This week");
export const thisMonth = () => preset("This month");

type Picker = { value: Period; onChange: (period: Period) => void; error?: ApiError | null };

function Presets({ value, onChange }: Picker) {
  const all = presets();
  const now = all.find(([, one]) => one.since === value.since && one.until === value.until)?.[0] ?? "";
  return (
    <Choice label={t("Period")} name="period" value={now} onChange={(event) => event.target.value && onChange(all.find(([name]) => name === event.target.value)![1])}>
      <option value="">{t("Own dates")}</option>
      {all.map(([name]) => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
    </Choice>
  );
}

/** The same periods in a list, and two dates of one's own, where there is little room. */
export function PeriodChoice({ value, onChange, error }: Picker) {
  return (
    <div className="mb-4 grid gap-3 sm:grid-cols-3 print:hidden">
      <Presets value={value} onChange={onChange} />
      <Field label={t("From")} name="since" type="date" value={value.since} onChange={(event) => onChange({ ...value, since: event.target.value })} error={error} />
      <Field label={t("Until")} name="until" type="date" value={value.until} onChange={(event) => onChange({ ...value, until: event.target.value })} />
    </div>
  );
}

export function PeriodPicker({ value, onChange, error }: Picker) {
  return (
    <div className="mb-4 flex flex-wrap items-end gap-3 print:hidden">
      {/* On a phone the buttons would fill the whole screen. */}
      <div className="w-full md:hidden">
        <Presets value={value} onChange={onChange} />
      </div>
      <Field label={t("From")} name="since" type="date" value={value.since} onChange={(event) => onChange({ ...value, since: event.target.value })} error={error} />
      <Field label={t("Until")} name="until" type="date" value={value.until} onChange={(event) => onChange({ ...value, until: event.target.value })} />
      <div className="flex flex-wrap gap-2 max-md:hidden">
        {presets().map(([name, preset]) => {
          const on = preset.since === value.since && preset.until === value.until;
          return (
            <Button key={name} aria-pressed={on} className={on ? "bg-raised text-accent" : ""} onClick={() => onChange(preset)}>
              {name}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

