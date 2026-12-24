import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { amount, cost, type Line, Lines, newLine, sent, type Stock, useStock } from "../stock";
import { Button, Field, Form, Loading, Mark, PageHead, post, Problem, Rows, rupees, Section, Segments, when } from "../ui";
import { t } from "../words";

type Way = "" | "none" | "recipe" | "item";
type Row = { kind: "dish" | "option" | "item"; id: number; name: string; category: string; way: Way; is_meal?: boolean; per_kilo?: boolean; unit?: string; price?: number; cost?: string | number | null; share?: string | null; margin?: number | null; minutes?: number | null; uses: string[]; stock: "" | "low" | "short" };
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
  lines: { item_id: number; item: string; amount: string; unit: string; in_stock_unit: string; stock_unit: string; on_hand: string; stock: Row["stock"]; cost?: number | null }[];
  kept: Kept[];
};
type Kept = { id: number; name: string; version: number; makes: string; note: string; lines: { item_id: number; amount: string; unit: string }[]; is_retired: boolean; is_used: boolean; by: string; at: string };
const STOCK = { "": [t("In stock"), "good"], low: [t("Low"), "accent"], short: [t("Not enough"), "bad"] } as const;
const WAYS: Record<Way, string> = { "": t("Nothing chosen yet"), none: t("Not tracked"), recipe: t("Recipe"), item: t("One stock item") };

