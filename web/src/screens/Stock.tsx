import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { call, newKey } from "../api";
import { useAct, useLive } from "../live";
import { type Period, PeriodPicker, thisWeek } from "../period";
import { Reason } from "../ready";
import { useMe } from "../session";
import { linkLook, SheetLinks, SheetUpload } from "../sheet";
import { amount, cost, type Named, num, type StockItem, useStock } from "../stock";
import { Actions, Button, Check, Choice, dayName, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, Rows, rupees, Section, Segments, when } from "../ui";
import { NameList } from "./MenuTools";
import { said, t } from "../words";

export type Move = {
  id: number;
  at: string;
  item_id: number;
  item: string;
  unit: string;
  kind: string;
  kind_name: string;
  amount: string;
  balance: string;
  why: string;
  by: string;
  places: { name: string; amount: string }[];
  source: { text: string; to: string } | null;
  cost?: string | null;
  value?: string | null;
};

const useManages = () => useMe().permissions.includes("manage_stock");
const mainLink = "inline-flex min-h-11 items-center rounded-md border border-accent bg-accent px-4 font-medium text-on-accent hover:brightness-110";

/** Everything in stock. What runs low comes first. */
export function StockScreen() {
  const manages = useManages();
  const [show, setShow] = useState<"all" | "in" | "low" | "out" | "off">("all");
  const [correcting, setCorrecting] = useState<StockItem | null>(null);
  const [text, setText] = useState("");
  const { data, error } = useStock(show === "off" ? "?switched_off=true" : "");
  if (!data) return <Loading error={error} />;
  const wanted = text.trim().toLowerCase();
  const tests = { all: () => true, off: () => true, in: (item: StockItem) => Number(item.on_hand) > 0, low: (item: StockItem) => item.is_low, out: (item: StockItem) => Number(item.on_hand) <= 0 };
  const items = data.items.filter((item) => tests[show](item) && (!wanted || `${item.name} ${item.code} ${item.group}`.toLowerCase().includes(wanted)));
  const groups = [...new Set(items.map((item) => item.group))].toSorted((a, b) => Number(!a) - Number(!b) || a.localeCompare(b));
  const value = data.items.reduce((sum, item) => sum + (item.value ?? 0), 0);
  const withCosts = data.items.some((item) => "cost" in item);
  return (
    <>
      <PageHead title={t("Stock")}>
        <div className="flex flex-wrap gap-2">
          <Link to="/stock/moves" className={linkLook}>
            {t("All moves")}
          </Link>
          {manages && (
            <>
              <Link to="/stock/setup" className={linkLook}>
                {t("Places and rules")}
              </Link>
              <Link to="/stock/new" className={mainLink}>
                {t("Add an item")}
              </Link>
            </>
          )}
        </div>
      </PageHead>
      {data.expiring > 0 && (
        <p className="mb-4">
          <Link to="/stock/expiring" className="text-accent underline">
            {t("{expiring} {batches} to use soon, or past the use-by date", { expiring: data.expiring, batches: data.expiring === 1 ? t("batch") : t("batches") })}
          </Link>
        </p>
      )}
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <Segments
          label={t("Which items")}
          value={show}
          onChange={setShow}
          options={[{ value: "all", name: t("All") },
            ...([["in", t("In stock")], ["low", t("Low")], ["out", t("Ran out")]] as const).map(([value, name]) => ({ value, name, count: show === "off" ? undefined : data.items.filter(tests[value]).length })),
            ...(manages ? [{ value: "off" as const, name: t("Switched off") }] : [])]}
        />
        <input type="search" aria-label={t("Find an item")} placeholder={t("Find an item")} className="control max-w-60" value={text} onChange={(event) => setText(event.target.value)} />
        {withCosts && show === "all" && <p className="ml-auto text-quiet">{t("Worth {value}", { value: rupees(value) })}</p>}
      </div>
      {!data.items.length && show === "all" && (
        <p className="text-quiet">
          {t("Nothing is in stock yet. {the}", { the: manages ? t("Add the items one by one, or upload a file with all of them under Places and rules.") : t("The Manager adds the items.") })}
        </p>
      )}
      {data.items.length > 0 && !items.length && <p className="text-quiet">{show === "low" && !wanted ? t("Nothing runs low.") : t("No item fits.")}</p>}
      {groups.map((group) => (
        <Section key={group} title={group || (groups.length > 1 ? t("Without a group") : t("Items"))}>
          <Rows
            head={[t("Item"), t("In stock"), t("Lowest"), ...(withCosts ? [t("Cost of one"), t("Worth")] : []), t("Last change"), ...(manages ? [""] : [])]}
            right={withCosts ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4]}
            rows={items
              .filter((item) => item.group === group)
              .map((item) => [
                <Link key="name" to={`/stock/${item.id}`} className="font-medium underline decoration-line underline-offset-4">
                  {item.name}
                </Link>,
                <span key="hand" className={Number(item.on_hand) < 0 ? "text-bad" : ""}>
                  {item.is_low && <Mark tone="accent">{t("Low")}</Mark>} {amount(item.on_hand, item.unit)}
                </span>,
                item.lowest === null ? "" : num(item.lowest),
                ...(withCosts ? [cost(item.cost), item.value == null ? "" : rupees(item.value)] : []),
                <span key="last" className="text-base text-quiet">{item.last_at ? when(item.last_at) : ""}</span>,
                ...(manages && item.is_active
                  ? [
                      <button key="correct" type="button" className="text-accent underline" aria-label={t("Correct {name}", { name: item.name })} onClick={() => setCorrecting(item)}>
                        {t("Correct")}
                      </button>,
                    ]
                  : manages ? [""] : []),
              ])}
          />
        </Section>
      ))}
      {correcting && <Correct item={correcting} onClose={() => setCorrecting(null)} />}
    </>
  );
}

