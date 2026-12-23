import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { amount, cost, type Line, Lines, newLine, sent, type Stock, useStock } from "../stock";
import { Button, Field, Form, Loading, Mark, PageHead, post, Problem, Rows, rupees, Section, Segments } from "../ui";

type Way = "" | "none" | "recipe" | "item";
type Row = { kind: "dish" | "option" | "item"; id: number; name: string; category: string; way: Way; is_meal?: boolean; per_kilo?: boolean; unit?: string; price?: number; cost?: string | number | null; share?: string | null; margin?: number | null };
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
  cost: string | null;
  lines: { item_id: number; item: string; amount: string; unit: string; in_stock_unit: string; stock_unit: string; cost?: number | null }[];
};
const WAYS: Record<Way, string> = { "": "Nothing chosen yet", none: "Not tracked", recipe: "Recipe", item: "One stock item" };

export function RecipesScreen() {
  const manages = useMe().permissions.includes("manage_stock");
  const { data, error } = useLive<Recipes>("stock/recipes");
  const [show, setShow] = useState<"dishes" | "options" | "made">("dishes");
  const [open, setOpen] = useState(false);
  const leave = useAct((rows: Row[]) => post("stock/recipes/not-tracked", { [show === "dishes" ? "dish_ids" : "option_ids"]: rows.map((row) => row.id) }));
  if (!data) return <Loading error={error} />;
  const missing = data[show].filter((row) => !row.way && !row.is_meal);
  const rows = open ? missing : data[show];
  const withCosts = data.dishes.some((row) => "cost" in row);
  const groups = [...new Set(rows.map((row) => row.category))];
  return (
    <>
      <PageHead title="Recipes">
        <Segments
          label="Recipes of"
          value={show}
          onChange={setShow}
          options={[
            { value: "dishes", name: "Dishes" },
            { value: "options", name: "Options" },
            { value: "made", name: "Made here" },
          ]}
        />
      </PageHead>
      <p className="mb-4 max-w-3xl text-quiet">
        {show === "made" ? "What the kitchen makes and keeps, such as gravy. Mark an item as made here under Stock." : "What one whole portion takes. It leaves the stock when the bill is paid."}
      </p>
      {missing.length > 0 && show !== "made" && (
        <div className="mb-6 flex flex-wrap items-center gap-3 rounded-lg border border-accent bg-panel px-4 py-3">
          <p className="flex-1">
            {missing.length} {show === "dishes" ? (missing.length === 1 ? "dish has" : "dishes have") : missing.length === 1 ? "option has" : "options have"} nothing chosen yet, so {missing.length === 1 ? "it does" : "they do"} not touch the stock.
          </p>
          <Button aria-pressed={open} onClick={() => setOpen(!open)}>
            {open ? "Show all" : "Show them"}
          </Button>
          {manages && (
            <Button disabled={leave.isPending} onClick={() => leave.mutate(missing)}>
              Leave all of these out
            </Button>
          )}
        </div>
      )}
      <Problem error={leave.error} />
      {!data[show].length && <p className="text-quiet">Nothing here yet.</p>}
      {groups.map((group) => (
        <Section key={group} title={group}>
          <Rows
            head={["Name", "How", ...(withCosts ? (show === "dishes" ? ["Price", "Ingredients", "Share", "Left over"] : [show === "made" ? "Cost of one" : "Ingredients"]) : [])]}
            right={[2, 3, 4, 5]}
            rows={rows
              .filter((row) => row.category === group)
              .map((row) => [
                <Link key="name" to={`/recipes/${row.kind}/${row.id}`} className="font-medium underline decoration-line underline-offset-4">
                  {row.name}
                </Link>,
                row.is_meal && !row.way ? "What its dishes take" : row.way ? WAYS[row.way] : <Mark key="way" tone="accent">Nothing chosen</Mark>,
                ...(!withCosts
                  ? []
                  : show === "dishes"
                    ? [rupees(row.price!) + (row.per_kilo ? " a kg" : ""), row.cost == null ? "" : rupees(Number(row.cost)), row.share == null ? "" : `${Number(row.share)}%`, row.margin == null ? "" : rupees(row.margin)]
                    : show === "made"
                      ? [row.cost == null ? "Not known" : `${cost(row.cost)} a ${row.unit}`]
                      : [row.cost == null ? "" : rupees(Number(row.cost))]),
              ])}
          />
        </Section>
      ))}
    </>
  );
}

