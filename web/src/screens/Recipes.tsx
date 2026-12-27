import { BookOpen, ChevronRight, CircleCheck, Clock, Pencil, Plus, Search, Trash2, TriangleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useSearchParams } from "react-router";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { num, type StockItem, useStock } from "../stock";
import { say } from "../toast";
import { Actions, Body, Button, Card, Dialog, Form, Loading, Mark, PageHead, Problem, rupees, Skeleton, TextArea } from "../ui";
import { t } from "../words";

type Way = "" | "none" | "recipe" | "item";
type Row = {
  kind: "dish" | "option" | "item";
  id: number;
  name: string;
  category: string;
  way: Way;
  is_meal?: boolean;
  per_kilo?: boolean;
  unit?: string;
  price?: number;
  cost?: string | number | null;
  share?: string | null;
  margin?: number | null;
  minutes?: number | null;
  dish_ids?: number[];
  uses: string[];
  stock: "" | "low" | "short";
};
type Recipes = { dishes: Row[]; options: Row[]; made: Row[] };
type Recipe = {
  kind: Row["kind"];
  id: number;
  name: string;
  way: Way;
  note: string;
  makes: string;
  unit: string;
  price: number | null;
  about: string;
  cost: string | null;
  lines: {
    item_id: number;
    item: string;
    amount: string;
    unit: string;
    in_stock_unit: string;
    stock_unit: string;
    on_hand: string;
    stock: Row["stock"];
    cost?: number | null;
  }[];
  kept: Kept[];
};
type Kept = {
  id: number;
  name: string;
  version: number;
  makes: string;
  note: string;
  lines: { item_id: number; amount: string; unit: string }[];
  is_retired: boolean;
  is_used: boolean;
  by: string;
  at: string;
};

type Filter = "all" | "configured" | "missing" | "warnings";
const FILTERS: { value: Filter; name: string }[] = [
  { value: "all", name: t("All") },
  { value: "configured", name: t("Configured") },
  { value: "missing", name: t("Missing") },
  { value: "warnings", name: t("Stock warnings") },
];
const has = (row: Row) => row.uses.length > 0;