/** There is more or less of it than the figure says. */
function Correct({ item, onClose }: { item: StockItem; onClose: () => void }) {
  const [key] = useState(newKey);
  const [there, setThere] = useState("");
  const more = Number(there) - Number(item.on_hand);
  const known = there.trim() !== "" && Number.isFinite(more);
  const save = useAct(
    ({ note }: Record<string, string>) => post("stock/entries", { key, kind: "correction", note, lines: [{ item_id: item.id, amount: String(Number(more.toFixed(3))), unit: item.unit }], post: true }),
    onClose,
  );
  return (
    <Dialog title={t("Correct {name}", { name: item.name })} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <p>{t("The list says {on_hand}.", { on_hand: amount(item.on_hand, item.unit) })}</p>
        <Field label={t("What is really there, {unit}", { unit: item.unit })} name="there" inputMode="decimal" autoComplete="off" value={there} onChange={(event) => setThere(event.target.value)} hint={known && more !== 0 ? `${more > 0 ? "+" : "−"}${amount(Math.abs(more), item.unit)}` : undefined} />
        <Reason name="note" label={t("Why")} usual={[t("Counted again"), t("Typing mistake"), t("Was never written down")]} error={save.error} />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending || !known || !more} label={t("Correct it")} />
      </Form>
    </Dialog>
  );
}

type Detail = StockItem & { batches: { id: number; number: string; use_by: string | null; came_in: string; left: string }[]; used_in: string[]; moves: Move[] };

