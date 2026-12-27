import { type ReactNode, useState } from "react";
import { api, call } from "../api";
import { Finder } from "../Finder";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import {
  Asks,
  amount,
  bare,
  CsvAsk,
  code,
  cost,
  DayAsk,
  dayBefore,
  itemsToFind,
  num,
  PickAsk,
  query,
  Slot,
  type StockItem,
  StockPage,
  signed,
  UnitPick,
  unitName,
  useStock,
} from "../stock";
import { say } from "../toast";
import { Button, Card, Dialog, dayName, Foot, Form, Mark, Problem, post, Skeleton, when } from "../ui";
import { many, t } from "../words";
import { StatusMark } from "./Journal";
import type { KeptRecipe } from "./Voucher";

/* What the kitchen made: the report of the journal, each product against its recipe, and the recipes for making ahead. */

type Input = {
  item_id: number;
  item: string;
  unit: string;
  place: string;
  used: string;
  expected: string | null;
  variance: string | null;
  batch: string;
  only_for: string;
  rate: string | null;
  cost: string | null;
};
type Output = {
  item_id: number;
  item: string;
  unit: string;
  place: string;
  good: string;
  rejected: string;
  planned: string | null;
  yield: string | null;
  batch: string;
  use_by: string | null;
  cost: string | null;
  each: string | null;
};
type Batch = {
  id: number;
  code: string;
  status: "draft" | "posted" | "undone";
  happened_at: string;
  batch: string;
  made_on: string | null;
  recipe: string;
  purchase_id: number | null;
  supplier: string;
  inputs: Input[];
  outputs: Output[];
  materials: string | null;
  costs: { name: string; cost: number }[];
  extra: number;
  total: string | null;
  split: string;
  quality: string;
  grade: string;
  quality_note: string;
  note: string;
  undone_why: string;
  corrects: string;
  replaced_by: string;
};
type Day = {
  day: string;
  total: string | null;
  used: { item_id: number; item: string; unit: string; amount: string; cost: string | null }[];
  made: { item_id: number; item: string; unit: string; good: string; rejected: string; cost: string | null }[];
  vouchers: Batch[];
};
type Report = {
  counts: Record<Batch["status"], number>;
  days: { day: string; batches: number; total: string | null }[];
  products: { item_id: number; item: string; unit: string; good: string; rejected: string; batches: number; cost: string | null; each: string | null }[];
  ingredients: { day: string; item: string; unit: string; amount: string; cost: string | null }[];
  extras: { name: string; cost: number }[];
  batches: Batch[];
};
const QUALITY: Record<string, string> = { passed: t("Pass"), failed: t("Fail"), again: t("Needs review") };
const STATUS = { draft: t("Draft"), posted: t("Posted"), undone: t("Reversed") };

const Empty = ({ children }: { children: ReactNode }) => <Card className="py-8! text-center text-muted-foreground">{children}</Card>;
const Csv = ({ path, children = t("Export CSV") }: { path: string; children?: ReactNode }) => (
  <a className="text-xs underline" href={`${api}${path}`} download>
    {children}
  </a>
);
const Part = ({ title, csv, empty, children }: { title: string; csv: string; empty?: string | false; children: ReactNode }) => (
  <section aria-label={title} className="flex flex-col gap-2">
    <div className="flex items-center justify-between">
      <h2 className="text-sm font-semibold">{title}</h2>
      <Csv path={csv} />
    </div>
    {empty ? <Empty>{empty}</Empty> : children}
  </section>
);
const Pairs = ({ rows }: { rows: [ReactNode, ReactNode][] }) => (
  <Card className="px-0!">
    <ul className="divide-y divide-border">
      {rows.map(([name, value], i) => (
        <li key={i} className="flex justify-between gap-3 px-4 py-2">
          <span>{name}</span>
          <span className="text-end tabular-nums">{value}</span>
        </li>
      ))}
    </ul>
  </Card>
);
const useProducts = () => (useStock().data?.items ?? []).filter((item) => item.is_made).map((item) => [item.id, item.name] as const);