export function RecipeScreen() {
  const { kind, id } = useParams();
  const manages = useMe().permissions.includes("manage_stock");
  const { data: recipe, error } = useLive<Recipe>(`stock/recipes/${kind}/${id}`);
  const stock = useStock();
  const [editing, setEditing] = useState(false);
  if (!recipe || !stock.data) return <Loading error={error ?? stock.error} />;
  if (editing || (manages && !recipe.way)) return <RecipeForm recipe={recipe} stock={stock.data} onDone={() => setEditing(false)} />;
  const withCosts = recipe.lines.some((line) => "cost" in line);
  return (
    <>
      <PageHead title={recipe.name}>{manages && <Button onClick={() => setEditing(true)}>Change</Button>}</PageHead>
      <p className="mb-5 text-quiet">
        {recipe.way === "none"
          ? "It does not touch the stock."
          : recipe.kind === "item"
            ? `This makes ${amount(recipe.makes, recipe.unit)}.`
            : recipe.kind === "option"
              ? "What it takes each time a guest chooses it."
              : "What one whole portion takes."}
      </p>
      {recipe.lines.length > 0 && (
        <div className="max-w-2xl">
          <Rows
            head={["Item", "Amount", ...(withCosts ? ["Cost"] : [])]}
            right={[1, 2]}
            rows={recipe.lines.map((line) => [
              <Link key="item" to={`/stock/${line.item_id}`} className="underline decoration-line underline-offset-4">
                {line.item}
              </Link>,
              amount(line.amount, line.unit),
              ...(withCosts ? [line.cost == null ? "Not known" : rupees(line.cost)] : []),
            ])}
          />
          {recipe.cost !== null && (
            <p className="mt-3 text-lg">
              {recipe.kind === "item" ? `One ${recipe.unit} costs ` : "It costs "}
              <strong>{cost(recipe.cost)}</strong>
              {recipe.kind === "dish" && Boolean(recipe.price) && `, ${((100 * Number(recipe.cost)) / recipe.price!).toFixed(1)}% of its price of ${rupees(recipe.price!)}`}.
            </p>
          )}
        </div>
      )}
      {recipe.note && <p className="mt-6 max-w-2xl whitespace-pre-line">{recipe.note}</p>}
    </>
  );
}

function RecipeForm({ recipe, stock, onDone }: { recipe: Recipe; stock: Stock; onDone: () => void }) {
  const go = useNavigate();
  const [way, setWay] = useState<Exclude<Way, "">>(recipe.way || "recipe");
  const [lines, setLines] = useState<Line[]>(() =>
    recipe.lines.flatMap((line) => {
      const item = stock.items.find((one) => one.id === line.item_id);
      return item ? [{ ...newLine(item), amount: String(Number(line.amount)), unit: line.unit }] : [];
    }),
  );
  const save = useAct(
    ({ makes, note }: Record<string, string>) => call("PUT", `stock/recipes/${recipe.kind}/${recipe.id}`, { way, lines: way === "none" ? [] : lines.map(sent), makes: makes || "1", note: note ?? "" }),
    onDone,
  );
  const items = stock.items.filter((item) => !lines.some((line) => line.item.id === item.id) && !(recipe.kind === "item" && item.id === recipe.id));
  return (
    <>
      <PageHead title={recipe.name} />
      <Form className="grid max-w-3xl gap-5" onSubmit={(values) => save.mutate(values)}>
        {recipe.kind !== "item" && (
          <Segments
            label="How the stock goes down"
            value={way}
            onChange={setWay}
            options={[
              { value: "recipe", name: "By recipe" },
              { value: "item", name: "One stock item" },
              { value: "none", name: "Not tracked" },
            ]}
          />
        )}
        {recipe.kind === "item" && <Field label={`How much this makes, ${recipe.unit}`} name="makes" inputMode="decimal" defaultValue={String(Number(recipe.makes))} error={save.error} />}
        {way === "none" ? (
          <p className="text-quiet">Nothing leaves the stock when this is sold.</p>
        ) : (
          <>
            {way === "item" && <p className="text-quiet">Such as a bottle that is sold as it is. Choose the item, and how much of it is sold at once.</p>}
            <Lines lines={lines} items={way === "recipe" || !lines.length ? items : []} onChange={setLines} label={way === "item" ? "Which item" : "Add an ingredient"} />
            {!stock.items.length && <p className="text-quiet">Nothing is in stock yet. Add the items under Stock first.</p>}
            {save.error?.fields.lines && <p className="text-bad">{save.error.fields.lines}</p>}
          </>
        )}
        <div>
          <label htmlFor="recipe-note" className="mb-1 block font-medium">
            How it is made (optional)
          </label>
          <textarea id="recipe-note" name="note" rows={5} maxLength={4000} defaultValue={recipe.note} className="control" />
        </div>
        <Problem error={save.error} />
        <div className="flex gap-2">
          <Button type="submit" kind="main" disabled={save.isPending}>
            Save
          </Button>
          <Button onClick={() => (recipe.way ? onDone() : go(-1))}>Back</Button>
        </div>
        <p className="text-quiet">A change counts from now on. What was sold before stays as it was.</p>
      </Form>
    </>
  );
}
