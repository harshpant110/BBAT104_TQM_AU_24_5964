import { useState } from "react";
import { Link } from "react-router";
import { useLive } from "../live";
import { iso, type Period, PeriodPicker, thisWeek } from "../period";
import { useMe } from "../session";
import { amount, num } from "../stock";
import { dayName, Field, Loading, Mark, PageHead, Rows, Section, Segments } from "../ui";

type Times = { tickets: number; minutes: number; late: number };
type Report = {
  dishes: { dish_id: number; dish: string; category: string; plates: number; portions: string; tickets: number }[];
  days: { day: string; plates: number; tickets: number }[];
  hours: { hour: number; plates: number; tickets: number }[];
  refused: number;
  performance: { all: Times | null; stations: (Times & { name: string; target_minutes: number })[] };
};
type Prep = {
  day: string;
  days: number;
  bookings: number;
  guests: number;
  dishes: { dish_id: number; dish: string; portions: number; has_recipe: boolean }[];
  items: { item_id: number; item: string; unit: string; is_made: boolean; needed: string; on_hand: string; short: string }[];
};

/** For the kitchen: what was cooked and when, and what to have ready for a day to come. No prices anywhere. */
export function KitchenReportScreen() {
  const [part, setPart] = useState<"cooked" | "prepare">("cooked");
  return (
    <>
      <PageHead title="Kitchen report">
        <Segments
          label="Which part"
          value={part}
          onChange={setPart}
          options={[
            { value: "cooked", name: "What was cooked" },
            { value: "prepare", name: "What to prepare" },
          ]}
        />
      </PageHead>
      {part === "cooked" ? <Cooked /> : <Prepare />}
    </>
  );
}

const clock = (hour: number) => `${String(hour).padStart(2, "0")}:00`;

function Cooked() {
  const [period, setPeriod] = useState<Period>(thisWeek);
  const { data, error } = useLive<Report>(`kitchen/report?since=${period.since}&until=${period.until}`, { keep: true });
  const plates = data?.dishes.reduce((sum, row) => sum + row.plates, 0) ?? 0;
  const all = data?.performance.all;
  const busiest = Math.max(1, ...(data?.hours.map((row) => row.plates) ?? []));
  return (
    <>
      <PeriodPicker value={period} error={error} onChange={setPeriod} />
      {!data ? (
        <Loading error={error} />
      ) : !plates ? (
        <p className="text-quiet">No tickets reached the kitchen in this time.</p>
      ) : (
        <>
          <p className="text-4xl font-semibold">{num(plates)} plates</p>
          <p className="mb-8 text-quiet">
            {all && `${all.tickets} tickets ready, ${num(all.minutes)} minutes each on average, ${all.late || "none"} late.`} {data.refused > 0 && `${data.refused} dishes were refused.`}
          </p>
          <div className="grid items-start gap-x-10 lg:grid-cols-2">
            <Section title="Dishes, the most wanted first">
              <Rows
                head={["Dish", "Plates", "Portions", "Tickets"]}
                right={[1, 2, 3]}
                rows={data.dishes.map((row) => [row.dish, row.plates, num(row.portions), row.tickets])}
              />
            </Section>
            <div>
              <Section title="Hour by hour">
                <ul className="grid gap-1.5">
                  {data.hours.map((row) => (
                    <li key={row.hour} className="grid grid-cols-[3.5rem_1fr_auto] items-center gap-3">
                      <span className="tabular-nums">{clock(row.hour)}</span>
                      <span className="h-3 rounded-r bg-bar" style={{ width: `${(100 * row.plates) / busiest}%` }} />
                      <span className="text-base text-quiet tabular-nums">{row.plates} plates</span>
                    </li>
                  ))}
                </ul>
              </Section>
              {data.performance.stations.length > 0 && (
                <Section title="Stations">
                  <Rows
                    head={["Station", "Tickets", "Minutes each", "Late"]}
                    right={[1, 2, 3]}
                    rows={data.performance.stations.map((row) => [row.name, row.tickets, num(row.minutes), row.late ? `${row.late}, over ${row.target_minutes} min` : ""])}
                  />
                </Section>
              )}
              {data.days.length > 1 && (
                <Section title="Day by day">
                  <Rows head={["Day", "Plates", "Tickets"]} right={[1, 2]} rows={data.days.map((row) => [dayName(row.day), row.plates, row.tickets])} />
                </Section>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}

function Prepare() {
  const sees = useMe().permissions.includes("see_stock");
  const [day, setDay] = useState(() => iso(new Date(Date.now() + 86_400_000)));
  const { data, error } = useLive<Prep>(`kitchen/prep-list?day=${day}`, { keep: true });
  return (
    <>
      <div className="mb-6 max-w-60">
        <Field label="For which day" name="day" type="date" min={iso(new Date())} value={day} onChange={(event) => event.target.value && setDay(event.target.value)} error={error} />
      </div>
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          <p className="mb-6 max-w-3xl text-quiet">
            {data.days ? `Going by the same weekday of the last weeks (${data.days} ${data.days === 1 ? "day" : "days"}). A guess, not a promise.` : "There is no same weekday in the last 4 weeks to go by yet."}{" "}
            {data.bookings > 0 && `${data.bookings} ${data.bookings === 1 ? "booking" : "bookings"} for ${data.guests} guests so far.`}
          </p>
          {data.dishes.length > 0 && (
            <div className="grid items-start gap-x-10 lg:grid-cols-2">
              <Section title="Dishes">
                <Rows head={["Dish", "Portions"]} right={[1]} rows={data.dishes.map((row) => [row.dish, row.portions])} />
              </Section>
              <Section title="What that takes">
                <Rows
                  head={["Item", "Needed", "In stock", "Missing"]}
                  right={[1, 2, 3]}
                  empty="No recipe is known for these dishes."
                  rows={data.items.map((row) => [
                    <span key="item">
                      {sees ? (
                        <Link to={`/stock/${row.item_id}`} className="underline decoration-line underline-offset-4">
                          {row.item}
                        </Link>
                      ) : (
                        row.item
                      )}{" "}
                      {row.is_made && <Mark tone="quiet">Made here</Mark>}
                    </span>,
                    amount(row.needed, row.unit),
                    amount(row.on_hand, row.unit),
                    Number(row.short) > 0 && (
                      <span key="short" className="text-bad">
                        {amount(row.short, row.unit)}
                      </span>
                    ),
                  ])}
                />
              </Section>
            </div>
          )}
        </>
      )}
    </>
  );
}