/** Two sets of questions, as the days are asked for apart from the costs. */
export function ProductionReport() {
  const { permissions } = useMe();
  const products = useProducts();
  const [ask, setAsk] = useState({ since: dayBefore(29), until: dayBefore(0), item_id: "", status: "" });
  const [text, setText] = useState("");
  const [sort, setSort] = useState("date");
  const [judged, setJudged] = useState<Batch | null>(null);
  const set = (name: keyof typeof ask) => (value: string) => setAsk({ ...ask, [name]: value });
  const { data, error } = useLive<Report>(`stock/made/report?${query(ask)}`, { keep: true });
  const csv = (what: string) => `stock/made/${what}.csv?${query(ask)}`;
  const found =
    data?.batches.filter((one) => [one.code, one.batch, ...one.outputs.map((row) => row.item)].join(" ").toLowerCase().includes(text.trim().toLowerCase())) ??
    [];
  const batches = sort === "cost" ? [...found].sort((a, b) => Number(b.outputs[0]?.each ?? 0) - Number(a.outputs[0]?.each ?? 0)) : found;
  return (
    <div className="flex flex-col gap-6">
      <Asks>
        <DayAsk label={t("From")} value={ask.since} onChange={set("since")} />
        <DayAsk label={t("To")} value={ask.until} onChange={set("until")} />
        <PickAsk label={t("Finished item")} value={ask.item_id} options={products} onChange={set("item_id")} />
        <PickAsk
          label={t("Status")}
          value={ask.status}
          options={[
            ["posted", STATUS.posted],
            ["draft", STATUS.draft],
            ["undone", STATUS.undone],
          ]}
          onChange={set("status")}
        />
        <Slot label={t("Search")} className="max-sm:col-span-2">
          <input type="search" className="control" placeholder={t("Batch, item or batch ref")} value={text} onChange={(event) => setText(event.target.value)} />
        </Slot>
        <Slot label={t("Sort by")}>
          <select className="control" value={sort} onChange={(event) => setSort(event.target.value)}>
            <option value="date">{t("Newest first")}</option>
            <option value="cost">{t("Highest cost per unit")}</option>
          </select>
        </Slot>
      </Asks>
      <DailyProduction products={products} />
      {error ? (
        <Card className="px-6! text-destructive">
          {error.code === "not_allowed" ? t("You do not have permission to view manufacturing reports.") : t("Could not load the reports. Try again.")}
        </Card>
      ) : !data ? (
        <div className="flex flex-col gap-3">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28 rounded-xl!" />
          ))}
        </div>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {t("Costs are the figures of the day each batch was posted. What the ingredients cost today is not used.")}
          </p>
          <div className="flex flex-wrap gap-2">
            {(["draft", "posted", "undone"] as const).map((one) => (
              <Mark key={one} tone="quiet">
                {STATUS[one]}: {data.counts[one]}
              </Mark>
            ))}
          </div>
          <Part title={t("Batches by day")} csv={csv("batches-by-day")} empty={!data.days.length && t("No posted batches in this period.")}>
            <Pairs rows={data.days.map((day) => [`${dayName(day.day)} · ${many(day.batches, "{n} batch", "{n} batches")}`, bare(day.total)])} />
          </Part>
          <Part
            title={t("Finished items: quantity and cost per unit")}
            csv={csv("products")}
            empty={!data.products.length && t("Nothing was produced in this period.")}
          >
            <Pairs
              rows={data.products.map((row) => [
                <>
                  <b className="font-medium">{row.item}</b>
                  <span className="block text-xs text-muted-foreground">
                    {row.batches === 1
                      ? t("1 batch · total cost {cost}", { cost: bare(row.cost) })
                      : t("{n} batches · total cost {cost}", { n: row.batches, cost: bare(row.cost) })}
                  </span>
                </>,
                <>
                  {amount(row.good, row.unit)}
                  <span className="block text-xs text-muted-foreground">{t("{cost} per {unit}", { cost: bare(row.each), unit: unitName(row.unit) })}</span>
                </>,
              ])}
            />
          </Part>
          <Part title={t("Ingredients consumed")} csv={csv("ingredients")} empty={!data.ingredients.length && t("No ingredients were used in this period.")}>
            <Pairs rows={data.ingredients.map((row) => [`${dayName(row.day)} · ${row.item}`, `${amount(row.amount, row.unit)} · ${bare(row.cost)}`])} />
          </Part>
          <Part
            title={t("Additional production costs by category")}
            csv={csv("extras")}
            empty={!data.extras.length && t("No additional costs were counted in this period.")}
          >
            <Pairs rows={data.extras.map((row) => [t(row.name), bare(row.cost)])} />
          </Part>
          <Part title={t("Production history")} csv={csv("batches")} empty={!batches.length && t("No batches match these filters.")}>
            <ul className="flex flex-col gap-2">
              {batches.map((one) => (
                <li key={one.id}>
                  <History batch={one} onJudge={permissions.includes("record_stock") ? () => setJudged(one) : undefined} />
                </li>
              ))}
            </ul>
          </Part>
        </>
      )}
      {judged && <QualityDialog batch={judged} onClose={() => setJudged(null)} />}
    </div>
  );
}

