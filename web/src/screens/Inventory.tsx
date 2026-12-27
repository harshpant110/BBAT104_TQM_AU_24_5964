import { BookOpen, ChevronDown, CircleCheck, CircleX, History, Trash2, TriangleAlert, Truck, X } from "lucide-react";
import { useId, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { call } from "../api";
import { useAct } from "../live";
import { useMe } from "../session";
import { ImportDialog } from "../sheet";
import { AREAS, amount, GROUPS, num, type StockItem, unitName, useStock } from "../stock";
import { say } from "../toast";
import { Actions, asButton, Button, Card, Check, Choice, Dialog, Field, Foot, Form, Mark, PageHead, Problem, post, Skeleton, when } from "../ui";
import { many, t } from "../words";

type State = "in" | "low" | "out";
const STATES = [
  ["in", t("In Stock"), "text-success", CircleCheck],
  ["low", t("Low Stock"), "text-warning", TriangleAlert],
  ["out", t("Out of Stock"), "text-destructive", CircleX],
] as const;
const stateOf = (item: StockItem): State => (Number(item.on_hand) <= 0 ? "out" : item.is_low ? "low" : "in");

const TOOLS: [string, string][] = [
  [t("Stock take"), "stock-take"],
  [t("Shopping list"), "shopping-list"],
  [t("Stock journal"), "journal"],
  [t("Stock report"), "stock-report"],
  [t("Suppliers"), "suppliers"],
  [t("Purchase Orders"), "purchase-orders"],
  [t("Procurement"), "procurement"],
  [t("Returns & prices"), "purchase-returns"],
  [t("Transfers"), "transfers"],
  [t("Areas"), "areas"],
  [t("Production BOMs"), "recipes"],
  [t("Yield analysis"), "yield-analysis"],
  [t("Waste"), "waste"],
];

/** Everything the restaurant keeps, how much is there, and the way to every other page about stock. */
export function InventoryScreen() {
  const { data, error, refetch } = useStock();
  const [params, setParams] = useSearchParams();
  const { permissions } = useMe();
  const go = useNavigate();
  const [text, setText] = useState("");
  const [tools, setTools] = useState(false);
  const [open, setOpen] = useState<{ what: "new" | "file" } | { what: "edit" | "adjust"; item: StockItem } | null>(null);
  const asked = params.get("filter");
  const only = asked === "in" || asked === "low" || asked === "out" ? asked : "";
  const filter = (state: State | "") => setParams(state ? { filter: state } : {}, { replace: true });
  const items = data?.items ?? [];
  const place = (item: StockItem) => data?.places.find((one) => one.id === item.place_id)?.name ?? "";
  const wanted = text.trim().toLowerCase();
  const shown = items.filter(
    (item) => (!only || stateOf(item) === only) && [item.name, item.code, place(item)].some((word) => word.toLowerCase().includes(wanted)),
  );
  const missing = data?.untracked ?? [];
  return (
    <div className="flex flex-col gap-5">
      <div className="-mb-6">
        <PageHead title={t("Inventory")} about={t("Track stock levels, update quantities, record deliveries and wastage.")}>
          <Button size="small" onClick={() => go("/inventory/purchase-orders")}>
            <Truck aria-hidden /> {t("Record delivery")}
          </Button>
          <Button size="small" onClick={() => go("/inventory/waste")}>
            <Trash2 aria-hidden /> {t("Record wastage")}
          </Button>
          <Button size="small" onClick={() => go("/recipes")}>
            <BookOpen aria-hidden /> {t("Dish recipes")}
          </Button>
          <Button kind="main" size="small" onClick={() => setOpen({ what: "new" })}>
            {t("New stock item")}
          </Button>
        </PageHead>
      </div>
      {missing.length > 0 && (
        <div role="alert" className="flex gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <div className="flex flex-col gap-1">
            <p className="font-medium">
              {many(missing.length, "{n} stock-tracked menu item will deduct nothing when sold", "{n} stock-tracked menu items will deduct nothing when sold")}
            </p>
            <p className="text-muted-foreground">
              {t("Add a recipe or pick the stock item (Menu → Edit item → Stock when sold): {names}", { names: missing.join(", ") })}
            </p>
          </div>
        </div>
      )}
      <section aria-label={t("Stock summary")} className="grid grid-cols-3 gap-3">
        {STATES.map(([state, name, tone, Icon]) => {
          const count = items.filter((item) => stateOf(item) === state).length;
          const color = count ? tone : "";
          return (
            <button
              key={state}
              type="button"
              aria-pressed={only === state}
              onClick={() => filter(only === state ? "" : state)}
              className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-3 text-left transition-colors hover:bg-secondary/60 aria-pressed:border-primary aria-pressed:bg-primary/5"
            >
              <span>
                <b className={`block text-2xl font-semibold tabular-nums ${color}`}>{count}</b>
                <small className="text-xs text-muted-foreground sm:text-sm">{name}</small>
              </span>
              <Icon aria-hidden className={`size-5 shrink-0 ${color || "text-muted-foreground"}`} />
            </button>
          );
        })}
      </section>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          className="control max-w-xs"
          aria-label={t("Search ingredients")}
          placeholder={t("Search ingredients…")}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        {(["", "in", "low", "out"] as const).map((state) => (
          <button
            key={state}
            type="button"
            aria-pressed={only === state}
            onClick={() => filter(state)}
            className="rounded-full border border-border px-3.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-secondary aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
          >
            {STATES.find(([key]) => key === state)?.[1] ?? t("All")}
          </button>
        ))}
        <span className="ml-auto text-xs text-muted-foreground">{t("{n} ingredients", { n: shown.length })}</span>
      </div>
      {error && !data ? (
        <Card className="items-center py-12!">
          <p className="text-destructive">{t("Could not load inventory. Try again.")}</p>
          <Button size="small" onClick={() => refetch()}>
            {t("Retry")}
          </Button>
        </Card>
      ) : !data ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-12 rounded-lg!" />
          ))}
        </div>
      ) : shown.length ? (
        <Card className="gap-4! overflow-x-auto px-0!">
          <table className="w-full whitespace-nowrap">
            <thead>
              <tr className="border-b border-border text-start [&>th]:h-10 [&>th]:px-2 [&>th]:text-start [&>th]:font-medium">
                <th>{t("Ingredient")}</th>
                <th className="text-end!">{t("Available")}</th>
                <th>{t("Unit")}</th>
                <th className="text-end!">{t("Min stock")}</th>
                <th>{t("Status")}</th>
                <th>{t("Last updated")}</th>
                <th className="text-end!">{t("Actions")}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((item) => {
                const state = stateOf(item);
                const [, name, , Icon] = STATES.find(([key]) => key === state)!;
                return (
                  <tr key={item.id} className="border-b border-border transition-colors last:border-0 hover:bg-muted/50 [&>td]:p-2">
                    <td className="font-medium">
                      <button type="button" className="block" title={t("Change item")} onClick={() => setOpen({ what: "edit", item })}>
                        {item.name}
                      </button>
                      {item.place_id && <small className="text-xs font-normal text-muted-foreground">{place(item)}</small>}
                    </td>
                    <td className="text-end font-medium tabular-nums">{num(item.on_hand)}</td>
                    <td className="text-muted-foreground">{unitName(item.unit)}</td>
                    <td className="text-end text-muted-foreground tabular-nums">{num(item.lowest ?? 0)}</td>
                    <td>
                      <Mark tone={state === "out" ? "bad" : state === "low" ? "edge" : "plain"}>
                        <Icon aria-hidden className={state === "in" ? "text-success" : ""} />
                        <span className={state === "in" ? "text-success" : ""}>{name}</span>
                      </Mark>
                    </td>
                    <td className="text-xs text-muted-foreground">{item.last_at ? when(item.last_at) : "–"}</td>
                    <td>
                      <div className="flex justify-end gap-1.5">
                        <Button size="small" onClick={() => setOpen({ what: "adjust", item })}>
                          {t("Adjust")}
                        </Button>
                        <Link
                          to={`/inventory/journal?view=movements&item=${item.id}`}
                          title={t("Stock history")}
                          aria-label={t("Stock history of {name}", { name: item.name })}
                          className={asButton("ghost", "small")}
                        >
                          <History aria-hidden />
                        </Link>
                        {item.recipes > 0 && (
                          <Link
                            to={`/recipes?ingredient=${encodeURIComponent(item.name)}`}
                            title={t("View linked recipes")}
                            aria-label={t("View linked recipes")}
                            className={asButton("ghost", "small")}
                          >
                            <BookOpen aria-hidden /> {item.recipes}
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      ) : (
        <Card className="items-center gap-2! py-14! text-center">
          <p className="font-medium">{items.length ? t("Nothing matches") : t("No stock items yet")}</p>
          <p className="text-muted-foreground">
            {items.length ? t("Clear the filters to see everything.") : t("Add your ingredients to start tracking stock.")}
          </p>
        </Card>
      )}
      <Card className="gap-4!">
        <button
          type="button"
          aria-expanded={tools}
          onClick={() => setTools(!tools)}
          className="group flex w-full items-center justify-between text-left font-medium"
        >
          {t("Advanced inventory tools")}
          <ChevronDown aria-hidden className="size-4 text-muted-foreground group-aria-expanded:rotate-180" />
        </button>
        {tools && (
          <>
            <nav aria-label={t("Advanced inventory tools")} className="flex flex-wrap gap-2">
              {[
                ...TOOLS.map(([name, to]) => [name, `/inventory/${to}`] as const),
                ...(permissions.includes("declare_allergens") ? ([[t("Allergen information"), "/allergens"]] as const) : []),
              ].map(([name, to]) => (
                <Link
                  key={to}
                  to={to}
                  className="rounded-lg border border-border bg-background px-3 py-1.5 transition-colors hover:border-primary/50 hover:bg-secondary"
                >
                  {name}
                </Link>
              ))}
            </nav>
            <div className="-mt-1 border-t border-border pt-3">
              <Button size="small" onClick={() => setOpen({ what: "file" })}>
                {t("Import CSV")}
              </Button>
            </div>
          </>
        )}
      </Card>
      {open?.what === "file" && <ImportDialog kind="items" onClose={() => setOpen(null)} />}
      {open?.what === "adjust" && <AdjustDialog item={open.item} onClose={() => setOpen(null)} />}
      {(open?.what === "new" || open?.what === "edit") && <ItemDialog item={"item" in open ? open.item : undefined} onClose={() => setOpen(null)} />}
    </div>
  );
}

function AdjustDialog({ item, onClose }: { item: StockItem; onClose: () => void }) {
  const [key] = useState(() => crypto.randomUUID());
  const save = useAct(
    (data: Record<string, string>) =>
      post("stock/entries", { key, kind: "correction", note: data.why, post: true, lines: [{ item_id: item.id, amount: data.change }] }),
    () => onClose(),
  );
  return (
    <Dialog size="small" title={t("Adjust stock — {name}", { name: item.name })} onClose={onClose}>
      <Form onSubmit={(data) => save.mutate(data, { onSuccess: () => say(t("Stock adjusted by {amount}", { amount: amount(data.change, item.unit) })) })}>
        <div className="mb-4 flex flex-col gap-4">
          <p className="text-muted-foreground">
            {t(
              "Current: {amount}. Use this only for stocktake corrections — receiving stock should go through a purchase order + GRN, and losses should go through the waste log.",
              { amount: amount(item.on_hand, item.unit) },
            )}
          </p>
          <Field label={t("Quantity change")} name="change" type="number" step="any" required autoFocus placeholder={t("e.g. -2 or 5")} />
          <Field label={t("Reason")} name="why" required placeholder={t("e.g. Physical count correction")} error={save.error} />
          <Problem error={save.error} />
        </div>
        <Foot>
          <Button type="submit" kind="main" disabled={save.isPending}>
            {save.isPending ? t("Saving…") : t("Save adjustment")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

type Pack = { name: string; much: string; turned: boolean };
/** One more unit of an item. Usually "1 kg = 5 pcs"; a crate that holds 25 kg was written the other way around. */
const packsOf = (item?: StockItem, known: string[] = []): Pack[] =>
  (item?.units ?? [])
    .filter((unit) => unit.name !== item?.unit && !known.includes(unit.name))
    .map((unit) => {
      const factor = Number(unit.factor);
      return factor >= 1
        ? { name: unit.name, much: String(factor), turned: true }
        : { name: unit.name, much: String(Math.round(1000 / factor) / 1000), turned: false };
    });

export function ItemDialog({ item, onClose }: { item?: StockItem; onClose: () => void }) {
  const { data: stock } = useStock();
  const all = stock?.built_in_units ?? ["g"];
  const [unit, setUnit] = useState(item?.unit ?? "kg");
  // What converts by itself is not among the units a person typed in, so it is left out here.
  const [packs, setPacks] = useState<Pack[]>(() => packsOf(item, kin(item?.unit ?? "", all)));
  const [wrong, setWrong] = useState("");
  const id = useId();
  const save = useAct(
    (data: Record<string, unknown>) => call<StockItem>(item ? "PUT" : "POST", item ? `stock/items/${item.id}` : "stock/items", data),
    (kept) => (say(item ? t("Saved") : t("{name} added", { name: kept.name })), onClose()),
  );
  const set = (i: number, more: Partial<Pack>) => setPacks(packs.map((one, j) => (j === i ? { ...one, ...more } : one)));
  const isPacked = unit === "pack" || unit === "box";
  return (
    <Dialog title={item ? item.name : t("New stock item")} onClose={onClose}>
      <Form
        onSubmit={(data) => {
          if (packs.some((pack) => !(Number(pack.much) > 0) || !pack.name)) return setWrong(t("Fill in every conversion, or remove the row."));
          setWrong("");
          save.mutate({
            name: data.name,
            unit,
            is_made: data.type === "made",
            lowest: data.lowest || null,
            fill_to: data.fill_to || null,
            look_above: data.look_above || null,
            group: data.group,
            code: data.code,
            place_name: data.place,
            packs: packs.map((pack) => ({ name: pack.name, [pack.turned ? "amount" : "per"]: pack.much })),
            supplier_id: item?.supplier_id ?? null,
            keeps_days: data.keeps_days || null,
            is_active: !data.off,
          });
        }}
      >
        <div className="mb-4 flex flex-col gap-4">
          <Choice label={t("Type")} name="type" defaultValue={item?.is_made ? "made" : ""} error={save.error}>
            <option value="">{t("Raw material or purchased item")}</option>
            <option value="made">{t("Finished product made in the kitchen")}</option>
          </Choice>
          <Field label={t("Name")} name="name" required autoFocus={!item} defaultValue={item?.name} error={save.error} />
          <div className="grid grid-cols-2 gap-3">
            <Choice label={t("Stock unit")} name="unit" value={unit} onChange={(event) => (setUnit(event.target.value), setPacks([]))} error={save.error}>
              {all.map((name) => (
                <option key={name} value={name}>
                  {unitName(name)}
                </option>
              ))}
            </Choice>
            <Field label={t("Minimum stock")} name="lowest" inputMode="decimal" defaultValue={item ? plain(item.lowest) : "0"} error={save.error} />
            <Field label={t("Category")} name="group" list={`${id}-groups`} placeholder={t("Vegetables")} defaultValue={item?.group} error={save.error} />
            <Field
              label={t("Order up to (par)")}
              name="fill_to"
              inputMode="decimal"
              placeholder={t("blank = 2x minimum")}
              defaultValue={plain(item?.fill_to)}
              error={save.error}
            />
            <Field label={t("SKU / barcode")} name="code" defaultValue={item?.code} error={save.error} />
            <Field
              label={t("Storage location")}
              name="place"
              list={`${id}-areas`}
              placeholder={t("Dry store")}
              defaultValue={stock?.places.find((one) => one.id === item?.place_id)?.name}
              error={save.error}
            />
            <Field
              label={t("Waste needs approval above")}
              name="look_above"
              inputMode="decimal"
              placeholder={t("in {unit}, blank = never", { unit: unitName(unit) })}
              defaultValue={plain(item?.look_above)}
              error={save.error}
            />
            <datalist id={`${id}-groups`}>
              {GROUPS.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <datalist id={`${id}-areas`}>
              {[...new Set([...(stock?.places.map((one) => one.name) ?? []), ...AREAS])].map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 leading-none font-medium">{t("Other units for this item")}</legend>
            <p className="text-xs text-muted-foreground">
              {isPacked
                ? t("Say how much one stock unit holds, for example 1 PACK = 25000 G.")
                : t("Kilo/gram, litre/millilitre and piece/dozen already convert. Add a row only for something else.")}
            </p>
            {packs.map((pack, i) => (
              <div key={i} className="flex items-center gap-2">
                <span>1 {pack.turned ? pack.name : unitName(unit)} =</span>
                <input
                  aria-label={t("Amount")}
                  inputMode="decimal"
                  className="control w-28!"
                  value={pack.much}
                  onChange={(event) => set(i, { much: event.target.value })}
                />
                {pack.turned ? (
                  unitName(unit)
                ) : (
                  <select aria-label={t("Unit")} className="control w-24!" value={pack.name} onChange={(event) => set(i, { name: event.target.value })}>
                    {[...new Set([pack.name, ...all])]
                      .filter((name) => name !== unit)
                      .map((name) => (
                        <option key={name} value={name}>
                          {unitName(name)}
                        </option>
                      ))}
                  </select>
                )}
                <Button kind="ghost" size="small-icon" aria-label={t("Remove conversion")} onClick={() => setPacks(packs.filter((_, j) => j !== i))}>
                  <X />
                </Button>
              </div>
            ))}
            <Button
              kind="ghost"
              size="small"
              className="self-start"
              onClick={() =>
                setPacks([...packs, { name: all.find((name) => name !== unit && !kin(unit, all).includes(name)) ?? "g", much: "", turned: false }])
              }
            >
              {t("+ Add a unit")}
            </Button>
          </fieldset>
          {item && (
            <details>
              <summary className="cursor-pointer text-xs text-muted-foreground">{t("More details")}</summary>
              <div className="mt-3 flex flex-col gap-3">
                <Field label={t("Keeps for (days)")} name="keeps_days" inputMode="numeric" defaultValue={item.keeps_days ?? ""} error={save.error} />
                <Check label={t("Not used any more")} hint={t("It leaves all lists. Add an item with the same name to bring it back.")} name="off" />
              </div>
            </details>
          )}
          {wrong && (
            <p role="alert" className="text-destructive">
              {wrong}
            </p>
          )}
          <Problem error={save.error} />
        </div>
        {item ? (
          <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
        ) : (
          <Foot>
            <Button type="submit" kind="main" disabled={save.isPending}>
              {save.isPending ? t("Adding…") : t("Add item")}
            </Button>
          </Foot>
        )}
      </Form>
    </Dialog>
  );
}
const plain = (value: string | null | undefined) => (value ? String(Number(value)) : "");
const FAMILIES = [
  ["g", "kg"],
  ["ml", "l"],
  ["piece", "dozen"],
];
const kin = (unit: string, all: string[]) => FAMILIES.find((family) => family.includes(unit))?.filter((name) => all.includes(name)) ?? [];
