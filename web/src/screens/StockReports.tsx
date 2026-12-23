import { useState } from "react";
import { Link } from "react-router";
import { useLive } from "../live";
import { type Period, PeriodPicker, thisMonth } from "../period";
import { useMe } from "../session";
import { SheetLinks } from "../sheet";
import { amount, num } from "../stock";
import { dayName, Loading, Mark, PageHead, Ranked, Rows, rupees, Section, Segments } from "../ui";
import { t } from "../words";

type Part = "stock" | "waste" | "food" | "production";
/** Without a right to see costs, value, total and the lists by reason and person are left out. */
type StockReport = {
  rows: { item_id: number; item: string; unit: string; opening: string; received: string; made: string; used: string; sold: string; wasted: string; corrected: string; closing: string; value?: number | null }[];
  waste: { total?: number; items: { item_id: number; item: string; unit: string; amount: string; cost?: number; is_known?: boolean }[]; reasons?: { name: string; cost: number }[]; people?: { name: string; cost: number }[] };
};
type FoodCost = { revenue: number; cost: number; share: string | null; waste: number; dishes: { dish_id: number; dish: string; sold: number; sales: number; cost: number; share: string | null; margin: number }[]; unknown: string[] };
type Production = {
  entries: number;
  products: { item_id: number; item: string; unit: string; good: string; rejected: string; planned: string | null; yield: string | null; failed: number; unchecked: number; per_100: { item: string; unit: string; used: string; recipe: string | null }[] }[];
  ingredients: { item_id: number; item: string; unit: string; used: string; expected: string | null }[];
  days: { day: string; item: string; unit: string; good: string; rejected: string }[];
};

/** What the stock did in a period. Every figure comes from the same moves. */
export function StockReportsScreen() {
  const may = useMe().permissions;
  const [part, setPart] = useState<Part>("stock");
  const [period, setPeriod] = useState<Period>(thisMonth);
  const query = `since=${period.since}&until=${period.until}`;
  const parts: { value: Part; name: string }[] = [
    { value: "stock", name: t("Stock") },
    { value: "waste", name: t("Waste") },
    ...(may.includes("manage_stock") || may.includes("see_sales") ? [{ value: "food" as const, name: t("Food cost") }] : []),
    { value: "production", name: t("Production") },
  ];
  return (
    <>
      <PageHead title={t("Stock reports")}>{may.includes("manage_stock") && (part === "stock" || part === "waste") && <SheetLinks all={`stock/files/${part === "stock" ? "report" : "waste"}`} query={query} />}</PageHead>
      <PeriodPicker value={period} onChange={setPeriod} />
      <div className="mb-8">
        <Segments label={t("Which report")} value={part} onChange={setPart} options={parts} />
      </div>
      {part === "food" ? <Food query={query} /> : part === "production" ? <Made query={query} /> : <Flow query={query} waste={part === "waste"} />}
    </>
  );
}

function Flow({ query, waste }: { query: string; waste: boolean }) {
  const { data, error } = useLive<StockReport>(`stock/report?${query}`, { keep: true });
  if (!data) return <Loading error={error} />;
  if (waste) {
    const { items, reasons, people, total } = data.waste;
    return (
      <>
        {total !== undefined && <p className="mb-6 text-4xl font-semibold">{t("{total} thrown away", { total: rupees(total) })}</p>}
        {items.length > 0 && reasons && people && (
          <div className="mb-10 grid gap-8 md:grid-cols-2">
            <section aria-label={t("By reason")}>
              <h2 className="mb-3">{t("By reason")}</h2>
              <Ranked rows={reasons.map((row) => ({ name: row.name, value: row.cost }))} />
            </section>
            <section aria-label={t("By who wrote it down")}>
              <h2 className="mb-3">{t("By who wrote it down")}</h2>
              <Ranked rows={people.map((row) => ({ name: row.name, value: row.cost }))} />
            </section>
          </div>
        )}
        <Rows
          head={[t("Item"), t("Amount"), ...(total === undefined ? [] : [t("Cost")])]}
          right={[1, 2]}
          empty={t("Nothing was thrown away in this time.")}
          rows={items.map((row) => [
            <Link key="item" to={`/stock/${row.item_id}`} className="font-medium underline decoration-line underline-offset-4">
              {row.item}
            </Link>,
            amount(row.amount, row.unit),
            ...(row.cost === undefined ? [] : [row.is_known ? rupees(row.cost) : t("{cost}, a part is not known", { cost: rupees(row.cost) })]),
          ])}
        />
      </>
    );
  }
  const withValue = data.rows.some((row) => "value" in row);
  const cell = (value: string) => (Number(value) ? num(value) : "");
  return (
    <Rows
      head={[t("Item"), t("At the start"), t("Received"), t("Made"), t("Used"), t("Sold"), t("Wasted"), t("Corrected"), t("At the end"), ...(withValue ? [t("Worth")] : [])]}
      right={[1, 2, 3, 4, 5, 6, 7, 8, 9]}
      empty={t("No stock items yet.")}
      rows={data.rows.map((row) => [
        <Link key="item" to={`/stock/${row.item_id}`} className="font-medium underline decoration-line underline-offset-4">
          {row.item}
        </Link>,
        num(row.opening),
        cell(row.received),
        cell(row.made),
        cell(row.used),
        cell(row.sold),
        cell(row.wasted),
        cell(row.corrected),
        <strong key="closing">{amount(row.closing, row.unit)}</strong>,
        ...(withValue ? [row.value == null ? "" : rupees(row.value)] : []),
      ])}
    />
  );
}

