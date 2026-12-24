import { useState } from "react";
import { Link } from "react-router";
import { useLive, useTick } from "../live";
import { linkLook } from "../sheet";
import { amount } from "../stock";
import { useMe } from "../session";
import { clock, Loading, PageHead, Rows, Section } from "../ui";
import { SoldOutList } from "./Kitchen";
import { ClockCard } from "./MyWork";
import { forHowLong } from "./Tables";
import { said, t } from "../words";

type Home = {
  now: string;
  stations: { name: string; new: number; cooking: number; ready: number; late: number }[];
  late: { number: number; place: string; station: string; sent_at: string; dishes: string[] }[];
  waiting: { order_id: number; place: string; dishes: string[]; since: string }[];
  items: { id: number; name: string; unit: string; on_hand: string; lowest: string | null; is_low: boolean }[] | null;
  waste: { entry_id: number; item: string; amount: string; unit: string; why: string; by: string; at: string }[] | null;
};

/** The whole kitchen on one page: work at the stations, food that gets cold, and what runs low. */
export function KitchenTodayScreen() {
  useTick(10_000);
  const can = useMe().permissions;
  const { data, error, dataUpdatedAt } = useLive<Home>("kitchen/home");
  const [text, setText] = useState("");
  if (!data) return <Loading error={error} />;
  const now = Date.parse(data.now) + Date.now() - dataUpdatedAt; // this device's own clock may be wrong
  const low = data.items?.filter((item) => item.is_low) ?? [];
  const wanted = text.trim().toLowerCase();
  const found = data.items?.filter((item) => item.name.toLowerCase().includes(wanted)) ?? [];
  const stock = (rows: NonNullable<Home["items"]>, empty: string) => (
    <Rows head={[t("Item"), t("In stock"), t("At least")]} right={[1, 2]} empty={empty} rows={rows.map((item) => [<Link to={`/stock/${item.id}`} className="underline decoration-line underline-offset-4">{item.name}</Link>, <span className={item.is_low ? "font-semibold text-bad" : ""}>{amount(item.on_hand, item.unit)}</span>, amount(item.lowest, item.unit)])} />
  );
  return (
    <>
      <PageHead title={t("Kitchen today")}>
        <Link to="/kitchen" className={linkLook}>
          {t("Open the tickets")}
        </Link>
      </PageHead>
      {can.includes("keep_time") && <ClockCard />}
      <Section title={t("Plates at each station")}>
        <Rows
          head={[t("Station"), t("New"), t("Cooking"), t("Ready"), t("Late")]}
          right={[1, 2, 3, 4]}
          rows={data.stations.map((row) => [row.name, row.new, row.cooking, row.ready, row.late ? <span className="font-semibold text-bad">{row.late} {row.late === 1 ? t("ticket") : t("tickets")}</span> : "–"])}
        />
      </Section>
      {data.late.length > 0 && (
        <Section title={t("Late tickets")}>
          <ul className="divide-y divide-line rounded-lg border border-bad bg-panel">
            {data.late.map((ticket) => (
              <li key={ticket.number} className="flex items-center justify-between gap-4 px-4 py-3">
                <span>
                  <span className="block font-semibold">{[t("KOT {number}", { number: ticket.number }), said(ticket.place), ticket.station].filter(Boolean).join(", ")}</span>
                  <span className="block text-quiet">{ticket.dishes.join(", ")}</span>
                </span>
                <span className="font-semibold whitespace-nowrap text-bad">{forHowLong(ticket.sent_at)}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title={t("Waiting to be picked up")}>
        {data.waiting.length === 0 ? (
          <p className="text-quiet">{t("Nothing is waiting.")}</p>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
            {data.waiting.map((row) => {
              const minutes = Math.max(0, Math.floor((now - Date.parse(row.since)) / 60_000));
              return (
                <li key={row.order_id} className="flex items-center justify-between gap-4 px-4 py-3">
                  <span>
                    <span className="block font-semibold">{said(row.place)}</span>
                    <span className="block text-quiet">{row.dishes.join(", ")}</span>
                  </span>
                  <span className={minutes >= 5 ? "font-semibold whitespace-nowrap text-bad" : "whitespace-nowrap"}>{minutes ? forHowLong(row.since) : t("just now")}</span>
                </li>
              );
            })}
          </ul>
        )}
      </Section>
      {data.items && (
        <>
          <Section title={t("Running low")}>{stock(low, t("Nothing runs low."))}</Section>
          <Section title={t("Thrown away today")}>
            <Rows
              head={[t("What"), t("How much"), t("Why"), t("Who")]}
              right={[1]}
              empty={t("Nothing was thrown away today.")}
              rows={data.waste!.map((row) => [<Link to={`/stock-log/${row.entry_id}`} className="underline decoration-line underline-offset-4">{row.item}</Link>, amount(row.amount, row.unit), said(row.why), `${row.by}, ${clock(row.at)}`])}
            />
          </Section>
          <Section title={t("In stock")}>
            {data.items.length > 10 && <input type="search" className="control mb-3" aria-label={t("Search the stock")} placeholder={t("Search the stock")} value={text} onChange={(event) => setText(event.target.value)} />}
            {stock(found, data.items.length ? t("No item fits.") : t("Nothing is kept in stock yet."))}
          </Section>
        </>
      )}
      {can.includes("mark_availability") && (
        <Section title={t("Dishes on and off sale")}>
          <SoldOutList few />
        </Section>
      )}
    </>
  );
}