export function StockItemScreen() {
  const { itemId } = useParams();
  const manages = useManages();
  const { data: item, error } = useLive<Detail>(`stock/items/${itemId}`);
  const stock = useStock();
  const [editing, setEditing] = useState(false);
  if (!item || !stock.data) return <Loading error={error ?? stock.error} />;
  if (editing) return <ItemForm item={item} onDone={() => setEditing(false)} />;
  const places = item.placed.map((row) => `${stock.data.places.find((place) => place.id === row.place_id)?.name ?? t("Elsewhere")} ${amount(row.amount, item.unit)}`);
  const loose = Number(item.on_hand) - item.placed.reduce((sum, row) => sum + Number(row.amount), 0);
  return (
    <>
      <PageHead title={item.name}>{manages && <Button onClick={() => setEditing(true)}>{t("Change")}</Button>}</PageHead>
      <p className={`text-4xl font-semibold ${Number(item.on_hand) < 0 ? "text-bad" : ""}`}>
        {amount(item.on_hand, item.unit)} {item.is_low && <Mark tone="accent">{t("Low")}</Mark>} {!item.is_active && <Mark tone="quiet">{t("Switched off")}</Mark>}
      </p>
      {Number(item.on_hand) < 0 && <p className="text-bad">{t("More was sold than was written down as received. Count it to put it right.")}</p>}
      <div className="mt-2 mb-8 grid gap-1 text-quiet">
        {places.length > 0 && <p>{[...places, ...(loose > 0.0005 ? [t("{loose} without a place", { loose: amount(loose, item.unit) })] : [])].join(", ")}</p>}
        {(item.lowest !== null || item.fill_to !== null) && (
          <p>
            {item.lowest !== null && t("Lowest {lowest}. ", { lowest: amount(item.lowest, item.unit) })}
            {item.fill_to !== null && t("Filled up to {fill_to}.", { fill_to: amount(item.fill_to, item.unit) })}
          </p>
        )}
        {"cost" in item && <p>{item.cost == null ? t("Its cost is not known yet. Receive it with a price.") : t("{cost} for one {unit}, on average.", { cost: cost(item.cost), unit: item.unit })}</p>}
        {item.used_in.length > 0 && <p>{t("Used in {used_in}.", { used_in: item.used_in.join(", ") })}</p>}
      </div>
      {item.batches.length > 0 && (
        <Section title={t("Batches")}>
          <Rows
            head={[t("Batch"), t("Use by"), t("Came in"), t("Left")]}
            right={[3]}
            rows={item.batches.map((batch) => [batch.number || t("No number"), batch.use_by ? dayName(batch.use_by) : t("No date"), dayName(batch.came_in), amount(batch.left, item.unit)])}
          />
        </Section>
      )}
      <Section
        title={t("Moves")}
        side={
          <Link to={`/stock/moves?item=${item.id}`} className="text-accent underline">
            {t("All moves of this item")}
          </Link>
        }
      >
        <MoveTable moves={item.moves} alone />
      </Section>
    </>
  );
}

export function MoveTable({ moves, alone }: { moves: Move[]; alone?: boolean }) {
  const withValue = moves.some((move) => "value" in move);
  return (
    <Rows
      head={[t("When"), ...(alone ? [] : [t("Item")]), t("What"), t("Amount"), t("Afterwards"), ...(withValue ? [t("Value")] : []), t("Why"), t("By")]}
      right={alone ? [2, 3, ...(withValue ? [4] : [])] : [3, 4, ...(withValue ? [5] : [])]}
      empty={t("Nothing moved in this time.")}
      rows={moves.map((move) => [
        when(move.at),
        ...(alone
          ? []
          : [
              <Link key="item" to={`/stock/${move.item_id}`} className="underline decoration-line underline-offset-4">
                {move.item}
              </Link>,
            ]),
        <>
          {move.source?.to ? (
            <Link to={move.source.to} className="underline decoration-line underline-offset-4">
              {said(move.kind_name)}
            </Link>
          ) : (
            said(move.kind_name)
          )}
          {move.kind === "move" && <span className="block text-base text-quiet">{move.places.map((place) => `${place.name} ${Number(place.amount) > 0 ? "+" : ""}${num(place.amount)}`).join(", ")}</span>}
        </>,
        move.kind === "move" ? "" : `${Number(move.amount) > 0 ? "+" : ""}${amount(move.amount, move.unit)}`,
        amount(move.balance, move.unit),
        ...(withValue ? [move.value == null || !Number(move.value) ? "" : rupees(Math.round(Number(move.value)))] : []),
        said(move.why) || (move.source?.text ?? ""),
        move.by,
      ])}
    />
  );
}