const Side = ({ title, children }: { title: string; children: ReactNode }) => (
  <div>
    <h3 className="mb-1 font-semibold">{title}</h3>
    {children}
  </div>
);
function History({ batch, onJudge }: { batch: Batch; onJudge?: () => void }) {
  const [first] = batch.outputs;
  const small = "grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted-foreground sm:grid-cols-4";
  const line = (name: ReactNode, value: ReactNode, i: number) => (
    <li key={i} className="flex justify-between gap-2 py-1">
      <span>{name}</span>
      <span className="tabular-nums">{value}</span>
    </li>
  );
  return (
    <Card className="gap-1! px-3!">
      <div className="flex flex-wrap items-center gap-2">
        <b className="font-semibold">{batch.code}</b>
        <StatusMark status={batch.status} />
        <span className="text-muted-foreground">{when(batch.happened_at)}</span>
      </div>
      <div>{batch.outputs.map((row) => `${amount(row.good, row.unit)} ${row.item}`).join(", ")}</div>
      <div className={small}>
        <span>{t("Ingredients {num}", { num: bare(batch.materials) })}</span>
        <span>{t("Additional {num}", { num: bare(batch.extra) })}</span>
        <span>{t("Total {num}", { num: bare(batch.total) })}</span>
        <span>{t("Per unit {num}", { num: bare(first?.each) })}</span>
      </div>
      {batch.status !== "draft" && (
        <div className={small}>
          <span>
            {t("Batch ref")} <b className="text-foreground">{batch.batch || "–"}</b>
          </span>
          <span>
            {t("Made")} {batch.made_on ? dayName(batch.made_on) : "–"} {t("· expires")} {first?.use_by ? dayName(first.use_by) : "–"}
          </span>
        </div>
      )}
      {batch.status === "posted" && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">{t("Quality:")}</span>
          {batch.quality ? (
            <Mark tone={batch.quality === "passed" ? "accent" : "quiet"}>
              {QUALITY[batch.quality]}
              {batch.grade && ` · ${batch.grade}`}
            </Mark>
          ) : (
            <b className="font-medium">{t("Not recorded")}</b>
          )}
          {batch.quality_note && <span className="text-muted-foreground">{batch.quality_note}</span>}
          {onJudge && (
            <Button className="ms-auto h-9!" onClick={onJudge}>
              {batch.quality ? t("Change inspection") : t("Record inspection")}
            </Button>
          )}
        </div>
      )}
      {[
        batch.corrects && t("Corrects {corrects}", { corrects: batch.corrects }),
        batch.replaced_by && t("Replaced by {join}", { join: batch.replaced_by }),
        batch.undone_why && t("Reversed: {voidReason}", { voidReason: batch.undone_why }),
      ].map(
        (text) =>
          text && (
            <p key={text} className="text-xs text-muted-foreground">
              {text}
            </p>
          ),
      )}
      <details className="mt-1 text-xs">
        <summary className="flex h-9 cursor-pointer items-center font-medium">{t("View full voucher")}</summary>
        <div className="grid gap-3 pt-1 md:grid-cols-2">
          <Side title={t("Source (Consumption)")}>
            <ul className="divide-y divide-border">
              {batch.inputs.map((row, i) =>
                line(
                  <>
                    {row.item}
                    <span className="block text-muted-foreground">
                      {amount(row.used, row.unit)}
                      {row.rate && ` × ${cost(row.rate)}`}
                    </span>
                  </>,
                  bare(row.cost),
                  i,
                ),
              )}
            </ul>
            {batch.costs.length > 0 && (
              <ul className="mt-1 divide-y divide-border border-t border-border">{batch.costs.map((row, i) => line(t(row.name), bare(row.cost), i))}</ul>
            )}
          </Side>
          <Side title={t("Destination (Production)")}>
            <ul className="divide-y divide-border">{batch.outputs.map((row, i) => line(row.item, amount(row.good, row.unit), i))}</ul>
            <p className="mt-1 text-muted-foreground">{t("Cost per unit {num} · total {num2}", { num: bare(first?.each), num2: bare(batch.total) })}</p>
          </Side>
        </div>
      </details>
    </Card>
  );
}