/** What every dish takes. A dish opens in a window, for those who run the stock with a way to change it. */
export function RecipesScreen() {
  const [params] = useSearchParams();
  const { data, error } = useLive<Recipes>("stock/recipes");
  const [text, setText] = useState(params.get("ingredient") ?? "");
  const [filter, setFilter] = useState<Filter>("all");
  const [openId, setOpenId] = useState<number | null>(null);
  const [edit, setEdit] = useState<Row | null>(null);
  const all = data?.dishes ?? [];
  const open = all.find((row) => row.id === openId);
  const fits = { all: () => true, configured: has, missing: (row: Row) => !has(row), warnings: (row: Row) => row.stock !== "" };
  const wanted = text.trim().toLowerCase();
  const shown = all.filter((row) => fits[filter](row) && [row.name, row.category, ...row.uses].some((word) => word.toLowerCase().includes(wanted)));
  const figures = [
    [t("Configured recipes"), all.filter(has).length, ""],
    [t("Missing recipes"), all.filter(fits.missing).length, "text-warning"],
    [t("Stock warnings"), all.filter(fits.warnings).length, "text-destructive"],
  ] as const;
  return (
    <div className="flex flex-col gap-6">
      <PageHead title={t("Dish recipes")} about={t("Select any dish to view its ingredients, stock status and preparation notes.")} />
      <div className="-mt-6 grid grid-cols-3 gap-3">
        {figures.map(([label, count, ink]) => (
          <Card key={label}>
            <span className="text-xs text-muted-foreground">{label}</span>
            <span className={`text-2xl font-semibold tabular-nums ${count ? ink : ""}`}>{count}</span>
          </Card>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute inset-y-0 left-3 my-auto size-4 text-muted-foreground" aria-hidden />
          <input
            type="search"
            aria-label={t("Search recipes")}
            placeholder={t("Search dish or ingredient…")}
            className="control pl-9"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </span>
        {FILTERS.map(({ value, name }) => (
          <button
            key={value}
            type="button"
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
            className="rounded-full border border-border px-3.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-secondary aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
          >
            {name}
          </button>
        ))}
      </div>
      {!data && error ? (
        <Loading error={error} />
      ) : !data ? (
        <div className={GRID}>
          {Array.from({ length: 12 }, (_, i) => (
            <Skeleton key={i} className="h-18 rounded-xl!" />
          ))}
        </div>
      ) : !shown.length ? (
        <Card className="items-center gap-2! py-14 text-center">
          <BookOpen className="size-8 text-muted-foreground" aria-hidden />
          <p className="font-medium">{t("No matching recipes")}</p>
          <p className="text-xs text-muted-foreground">{t("Try clearing your search or filter.")}</p>
        </Card>
      ) : (
        <ul className={GRID} aria-label={t("Recipe directory")}>
          {shown.map((row) => (
            <li key={row.id}>
              <RecipeCard row={row} onOpen={() => setOpenId(row.id)} />
            </li>
          ))}
        </ul>
      )}
      {open && <RecipeWindow row={open} onEdit={() => setEdit(open)} onClose={() => setOpenId(null)} />}
      {edit && (
        <RecipeEdit
          key={`${edit.kind}${edit.id}`}
          row={edit}
          options={data?.options.filter((one) => one.dish_ids!.includes(edit.id) && edit.kind === "dish") ?? []}
          onOther={setEdit}
          onClose={() => setEdit(null)}
        />
      )}
    </div>
  );
}
const GRID = "grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";

function RecipeCard({ row, onOpen }: { row: Row; onOpen: () => void }) {
  const [word, dot, ink] = !has(row)
    ? [t("Recipe needed"), "bg-warning", "font-medium text-warning"]
    : row.stock === "short"
      ? [t("Insufficient stock"), "bg-destructive", "font-medium text-destructive"]
      : row.stock === "low"
        ? [t("Low stock"), "bg-warning", "font-medium text-warning"]
        : [t("Configured"), "bg-success", "text-muted-foreground"];
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex w-full items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-left shadow-xs transition-all hover:border-primary/60 hover:bg-accent/40"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-center gap-2">
          <span className={`size-2 shrink-0 rounded-full ${dot}`} aria-hidden />
          <span className="truncate text-sm font-medium">{row.name}</span>
        </span>
        <span className="flex flex-wrap gap-1.5 pl-4 text-xs text-muted-foreground">
          <span className={ink}>{word}</span> <span aria-hidden>·</span> <span className="truncate">{row.category}</span>
        </span>
      </span>
      <ChevronRight
        className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
        aria-hidden
      />
    </button>
  );
}

const PartName = ({ children }: { children: ReactNode }) => <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{children}</h3>;

function RecipeWindow({ row, onEdit, onClose }: { row: Row; onEdit: () => void; onClose: () => void }) {
  const manages = useMe().permissions.includes("manage_stock");
  const { data: recipe, error } = useLive<Recipe>(`stock/recipes/${row.kind}/${row.id}`);
  const lines = recipe?.lines ?? [];
  const costs = lines.some((line) => line.cost != null);
  const total = costs && recipe?.cost != null ? rupees(Math.round(Number(recipe.cost))) : null;
  const marks = (
    <>
      {has(row) ? (
        <Mark>
          <CircleCheck aria-hidden />
          {t("Configured")}
        </Mark>
      ) : (
        <Mark tone="edge">
          <TriangleAlert aria-hidden />
          {t("Recipe needed")}
        </Mark>
      )}
      {row.stock === "short" && (
        <Mark tone="bad">
          <TriangleAlert aria-hidden />
          {t("Insufficient stock")}
        </Mark>
      )}
      {row.stock === "low" && (
        <Mark tone="edge">
          <TriangleAlert aria-hidden />
          {t("Low stock")}
        </Mark>
      )}
    </>
  );
  return (
    <Dialog
      framed
      size="sheet"
      title={
        <span className="flex flex-wrap items-center gap-2 text-lg leading-snug font-semibold">
          {row.name} {marks}
        </span>
      }
      about={
        <span className="flex flex-wrap items-center gap-3 text-xs">
          {row.category}
          {row.minutes != null && (
            <span className="inline-flex items-center gap-1">
              <Clock className="size-3.5" aria-hidden />
              {t("{minutes} min", { minutes: row.minutes })}
            </span>
          )}
          {total && <span className="font-medium text-foreground">{t("Cost: {cost}", { cost: total })}</span>}
        </span>
      }
      onClose={onClose}
    >
      <Body>
        {!recipe ? (
          <Loading error={error} />
        ) : (
          <>
            <section className="flex flex-col gap-2">
              <PartName>{t("Ingredients")}</PartName>
              {lines.length ? (
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full min-w-[26rem] text-sm [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2 [&_th]:font-medium">
                    <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                      <tr>
                        <th>{t("Ingredient")}</th>
                        <th className="text-right">{t("Quantity")}</th>
                        <th>{t("Unit")}</th>
                        <th className="text-right">{t("Available")}</th>
                        <th>{t("Status")}</th>
                        {costs && <th className="text-right">{t("Cost")}</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {lines.map((line) => (
                        <tr key={line.item_id}>
                          <td className="font-medium">{line.item}</td>
                          <td className="text-right tabular-nums">{num(line.amount)}</td>
                          <td className="text-muted-foreground">{line.unit}</td>
                          <td
                            className={`text-right tabular-nums ${{ short: "font-medium text-destructive", low: "font-medium text-warning", "": "" }[line.stock]}`}
                          >
                            {num(line.on_hand)}
                            {line.unit !== line.stock_unit && ` ${line.stock_unit}`}
                          </td>
                          <td>
                            {line.stock === "short" ? (
                              <Mark tone="bad">{t("Insufficient stock")}</Mark>
                            ) : line.stock === "low" ? (
                              <Mark tone="edge">{t("Low stock")}</Mark>
                            ) : (
                              <span className="text-xs text-muted-foreground">{t("In stock")}</span>
                            )}
                          </td>
                          {costs && <td className="text-right tabular-nums">{line.cost != null ? rupees(line.cost) : "—"}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-border px-4 py-5 text-muted-foreground">
                  {t("No ingredients linked yet. Add recipe lines so stock is deducted automatically when served.")}
                </p>
              )}
            </section>
            <section className="flex flex-col gap-1.5">
              <PartName>{t("Preparation notes")}</PartName>
              <p className="rounded-lg border border-border bg-muted/30 px-4 py-3 whitespace-pre-line">
                {recipe.note || recipe.about || t("No preparation notes recorded for this dish yet.")}
              </p>
            </section>
            {total && (
              <p className="flex items-center justify-between rounded-lg border border-border bg-muted/30 px-4 py-3 text-muted-foreground">
                {t("Estimated recipe cost")} <span className="text-base font-semibold text-foreground tabular-nums">{total}</span>
              </p>
            )}
          </>
        )}
      </Body>
      <div className="flex flex-col-reverse gap-2 border-t border-border bg-muted/50 px-5 py-3 sm:flex-row sm:justify-end">
        <Button onClick={onClose}>{t("Close")}</Button>
        {manages && (
          <Button kind="main" onClick={onEdit}>
            <Pencil className="size-3.5" aria-hidden />
            {t("Edit recipe")}
          </Button>
        )}
      </div>
    </Dialog>
  );
}

type Typed = { item: string; amount: string; unit: string };
function RecipeEdit({ row, options, onOther, onClose }: { row: Row; options: Row[]; onOther: (row: Row) => void; onClose: () => void }) {
  const { data: recipe, error } = useLive<Recipe>(`stock/recipes/${row.kind}/${row.id}`);
  const stock = useStock();
  return (
    <Dialog
      title={t("Edit recipe: {name}", { name: row.name })}
      about={t("Quantities are per single portion and are deducted from stock once when the order is served.")}
      size="large"
      onClose={onClose}
    >
      {recipe && stock.data ? (
        <RecipeRows recipe={recipe} items={stock.data.items} options={options} onOther={onOther} onClose={onClose} />
      ) : (
        <Loading error={error ?? stock.error} />
      )}
    </Dialog>
  );
}

function RecipeRows({
  recipe,
  items,
  options,
  onOther,
  onClose,
}: {
  recipe: Recipe;
  items: StockItem[];
  options: Row[];
  onOther: (row: Row) => void;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<Typed[]>(
    recipe.lines.length
      ? recipe.lines.map((line) => ({ item: String(line.item_id), amount: String(Number(line.amount)), unit: line.unit }))
      : [{ item: "", amount: "", unit: "" }],
  );
  const [wrong, setWrong] = useState("");
  const save = useAct((note: string) => {
    const lines = rows.filter((row) => row.item && row.amount.trim()).map((row) => ({ item_id: Number(row.item), amount: row.amount.trim(), unit: row.unit }));
    const way = !lines.length ? "none" : recipe.way === "item" && lines.length === 1 ? "item" : "recipe";
    return call("PUT", `stock/recipes/${recipe.kind}/${recipe.id}`, { way, lines, note });
  });
  const change = (i: number, part: Partial<Typed>) => setRows(rows.map((row, j) => (j === i ? { ...row, ...part } : row)));
  const unitOf = (id: string) => items.find((item) => String(item.id) === id)?.unit ?? "";
  const submit = ({ note }: Record<string, string>) => {
    const bad = rows.some((row) => row.item && row.amount.trim() && !(Number(row.amount) > 0));
    setWrong(bad ? t("Every ingredient must have a quantity greater than 0.") : "");
    if (!bad) save.mutate(note ?? "", { onSuccess: () => (say(t("Recipe updated")), onClose()) });
  };
  return (
    <Form className="grid gap-4" onSubmit={submit}>
      <div className="flex flex-col gap-3">
        {rows.map((row, i) => (
          <div key={i} className="grid grid-cols-[1fr_6rem_auto] items-center gap-2">
            <select
              aria-label={t("Ingredient")}
              className="control h-9"
              value={row.item}
              onChange={(event) => change(i, { item: event.target.value, unit: unitOf(event.target.value) })}
            >
              <option value="">{t("Choose ingredient…")}</option>
              {items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} ({String(item.id) === row.item ? row.unit : item.unit})
                </option>
              ))}
            </select>
            <input
              aria-label={t("Quantity")}
              inputMode="decimal"
              autoComplete="off"
              className="control"
              placeholder={row.unit || t("Qty")}
              value={row.amount}
              onChange={(event) => change(i, { amount: event.target.value })}
            />
            <Button kind="ghost" size="icon" aria-label={t("Remove ingredient")} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
              <Trash2 aria-hidden />
            </Button>
          </div>
        ))}
        <Button size="small" className="self-start" onClick={() => setRows([...rows, { item: "", amount: "", unit: "" }])}>
          <Plus className="size-3.5" aria-hidden />
          {t("Add ingredient")}
        </Button>
        <details>
          <summary className="text-xs font-medium text-muted-foreground">{t("More details")}</summary>
          <div className="grid gap-3 pt-3">
            <TextArea label={t("Preparation notes")} name="note" rows={4} maxLength={4000} defaultValue={recipe.note} placeholder={recipe.about} />
            {options.length > 0 && (
              <div className="flex flex-col gap-2">
                <span className="font-medium">{t("What its options take on top")}</span>
                <span className="flex flex-wrap gap-2">
                  {options.map((one) => (
                    <Button key={one.id} size="small" onClick={() => onOther(one)}>
                      {one.name}
                    </Button>
                  ))}
                </span>
              </div>
            )}
          </div>
        </details>
        {wrong && (
          <p role="alert" className="text-xs text-destructive">
            {wrong}
          </p>
        )}
        <Problem error={save.error} />
      </div>
      <Actions onClose={onClose} busy={save.isPending} label={save.isPending ? t("Saving…") : t("Save recipe")} />
    </Form>
  );
}