export function MovesScreen() {
  const manages = useManages();
  const [period, setPeriod] = useState<Period>(thisWeek);
  const [filters, setFilters] = useState({ item_id: new URLSearchParams(location.search).get("item") ?? "", kind: "", place_id: "" });
  const [page, setPage] = useState(1);
  const stock = useStock();
  const query = new URLSearchParams(Object.entries({ since: period.since, until: period.until, ...filters }).filter(([, value]) => value)).toString();
  const { data, error } = useLive<{ rows: Move[]; more: boolean; kinds: { value: string; name: string }[] }>(`stock/moves?${query}&page=${page}`, { keep: true });
  const change = (part: Partial<typeof filters>) => {
    setFilters({ ...filters, ...part });
    setPage(1);
  };
  return (
    <>
      <PageHead title={t("Every move")}>{manages && <SheetLinks all="stock/files/moves" query={query.replace("kind=", "move_kind=")} />}</PageHead>
      <PeriodPicker
        value={period}
        error={error}
        onChange={(next) => {
          setPeriod(next);
          setPage(1);
        }}
      />
      <div className="mb-6 grid max-w-3xl gap-3 sm:grid-cols-3">
        <Choice label={t("Item")} name="item_id" value={filters.item_id} onChange={(event) => change({ item_id: event.target.value })}>
          <option value="">{t("Every item")}</option>
          {stock.data?.items.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </Choice>
        <Choice label={t("What")} name="kind" value={filters.kind} onChange={(event) => change({ kind: event.target.value })}>
          <option value="">{t("Everything")}</option>
          {data?.kinds.map((kind) => (
            <option key={kind.value} value={kind.value}>
              {said(kind.name)}
            </option>
          ))}
        </Choice>
        <Choice label={t("Place")} name="place_id" value={filters.place_id} onChange={(event) => change({ place_id: event.target.value })}>
          <option value="">{t("Every place")}</option>
          {stock.data?.places.map((place) => (
            <option key={place.id} value={place.id}>
              {place.name}
            </option>
          ))}
        </Choice>
      </div>
      {data ? <MoveTable moves={data.rows} /> : <Loading error={error} />}
      <Pages page={page} more={data?.more} onChange={setPage} />
    </>
  );
}

export function Pages({ page, more, onChange }: { page: number; more?: boolean; onChange: (page: number) => void }) {
  if (page === 1 && !more) return null;
  return (
    <div className="mt-4 flex gap-2">
      <Button disabled={page === 1} onClick={() => onChange(page - 1)}>
        {t("Newer")}
      </Button>
      <Button disabled={!more} onClick={() => onChange(page + 1)}>
        {t("Older")}
      </Button>
    </div>
  );
}

export function ExpiringScreen() {
  return (
    <>
      <PageHead title={t("Use soon")} />
      <Expiring />
    </>
  );
}

/** Also under the shopping list, so that nobody buys what lies there and spoils. */
export function Expiring() {
  const writes = useMe().permissions.includes("record_stock");
  const { data, error } = useLive<{ days: number; batches: { id: number; item_id: number; item: string; unit: string; number: string; use_by: string; left: string; is_past: boolean }[] }>("stock/expiring");
  if (!data) return <Loading error={error} />;
  return (
    <>
      <p className="mb-5 text-quiet">{t("What is past its use-by date, and what reaches it within {a}. The batch with the earliest date is used first.", { a: data.days === 1 ? t("a day") : t("{days} days", { days: data.days }) })}</p>
      <Rows
        head={[t("Item"), t("Batch"), t("Use by"), t("Left"), ...(writes ? [""] : [])]}
        right={[3]}
        empty={t("Nothing has to be used soon.")}
        rows={data.batches.map((batch) => [
          <Link key="item" to={`/stock/${batch.item_id}`} className="font-medium underline decoration-line underline-offset-4">
            {batch.item}
          </Link>,
          batch.number || t("No number"),
          <span key="by" className={batch.is_past ? "text-bad" : ""}>
            {dayName(batch.use_by)} {batch.is_past && <Mark tone="bad">{t("Past its date")}</Mark>}
          </span>,
          amount(batch.left, batch.unit),
          ...(writes
            ? [
                <Link key="waste" to="/stock-log/new/waste" state={{ item_id: batch.item_id, batch_id: batch.id, batch: batch.number, amount: String(Number(batch.left)), why: batch.is_past ? "expired" : "spoiled" }} className="text-accent underline">
                  {t("Throw away")}
                </Link>,
              ]
            : []),
        ])}
      />
    </>
  );
}

/* ---------------------------------------------------------------- adding and changing an item */

export function NewItemScreen() {
  const go = useNavigate();
  return <ItemForm onDone={(item) => go(item ? `/stock/${item.id}` : "/stock", { replace: true })} />;
}

function ItemForm({ item, onDone }: { item?: StockItem; onDone: (item?: StockItem) => void }) {
  const stock = useStock();
  const [unit, setUnit] = useState(item?.unit ?? "kg");
  const [made, setMade] = useState(item?.is_made ?? false);
  const [packs, setPacks] = useState((item?.packs ?? []).map((pack, i) => ({ key: i, ...pack })));
  const save = useAct((values: Record<string, string>) => {
    const { is_active, is_made, place_id, supplier_id, lowest, fill_to, look_above, keeps_days, ...rest } = values;
    const body = {
      ...rest,
      unit,
      packs: packs.filter((pack) => pack.name.trim()).map(({ name, amount }) => ({ name, amount: amount || "0" })),
      place_id: Number(place_id) || null,
      supplier_id: Number(supplier_id) || null,
      lowest: lowest || null,
      fill_to: fill_to || null,
      look_above: look_above || null,
      keeps_days: keeps_days ? Number(keeps_days) : null,
      is_made: made,
      is_active: item ? is_active === "on" : true,
    };
    return item ? call<StockItem>("PUT", `stock/items/${item.id}`, body) : post<StockItem>("stock/items", body);
  }, onDone);
  if (!stock.data) return <Loading error={stock.error} />;
  const { places, suppliers, built_in_units, items } = stock.data;
  const pick = (name: string, label: string, rows: Named[], value: number | null | undefined, none: string) => (
    <Choice label={label} name={name} defaultValue={value ?? ""} error={save.error}>
      <option value="">{none}</option>
      {rows.map((row) => (
        <option key={row.id} value={row.id}>
          {row.name}
        </option>
      ))}
    </Choice>
  );
  return (
    <>
      <PageHead title={item ? item.name : t("Add a stock item")} />
      <Form className="grid max-w-3xl gap-5" onSubmit={(values) => save.mutate(values)}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("Name")} name="name" defaultValue={item?.name} maxLength={120} autoComplete="off" error={save.error} autoFocus={!item} />
          <Field label={t("Code (optional)")} name="code" defaultValue={item?.code} maxLength={30} autoComplete="off" error={save.error} />
          <Choice label={t("Kept in")} name="unit" value={unit} onChange={(event) => setUnit(event.target.value)} error={save.error} hint={t("Every amount is added up in this unit. You can still type 250 g of something kept in kg.")}>
            {built_in_units.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </Choice>
          <Field label={t("Group (optional)")} name="group" defaultValue={item?.group} maxLength={60} list="stock-groups" autoComplete="off" hint={t("For example: Dairy.")} error={save.error} />
          <datalist id="stock-groups">
            {[...new Set(items.map((one) => one.group))].filter(Boolean).map((group) => (
              <option key={group} value={group} />
            ))}
          </datalist>
        </div>
        <fieldset>
          <legend className="mb-1 font-medium">{t("Packs it comes in")}</legend>
          <div className="grid gap-2">
            {packs.map((pack, i) => {
              const change = (part: Partial<typeof pack>) => setPacks(packs.map((one) => (one.key === pack.key ? { ...one, ...part } : one)));
              return (
                <div key={pack.key} className="flex flex-wrap items-center gap-2">
                  <span>1</span>
                  <input className="control !w-32" aria-label={t("Name of pack {i}", { i: i + 1 })} placeholder={t("bag")} maxLength={30} value={pack.name} onChange={(event) => change({ name: event.target.value })} />
                  <span>{t("is")}</span>
                  <input className="control !w-28" aria-label={t("Size of pack {i}", { i: i + 1 })} placeholder="25" inputMode="decimal" value={pack.amount} onChange={(event) => change({ amount: event.target.value })} />
                  <span>{unit}</span>
                  <Button className="!px-3" aria-label={t("Remove pack {i}", { i: i + 1 })} onClick={() => setPacks(packs.filter((one) => one.key !== pack.key))}>
                    ×
                  </Button>
                </div>
              );
            })}
            <Button className="justify-self-start" onClick={() => setPacks([...packs, { key: Date.now(), name: "", amount: "" }])}>
              {t("Add a pack")}
            </Button>
            {save.error?.fields.packs && <p className="text-bad">{save.error.fields.packs}</p>}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("Lowest amount, {unit}", { unit })} name="lowest" defaultValue={item?.lowest ? num(item.lowest).replace(/,/g, "") : ""} inputMode="decimal" autoComplete="off" hint={t("You get a message when it falls to this.")} error={save.error} />
          <Field label={t("Fill up to, {unit}", { unit })} name="fill_to" defaultValue={item?.fill_to ? num(item.fill_to).replace(/,/g, "") : ""} inputMode="decimal" autoComplete="off" hint={t("The shopping list buys this much.")} error={save.error} />
          {pick("place_id", t("Usual place"), places, item?.place_id, t("None"))}
          {pick("supplier_id", t("Usual supplier"), suppliers, item?.supplier_id, t("None"))}
          <Field
            label={t("Waste to look at above, {unit}", { unit })}
            name="look_above"
            defaultValue={item?.look_above ? num(item.look_above).replace(/,/g, "") : ""}
            inputMode="decimal"
            autoComplete="off"
            hint={t("More waste than this waits for your look. Empty means never.")}
            error={save.error}
          />
          {made && <Field label={t("Keeps for how many days")} name="keeps_days" type="number" min={0} max={3650} defaultValue={item?.keeps_days ?? undefined} hint={t("Sets the use-by date of a new batch.")} error={save.error} />}
        </div>
        <div>
          <Check label={t("Made here")} hint={t("Such as gravy or dough. It gets a recipe, and the kitchen writes down each batch.")} checked={made} onChange={(event) => setMade(event.target.checked)} />
          {save.error?.fields.is_made && <p className="text-bad">{save.error.fields.is_made}</p>}
          {item && <Check name="is_active" label={t("In use")} hint={t("Switch it off instead of deleting it. Its history stays.")} defaultChecked={item.is_active} />}
        </div>
        <Problem error={save.error} />
        <div className="flex gap-2">
          <Button type="submit" kind="main" disabled={save.isPending}>
            {t("Save")}
          </Button>
          <Button onClick={() => onDone()}>{t("Back")}</Button>
        </div>
      </Form>
    </>
  );
}

