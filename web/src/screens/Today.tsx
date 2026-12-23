import type { ReactNode } from "react";
import { Link } from "react-router";
import type { DayReport } from "../api";
import { useAlerts, useLive } from "../live";
import { useMe } from "../session";
import { dayName, Loading, PageHead } from "../ui";
import { Collected, Revenue } from "./Reports";

type Now = {
  orders: Record<"open" | "takeaway" | "closed" | "cancelled", number>;
  tables: Record<"all" | "busy" | "free" | "blocked", number>;
  kitchen: Record<"new" | "cooking" | "ready" | "late" | "plates", number>;
};

/** The running service and the day's money on one page, for the Manager and the Owner. */
export function TodayScreen() {
  const me = useMe();
  const can = (code: string) => me.permissions.includes(code);
  const now = useLive<Now>("today", { on: can("watch_service") });
  const days = useLive<{ today: string }>("days");
  const day = days.data?.today;
  const money = useLive<DayReport>(`days/${day}`, { on: Boolean(day) && can("see_sales") });
  const waiting = useAlerts().filter((alert) => alert.kind === "approval");
  if (!day) return <Loading error={days.error} />;
  return (
    <>
      <PageHead title="Today">
        <p className="text-quiet">{dayName(day, { weekday: "long", day: "numeric", month: "long" })}</p>
      </PageHead>
      {waiting.length > 0 && (
        <section aria-label="Waiting for you" className="mb-8 rounded-lg border border-accent bg-panel p-4">
          <h2 className="mb-2">
            {waiting.length} {waiting.length === 1 ? "decision waits" : "decisions wait"} for you
          </h2>
          <ul className="grid gap-1">
            {waiting.map((alert) => (
              <li key={alert.key}>
                <Link to={alert.to} className="text-accent underline">
                  {alert.text}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {now.data && (
        <div className="mb-10 grid gap-px overflow-hidden rounded-lg border border-line bg-line lg:grid-cols-3">
          <Board title="Tables" to="/tables" big={`${now.data.tables.busy} of ${now.data.tables.all} busy`}>
            {now.data.tables.free} free{now.data.tables.blocked > 0 && `, ${now.data.tables.blocked} blocked`}
          </Board>
          <Board title="Orders" to="/orders" big={`${now.data.orders.open} open`}>
            {now.data.orders.takeaway > 0 && `${now.data.orders.takeaway} takeaway, `}
            {now.data.orders.closed} completed, {now.data.orders.cancelled} cancelled today
          </Board>
          <Board title="Kitchen" big={`${now.data.kitchen.plates} to make`} alarm={now.data.kitchen.late > 0 && `${now.data.kitchen.late} late`}>
            {now.data.kitchen.new} new, {now.data.kitchen.cooking} cooking, {now.data.kitchen.ready} ready
          </Board>
        </div>
      )}
      {money.data && (
        <div className="grid gap-x-12 gap-y-8 md:grid-cols-2">
          <Revenue figures={money.data.figures} />
          <Collected figures={money.data.figures} />
        </div>
      )}
    </>
  );
}

function Board({ title, to, big, alarm, children }: { title: string; to?: string; big: string; alarm?: string | false; children: ReactNode }) {
  const content = (
    <>
      <span className="block font-medium text-quiet">{title}</span>
      <span className="block text-3xl font-semibold">
        {big} {alarm && <span className="text-xl text-bad">{alarm}</span>}
      </span>
      <span className="block text-quiet">{children}</span>
    </>
  );
  return to ? (
    <Link to={to} className="bg-panel p-4 hover:bg-raised">
      {content}
    </Link>
  ) : (
    <div className="bg-panel p-4">{content}</div>
  );
}