function DailyProduction({ products }: { products: (readonly [number, string])[] }) {
  const { data: stock } = useStock();
  const [ask, setAsk] = useState({ since: dayBefore(6), until: dayBefore(0), item_id: "", batch: "", order: "", place_id: "" });
  const set = (name: keyof typeof ask) => (value: string) => setAsk({ ...ask, [name]: value });
  const { data, error } = useLive<{ days: Day[]; vouchers: number; total: string | null }>(`stock/made/days?${query(ask)}`, { keep: true });
  const text = (name: "batch" | "order", label: string, hint: string) => (
    <Slot label={label}>
      <input className="control" placeholder={hint} value={ask[name]} onChange={(event) => set(name)(event.target.value)} />
    </Slot>
  );
  const small = "mb-1 text-xs font-semibold text-muted-foreground uppercase";
  const row = (key: number, name: string, value: ReactNode) => (
    <li key={key} className="flex justify-between gap-2 py-1">
      <span>{name}</span>
      <span className="text-end tabular-nums">{value}</span>
    </li>
  );
  return (
    <section aria-label={t("Daily production")} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{t("Daily production: what was consumed and what was made")}</h2>
        <Csv path={`stock/made/days.csv?${query(ask)}`}>{t("Export CSV (these filters)")}</Csv>
      </div>
      <Asks>
        <DayAsk label={t("From")} value={ask.since} onChange={set("since")} />
        <DayAsk label={t("To")} value={ask.until} onChange={set("until")} />
        <PickAsk label={t("Product")} value={ask.item_id} options={products} onChange={set("item_id")} />
        {text("batch", t("Batch / reference"), t("contains…"))}
        {text("order", t("PO or supplier"), t("PO-0001 or name"))}
        <PickAsk label={t("Place")} value={ask.place_id} options={(stock?.places ?? []).map((place) => [place.id, place.name])} onChange={set("place_id")} />
      </Asks>
      {error ? (
        <Card className="text-destructive">{error.message}</Card>
      ) : !data ? (
        <Empty>{t("Loading…")}</Empty>
      ) : !data.days.length ? (
        <Empty>{t("No posted vouchers match these filters.")}</Empty>
      ) : (
        <>
          {data.days.map((day) => (
            <Card key={day.day} className="gap-4! px-0!">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
                <b className="font-semibold">{dayName(day.day, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</b>
                <span className="text-xs text-muted-foreground">
                  {many(day.vouchers.length, "{n} voucher · total production cost", "{n} vouchers · total production cost")}{" "}
                  <b className="text-foreground">{bare(day.total)}</b>
                </span>
              </div>
              <div className="grid gap-4 p-4 md:grid-cols-2">
                <div>
                  <h3 className={small}>{t("Consumed (all vouchers this day)")}</h3>
                  <ul className="divide-y divide-border">
                    {day.used.map((one) => row(one.item_id, one.item, `${amount(one.amount, one.unit)} · ${bare(one.cost)}`))}
                  </ul>
                </div>
                <div>
                  <h3 className={small}>{t("Produced (good · rejected)")}</h3>
                  <ul className="divide-y divide-border">
                    {day.made.map((one) =>
                      row(
                        one.item_id,
                        one.item,
                        `${amount(one.good, one.unit)}${Number(one.rejected) ? ` · ${t("{n} rejected", { n: num(one.rejected) })}` : ""} · ${bare(one.cost)}`,
                      ),
                    )}
                  </ul>
                </div>
              </div>
              <ul className="divide-y divide-border border-t border-border">
                {day.vouchers.map((one) => (
                  <DayVoucher key={one.id} batch={one} />
                ))}
              </ul>
            </Card>
          ))}
          <p className="text-xs text-muted-foreground">
            {t("Range total: {n} vouchers, production cost {cost}. Reversed vouchers are left out.", { n: data.vouchers, cost: bare(data.total) })}
          </p>
        </>
      )}
    </section>
  );
}

function DayVoucher({ batch }: { batch: Batch }) {
  const table = (heads: string[], rows: ReactNode[][]) => (
    <table className="w-full text-xs">
      <thead>
        <tr className="text-muted-foreground">
          {heads.map((head, i) => (
            <th key={head} className={`py-1 font-medium ${i ? "text-end" : "text-start"}`}>
              {head}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i} className="border-t border-border">
            {row.map((value, j) => (
              <td key={j} className={j ? "text-end tabular-nums" : "py-1"}>
                {value}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
  const name = (row: Input | Output) =>
    [row.item, row.place, row.batch && t("lot {lot}", { lot: row.batch }), "only_for" in row && row.only_for && t("only {name}", { name: row.only_for })]
      .filter(Boolean)
      .join(" · ");
  return (
    <li className="px-4 py-2">
      <details>
        <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1">
          <b className="font-semibold">{batch.code}</b>
          {batch.batch && <span className="text-muted-foreground">{t("batch {batchRef}", { batchRef: batch.batch })}</span>}
          {batch.purchase_id && <Mark tone="quiet">{[code("PO", batch.purchase_id), batch.supplier].join(" · ")}</Mark>}
          <Mark tone="quiet">{batch.recipe ? t("Recipe: {name}", { name: batch.recipe }) : t("No recipe baseline")}</Mark>
          <span className="ms-auto tabular-nums">
            {batch.outputs.map((row) => `${amount(row.good, row.unit)} ${row.item}`).join(", ")} · {t("cost {n}", { n: bare(batch.total) })}
          </span>
        </summary>
        <div className="mt-2 grid gap-4 md:grid-cols-2">
          <div>
            <h4 className="mb-1 text-xs font-semibold">{t("Source (Consumption)")}</h4>
            {table(
              [t("Item"), t("Used"), t("Expected"), t("Var %"), t("Rate"), t("Cost")],
              batch.inputs.map((row) => [
                name(row),
                amount(row.used, row.unit),
                num(row.expected),
                row.variance ? signed(row.variance) : "–",
                bare(row.rate),
                bare(row.cost),
              ]),
            )}
            {batch.costs.length > 0 && (
              <ul className="mt-1 text-xs text-muted-foreground">
                {batch.costs.map((row) => (
                  <li key={row.name}>
                    {t(row.name)}: {bare(row.cost)}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <h4 className="mb-1 text-xs font-semibold">{t("Destination (Production)")}</h4>
            {table(
              [t("Item"), t("Good"), t("Rejected"), t("Yield"), t("Allocated"), t("Per unit")],
              batch.outputs.map((row) => [
                name(row),
                amount(row.good, row.unit),
                Number(row.rejected) ? num(row.rejected) : "–",
                row.yield ? `${num(row.yield)}%` : "–",
                bare(row.cost),
                bare(row.each),
              ]),
            )}
            <p className="mt-1 text-xs text-muted-foreground">
              {t("Materials {n} + additional {more} =", { n: bare(batch.materials), more: bare(batch.extra) })}{" "}
              <b className="text-foreground">{bare(batch.total)}</b>
              {batch.split && ` · ${batch.split === "percent" ? t("split by manual percent") : t("split by quantity")}`}
            </p>
            {batch.quality && (
              <p className="text-xs text-muted-foreground">
                {[t("Quality: {result}", { result: QUALITY[batch.quality] }), batch.grade, batch.quality_note].filter(Boolean).join(" · ")}
              </p>
            )}
            {batch.note && <p className="text-xs text-muted-foreground">{t("Narration: {notes}", { notes: batch.note })}</p>}
          </div>
        </div>
      </details>
    </li>
  );
}

function QualityDialog({ batch, onClose }: { batch: Batch; onClose: () => void }) {
  const [quality, setQuality] = useState(batch.quality || "passed");
  const [wrong, setWrong] = useState("");
  const save = useAct(
    (data: Record<string, string>) => post(`stock/entries/${batch.id}/quality`, { quality, grade: data.grade, note: data.note }),
    () => (say(t("Inspection saved")), onClose()),
  );
  const isFail = quality === "failed";
  return (
    <Dialog
      title={t("Quality inspection")}
      about={`${batch.code} · ${batch.outputs[0]?.item ?? t("batch")}. ${t("This does not change stock, cost or price.")}`}
      onClose={onClose}
    >
      <Form
        onSubmit={(data) =>
          isFail && !data.note?.trim() ? setWrong(t("Say what failed, so the next person can act on it.")) : (setWrong(""), save.mutate(data))
        }
      >
        <div className="mb-4 flex flex-col gap-4">
          {wrong ? (
            <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-destructive">
              {wrong}
            </p>
          ) : (
            <Problem error={save.error} />
          )}
          <Slot label={t("Result")}>
            <select className="control h-11!" value={quality} onChange={(event) => setQuality(event.target.value)}>
              {Object.entries(QUALITY).map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          </Slot>
          <Slot label={t("Grade (optional)")}>
            <input name="grade" className="control h-11!" maxLength={20} defaultValue={batch.grade} />
          </Slot>
          <Slot label={isFail ? t("Notes (required for a fail)") : t("Notes (optional)")}>
            <textarea name="note" rows={3} maxLength={300} className="control h-auto! py-2" defaultValue={batch.quality_note} />
          </Slot>
        </div>
        <Foot>
          <Button className="h-11!" onClick={onClose} disabled={save.isPending}>
            {t("Cancel")}
          </Button>
          <Button type="submit" kind="main" className="h-11!" disabled={save.isPending}>
            {save.isPending ? t("Saving…") : t("Save inspection")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- batches beside each other

type Compared = {
  id: number;
  code: string;
  day: string;
  batch: string;
  recipe: string;
  good: string;
  rejected: string;
  yield: string | null;
  cost: string | null;
  each: string | null;
  quality?: string;
  used: { item: string; unit: string; per_100: string | null; expected: string | null }[];
};
type Product = {
  item_id: number;
  item: string;
  unit: string;
  batches: Compared[];
  days: { day: string; good: string; cost: string | null; each: string | null }[];
};
const two = (value: string | null | undefined) => (value == null ? "–" : Number(value).toFixed(2));

export function YieldScreen() {
  const products = useProducts();
  const [ask, setAsk] = useState({ since: dayBefore(29), until: dayBefore(0), item_id: "" });
  const set = (name: keyof typeof ask) => (value: string) => setAsk({ ...ask, [name]: value });
  const { data, error } = useLive<{ products: Product[] }>(`stock/made/yields?${query(ask)}`, { keep: true });
  const head = "text-xs text-muted-foreground [&>th]:py-1 [&>th]:font-medium [&>th]:text-end [&>th:first-child]:text-start";
  const line = "border-t border-border [&>td]:text-end [&>td]:tabular-nums [&>td:first-child]:py-1.5 [&>td:first-child]:text-start";
  return (
    <StockPage
      title={t("Yield analysis")}
      about={t("Actual batches against the recipe: ingredient use per 100 good units, yield, rejects and cost per good unit")}
    >
      <Asks className="grid-cols-2 sm:grid-cols-4">
        <DayAsk label={t("From")} value={ask.since} onChange={set("since")} />
        <DayAsk label={t("To")} value={ask.until} onChange={set("until")} />
        <PickAsk label={t("Product")} all={t("All products")} value={ask.item_id} options={products} onChange={set("item_id")} />
        <CsvAsk path={`stock/made/yields.csv?${query(ask)}`} />
      </Asks>
      {error ? (
        <Card className="text-destructive">{error.message}</Card>
      ) : !data ? (
        <Empty>{t("Loading…")}</Empty>
      ) : !data.products.length ? (
        <Empty>{t("No posted vouchers in this range.")}</Empty>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {t("Posted vouchers only. With several products in one batch, only the ingredients marked for one of them are compared.")}
          </p>
          {data.products.map((product) => {
            const items = [...new Map(product.batches.flatMap((batch) => batch.used.map((row) => [row.item, row.unit] as const)))];
            return (
              <Card key={product.item_id}>
                <h2 className="text-base font-semibold">{product.item}</h2>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-176">
                    <thead>
                      <tr className={head}>
                        {[t("Batch"), t("Good"), t("Rejected"), t("Yield vs plan"), t("Batch cost"), t("Cost / good unit"), t("Quality")].map((name) => (
                          <th key={name}>{name}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {product.batches.map((batch) => (
                        <tr key={batch.id} className={line}>
                          <td>
                            {[dayName(batch.day), batch.code, batch.batch].filter(Boolean).join(" · ")}
                            {batch.recipe && <span className="block text-xs text-muted-foreground">{batch.recipe}</span>}
                          </td>
                          <td>{num(batch.good)}</td>
                          <td>{Number(batch.rejected) ? num(batch.rejected) : "–"}</td>
                          <td>{batch.yield ? `${num(batch.yield)}%` : "–"}</td>
                          <td>{bare(batch.cost)}</td>
                          <td className="font-medium">{bare(batch.each)}</td>
                          <td>{batch.quality ? QUALITY[batch.quality] : "–"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {items.length > 0 && (
                  <div className="overflow-x-auto">
                    <h3 className="mb-1 text-xs font-semibold text-muted-foreground uppercase">
                      {t("Ingredient used per 100 good units (recipe expectation in brackets)")}
                    </h3>
                    <table className="w-full min-w-176">
                      <thead>
                        <tr className={head}>
                          <th>{t("Ingredient")}</th>
                          {product.batches.map((batch) => (
                            <th key={batch.id}>
                              {dayName(batch.day, { day: "numeric", month: "short" })} {batch.code.slice(-3)}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {items.map(([item, unit]) => (
                          <tr key={item} className={line}>
                            <td>
                              {item} <span className="text-xs text-muted-foreground">{unitName(unit)}</span>
                            </td>
                            {product.batches.map((batch) => {
                              const row = batch.used.find((one) => one.item === item);
                              return (
                                <td key={batch.id}>
                                  {two(row?.per_100)}
                                  {row?.expected && <span className="block text-xs text-muted-foreground">({two(row.expected)})</span>}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  {t("Weighted cost per good unit by day: {join}", {
                    join: product.days
                      .map((day) => `${dayName(day.day)}: ${bare(day.each)} (${t("produced: {quantity}", { quantity: num(day.good) })})`)
                      .join(" · "),
                  })}
                </p>
              </Card>
            );
          })}
        </>
      )}
    </StockPage>
  );
}

// ---------------------------------------------------------------- recipes for making ahead

export function BomsScreen() {
  const { data, error } = useLive<KeptRecipe[]>("stock/recipes/made");
  const { data: stock } = useStock();
  const [open, setOpen] = useState<KeptRecipe | "new" | null>(null);
  const retire = useAct((one: KeptRecipe) => post(`stock/recipes/kept/${one.id}/retire`, { retired: !one.is_retired }));
  return (
    <StockPage
      side={
        <Button kind="main" disabled={!stock} onClick={() => setOpen("new")}>
          {t("New recipe")}
        </Button>
      }
    >
      <p className="text-sm text-muted-foreground">
        {t("A recipe says what a base quantity of a finished product takes. In the manufacturing voucher, choose it and press")} <b>{t("Fill from recipe")}</b>
        {t(": ingredient quantities scale to the quantity you plan, and you type what was actually used.")}
      </p>
      <Problem error={error ?? retire.error} />
      {data?.length === 0 && <Card className="py-10! text-center text-muted-foreground">{t("No saved recipes yet.")}</Card>}
      <ul className="flex flex-col gap-2">
        {data?.map((one) => (
          <li key={one.id}>
            <Card className="gap-2!">
              <div className="flex flex-wrap items-center gap-2">
                <b className="font-semibold">{one.name}</b>
                <Mark tone="quiet">v{one.version}</Mark>
                {one.is_retired && <Mark tone="quiet">{t("Retired")}</Mark>}
                <span className="text-muted-foreground">{t("makes {amount} of {name}", { amount: amount(one.makes, one.unit), name: one.item })}</span>
                <span className="ms-auto flex gap-2">
                  <Button size="small" disabled={!stock} onClick={() => setOpen(one)}>
                    {t("Edit")}
                  </Button>
                  <Button kind="ghost" size="small" disabled={retire.isPending} onClick={() => retire.mutate(one)}>
                    {one.is_retired ? t("Restore") : t("Retire")}
                  </Button>
                </span>
              </div>
              <ul className="grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
                {one.lines.map((line) => (
                  <li key={line.item_id} className="flex justify-between border-b border-border/60 py-1">
                    <span>{line.item}</span>
                    <span className="tabular-nums">{amount(line.amount, line.unit)}</span>
                  </li>
                ))}
              </ul>
              {one.note && <p className="text-xs text-muted-foreground">{one.note}</p>}
            </Card>
          </li>
        ))}
      </ul>
      {open && stock && <BomDialog recipe={open === "new" ? undefined : open} items={stock.items} onClose={() => setOpen(null)} />}
    </StockPage>
  );
}

let last = 0;
const row = (more = {}) => ({ key: ++last, item: "", amount: "", unit: "", ...more });
function BomDialog({ recipe, items, onClose }: { recipe?: KeptRecipe; items: StockItem[]; onClose: () => void }) {
  const [about, setAbout] = useState({
    item: recipe ? String(recipe.item_id) : "",
    name: recipe?.name ?? "",
    makes: recipe ? String(Number(recipe.makes)) : "",
    note: recipe?.note ?? "",
  });
  const [rows, setRows] = useState(
    () => recipe?.lines.map((line) => row({ item: String(line.item_id), amount: String(Number(line.amount)), unit: line.unit })) ?? [row()],
  );
  const [wrong, setWrong] = useState("");
  const set = (more: Partial<typeof about>) => setAbout({ ...about, ...more });
  const change = (one: (typeof rows)[number], more: Partial<(typeof rows)[number]>) =>
    setRows(rows.map((other) => (other === one ? { ...one, ...more } : other)));
  const itemOf = (id: string) => items.find((item) => String(item.id) === id);
  const product = itemOf(about.item);
  const used = rows.filter((one) => one.item || one.amount);
  const save = useAct(
    () =>
      call("PUT", `stock/recipes/item/${about.item}`, {
        way: "recipe",
        name: about.name.trim(),
        makes: about.makes,
        note: about.note,
        lines: used.map((one) => ({ item_id: Number(one.item), amount: one.amount, unit: one.unit })),
      }),
    () => (say(t("Recipe saved")), onClose()),
  );
  const isWhole = about.item && about.name.trim() && Number(about.makes) > 0 && used.length > 0 && used.every((one) => one.item && Number(one.amount) > 0);
  return (
    <Dialog
      size="import"
      title={recipe ? t("Edit recipe") : t("New recipe")}
      about={t("Editing creates the next version. Vouchers already posted keep the version they used.")}
      onClose={onClose}
    >
      <Form
        onSubmit={() =>
          isWhole
            ? (setWrong(""), save.mutate())
            : setWrong(t("Choose the product, name the recipe, give a base output above zero, and a quantity for every ingredient."))
        }
      >
        <div className="mb-4 flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_8rem]">
            <Slot label={t("Finished product")}>
              <Finder
                value={about.item}
                off={Boolean(recipe)}
                empty={t("Choose…")}
                none={t("No item matches")}
                options={itemsToFind(items.filter((item) => item.is_made))}
                onChange={(item) => set({ item })}
              />
            </Slot>
            <Slot label={t("Recipe name")}>
              <input
                className="control"
                maxLength={60}
                placeholder={t("e.g. Chicken momo")}
                value={about.name}
                onChange={(event) => set({ name: event.target.value })}
              />
            </Slot>
            <Slot label={t("Base output ({unit})", { unit: product ? unitName(product.unit) : t("units") })}>
              <input className="control" inputMode="decimal" value={about.makes} onChange={(event) => set({ makes: event.target.value })} />
            </Slot>
          </div>
          <p className="text-sm leading-none font-medium">{t("Ingredients for the base output")}</p>
          {rows.map((one) => (
            <div key={one.key} className="grid grid-cols-[1fr_6rem_6rem_2rem] gap-2 max-sm:grid-cols-[1fr_1fr_2.75rem] max-sm:*:first:col-span-full">
              <Finder
                label={t("Ingredient")}
                value={one.item}
                empty={t("Choose…")}
                none={t("No item matches")}
                options={itemsToFind(items.filter((item) => String(item.id) !== about.item))}
                onChange={(item) => change(one, { item, unit: itemOf(item)?.unit ?? "" })}
              />
              <input
                className="control"
                aria-label={t("Quantity")}
                inputMode="decimal"
                value={one.amount}
                onChange={(event) => change(one, { amount: event.target.value })}
              />
              <UnitPick item={itemOf(one.item)} value={one.unit} onChange={(unit) => change(one, { unit })} />
              <Button
                kind="ghost"
                size="small-icon"
                className="self-center"
                aria-label={t("Remove row")}
                disabled={rows.length < 2}
                onClick={() => setRows(rows.filter((other) => other !== one))}
              >
                ×
              </Button>
            </div>
          ))}
          <div>
            <Button kind="ghost" size="small" onClick={() => setRows([...rows, row()])}>
              {t("+ Add ingredient")}
            </Button>
          </div>
          <Slot label={t("Notes (optional)")}>
            <input className="control" value={about.note} onChange={(event) => set({ note: event.target.value })} />
          </Slot>
          {wrong ? (
            <p role="alert" className="text-destructive">
              {wrong}
            </p>
          ) : (
            <Problem error={save.error} />
          )}
        </div>
        <Foot>
          <Button onClick={onClose}>{t("Cancel")}</Button>
          <Button type="submit" kind="main" disabled={save.isPending}>
            {t("Save recipe")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}
