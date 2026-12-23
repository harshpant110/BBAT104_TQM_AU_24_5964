import { useState } from "react";
import { Link, useParams } from "react-router";
import type { DayReport } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { Actions, Button, dayName, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, Ranked, rupees, Section, when } from "../ui";
import { CancelledTable, Collected, DiscountTables, OrderFigures, RefundTable, Revenue } from "./Reports";
import { ClosedTills } from "./Till";
import { said, t } from "../words";

export function DaysScreen() {
  const { data, error } = useLive<{ today: string; days: { day: string; is_closed: boolean; revenue: number }[] }>("days");
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead title={t("Days")} />
      <p className="mb-5 text-quiet">{t("A closed day cannot change any more. Close each day once every till is counted and checked.")}</p>
      <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
        {data.days.map((day) => (
          <li key={day.day}>
            <Link to={`/days/${day.day}`} className="flex items-center gap-4 px-4 py-3 hover:bg-raised">
              <span className="flex-1 font-semibold">
                {day.day === data.today ? t("Today") : dayName(day.day, { weekday: "short", day: "numeric", month: "long" })}
              </span>
              <Mark tone={day.is_closed ? "good" : day.day === data.today ? "plain" : "accent"}>{day.is_closed ? t("Closed") : day.day === data.today ? t("Running") : t("Not closed")}</Mark>
              <span className="w-28 text-right font-semibold tabular-nums">{rupees(day.revenue)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Everything that happened on one day, and the button that closes it. */
export function DayScreen() {
  const { day = "" } = useParams();
  const me = useMe();
  const { data, error } = useLive<DayReport>(`days/${day}`);
  const [reopening, setReopening] = useState(false);
  if (!data) return <Loading error={error} />;
  const canClose = me.permissions.includes("close_day");
  return (
    <>
      <PageHead title={dayName(data.day, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}>
        <Mark tone={data.is_closed ? "good" : "plain"}>{data.is_closed ? t("Closed") : t("Not closed")}</Mark>
      </PageHead>
      {!data.is_closed && canClose && <Close report={data} />}
      {data.history.length > 0 && (
        <ul className="mb-8 grid gap-1 text-quiet">
          {data.history.map((close) => (
            <li key={close.id}>
              {t("Closed by {closed_by}, {closed_at}{note}{reopened_at}", { closed_by: close.closed_by, closed_at: when(close.closed_at), note: close.note && `: “${close.note}”`, reopened_at: close.reopened_at && t(". Opened again by {reopened_by}, {reopened_at}: “{reopen_reason}”", { reopened_by: close.reopened_by, reopened_at: when(close.reopened_at), reopen_reason: close.reopen_reason }) })}
            </li>
          ))}
        </ul>
      )}
      {data.is_closed && canClose && (
        <div className="mb-8">
          {data.reopen_asked ? <p className="text-accent">{t("The Owner is asked to open this day again.")}</p> : <Button onClick={() => setReopening(true)}>{t("Ask to open this day again")}</Button>}
        </div>
      )}
      <div className="mb-10 grid gap-x-12 gap-y-8 md:grid-cols-2">
        <Revenue figures={data.figures} />
        <Collected figures={data.figures} />
      </div>
      <Section title={t("Tills")}>
        <ClosedTills tills={data.tills.filter((till) => till.status === "closed")} />
      </Section>
      {data.expenses.total > 0 && (
        <Section title={t("Expenses, {total}", { total: rupees(data.expenses.total) })}>
          <Ranked rows={data.expenses.categories.map((row) => ({ name: row.name, value: row.amount }))} />
        </Section>
      )}
      <Section title={t("Discounts")}>
        <DiscountTables discounts={data.discounts} />
      </Section>
      <Section title={t("Refunds")}>
        <RefundTable refunds={data.refunds} />
      </Section>
      <Section title={t("Cancelled bills")}>
        <CancelledTable cancelled={data.cancelled} />
      </Section>
      <Section title={t("Orders")}>
        <OrderFigures orders={data.orders} />
      </Section>
      {reopening && <Reopen day={day} onClose={() => setReopening(false)} />}
    </>
  );
}

function Close({ report }: { report: DayReport }) {
  const { open } = report;
  const close = useAct((values: Record<string, string>) => post(`days/${report.day}/close`, { note: values.note ?? "" }));
  const blocked = open.tills.length > 0 || open.requests > 0;
  const loose = open.unpaid_bills > 0 || open.open_orders > 0;
  return (
    <section aria-label={t("Close the day")} className="mb-10 rounded-lg border border-line bg-panel p-5">
      <h2 className="mb-3">{t("Close the day")}</h2>
      <ul className="mb-4 grid gap-1">
        {open.tills.map((till) => (
          <li key={till}>
            {t("{till} is not closed. ", { till: said(till) })}
            <Link to="/tills" className="text-accent underline">
              {t("Tills")}
            </Link>
          </li>
        ))}
        {open.requests > 0 && (
          <li>
            {t("{requests} {requests2} for an answer. ", { requests: open.requests, requests2: open.requests === 1 ? t("request waits") : t("requests wait") })}
            <Link to="/approvals" className="text-accent underline">
              {t("Approvals")}
            </Link>
          </li>
        )}
        {open.unpaid_bills > 0 && <li>{t("{unpaid_bills} {bills} not fully paid.", { unpaid_bills: open.unpaid_bills, bills: open.unpaid_bills === 1 ? t("bill is") : t("bills are") })}</li>}
        {open.open_orders > 0 && <li>{t("{open_orders} {orders} still open.", { open_orders: open.open_orders, orders: open.open_orders === 1 ? t("order is") : t("orders are") })}</li>}
        {!blocked && !loose && <li className="text-good">{t("Every till is checked, every bill is paid and no order is open.")}</li>}
      </ul>
      {!blocked && (
        <Form className="grid max-w-md gap-4" onSubmit={(values) => close.mutate(values)}>
          <Field label={loose ? t("Why you close it anyway") : t("Note (optional)")} name="note" autoComplete="off" error={close.error} />
          <Problem error={close.error} />
          <div>
            <Button type="submit" kind="main" disabled={close.isPending}>
              {t("Close the day")}
            </Button>
          </div>
        </Form>
      )}
    </section>
  );
}

function Reopen({ day, onClose }: { day: string; onClose: () => void }) {
  const ask = useAct((values: Record<string, string>) => post(`days/${day}/ask-to-reopen`, { reason: values.reason }), onClose);
  return (
    <Dialog title={t("Ask to open this day again")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => ask.mutate(values)}>
        <Field label={t("Reason")} name="reason" autoComplete="off" error={ask.error} hint={t("The Owner decides. The first closing stays in the records.")} />
        <Problem error={ask.error} />
        <Actions onClose={onClose} busy={ask.isPending} label={t("Ask the Owner")} />
      </Form>
    </Dialog>
  );
}

