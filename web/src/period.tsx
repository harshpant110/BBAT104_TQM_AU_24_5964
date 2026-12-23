import type { ApiError } from "./api";
import { Button, Field } from "./ui";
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
    [t("This week"), { since: day((now.getDay() + 6) % 7), until: day(0), step: "day" }],
    [t("This month"), { since: month(0), until: day(0), step: "day" }],
    [t("Last month"), { since: month(1), until: iso(new Date(now.getFullYear(), now.getMonth(), 0)), step: "day" }],
    [t("Last 12 months"), { since: month(11), until: day(0), step: "month" }],
    [t("This financial year"), { since: iso(new Date(april, 3, 1)), until: day(0), step: "month" }],
    [t("Last financial year"), { since: iso(new Date(april - 1, 3, 1)), until: iso(new Date(april, 2, 31)), step: "month" }],
  ];
}

export const thisWeek = () => presets()[2]![1];
export const thisMonth = () => presets()[3]![1];

export function PeriodPicker({ value, onChange, error }: { value: Period; onChange: (period: Period) => void; error?: ApiError | null }) {
  return (
    <div className="mb-4 flex flex-wrap items-end gap-3 print:hidden">
      <Field label={t("From")} name="since" type="date" value={value.since} onChange={(event) => onChange({ ...value, since: event.target.value })} error={error} />
      <Field label={t("Until")} name="until" type="date" value={value.until} onChange={(event) => onChange({ ...value, until: event.target.value })} />
      <div className="flex flex-wrap gap-2">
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