/* ---------------------------------------------------------------- places, rules and the file */

type StockRules = { use_soon_days: number; price_rise_percent: string; batch_costs: boolean };

export function StockSetupScreen() {
  const stock = useStock();
  const rules = useLive<StockRules>("stock/rules");
  const [saved, setSaved] = useState(false);
  const save = useAct((values: Record<string, string>) => call("PUT", "stock/rules", { use_soon_days: Number(values.use_soon_days), price_rise_percent: values.price_rise_percent || "0", batch_costs: "batch_costs" in values }), () => setSaved(true));
  if (!stock.data || !rules.data) return <Loading error={stock.error ?? rules.error} />;
  return (
    <>
      <PageHead title={t("Places and rules")}>
        <Link to="/stock" className="text-accent underline">
          {t("Back to the stock")}
        </Link>
      </PageHead>
      <div className="grid max-w-3xl gap-2">
        <Section title={t("Places")}>
          <p className="mb-3 text-quiet">{t("Where things are kept, such as Cold room or Bar. You can leave this empty. A place with something in it cannot be removed.")}</p>
          <NameList path="stock/places" rows={stock.data.places} what="place" />
        </Section>
        <Section title={t("Rules")}>
          <Form className="grid gap-4 sm:grid-cols-2" onSubmit={(values) => save.mutate(values)}>
            <Field label={t("List what to use within how many days")} name="use_soon_days" type="number" min={0} max={365} defaultValue={rules.data.use_soon_days} error={save.error} />
            <Field label={t("A price stands out when it rises more than, %")} name="price_rise_percent" inputMode="decimal" defaultValue={rules.data.price_rise_percent} error={save.error} />
            <div className="sm:col-span-2">
              <Check
                name="batch_costs"
                label={t("Count labour, gas and packing in what a batch costs")}
                hint={t("A batch then needs the cost of every ingredient before it can be posted.")}
                defaultChecked={rules.data.batch_costs}
              />
            </div>
            <Problem error={save.error} />
            <div className="flex items-center gap-3 sm:col-span-2">
              <Button type="submit" kind="main" disabled={save.isPending}>
                {t("Save")}
              </Button>
              {saved && !save.isPending && (
                <span role="status" className="text-good">
                  {t("Saved.")}
                </span>
              )}
            </div>
          </Form>
        </Section>
        <Section title={t("All items as a file")}>
          <SheetLinks all="stock/files/items" empty="stock/files/empty.xlsx" />
          <p className="my-4 text-quiet">{t("Upload a file to add or change many items at once. First you see what would change. An opening amount counts only for an item without a history.")}</p>
          <SheetUpload path="stock/file" thing={t("Item")} label={t("Save the items")} />
        </Section>
      </div>
    </>
  );
}

