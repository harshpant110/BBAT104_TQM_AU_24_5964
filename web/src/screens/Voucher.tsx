import { X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import { call, type MenuToEdit } from "../api";
import { Finder, type Found } from "../Finder";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { amount, bare, code, inOwn, itemsToFind, num, PlaceFind, SHIFTS, Slot, type Stock, type StockItem, signed, unitName, useStock } from "../stock";
import { say, sayWhy } from "../toast";
import { Button, Check, Dialog, Foot, Form, Problem, paise, post, Skeleton } from "../ui";
import { t } from "../words";
import { type Entry, localTime } from "./Journal";

export type KeptRecipe = {
  id: number;
  name: string;
  version: number;
  makes: string;
  note: string;
  lines: { item_id: number; item: string; amount: string; unit: string }[];
  is_retired: boolean;
  item_id: number;
  item: string;
  unit: string;
};
type Used = { key: number; item: string; amount: string; unit: string; place: number | null; lot: string; only: string; expected: number | null };
type Made = { key: number; item: string; amount: string; rejected: string; unit: string; place: number | null; lot: string; share: string; planned: string };
type Purchase = { id: number; supplier: string; lines: { item_id: number; amount: string; unit: string }[] };

let last = 0;
/** It counts in the item's own unit. */
const expects = (row: Used, unit = "") => (!row.expected ? "–" : unit !== row.unit ? `${num(row.expected)} ${unitName(unit)}` : num(row.expected));
const used = (more: Partial<Used> = {}): Used => ({ key: ++last, item: "", amount: "", unit: "", place: null, lot: "", only: "", expected: null, ...more });
const made = (more: Partial<Made> = {}): Made => ({
  key: ++last,
  item: "",
  amount: "",
  rejected: "",
  unit: "",
  place: null,
  lot: "",
  share: "",
  planned: "",
  ...more,
});
const round = (value: number) => Math.round(value * 1000) / 1000;
const plain = (value: string | null) => (value ? String(Number(value)) : "");
/** A dish of the menu among the products: it becomes a stock item once somebody makes it. */
const DISH = "dish ";
const COSTS = [
  ["labour", t("Labour")],
  ["packing", t("Packaging")],
  ["energy", t("Fuel & utilities")],
  ["other", t("Other overhead")],
  ["recovered", t("Recovered scrap / by-product")],
] as const;
const QUALITY = [
  ["", t("Not recorded")],
  ["passed", t("Passed")],
  ["failed", t("Failed")],
  ["again", t("Needs review")],
] as const;

const HEAD = "px-1 py-1 text-start text-xs font-medium text-muted-foreground";
const Panel = ({ title, side, children }: { title: string; side?: ReactNode; children: ReactNode }) => (
  <section aria-label={title} className="min-w-0 rounded-xl border border-border">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2">
      <h3 className="font-semibold">{title}</h3>
      {side}
    </div>
    {children}
  </section>
);

/** What a batch took and what it gave: a new one, a draft, or the right one in place of a wrong one. */
export function Voucher({ draft, corrects, orderId, onDone }: { draft?: Entry; corrects?: Entry; orderId?: number; onDone: (entry: Entry) => void }) {
  const { data: stock } = useStock();
  const { data: order } = useLive<Purchase>(`stock/purchases/${orderId}`, { on: Boolean(orderId) });
  if (!stock || (orderId && !order)) return <Skeleton className="h-64 rounded-xl!" />;
  return <VoucherForm {...{ draft, corrects, order, stock, onDone }} />;
}

function VoucherForm({
  draft,
  corrects,
  order,
  stock,
  onDone,
}: {
  draft?: Entry;
  corrects?: Entry;
  order?: Purchase;
  stock: Stock;
  onDone: (entry: Entry) => void;
}) {
  const { permissions } = useMe();
  const manages = permissions.includes("manage_stock");
  const [key, setKey] = useState(() => crypto.randomUUID());
  const from = order && code("PO", order.id);
  const start = () => ({
    at: localTime(draft && new Date(draft.happened_at)),
    batch: draft?.batch ?? from ?? "",
    place: draft?.place_id ?? null,
    shift: draft?.shift ?? "",
    made_on: draft?.made_on ?? "",
    use_by: draft?.lines.find((line) => line.is_made)?.use_by ?? "",
    note: draft?.note ?? (order ? t("Manufacturing from {order} ({supplier})", { order: from, supplier: order.supplier }) : ""),
    quality: "",
    grade: "",
    quality_note: "",
    recipe: draft?.recipe_id ? String(draft.recipe_id) : "",
    why: "",
  });
  const [about, setAbout] = useState(start);
  const [ins, setIns] = useState<Used[]>(
    () =>
      draft?.lines
        .filter((line) => !line.is_made)
        .map((line) =>
          used({
            item: String(line.item_id),
            amount: plain(line.amount),
            unit: line.unit,
            place: line.place_id,
            lot: line.batch_number,
            only: line.only_for_id ? String(line.only_for_id) : "",
            expected: line.expected ? Number(line.expected) : null,
          }),
        ) ??
      order?.lines.map((line) => used({ item: String(line.item_id), unit: line.unit })) ?? [used()],
  );
  const [outs, setOuts] = useState<Made[]>(
    () =>
      draft?.lines
        .filter((line) => line.is_made)
        .map((line) =>
          made({
            item: String(line.item_id),
            amount: plain(line.amount),
            rejected: Number(line.rejected) ? plain(line.rejected) : "",
            unit: line.unit,
            place: line.place_id,
            lot: line.batch_number,
            share: plain(line.share),
            planned: plain(line.expected),
          }),
        ) ?? [made()],
  );
  const [byPercent, setByPercent] = useState(outs.some((row) => row.share));
  const [costs, setCosts] = useState<{ key: number; kind: string; sum: string }[]>(() =>
    Object.entries(draft?.costs ?? {})
      .filter(([, sum]) => sum)
      .map(([kind, sum]) => ({ key: ++last, kind, sum: String(sum / 100) })),
  );
  const [wrong, setWrong] = useState("");
  const [isChecked, setIsChecked] = useState(false);
  const [open, setOpen] = useState<"recipe" | { add: "raw" | "made" } | { link: Dish; row: number } | null>(null);

  const itemOf = (id: string) => stock.items.find((item) => String(item.id) === id);
  const product = itemOf(outs[0]!.item);
  const { data: recipes, error: noRecipes, refetch } = useLive<KeptRecipe[]>(`stock/recipes/made?item_id=${product?.id}`, { on: Boolean(product) });
  const known = product ? (recipes ?? []).filter((one) => !one.is_retired) : [];
  const recipe = known.find((one) => String(one.id) === about.recipe);
  const { data: menu } = useLive<{ dishes: Dish[] }>("stock/recipes", { on: manages });
  const dishes = menu?.dishes.filter((dish) => dish.way !== "item" && !dish.is_meal) ?? [];
  const several = outs.length > 1;
  const isCosted = stock.costs;
  const set = (more: Partial<typeof about>) => setAbout({ ...about, ...more });
  const setIn = (row: Used, more: Partial<Used>) => setIns(ins.map((one) => (one === row ? { ...row, ...more } : one)));
  const setOut = (row: Made, more: Partial<Made>) => setOuts(outs.map((one) => (one === row ? { ...row, ...more } : one)));
  const usedRows = ins.filter((row) => row.item || row.amount);
  const madeRows = outs.filter((row) => row.item || row.amount);
  const own = (row: Used | Made, typed = row.amount) => (itemOf(row.item) ? inOwn(itemOf(row.item)!, typed, row.unit) : 0);

  const clear = () => {
    setAbout({ ...start(), at: localTime() });
    setIns([used()]);
    setOuts([made()]);
    setCosts([]);
    setWrong("");
    setKey(crypto.randomUUID());
  };
  function problem() {
    if (!madeRows.length || madeRows.some((row) => !row.item)) return t("Choose the finished product in the Destination panel.");
    if (!usedRows.length || usedRows.some((row) => !row.item)) return t("Choose every ingredient in the Source panel.");
    if (usedRows.some((row) => !(Number(row.amount) > 0)) || madeRows.some((row) => !(Number(row.amount) > 0)))
      return t("Every row needs a quantity above zero (for a product, the good quantity).");
    if (madeRows.some((row) => row.rejected && !(Number(row.rejected) >= 0))) return t("Rejected quantity must be zero or more.");
    if (costs.some((row) => row.sum && !(Number(row.sum) >= 0))) return t("An additional cost must be zero or more.");
    const items = [...usedRows, ...madeRows].map((row) => row.item);
    if (new Set(items).size < items.length) return t("An item can appear only once, and an ingredient cannot also be produced.");
    const shares = round(madeRows.reduce((all, row) => all + Number(row.share), 0));
    if (several && byPercent && shares !== 100) return t("The percents add up to {n}; they must add up to 100.", { n: shares });
    if (new Date(about.at) > new Date()) return t("This is in the future");
    if (about.quality === "failed" && about.quality_note.trim().length < 3) return t("Say what failed, so the next person can act on it.");
    if (corrects && about.why.trim().length < 3) return t("Say why the old voucher is wrong.");
    return "";
  }
  const body = (isPosted: boolean) => ({
    key,
    kind: "production",
    post: isPosted,
    happened_at: new Date(about.at).toISOString(),
    note: about.note,
    shift: about.shift,
    place_id: about.place,
    batch: about.batch,
    made_on: about.made_on || null,
    recipe_id: recipe?.id ?? null,
    purchase_id: order?.id ?? draft?.purchase?.id ?? null,
    costs: Object.fromEntries(COSTS.map(([kind]) => [kind, costs.reduce((all, row) => all + (row.kind === kind ? (paise(row.sum) ?? 0) : 0), 0)])),
    lines: [
      ...usedRows.map((row) => ({
        item_id: Number(row.item),
        amount: row.amount,
        unit: row.unit,
        place_id: row.place,
        batch_number: row.lot,
        only_for_id: several && row.only ? Number(row.only) : null,
      })),
      ...madeRows.map((row) => ({
        item_id: Number(row.item),
        is_made: true,
        amount: row.amount,
        rejected: row.rejected || "0",
        unit: row.unit,
        place_id: row.place,
        batch_number: row.lot || about.batch,
        use_by: about.use_by || null,
        expected: row.planned || null,
        share: several && byPercent ? row.share : null,
      })),
    ],
  });
  const save = useAct(async (isPosted: boolean) => {
    if (corrects) return post<Entry>(`stock/entries/${corrects.id}/undo`, { reason: about.why, instead: body(true) });
    const entry = await call<Entry>(draft ? "PUT" : "POST", draft ? `stock/entries/${draft.id}` : "stock/entries", body(isPosted));
    // The batch is posted already, so an inspection that fails to save is said and can be written later.
    if (isPosted && about.quality)
      await post(`stock/entries/${entry.id}/quality`, { quality: about.quality, grade: about.grade, note: about.quality_note }).catch(() =>
        say(t("Voucher {code} posted, but the quality result was not saved. Record it from the reports page.", { code: entry.code }), true),
      );
    return entry;
  }, onDone);
  const store = () => {
    const found = problem();
    setWrong(found);
    if (!found) save.mutate(false);
  };
  const check = () => {
    const found = problem();
    setWrong(found);
    save.reset();
    setIsChecked(!found);
  };
  function fill() {
    const row = outs[0]!;
    if (!recipe) return setWrong(t("Choose which recipe to fill from."));
    const planned = row.planned || row.amount;
    if (!(Number(row.amount) > 0) || !planned) return setWrong(t("Type the planned good quantity first; the recipe is scaled to it."));
    const times = own(row) / Number(recipe.makes);
    setWrong("");
    setIns(
      recipe.lines.map((line) =>
        used({
          item: String(line.item_id),
          unit: line.unit,
          amount: String(round(Number(line.amount) * times)),
          expected: round(inOwn(itemOf(String(line.item_id))!, line.amount, line.unit) * times),
        }),
      ),
    );
    setOut(row, { planned: row.amount });
    say(
      t("Filled from {name} v{version} for {amount}. Type what was really used.", {
        name: recipe.name,
        version: recipe.version,
        amount: amount(row.amount, row.unit),
      }),
    );
  }
  function keepRecipe() {
    if (madeRows.length !== 1 || !madeRows[0]!.item) return setWrong(t("To save a recipe, choose exactly one finished product in Destination."));
    if (!(Number(madeRows[0]!.amount) > 0)) return setWrong(t("Type the good quantity first: the recipe is saved for that quantity."));
    if (!usedRows.length || usedRows.some((row) => !row.item || !(Number(row.amount) > 0)))
      return setWrong(t("Choose every ingredient and give each a quantity above zero before saving a recipe."));
    setWrong("");
    setOpen("recipe");
  }
  const pickMade = (row: Made, id: string) => {
    const dish = dishes.find((one) => DISH + one.id === id);
    if (dish) return setOpen({ link: dish, row: row.key });
    setOut(row, { item: id, unit: itemOf(id)?.unit ?? "", planned: "" });
    set({ recipe: "" });
  };
  const products: Found[] = [
    ...itemsToFind(stock.items.filter((item) => item.is_made)),
    ...dishes.map((dish) => ({ value: DISH + dish.id, name: dish.name, hint: dish.category, group: t("On the menu, not in stock yet") })),
  ];
  const planned = usedRows.filter((row) => row.expected);
  const apart = planned.length
    ? (100 * planned.reduce((all, row) => all + own(row) - row.expected!, 0)) / planned.reduce((all, row) => all + row.expected!, 0)
    : null;
  const busy = save.isPending;

  const more = (row: Used | Made, change: (more: { place?: number | null; lot?: string }) => void, label: string) => (
    <div className="mt-1 grid grid-cols-[minmax(7rem,1fr)_5rem] gap-1">
      <PlaceFind label={label} places={stock.places} value={row.place} empty={t("No place")} onChange={(place) => change({ place })} />
      <input
        className="control h-9!"
        aria-label={t("Lot or batch no.")}
        placeholder={t("Lot")}
        value={row.lot}
        onChange={(event) => change({ lot: event.target.value })}
      />
    </div>
  );
  const unit = (row: Used | Made, change: (unit: string) => void) => (
    <Finder
      label={t("Unit")}
      empty={t("Unit")}
      off={!row.item}
      value={row.unit}
      options={(itemOf(row.item)?.units ?? []).map((one) => ({ value: one.name, name: unitName(one.name) }))}
      onChange={change}
    />
  );
  const typed = (label: string, value: string, change: (value: string) => void, more = {}) => (
    <input
      inputMode="decimal"
      className="control w-20!"
      aria-label={label}
      value={value}
      onChange={(event) => change(event.target.value.replace(",", "."))}
      {...more}
    />
  );
  const drop = (label: string, off: boolean, act: () => void) => (
    <Button kind="ghost" size="small-icon" aria-label={label} disabled={off} onClick={act}>
      <X />
    </Button>
  );

  const sheet = (
    <div className="flex flex-col gap-4">
      <section aria-label={t("Voucher details")} className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Slot label={t("Date and time")} className="max-md:col-span-2">
          <input type="datetime-local" className="control" value={about.at} onChange={(event) => set({ at: event.target.value })} />
        </Slot>
        <Slot label={t("Batch / reference no.")}>
          <input className="control" placeholder={t("Optional, e.g. MOMO-12")} value={about.batch} onChange={(event) => set({ batch: event.target.value })} />
        </Slot>
        <Slot label={t("Location / godown")}>
          <PlaceFind places={stock.places} value={about.place} empty={t("Not stated")} onChange={(place) => set({ place })} />
        </Slot>
        <Slot label={t("Shift")}>
          <Finder
            value={about.shift}
            empty={t("None")}
            options={[{ value: "", name: t("None") }, ...SHIFTS.map(([value, name]) => ({ value, name }))]}
            onChange={(shift) => set({ shift })}
          />
        </Slot>
        <Slot label={t("Made on")}>
          <input type="date" className="control" value={about.made_on} onChange={(event) => set({ made_on: event.target.value })} />
        </Slot>
        <Slot label={t("Use by")}>
          <input type="date" className="control" value={about.use_by} onChange={(event) => set({ use_by: event.target.value })} />
        </Slot>
      </section>
      <div className="grid gap-4 2xl:grid-cols-2">
        <Panel
          title={t("Source / Consumption")}
          side={
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-56">
                <Finder
                  label={t("Recipe")}
                  value={about.recipe}
                  empty={t("No recipe (manual)")}
                  none={t("No recipe matches")}
                  options={[
                    { value: "", name: t("No recipe (manual)") },
                    ...known.map((one) => ({
                      value: String(one.id),
                      name: one.name,
                      hint: t("base {amount} · v{version}", { amount: amount(one.makes, one.unit), version: one.version }),
                    })),
                  ]}
                  onChange={(recipe) => set({ recipe })}
                />
              </div>
              <Button size="small" disabled={!recipe} onClick={fill}>
                {t("Fill from recipe")}
              </Button>
              {manages && (
                <Button size="small" disabled={busy} title={t("Keeps these ingredients as a reusable recipe. Stock is not changed.")} onClick={keepRecipe}>
                  {t("Save as recipe")}
                </Button>
              )}
            </div>
          }
        >
          <div className="border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
            {!product ? (
              <p role="status">{t("Choose the product to produce first; its saved recipes will appear here.")}</p>
            ) : noRecipes ? (
              <p role="alert" className="text-destructive">
                {t("Could not load recipes for this product.")}{" "}
                <button type="button" className="underline" onClick={() => refetch()}>
                  {t("Try again")}
                </button>
              </p>
            ) : !recipes ? (
              <p role="status">{t("Loading recipes…")}</p>
            ) : (
              !known.length && (
                <p role="status" className="font-bold text-foreground">
                  {t("No saved recipes for this product yet")}
                </p>
              )
            )}
            <p>
              {t(
                "A recipe is a reusable list of ingredients and quantities for making one product. Choosing one fills the rows below; you can change every number before saving. Saving a recipe never changes stock; only posting this voucher does.",
              )}{" "}
              {manages && (
                <>
                  <Link to="/inventory/recipes" target="_blank" className="underline underline-offset-2">
                    {t("Create recipe")}
                  </Link>{" "}
                  {t("in a new tab, or fill the rows and press Save as recipe.")}
                </>
              )}
            </p>
          </div>
          <div className="overflow-x-auto p-2">
            <table className="w-full min-w-xl">
              <thead>
                <tr>
                  <th className={HEAD}>{t("Name of item")}</th>
                  <th className={`${HEAD} text-end!`}>{t("Available")}</th>
                  <th className={HEAD}>{t("Quantity")}</th>
                  <th className={HEAD}>{t("Unit")}</th>
                  <th className={`${HEAD} text-end!`}>{t("Expected")}</th>
                  {isCosted && (
                    <>
                      <th className={`${HEAD} text-end!`}>{t("Rate")}</th>
                      <th className={`${HEAD} text-end!`}>{t("Amount")}</th>
                    </>
                  )}
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody>
                {ins.map((row, i) => {
                  const item = itemOf(row.item);
                  const isShort = item && own(row) > Number(item.on_hand);
                  const apart = row.expected && Number(row.amount) > 0 ? round(own(row) - row.expected) : 0;
                  return (
                    <tr key={row.key} className="border-b border-border/60 align-top [&>td]:p-1">
                      <td>
                        <Finder
                          label={t("Ingredient")}
                          value={row.item}
                          empty={t("Search items…")}
                          none={t("No item matches")}
                          options={itemsToFind(stock.items.filter((one) => !one.is_made))}
                          onChange={(id) => setIn(row, { item: id, unit: itemOf(id)?.unit ?? "", expected: null })}
                        />
                        {more(row, (values) => setIn(row, values), t("Take from place"))}
                        {several && (
                          <Finder
                            label={t("Cost belongs to")}
                            className="mt-1"
                            value={row.only}
                            empty={t("Shared by all products")}
                            options={[
                              { value: "", name: t("Shared by all products") },
                              ...madeRows
                                .filter((one) => one.item)
                                .map((one) => ({ value: one.item, name: t("Only {name}", { name: itemOf(one.item)?.name }) })),
                            ]}
                            onChange={(only) => setIn(row, { only })}
                          />
                        )}
                      </td>
                      <td className={`pt-2.5! text-end text-xs tabular-nums ${isShort ? "font-semibold text-destructive" : "text-muted-foreground"}`}>
                        {item ? amount(item.on_hand, item.unit) : "–"}
                        {isShort && ` · ${t("short")}`}
                      </td>
                      <td>
                        {typed(t("Quantity consumed"), row.amount, (value) => setIn(row, { amount: value }), {
                          onKeyDown: (event: React.KeyboardEvent) => event.key === "Enter" && i === ins.length - 1 && setIns([...ins, used()]),
                        })}
                      </td>
                      <td className="min-w-22">{unit(row, (value) => setIn(row, { unit: value }))}</td>
                      <td className="pt-2.5! text-end text-xs text-muted-foreground tabular-nums">
                        {expects(row, itemOf(row.item)?.unit)}
                        {apart !== 0 && (
                          <span className={`block ${Math.abs(apart / row.expected!) > 0.05 ? "text-destructive" : ""}`}>
                            {signed(apart)} ({signed(Math.round((1000 * apart) / row.expected!) / 10)}%)
                          </span>
                        )}
                      </td>
                      {isCosted && (
                        <>
                          <td className="pt-2.5! text-end text-xs tabular-nums">{item?.cost ? bare(item.cost) : "–"}</td>
                          <td className="pt-2.5! text-end tabular-nums">{item?.cost && own(row) ? bare(own(row) * Number(item.cost)) : "–"}</td>
                        </>
                      )}
                      <td>{drop(t("Remove ingredient row"), ins.length < 2, () => setIns(ins.filter((one) => one !== row)))}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {apart != null && (
              <p className="px-1 pt-1 text-xs text-muted-foreground">
                {t("Against the recipe:")}{" "}
                <b className={Math.abs(apart) > 5 ? "text-destructive" : "text-foreground"}>{signed(Math.round(apart * 10) / 10)}%</b>{" "}
                {t("ingredient use. Less is not automatically better.")}
              </p>
            )}
            <div className="flex flex-wrap gap-1 px-1 pt-1">
              <Button size="small" onClick={() => setIns([...ins, used()])}>
                {t("+ Add source row")}
              </Button>
              {manages && (
                <Button kind="ghost" size="small" onClick={() => setOpen({ add: "raw" })}>
                  {t("+ Add inventory item")}
                </Button>
              )}
            </div>
          </div>
        </Panel>
        <Panel title={t("Destination / Production")}>
          <div className="overflow-x-auto p-2">
            <table className="w-full min-w-md">
              <thead>
                <tr>
                  <th className={HEAD}>{t("Name of item")}</th>
                  <th className={HEAD}>{t("Good qty")}</th>
                  <th className={HEAD}>{t("Rejected")}</th>
                  <th className={HEAD}>{t("Unit")}</th>
                  {several && byPercent && <th className={HEAD}>{t("Cost %")}</th>}
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody>
                {outs.map((row) => (
                  <tr key={row.key} className="border-b border-border/60 align-top [&>td]:p-1">
                    <td>
                      <Finder
                        label={t("Finished product")}
                        value={row.item}
                        empty={t("Search products…")}
                        none={t("No item matches")}
                        options={products}
                        onChange={(id) => pickMade(row, id)}
                      />
                      {more(row, (values) => setOut(row, values), t("Put into place"))}
                    </td>
                    <td>
                      {typed(t("Good quantity produced"), row.amount, (value) => setOut(row, { amount: value }))}
                      {row.planned && <p className="mt-0.5 text-xs text-muted-foreground">{t("Plan {n}", { n: num(row.planned) })}</p>}
                    </td>
                    <td>{typed(t("Rejected quantity"), row.rejected, (value) => setOut(row, { rejected: value }), { placeholder: "0" })}</td>
                    <td className="min-w-22">{unit(row, (value) => setOut(row, { unit: value }))}</td>
                    {several && byPercent && <td>{typed(t("Cost percent"), row.share, (value) => setOut(row, { share: value }))}</td>}
                    <td>{drop(t("Remove product row"), outs.length < 2, () => setOuts(outs.filter((one) => one !== row)))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex flex-wrap gap-1 px-1 pt-1">
              <Button size="small" onClick={() => setOuts([...outs, made()])}>
                {t("+ Add co-product")}
              </Button>
              {manages && permissions.includes("manage_menu") && (
                <Button kind="ghost" size="small" onClick={() => setOpen({ add: "made" })}>
                  {t("+ Add menu item")}
                </Button>
              )}
            </div>
            <p className="px-1 pt-1 text-xs text-muted-foreground">
              {t("Good quantity goes into stock. Rejected pieces are only recorded; their cost stays in the batch and is carried by the good pieces.")}
            </p>
            {several && (
              <fieldset className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-muted/40 p-2 text-xs">
                <span className="font-medium">{t("Split shared cost between products:")}</span>
                {[t("by good quantity (same unit)"), t("by manual percent")].map((name, i) => (
                  <label key={name} className="flex items-center gap-1">
                    <input type="radio" name="split" className="accent-primary" checked={byPercent === Boolean(i)} onChange={() => setByPercent(Boolean(i))} />{" "}
                    {name}
                  </label>
                ))}
                <span className="text-muted-foreground">{t("A material marked “Only …” goes wholly to that product.")}</span>
              </fieldset>
            )}
          </div>
          {isCosted ? (
            <div className="flex flex-col items-start gap-1 border-t border-border p-3">
              <h4 className="text-xs font-medium text-muted-foreground">{t("Additional production costs (optional)")}</h4>
              {costs.map((row) => {
                const change = (more: Partial<typeof row>) => setCosts(costs.map((one) => (one === row ? { ...row, ...more } : one)));
                return (
                  <div key={row.key} className="grid w-full grid-cols-[1fr_6rem_2rem] gap-2">
                    <Finder
                      label={t("Cost category")}
                      value={row.kind}
                      options={COSTS.map(([value, name]) => ({ value, name }))}
                      onChange={(kind) => change({ kind })}
                    />
                    <input
                      inputMode="decimal"
                      className="control"
                      aria-label={t("Cost amount")}
                      value={row.sum}
                      onChange={(event) => change({ sum: event.target.value })}
                    />
                    {drop(t("Remove cost"), false, () => setCosts(costs.filter((one) => one !== row)))}
                  </div>
                );
              })}
              <Button kind="ghost" size="small" onClick={() => setCosts([...costs, { key: ++last, kind: "labour", sum: "" }])}>
                {t("+ Add cost")}
              </Button>
              <p className="text-xs text-muted-foreground">{t("“Recovered scrap / by-product” is subtracted from the batch cost.")}</p>
            </div>
          ) : (
            <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
              {t("Costing is switched off, so this voucher records quantities only.")}
            </p>
          )}
          {!corrects && (
            <div className="grid grid-cols-2 gap-2 border-t border-border p-3">
              <Slot label={t("Quality result")}>
                <Finder
                  value={about.quality}
                  empty={t("Not recorded")}
                  options={QUALITY.map(([value, name]) => ({ value, name }))}
                  onChange={(quality) => set({ quality })}
                />
              </Slot>
              <Slot label={t("Grade")}>
                <input
                  className="control"
                  placeholder={t("e.g. A")}
                  disabled={!about.quality}
                  value={about.grade}
                  onChange={(event) => set({ grade: event.target.value })}
                />
              </Slot>
              <Slot label={about.quality === "failed" ? t("Quality notes (required)") : t("Quality notes")} className="col-span-2">
                <input
                  className="control"
                  disabled={!about.quality}
                  value={about.quality_note}
                  onChange={(event) => set({ quality_note: event.target.value })}
                />
              </Slot>
            </div>
          )}
        </Panel>
      </div>
      <Slot label={t("Narration")}>
        <input
          className="control"
          maxLength={500}
          placeholder={t("Optional note for this voucher")}
          value={about.note}
          onChange={(event) => set({ note: event.target.value })}
        />
      </Slot>
      {corrects && (
        <Slot label={t("Why the old voucher is wrong (required)")}>
          <input className="control" value={about.why} onChange={(event) => set({ why: event.target.value })} />
        </Slot>
      )}
    </div>
  );
  return (
    <div className="flex min-h-[70vh] flex-col overflow-hidden rounded-md border border-[#7aa6cf] bg-[#e9f2fb] text-sm dark:border-border dark:bg-card">
      <div className="flex justify-between bg-[#8fb8de] px-3 py-1 font-semibold text-[#0b2a4a] dark:bg-muted dark:text-foreground">
        <span>{t("Inventory Voucher Creation")}</span>
        <span>{from ? t("From {order}", { order: from }) : t("Manufacturing")}</span>
      </div>
      <div className="flex flex-wrap items-center gap-3 px-3 py-2">
        <span className="rounded-sm bg-[#2f5fa7] px-3 py-0.5 font-semibold text-white">{t("Stock Journal")}</span>
        <span>
          {t("No.")} <b>{!corrects && draft ? draft.code : t("given when saved")}</b>
        </span>
        <span className="mx-auto font-semibold underline underline-offset-4">{t("Manufacturing: materials used, products made")}</span>
        <span className="text-xs text-muted-foreground">{t("Nothing changes in stock until you post")}</span>
      </div>
      <div className="flex-1 bg-background p-4">
        {isChecked ? (
          <Checked
            {...{ stock, isCosted, usedRows, madeRows, own, byPercent, costs, place: about.place }}
            recipe={recipe && `${recipe.name} v${recipe.version}`}
          />
        ) : (
          sheet
        )}
        {wrong && !isChecked && (
          <p role="alert" className="mt-3 text-destructive">
            {wrong}
          </p>
        )}
        <div className="mt-3 empty:hidden">{save.error && <Problem error={save.error} />}</div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-background px-4 py-3">
        {isChecked ? (
          <Button onClick={() => (setIsChecked(false), save.reset())}>{t("Back to edit")}</Button>
        ) : corrects ? (
          <span />
        ) : (
          <Button onClick={clear}>{t("Clear")}</Button>
        )}
        <div className="flex flex-wrap gap-2">
          {!corrects && (
            <Button disabled={busy} title={t("Keeps the voucher for later. Stock is not changed.")} onClick={store}>
              {busy ? t("Saving…") : t("Save draft (no stock change)")}
            </Button>
          )}
          {isChecked ? (
            <Button kind="main" disabled={busy} onClick={() => save.mutate(true)}>
              {busy ? t("Posting…") : t("Post voucher & update stock")}
            </Button>
          ) : (
            <Button kind="main" disabled={busy} onClick={check}>
              {t("Review voucher")}
            </Button>
          )}
        </div>
      </div>
      {open === "recipe" && product && (
        <KeepRecipe
          product={product}
          makes={own(madeRows[0]!)}
          rows={usedRows}
          onClose={() => setOpen(null)}
          onKept={(kept) => (set({ recipe: String(kept.id) }), setOpen(null))}
        />
      )}
      {open && typeof open === "object" && "add" in open && (
        <AddItem
          isMade={open.add === "made"}
          units={stock.built_in_units}
          onClose={() => setOpen(null)}
          onAdded={(item) => {
            const id = String(item.id);
            if (item.is_made)
              setOuts((rows) =>
                rows.some((row) => !row.item)
                  ? rows.map((row) => (row === rows.find((one) => !one.item) ? { ...row, item: id, unit: item.unit } : row))
                  : [...rows, made({ item: id, unit: item.unit })],
              );
            else
              setIns((rows) =>
                rows.some((row) => !row.item)
                  ? rows.map((row) => (row === rows.find((one) => !one.item) ? { ...row, item: id, unit: item.unit } : row))
                  : [...rows, used({ item: id, unit: item.unit })],
              );
            setOpen(null);
          }}
        />
      )}
      {open && typeof open === "object" && "link" in open && (
        <LinkDish
          dish={open.link}
          units={stock.built_in_units}
          onClose={() => setOpen(null)}
          onLinked={(item) => (
            setOuts((rows) => rows.map((row) => (row.key === open.row ? { ...row, item: String(item.id), unit: item.unit } : row))), setOpen(null)
          )}
        />
      )}
    </div>
  );
}

/** The voucher once more before it counts, with what it will cost. */
function Checked({
  stock,
  isCosted,
  usedRows,
  madeRows,
  own,
  byPercent,
  costs,
  recipe,
  place,
}: {
  stock: Stock;
  isCosted: boolean;
  usedRows: Used[];
  madeRows: Made[];
  own: (row: Used | Made, typed?: string) => number;
  byPercent: boolean;
  costs: { kind: string; sum: string }[];
  recipe?: string;
  place: number | null;
}) {
  const itemOf = (id: string) => stock.items.find((item) => String(item.id) === id)!;
  const placeOf = (id: number | null) => stock.places.find((one) => one.id === (id ?? place))?.name;
  const worth = (row: Used) => (itemOf(row.item).cost == null ? null : own(row) * Number(itemOf(row.item).cost));
  const materials = usedRows.some((row) => worth(row) == null) ? null : usedRows.reduce((all, row) => all + worth(row)!, 0);
  const extra = costs.reduce((all, row) => all + (paise(row.sum) ?? 0) * (row.kind === "recovered" ? -1 : 1), 0);
  const total = materials == null ? null : Math.max(0, materials + extra);
  const direct = (id: string) => usedRows.filter((row) => row.only === id).reduce((all, row) => all + (worth(row) ?? 0), 0);
  const goods = madeRows.reduce((all, row) => all + own(row), 0);
  const shared = total == null ? 0 : total - madeRows.reduce((all, row) => all + direct(row.item), 0);
  const share = (row: Made) => (madeRows.length < 2 ? 1 : byPercent ? Number(row.share) / 100 : own(row) / goods);
  const short = usedRows.filter((row) => own(row) > Number(itemOf(row.item).on_hand));
  const line = "border-t border-border [&>td]:px-2 [&>td]:py-1.5 [&>td:not(:first-child)]:text-end [&>td:not(:first-child)]:tabular-nums";
  const heads = (names: string[]) => (
    <thead>
      <tr>
        {names.map((name, i) => (
          <th key={name} className={`px-2 py-1 text-xs font-medium text-muted-foreground ${i ? "text-end" : "text-start"}`}>
            {name}
          </th>
        ))}
      </tr>
    </thead>
  );
  return (
    <div className="flex flex-col gap-4">
      <p className="font-medium">{t("Check the voucher. Stock changes only when you press “Post voucher & update stock”.")}</p>
      <p className="text-xs text-muted-foreground">
        {recipe ? t("Recipe baseline: {recipe}.", { recipe }) : t("No recipe baseline: quantities were entered by hand.")}
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={t("Source / Consumption")}>
          <div className="overflow-x-auto">
            <table className="w-full">
              {heads([t("Item"), t("Used"), t("Expected"), ...(isCosted ? [t("Rate"), t("Amount")] : [])])}
              <tbody>
                {usedRows.map((row) => (
                  <tr key={row.key} className={line}>
                    <td>
                      {itemOf(row.item).name}
                      {placeOf(row.place) && <span className="block text-xs text-muted-foreground">{t("from {place}", { place: placeOf(row.place) })}</span>}
                    </td>
                    <td>−{amount(row.amount, row.unit)}</td>
                    <td className="text-xs text-muted-foreground">
                      {expects(row, itemOf(row.item)?.unit)}
                      {row.expected && round(own(row) - row.expected) ? (
                        <span className="block">
                          {signed(round(own(row) - row.expected))} ({num(Math.round((100 * (own(row) - row.expected)) / row.expected))}%)
                        </span>
                      ) : null}
                    </td>
                    {isCosted && (
                      <>
                        <td>
                          {bare(itemOf(row.item).cost)}
                          <span className="block text-xs text-muted-foreground">{t("average cost")}</span>
                        </td>
                        <td>{bare(worth(row))}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
        <Panel title={t("Destination / Production")}>
          <div className="overflow-x-auto">
            <table className="w-full">
              {heads([t("Item"), t("Good"), t("Rejected"), ...(isCosted ? [t("Share"), t("Allocated"), t("Cost / good unit")] : [])])}
              <tbody>
                {madeRows.map((row) => {
                  const cost = total == null ? null : direct(row.item) + shared * share(row);
                  return (
                    <tr key={row.key} className={line}>
                      <td>
                        {itemOf(row.item).name}
                        {placeOf(row.place) && <span className="block text-xs text-muted-foreground">{t("into {place}", { place: placeOf(row.place) })}</span>}
                        {row.planned && (
                          <span className="block text-xs text-muted-foreground">
                            {t("yield {n}% of plan {plan}", {
                              n: num(Math.round((1000 * Number(row.amount)) / Number(row.planned)) / 10),
                              plan: num(row.planned),
                            })}
                          </span>
                        )}
                      </td>
                      <td>+{amount(row.amount, row.unit)}</td>
                      <td>
                        {Number(row.rejected)
                          ? `${num(row.rejected)} (${num(Math.round((100 * Number(row.rejected)) / (Number(row.rejected) + Number(row.amount))))}%)`
                          : "–"}
                      </td>
                      {isCosted && (
                        <>
                          <td>{madeRows.length < 2 ? "–" : `${num(Math.round(share(row) * 1000) / 10)}%`}</td>
                          <td>{bare(cost)}</td>
                          <td className="font-semibold">{bare(cost && cost / own(row))}</td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
      {isCosted ? (
        <>
          <dl className="grid grid-cols-2 gap-3 rounded-xl border border-border p-3 sm:grid-cols-4">
            {[
              [t("Material cost"), bare(materials)],
              [t("Additional costs"), bare(extra)],
              [t("Total batch cost"), bare(total)],
              [t("Split method"), madeRows.length < 2 ? t("Single product") : byPercent ? t("Manual percent") : t("By good quantity")],
            ].map(([name, value]) => (
              <div key={name}>
                <dt className="text-xs text-muted-foreground">{name}</dt>
                <dd className="tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">
            {t("Cost per good unit = (materials + additional costs − recovered scrap value) × share ÷ good quantity.")}
          </p>
          {materials == null && (
            <p role="alert" className="rounded-lg border border-destructive/40 p-3 text-destructive">
              {t(
                "Costing is on, so this voucher cannot be posted without a cost for every ingredient. Receive the ingredient with a unit cost on a purchase order so it carries an average cost.",
              )}
            </p>
          )}
        </>
      ) : (
        <p className="text-xs text-muted-foreground">{t("Costing is switched off: this voucher records quantities only. No costs were applied.")}</p>
      )}
      {short.length > 0 && (
        <p role="alert" className="text-destructive">
          {t("Not enough stock: {items}. Stock is never allowed to go below zero, so fix the count or the quantity first.", {
            items: short
              .map((row) => `${itemOf(row.item).name} ${amount(row.amount, row.unit)} / ${amount(itemOf(row.item).on_hand, itemOf(row.item).unit)}`)
              .join("; "),
          })}
        </p>
      )}
    </div>
  );
}

function KeepRecipe({
  product,
  makes,
  rows,
  onClose,
  onKept,
}: {
  product: StockItem;
  makes: number;
  rows: Used[];
  onClose: () => void;
  onKept: (recipe: { id: number }) => void;
}) {
  const [name, setName] = useState(product.name);
  const keep = useAct(
    () =>
      call<{ kept: { id: number; name: string; version: number }[] }>("PUT", `stock/recipes/item/${product.id}`, {
        way: "recipe",
        name: name.trim(),
        makes: String(round(makes)),
        lines: rows.map((row) => ({ item_id: Number(row.item), amount: row.amount, unit: row.unit })),
      }),
    ({ kept }) => (
      say(t("Recipe saved. Stock was not changed.")), onKept(kept.filter((one) => one.name === name.trim()).sort((a, b) => b.version - a.version)[0]!)
    ),
  );
  return (
    <Dialog
      title={t("Save as recipe")}
      about={t(
        "Saves the ingredients and quantities in this voucher as a reusable recipe for {name}, making {amount}. This does not change stock and does not save or post the voucher.",
        { name: product.name, amount: amount(makes, product.unit) },
      )}
      onClose={onClose}
    >
      <Form onSubmit={() => name.trim() && keep.mutate()}>
        <div className="mb-4 flex flex-col gap-3">
          <Slot label={t("Recipe name")}>
            <input className="control" autoFocus maxLength={60} value={name} onChange={(event) => setName(event.target.value)} />
          </Slot>
          <Problem error={keep.error} />
        </div>
        <Foot>
          <Button onClick={onClose} disabled={keep.isPending}>
            {t("Cancel")}
          </Button>
          <Button type="submit" kind="main" disabled={keep.isPending || !name.trim()}>
            {keep.isPending ? t("Saving…") : t("Save recipe")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

const newItem = (name: string, unit: string, isMade: boolean) => post<StockItem>("stock/items", { name, unit, is_made: isMade, lowest: 0 });
const sellsOne = (dishId: number, item: StockItem) =>
  call("PUT", `stock/recipes/dish/${dishId}`, { way: "item", lines: [{ item_id: item.id, amount: "1", unit: item.unit }] });
const UnitChoice = ({ label, units, value, onChange }: { label: string; units: string[]; value: string; onChange: (unit: string) => void }) => (
  <Slot label={label}>
    <Finder value={value} options={units.map((unit) => ({ value: unit, name: unitName(unit) }))} onChange={onChange} />
  </Slot>
);

/** A new stock item without leaving the voucher; something made here can go on the menu at once. */
function AddItem({ isMade, units, onClose, onAdded }: { isMade: boolean; units: string[]; onClose: () => void; onAdded: (item: StockItem) => void }) {
  const [unit, setUnit] = useState(isMade ? "piece" : "kg");
  const [onMenu, setOnMenu] = useState(isMade);
  const [category, setCategory] = useState("");
  const [wrong, setWrong] = useState("");
  const { data: menu } = useLive<MenuToEdit>("menu", { on: isMade });
  const add = useAct(async (data: Record<string, string>) => {
    const item = await newItem(data.name!, unit, isMade);
    // The stock item is there now. What fails after it is said, and can be done under Menu.
    if (onMenu)
      await post<{ id: number }>("menu/dishes", {
        category_id: Number(category),
        name: data.name,
        price: paise(data.price),
        gst_rate: data.tax,
        food_type: "veg",
      })
        .then((dish) => sellsOne(dish.id, item))
        .catch((error: Error) => say(t("{name} was added to stock, but not to the menu: {why}", { name: data.name, why: error.message }), true));
    return item;
  }, onAdded);
  return (
    <Dialog
      title={isMade ? t("Add menu item") : t("Add inventory item")}
      about={
        isMade
          ? t("Creates a finished product you can produce in this voucher, and by default puts it on the POS menu. Stock starts at zero.")
          : t("Creates a raw material you can use in this voucher. Stock starts at zero.")
      }
      onClose={onClose}
    >
      <Form
        onSubmit={(data) => {
          const missing = !data.name?.trim()
            ? t("Type the item name.")
            : !onMenu
              ? ""
              : !category
                ? t("Choose the menu category this item will appear under.")
                : paise(data.price) == null
                  ? t("Type the selling price. It is not filled in for you.")
                  : !data.tax || !(Number(data.tax) >= 0)
                    ? t("Type the tax rate in percent (0 if none). It is not filled in for you.")
                    : "";
          setWrong(missing);
          if (!missing) add.mutate(data);
        }}
      >
        <div className="mb-4 flex flex-col gap-4">
          <Slot label={t("Name")}>
            <input name="name" className="control" autoFocus maxLength={120} />
          </Slot>
          <UnitChoice label={t("Stock unit")} units={units} value={unit} onChange={setUnit} />
          {isMade && (
            <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
              <Check label={t("Also sell this on the POS menu")} checked={onMenu} onChange={(event) => setOnMenu(event.target.checked)} />
              {onMenu && (
                <>
                  <Slot label={t("Menu category")}>
                    <Finder
                      value={category}
                      empty={t("Choose a category")}
                      none={t("No category matches")}
                      options={menu?.categories.map((one) => ({ value: String(one.id), name: one.name })) ?? []}
                      onChange={setCategory}
                    />
                  </Slot>
                  <div className="grid grid-cols-2 gap-3">
                    <Slot label={menu?.prices_with_gst ? t("Selling price (tax included)") : t("Selling price (before tax)")}>
                      <input name="price" inputMode="decimal" className="control" />
                    </Slot>
                    <Slot label={t("Tax rate %")}>
                      <input name="tax" inputMode="decimal" className="control" placeholder={t("e.g. 5")} />
                    </Slot>
                  </div>
                  <p className="text-xs text-muted-foreground">{t("Each sale takes one {unit} out of this item's stock.", { unit: unitName(unit) })}</p>
                </>
              )}
            </div>
          )}
          {wrong && (
            <p role="alert" className="text-destructive">
              {wrong}
            </p>
          )}
          <Problem error={add.error} />
        </div>
        <Foot>
          <Button onClick={onClose} disabled={add.isPending}>
            {t("Cancel")}
          </Button>
          <Button type="submit" kind="main" disabled={add.isPending}>
            {add.isPending ? t("Adding…") : isMade ? t("Add menu item") : t("Add inventory item")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

type Dish = { id: number; name: string; category: string; way: "" | "none" | "recipe" | "item"; is_meal?: boolean };
/** A dish that is made ahead: it gets a stock item of its own, and a sale takes one of it. */
function LinkDish({ dish, units, onClose, onLinked }: { dish: Dish; units: string[]; onClose: () => void; onLinked: (item: StockItem) => void }) {
  const [unit, setUnit] = useState("piece");
  const link = useAct(async () => {
    const item = await newItem(dish.name, unit, true);
    await sellsOne(dish.id, item);
    return item;
  }, onLinked);
  return (
    <Dialog
      title={t("Produce {name} into stock", { name: dish.name })}
      about={t(
        "{name} is on your menu but not tracked in stock yet. This adds a stock item with the same name and links it, so the quantity you make is kept in stock and each sale takes one off.",
        { name: dish.name },
      )}
      onClose={onClose}
    >
      <div className="mb-4 flex flex-col gap-3">
        <UnitChoice label={t("Count it in")} units={units} value={unit} onChange={setUnit} />
        <p className="text-xs text-muted-foreground">
          {t("One sale takes one {unit} off stock. Menu price and tax stay as they are.", { unit: unitName(unit) })}
        </p>
        {dish.way === "recipe" && (
          <p className="rounded-lg bg-muted/50 p-2 text-xs text-muted-foreground">
            {t(
              "Sales of {name} currently take its recipe ingredients off stock. After this they take the finished {name} you produce instead, so the ingredients are used up when you post the voucher, not at each sale.",
              { name: dish.name },
            )}
          </p>
        )}
        <Problem error={link.error} />
      </div>
      <Foot>
        <Button onClick={onClose} disabled={link.isPending}>
          {t("Cancel")}
        </Button>
        <Button kind="main" disabled={link.isPending} onClick={() => link.mutate(undefined, { onError: sayWhy })}>
          {link.isPending ? t("Linking…") : t("Use {name} as finished product", { name: dish.name })}
        </Button>
      </Foot>
    </Dialog>
  );
}
