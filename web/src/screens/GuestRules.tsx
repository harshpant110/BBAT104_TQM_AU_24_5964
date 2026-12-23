import { call } from "../api";
import { useAct, useLive } from "../live";
import { Check, Field, Form, inRupees, Loading, MoneyField, PageHead, paise, Problem } from "../ui";
import { Saved } from "./Rules";

const SWITCHES = [
  ["Bookings", "online_bookings", "Guests can book a table on the website", "Only while the table has an hour free before and after."],
  ["", "bookings_wait", "Someone here accepts each booking first", "Otherwise a free table is booked at once."],
  ["", "booking_emails", "Send guests a confirmation by email", "Only to guests who give an address, and only once email is set up."],
  ["", "booking_reminders", "Remind guests by email before they come", ""],
  ["At the table", "table_ordering", "Guests can order and pay on their phone at the table", "They scan the code on the table after your waiter has opened it."],
  ["", "first_table_order_waits", "A waiter accepts the first order of each table", "Later orders go straight to the kitchen."],
  ["Takeaway", "online_takeaway", "Guests can order takeaway on the website", "Only during your opening hours."],
  ["", "takeaway_waits", "Someone here accepts each takeaway order first", "Guests pay after you accept, so nobody has to be paid back."],
] as const;
type Rules = Record<(typeof SWITCHES)[number][1], boolean> & { reminder_hours: number; smallest_takeaway: number };

/** What guests can do by themselves. */
export function GuestRulesScreen() {
  const { data, error } = useLive<Rules>("guest-rules");
  const save = useAct((values: Record<string, string>) =>
    call("PUT", "guest-rules", {
      ...Object.fromEntries(SWITCHES.map(([, code]) => [code, code in values])),
      reminder_hours: Number(values.reminder_hours),
      smallest_takeaway: values.smallest_takeaway ? paise(values.smallest_takeaway) : 0,
    }),
  );
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead title="Online ordering" />
      <Form className="max-w-xl" onSubmit={(values) => save.mutate(values)}>
        {SWITCHES.map(([title, code, label, hint]) => (
          <div key={code} className={title ? "mt-8 first:mt-0" : "border-t border-line"}>
            {title && <h2 className="mb-1">{title}</h2>}
            <Check name={code} label={label} hint={hint} defaultChecked={data[code]} />
          </div>
        ))}
        <div className="my-8 grid gap-4 sm:grid-cols-2">
          <Field label="Hours before a booking to remind" name="reminder_hours" type="number" min={1} max={72} defaultValue={data.reminder_hours} error={save.error} />
          <MoneyField label="Smallest takeaway order" name="smallest_takeaway" defaultValue={inRupees(data.smallest_takeaway)} error={save.error} hint="Before GST. Empty or 0 means any order." />
        </div>
        <div className="grid gap-4">
          <Problem error={save.error} />
          <Saved label="Save" busy={save.isPending} done={save.isSuccess} />
        </div>
      </Form>
    </>
  );
}