function Food({ query }: { query: string }) {
  const { data, error } = useLive<FoodCost>(`stock/food-cost?${query}`, { keep: true });
  if (!data) return <Loading error={error} />;
  return (
    <>
      <p className="text-4xl font-semibold">{data.share === null ? t("No sales yet") : t("{share}% food cost", { share: num(data.share) })}</p>
      <p className="mb-6 text-quiet">
        {t("{cost} of ingredients for {revenue} of revenue. {waste}", { cost: rupees(data.cost), revenue: rupees(data.revenue), waste: data.waste > 0 && t("Another {waste} was thrown away.", { waste: rupees(data.waste) }) })}
      </p>
      {data.unknown.length > 0 && <p className="mb-6 rounded-lg border border-accent bg-panel px-4 py-3">{t("Not counted, because a recipe or a cost is missing: {unknown}.", { unknown: data.unknown.join(", ") })}</p>}
      <Rows
        head={[t("Dish"), t("Sold"), t("At menu price"), t("Ingredients"), t("Share"), t("Left over")]}
        right={[1, 2, 3, 4, 5]}
        empty={t("No dish with a recipe was sold in this time.")}
        rows={data.dishes.map((row) => [row.dish, row.sold, rupees(row.sales), rupees(row.cost), row.share === null ? "" : `${num(row.share)}%`, rupees(row.margin)])}
      />
    </>
  );
}

function Made({ query }: { query: string }) {
  const { data, error } = useLive<Production>(`stock/production?${query}`, { keep: true });
  if (!data) return <Loading error={error} />;
  if (!data.entries) return <p className="text-quiet">{t("Nothing was made in this time.")}</p>;
  return (
    <>
      <Section title={t("Products")}>
        <Rows
          head={[t("Product"), t("Planned"), t("Good"), t("Rejected"), t("Yield"), t("Quality")]}
          right={[1, 2, 3, 4]}
          rows={data.products.map((row) => [
            row.item,
            row.planned === null ? t("No plan") : amount(row.planned, row.unit),
            amount(row.good, row.unit),
            Number(row.rejected) ? amount(row.rejected, row.unit) : "",
            row.yield === null ? "" : `${num(row.yield)}%`,
            <span key="quality" className="flex flex-wrap gap-1">
              {row.failed > 0 && <Mark tone="bad">{t("{failed} failed", { failed: row.failed })}</Mark>}
              {row.unchecked > 0 && <Mark tone="quiet">{t("{unchecked} not checked", { unchecked: row.unchecked })}</Mark>}
            </span>,
          ])}
        />
      </Section>
      <Section title={t("Ingredients")}>
        <Rows
          head={[t("Ingredient"), t("By the recipes"), t("Used"), t("Difference")]}
          right={[1, 2, 3]}
          rows={data.ingredients.map((row) => {
            const more = row.expected === null ? null : Number(row.used) - Number(row.expected);
            return [row.item, row.expected === null ? t("Not known") : amount(row.expected, row.unit), amount(row.used, row.unit), more === null ? "" : `${more > 0 ? "+" : ""}${num(more)}`];
          })}
        />
      </Section>
      {data.products
        .filter((row) => row.per_100.length > 0)
        .map((row) => (
          <Section key={row.item_id} title={t("For 100 {unit} of good {item}", { unit: row.unit, item: row.item })}>
            <Rows head={[t("Ingredient"), t("By the recipe"), t("Used")]} right={[1, 2]} rows={row.per_100.map((one) => [one.item, amount(one.recipe, one.unit), amount(one.used, one.unit)])} />
          </Section>
        ))}
      <Section title={t("Day by day")}>
        <Rows head={[t("Day"), t("Product"), t("Good"), t("Rejected")]} right={[2, 3]} rows={data.days.map((row) => [dayName(row.day), row.item, amount(row.good, row.unit), Number(row.rejected) ? amount(row.rejected, row.unit) : ""])} />
      </Section>
    </>
  );
}