export function RecipesScreen() {
  const manages = useMe().permissions.includes("manage_stock");
  const { data, error } = useLive<Recipes>("stock/recipes");
  const [show, setShow] = useState<"dishes" | "options" | "made">("dishes");
  const [which, setWhich] = useState<"" | "with" | "missing" | "short">("");
  const [text, setText] = useState("");
  const leave = useAct((rows: Row[]) => post("stock/recipes/not-tracked", { [show === "dishes" ? "dish_ids" : "option_ids"]: rows.map((row) => row.id) }));
  if (!data) return <Loading error={error} />;
  const missing = data[show].filter((row) => !row.way && !row.is_meal);
  const tests = { "": () => true, with: (row: Row) => Boolean(row.way) && row.way !== "none", missing: (row: Row) => !row.way && !row.is_meal, short: (row: Row) => row.stock !== "" };
  const wanted = text.trim().toLowerCase();
  const rows = data[show].filter((row) => tests[which](row) && (!wanted || [row.name, ...row.uses].some((name) => name.toLowerCase().includes(wanted))));
  const withCosts = data.dishes.some((row) => "cost" in row);
  const groups = [...new Set(rows.map((row) => row.category))];
  return (
    <>
      <PageHead title={t("Recipes")}>
        <Segments
          label={t("Recipes of")}
          value={show}
          onChange={setShow}
          options={[
            { value: "dishes", name: t("Dishes") },
            { value: "options", name: t("Options") },
            { value: "made", name: t("Made here") },
          ]}
        />
      </PageHead>
      <p className="mb-4 max-w-3xl text-quiet">
        {show === "made" ? t("What the kitchen makes and keeps, such as gravy. Mark an item as made here under Stock.") : t("What one whole portion takes. It leaves the stock when the bill is paid.")}
      </p>
      {missing.length > 0 && show !== "made" && (
        <div className="mb-6 flex flex-wrap items-center gap-3 rounded-lg border border-accent bg-panel px-4 py-3">
          <p className="flex-1">
            {t("{missing} {dishes} nothing chosen yet, so {they} not touch the stock.", { missing: missing.length, dishes: show === "dishes" ? (missing.length === 1 ? t("dish has") : t("dishes have")) : missing.length === 1 ? t("option has") : t("options have"), they: missing.length === 1 ? t("it does") : t("they do") })}
          </p>
          <Button aria-pressed={which === "missing"} onClick={() => setWhich(which === "missing" ? "" : "missing")}>
            {which === "missing" ? t("Show all") : t("Show them")}
          </Button>
          {manages && (
            <Button disabled={leave.isPending} onClick={() => leave.mutate(missing)}>
              {t("Leave all of these out")}
            </Button>
          )}
        </div>
      )}
      <Problem error={leave.error} />
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Segments
          label={t("Which recipes")}
          value={which}
          onChange={setWhich}
          options={([["", t("All")], ["with", t("With a recipe")], ["missing", t("Nothing chosen")], ["short", t("Stock runs short")]] as const).map(([value, name]) => ({ value, name, count: value ? data[show].filter(tests[value]).length : undefined }))}
        />
        <input type="search" aria-label={t("Dish or ingredient")} placeholder={t("Dish or ingredient")} className="control max-w-60" value={text} onChange={(event) => setText(event.target.value)} />
      </div>
      {!rows.length && <p className="text-quiet">{data[show].length ? t("No recipe fits.") : t("Nothing here yet.")}</p>}
      {groups.map((group) => (
        <Section key={group} title={group}>
          <Rows
            head={[t("Name"), t("How"), ...(withCosts ? (show === "dishes" ? [t("Price before GST"), t("Ingredients"), t("Share"), t("Left over")] : [show === "made" ? t("Cost of one") : t("Ingredients")]) : [])]}
            right={[2, 3, 4, 5]}
            rows={rows
              .filter((row) => row.category === group)
              .map((row) => [
                <Link key="name" to={`/recipes/${row.kind}/${row.id}`} className="font-medium underline decoration-line underline-offset-4">
                  {row.name}
                  {row.minutes ? <span className="ml-2 inline-block text-base text-quiet">{t("{minutes} min", { minutes: row.minutes })}</span> : null}
                </Link>,
                row.is_meal && !row.way ? t("What its dishes take") : row.way ? <span key="way">{WAYS[row.way]} {row.stock && <Mark tone={STOCK[row.stock][1]}>{STOCK[row.stock][0]}</Mark>}</span> : <Mark key="way" tone="accent">{t("Nothing chosen")}</Mark>,
                ...(!withCosts
                  ? []
                  : show === "dishes"
                    ? [rupees(row.price!) + (row.per_kilo ? t(" a kg") : ""), row.cost == null ? "" : rupees(Number(row.cost)), row.share == null ? "" : `${Number(row.share)}%`, row.margin == null ? "" : rupees(row.margin)]
                    : show === "made"
                      ? [row.cost == null ? t("Not known") : t("{cost} a {unit}", { cost: cost(row.cost), unit: row.unit })]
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
      <PageHead title={recipe.name}>{manages && <Button onClick={() => setEditing(true)}>{t("Change")}</Button>}</PageHead>
      <p className="mb-5 text-quiet">
        {recipe.way === "none"
          ? t("It does not touch the stock.")
          : recipe.kind === "item"
            ? t("This makes {makes}.", { makes: amount(recipe.makes, recipe.unit) })
            : recipe.kind === "option"
              ? t("What it takes each time a guest chooses it.")
              : t("What one whole portion takes.")}
      </p>
      {recipe.lines.length > 0 && (
        <div className="max-w-3xl">
          <Rows
            head={[t("Item"), t("Amount"), t("In stock"), "", ...(withCosts ? [t("Cost")] : [])]}
            right={[1, 2, 4]}
            rows={recipe.lines.map((line) => [
              <Link key="item" to={`/stock/${line.item_id}`} className="underline decoration-line underline-offset-4">
                {line.item}
              </Link>,
              amount(line.amount, line.unit),
              amount(line.on_hand, line.stock_unit),
              <Mark key="stock" tone={STOCK[line.stock][1]}>{STOCK[line.stock][0]}</Mark>,
              ...(withCosts ? [line.cost == null ? t("Not known") : rupees(line.cost)] : []),
            ])}
          />
          {recipe.cost !== null && (
            <p className="mt-3 text-lg">
              {recipe.kind === "item" ? t("One {unit} costs ", { unit: recipe.unit }) : t("It costs ")}
              <strong>{cost(recipe.cost)}</strong>
              {recipe.kind === "dish" && Boolean(recipe.price) && t(", {cost}% of its price of {price}", { cost: ((100 * Number(recipe.cost)) / recipe.price!).toFixed(1), price: rupees(recipe.price!) })}.
            </p>
          )}
        </div>
      )}
      {recipe.note && <p className="mt-6 max-w-2xl whitespace-pre-line">{recipe.note}</p>}
      {recipe.kept.length > 0 && <KeptRecipes recipe={recipe} stock={stock.data} manages={manages} />}
    </>
  );
}

/** The ways this can be made, each with its versions. */
function KeptRecipes({ recipe, stock, manages }: { recipe: Recipe; stock: Stock; manages: boolean }) {
  const use = useAct((id: number) => post(`stock/recipes/kept/${id}/use`));
  const retire = useAct(({ id, retired }: { id: number; retired: boolean }) => post(`stock/recipes/kept/${id}/retire`, { retired }));
  const names = [...new Set(recipe.kept.map((one) => one.name))];
  const item = (id: number) => stock.items.find((one) => one.id === id)?.name ?? t("Switched off");
  return (
    <div className="mt-10 max-w-3xl">
      <Section title={t("Recipes for {name}", { name: recipe.name })}>
        <Problem error={use.error ?? retire.error} />
        <ul className="grid gap-3">
          {names.map((name) => {
            const versions = recipe.kept.filter((one) => one.name === name);
            const used = versions.some((one) => one.is_used);
            const retired = versions[0]!.is_retired;
            return (
              <li key={name} className={`rounded-lg border border-line bg-panel p-4 ${retired ? "text-quiet" : ""}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="mr-auto font-semibold">
                    {name === "Usual" ? t("Usual") : name} {used && <Mark tone="good">{t("In use")}</Mark>} {retired && <Mark tone="quiet">{t("Retired")}</Mark>}
                  </h3>
                  {manages && !used && (
                    <Button disabled={retire.isPending} onClick={() => retire.mutate({ id: versions[0]!.id, retired: !retired })}>
                      {retired ? t("Bring it back") : t("Retire it")}
                    </Button>
                  )}
                </div>
                <ul className="mt-2 divide-y divide-line">
                  {versions.map((one) => (
                    <li key={one.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">{t("Version {version}", { version: one.version })}</span>
                        <span className="text-quiet">
                          {" "}
                          {when(one.at)}
                          {one.by && `, ${one.by}`}
                        </span>
                        <span className="block">{t("{makes} from {lines}", { makes: amount(one.makes, recipe.unit), lines: one.lines.map((line) => `${amount(line.amount, line.unit)} ${item(line.item_id)}`).join(", ") })}</span>
                      </span>
                      {manages && !one.is_used && (
                        <Button disabled={use.isPending} onClick={() => use.mutate(one.id)}>
                          {t("Use this one")}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      </Section>
    </div>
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
    ({ makes, note, name }: Record<string, string>) => call("PUT", `stock/recipes/${recipe.kind}/${recipe.id}`, { way, lines: way === "none" ? [] : lines.map(sent), makes: makes || "1", note: note ?? "", name: name ?? "" }),
    onDone,
  );
  const items = stock.items.filter((item) => !lines.some((line) => line.item.id === item.id) && !(recipe.kind === "item" && item.id === recipe.id));
  return (
    <>
      <PageHead title={recipe.name} />
      <Form className="grid max-w-3xl gap-5" onSubmit={(values) => save.mutate(values)}>
        {recipe.kind !== "item" && (
          <Segments
            label={t("How the stock goes down")}
            value={way}
            onChange={setWay}
            options={[
              { value: "recipe", name: t("By recipe") },
              { value: "item", name: t("One stock item") },
              { value: "none", name: t("Not tracked") },
            ]}
          />
        )}
        {recipe.kind === "item" && (
          <Field label={t("Name of this recipe")} name="name" maxLength={60} autoComplete="off" defaultValue={recipe.kept.find((one) => one.is_used)?.name ?? "Usual"} error={save.error} hint={t("The same name makes a new version of it. Another name, such as “Big pot”, makes one more recipe beside it.")} />
        )}
        {recipe.kind === "item" && <Field label={t("How much this makes, {unit}", { unit: recipe.unit })} name="makes" inputMode="decimal" defaultValue={String(Number(recipe.makes))} error={save.error} />}
        {way === "none" ? (
          <p className="text-quiet">{t("Nothing leaves the stock when this is sold.")}</p>
        ) : (
          <>
            {way === "item" && <p className="text-quiet">{t("Such as a bottle that is sold as it is. Choose the item, and how much of it is sold at once.")}</p>}
            <Lines lines={lines} items={way === "recipe" || !lines.length ? items : []} onChange={setLines} label={way === "item" ? t("Which item") : t("Add an ingredient")} />
            {!stock.items.length && <p className="text-quiet">{t("Nothing is in stock yet. Add the items under Stock first.")}</p>}
            {save.error?.fields.lines && <p className="text-bad">{save.error.fields.lines}</p>}
          </>
        )}
        <div>
          <label htmlFor="recipe-note" className="mb-1 block font-medium">
            {t("How it is made (optional)")}
          </label>
          <textarea id="recipe-note" name="note" rows={5} maxLength={4000} defaultValue={recipe.note} className="control" />
        </div>
        <Problem error={save.error} />
        <div className="flex gap-2">
          <Button type="submit" kind="main" disabled={save.isPending}>
            {t("Save")}
          </Button>
          <Button onClick={() => (recipe.way ? onDone() : go(-1))}>{t("Back")}</Button>
        </div>
        <p className="text-quiet">{t("A change counts from now on. What was sold before stays as it was.")}</p>
      </Form>
    </>
  );
}

