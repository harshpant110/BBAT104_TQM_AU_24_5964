import { useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { call, newKey, type Person } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { PrintButton } from "../browse";
import { linkLook, SheetLinks } from "../sheet";
import { amount, cost, type Line, Lines, newLine, num, PlacePick, sent, Small, type Stock, type StockItem, useStock } from "../stock";
import { Actions, Button, Check, Choice, dayName, Dialog, Field, Form, inRupees, Loading, Mark, MoneyField, PageHead, paise, post, Problem, Rows, rupees, Section, Segments, Sum, type Tone, when } from "../ui";
import { Pages } from "./Stock";
import { said, t } from "../words";

type Kind = "waste" | "production" | "count" | "move" | "correction";
type EntryLine = {
  id: number;
  item_id: number;
  item: string;
  stock_unit: string;
  is_made: boolean;
  amount: string;
  unit: string;
  in_stock_unit: string;
  expected: string | null;
  rejected: string;
  share: string | null;
  place_id: number | null;
  place: string;
  to_place_id: number | null;
  to_place: string;
  batch_id: number | null;
  batch_number: string;
  use_by: string | null;
};
export type Entry = {
  id: number;
  kind: Kind;
  kind_name: string;
  status: "draft" | "posted" | "undone";
  status_name: string;
  day: string | null;
  number: number | null;
  note: string;
  shift: string;
  place_id: number | null;
  place: string;
  why: string;
  why_name: string;
  photo: string | null;
  dish_id: number | null;
  dish: string;
  portions: number | null;
  in_batch: boolean;
  look: "" | "waiting" | "fine" | "refused";
  look_note: string;
  looked_by: Person | null;
  made_by: Person;
  made_at: string;
  posted_by: Person | null;
  posted_at: string | null;
  undone_by: Person | null;
  undone_at: string | null;
  undone_why: string;
  replaces: number | null;
  replaced_by: number | null;
  quality: "" | "passed" | "failed" | "again";
  quality_name: string;
  grade: string;
  quality_note: string;
  checked_by: Person | null;
  can_change: boolean;
  lines: EntryLine[];
  recipe_copy?: { item: string; amount: string; unit: string; of: string; makes: string }[];
  costs?: Record<string, number>;
  cost?: string;
  each?: { item: string; unit: string; cost: string | null }[];
  sold_as?: SoldAs[];
};

type SoldAs = { dish_id: number; dish: string; price: number; cost: number | null };

const KINDS: { value: Kind; name: string; title: string; manager?: boolean }[] = [
  { value: "waste", name: t("Waste"), title: t("Write down waste") },
  { value: "production", name: t("Production"), title: t("Write down what was made") },
  { value: "count", name: t("Count"), title: t("Count the stock") },
  { value: "move", name: t("Move"), title: t("Move to another place") },
  { value: "correction", name: t("Correction"), title: t("Correct the stock"), manager: true },
];
const WHY = [
  ["spoiled", t("Spoiled")],
  ["expired", t("Past its date")],
  ["too_much", t("Made too much")],
  ["damaged", t("Damaged")],
  ["sent_back", t("Sent back by guests")],
  ["trimmings", t("Trimmings")],
  ["temperature", t("Wrong temperature")],
  ["mistake", t("Mistake")],
  ["other", t("Other")],
] as const;

const SHIFTS = [
  ["Morning", t("Morning")],
  ["Afternoon", t("Afternoon")],
  ["Evening", t("Evening")],
] as const;

function State({ entry }: { entry: Entry }) {
  if (entry.look === "waiting") return <Mark tone="accent">{t("Waits for a look")}</Mark>;
  const tone: Record<Entry["status"], Tone> = { draft: "accent", posted: "good", undone: "quiet" };
  return <Mark tone={tone[entry.status]}>{entry.look === "refused" ? t("Refused") : said(entry.status_name)}</Mark>;
}

const lineText = (line: EntryLine) => `${line.is_made ? t("Made ") : ""}${amount(line.amount, line.unit)} ${line.item}`;

/** Waste, production, counts, moves and corrections in one list. */
export function StockLogScreen() {
  const may = useMe().permissions;
  const [kind, setKind] = useState<"" | Kind>("");
  const [status, setStatus] = useState("");
  const [text, setText] = useState("");
  const [more, setMore] = useState({ since: "", until: "", why: "", shift: "", item_id: "", place_id: "" });
  const [page, setPage] = useState(1);
  const stock = useStock();
  const asked = new URLSearchParams(Object.entries({ kind, status, text, ...more }).filter(([, value]) => value));
  const query = new URLSearchParams([...asked, ["page", String(page)]]);
  const change = (part: Partial<typeof more>) => {
    setMore({ ...more, ...part });
    setPage(1);
  };
  const many = Object.values(more).filter(Boolean).length;
  const { data, error } = useLive<{ rows: Entry[]; more: boolean }>(`stock/entries?${query}`, { keep: true });
  return (
    <>
      <PageHead title={t("Waste and production")}>{may.includes("manage_stock") && <SheetLinks all="stock/entries/file" query={asked.toString()} />}</PageHead>
      {may.includes("record_stock") && (
        <div className="mb-6 flex flex-wrap gap-2">
          {KINDS.filter((one) => !one.manager || may.includes("manage_stock")).map((one, i) => (
            <Link key={one.value} to={`/stock-log/new/${one.value}`} className={i < 2 ? "inline-flex min-h-11 items-center rounded-md border border-accent bg-accent px-4 font-medium text-on-accent hover:brightness-110" : linkLook}>
              {one.name}
            </Link>
          ))}
        </div>
      )}
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Segments
          label={t("Which entries")}
          value={kind}
          onChange={(value) => {
            setKind(value);
            setPage(1);
          }}
          options={[{ value: "", name: t("All") }, ...KINDS.map(({ value, name }) => ({ value, name }))]}
        />
        <Small label={t("State")}>
          <select
            className="control !w-auto"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value="">{t("All")}</option>
            <option value="draft">{t("Draft")}</option>
            <option value="posted">{t("Posted")}</option>
            <option value="waiting">{t("Waits for a look")}</option>
            <option value="undone">{t("Undone")}</option>
          </select>
        </Small>
        <input type="search" aria-label={t("Find an entry")} placeholder={t("Item or note")} className="control max-w-52" value={text} onChange={(event) => setText(event.target.value)} />
      </div>
      <details className="mb-5" open={many > 0 || undefined}>
        <summary className="min-h-11 py-2 text-accent">{many ? t("More filters ({many} set)", { many }) : t("More filters")}</summary>
        <div className="grid items-end gap-3 sm:grid-cols-3">
          <Field label={t("From")} name="since" type="date" value={more.since} onChange={(event) => change({ since: event.target.value })} />
          <Field label={t("Until")} name="until" type="date" value={more.until} onChange={(event) => change({ until: event.target.value })} />
          <Choice label={t("Reason of waste")} name="why" value={more.why} onChange={(event) => change({ why: event.target.value })}>
            <option value="">{t("Every reason")}</option>
            {WHY.map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </Choice>
          <Choice label={t("Item")} name="item_id" value={more.item_id} onChange={(event) => change({ item_id: event.target.value })}>
            <option value="">{t("Every item")}</option>
            {stock.data?.items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </Choice>
          <Choice label={t("Place")} name="place_id" value={more.place_id} onChange={(event) => change({ place_id: event.target.value })}>
            <option value="">{t("Every place")}</option>
            {stock.data?.places.map((place) => (
              <option key={place.id} value={place.id}>
                {place.name}
              </option>
            ))}
          </Choice>
          <Choice label={t("Shift")} name="shift" value={more.shift} onChange={(event) => change({ shift: event.target.value })}>
            <option value="">{t("Every shift")}</option>
            {SHIFTS.map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </Choice>
        </div>
      </details>
      {!data ? (
        <Loading error={error} />
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-panel empty:hidden">
          {data.rows.map((entry) => (
            <li key={entry.id}>
              <Link to={`/stock-log/${entry.id}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 hover:bg-raised">
                <span className="min-w-0">
                  <span className="font-semibold">
                    {said(entry.kind_name)}
                    {entry.number && ` ${entry.number}`}
                  </span>
                  {entry.why_name && `, ${said(entry.why_name).toLowerCase()}`}
                  <span className="block truncate">{entry.dish ? `${entry.portions} × ${entry.dish}` : entry.lines.map(lineText).join(", ")}</span>
                  <span className="block text-base text-quiet">
                    {entry.made_by.name}, {when(entry.made_at)}
                  </span>
                </span>
                <State entry={entry} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data && !data.rows.length && <p className="text-quiet">{asked.size ? t("No entry fits.") : t("Nothing is written down yet.")}</p>}
      <Pages page={page} more={data?.more} onChange={setPage} />
    </>
  );
}

/* ---------------------------------------------------------------- one entry */

export function EntryScreen() {
  const { entryId } = useParams();
  const may = useMe().permissions;
  const go = useNavigate();
  const { data: entry, error } = useLive<Entry>(`stock/entries/${entryId}`);
  const [open, setOpen] = useState<"undo" | "refuse" | "check" | null>(null);
  const send = useAct((path: string) => post(`stock/entries/${entryId}/${path}`, path === "look" ? { is_fine: true } : undefined));
  const drop = useAct(() => post(`stock/entries/${entryId}/drop`), () => go("/stock-log", { replace: true }));
  if (!entry) return <Loading error={error} />;
  const manages = may.includes("manage_stock");
  const [used, made] = [entry.lines.filter((line) => !line.is_made), entry.lines.filter((line) => line.is_made)];
  const costs: [string, string][] = [
    ["labour", t("Labour")],
    ["energy", t("Gas and power")],
    ["packing", t("Packing")],
  ];
  return (
    <>
      <PageHead title={`${said(entry.kind_name)}${entry.number ? ` ${entry.number}, ${dayName(entry.day!)}` : ""}`}>
        <State entry={entry} />
      </PageHead>
      <div className="mb-6 grid gap-1">
        <p className="text-quiet">
          {t("Written by {name}, {made_at}{shift}{posted_by}", { name: entry.made_by.name, made_at: when(entry.made_at), shift: entry.shift && t(", {shift} shift", { shift: entry.shift.toLowerCase() }), posted_by: entry.posted_by && entry.posted_by.id !== entry.made_by.id && t(". Posted by {name}", { name: entry.posted_by.name }) })}
        </p>
        {entry.why_name && <p className="font-medium">{said(entry.why_name)}</p>}
        {entry.dish && (
          <p>
            {entry.portions} × {entry.dish}
          </p>
        )}
        {entry.in_batch && <p>{t("A batch counted this already, so the stock stays as it was.")}</p>}
        {entry.place && <p>{t("In {place}", { place: said(entry.place) })}</p>}
        {entry.note && <p>“{entry.note}”</p>}
        {entry.undone_by && (
          <p className="text-bad">
            {t("Undone by {name}, {undone_at}: {undone_why}", { name: entry.undone_by.name, undone_at: when(entry.undone_at!), undone_why: entry.undone_why })}
          </p>
        )}
        {entry.replaced_by && (
          <Link to={`/stock-log/${entry.replaced_by}`} className="text-accent underline">
            {t("See the right entry that took its place")}
          </Link>
        )}
        {entry.replaces && (
          <Link to={`/stock-log/${entry.replaces}`} className="text-accent underline">
            {t("It took the place of a wrong entry")}
          </Link>
        )}
        {entry.looked_by && (
          <p className="text-quiet">
            {t("Looked at by {name}{look_note}", { name: entry.looked_by.name, look_note: entry.look_note && `: ${entry.look_note}` })}
          </p>
        )}
      </div>
      {entry.kind === "production" ? (
        <>
          <Section title={t("Made")}>
            <Rows
              head={[t("Product"), t("Planned"), t("Good"), t("Rejected"), t("Batch"), t("Use by")]}
              right={[1, 2, 3]}
              rows={made.map((line) => [
                line.item,
                amount(line.expected, line.stock_unit),
                amount(line.in_stock_unit, line.stock_unit),
                Number(line.rejected) ? amount(line.rejected, line.stock_unit) : "",
                line.batch_number,
                line.use_by ? dayName(line.use_by) : "",
              ])}
            />
          </Section>
          <Section title={t("Used")}>
            <Rows
              head={[t("Item"), t("By the recipe"), t("Used"), t("Difference")]}
              right={[1, 2, 3]}
              rows={used.map((line) => {
                const more = line.expected === null ? null : Number(line.in_stock_unit) - Number(line.expected);
                return [line.item, amount(line.expected, line.stock_unit), amount(line.in_stock_unit, line.stock_unit), more === null ? t("Not known") : more ? `${more > 0 ? "+" : ""}${num(more)}` : ""];
              })}
            />
          </Section>
          {"cost" in entry && entry.status !== "draft" && (
            <Section title={t("What it cost")}>
              <div className="max-w-sm">
                <Sum
                  parts={[
                    [t("Ingredients"), rupees(Math.round(Number(entry.cost)))],
                    ...costs.map(([key, name]): [string, string] | false => Boolean(entry.costs?.[key]) && [name, rupees(entry.costs![key]!)]),
                    Boolean(entry.costs?.recovered) && [t("Recovered"), `−${rupees(entry.costs!.recovered!)}`],
                    ...entry.each!.map((one): [string, string] => [t("One {unit} of {item}", { unit: one.unit, item: one.item }), cost(one.cost)]),
                  ]}
                />
              </div>
              {entry.sold_as?.map((sold) => (
                <NewPrice key={`${sold.dish_id}-${sold.price}`} sold={sold} />
              ))}
            </Section>
          )}
          {entry.status !== "draft" && (
            <Section title={t("Quality")}>
              <p className={entry.quality === "failed" ? "text-bad" : entry.quality === "passed" ? "text-good" : ""}>
                {said(entry.quality_name)}
                {entry.grade && t(", grade {grade}", { grade: entry.grade })}
              </p>
              {entry.quality_note && <p>“{entry.quality_note}”</p>}
              {entry.checked_by && <p className="text-quiet">{t("By {name}", { name: entry.checked_by.name })}</p>}
              {entry.status === "posted" && may.includes("record_stock") && (
                <Button className="mt-2" onClick={() => setOpen("check")}>
                  {entry.quality ? t("Check again") : t("Check it")}
                </Button>
              )}
            </Section>
          )}
          {Boolean(entry.recipe_copy?.length) && (
            <details className="mb-8">
              <summary className="min-h-11 py-2 font-medium">{t("The recipe as it was that day")}</summary>
              <ul className="list-inside list-disc">
                {entry.recipe_copy!.map((line, i) => (
                  <li key={i}>
                    {t("{amount} {item} for {makes} of {of}", { amount: amount(line.amount, line.unit), item: line.item, makes: num(line.makes), of: line.of })}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      ) : (
        <div className="mb-8">
          <Rows
            head={entry.kind === "count" ? [t("Item"), t("Expected"), t("Counted"), t("Difference")] : entry.kind === "move" ? [t("Item"), t("Amount"), t("From"), t("To")] : [t("Item"), t("Amount"), t("Place"), t("Batch")]}
            right={entry.kind === "count" ? [1, 2, 3] : [1]}
            rows={entry.lines.map((line) =>
              entry.kind === "count"
                ? [line.item, amount(line.expected, line.stock_unit), amount(line.in_stock_unit, line.stock_unit), line.expected === null ? "" : num(Number(line.in_stock_unit) - Number(line.expected))]
                : entry.kind === "move"
                  ? [line.item, amount(line.amount, line.unit), said(line.place) || t("No place yet"), line.to_place || t("No place")]
                  : [line.item, amount(line.amount, line.unit), said(line.place), line.batch_number],
            )}
          />
        </div>
      )}
      {entry.photo && <img src={entry.photo} alt={t("What was thrown away")} className="mb-6 max-h-96 rounded-lg" />}
      {entry.kind === "waste" && entry.status !== "undone" && !entry.photo && entry.can_change === false && may.includes("record_stock") && <AddPhoto entry={entry} />}
      <Problem error={send.error ?? drop.error} />
      <div className="mt-4 flex flex-wrap gap-2 print:hidden">
        {entry.kind === "production" && <PrintButton />}
        {entry.status === "draft" && entry.can_change && (
          <>
            {(!["count", "correction"].includes(entry.kind) || manages) && (
              <Button kind="main" disabled={send.isPending} onClick={() => send.mutate("post")}>
                {t("Post it")}
              </Button>
            )}
            <Link to={`/stock-log/${entry.id}/change`} className={linkLook}>
              {t("Change")}
            </Link>
            <Button kind="danger" disabled={drop.isPending} onClick={() => drop.mutate()}>
              {t("Throw the draft away")}
            </Button>
          </>
        )}
        {entry.look === "waiting" && manages && (
          <>
            <Button kind="main" disabled={send.isPending} onClick={() => send.mutate("look")}>
              {t("This is fine")}
            </Button>
            <Button kind="danger" onClick={() => setOpen("refuse")}>
              {t("Refuse, and put it back")}
            </Button>
          </>
        )}
        {entry.status === "posted" && entry.look !== "waiting" && manages && (
          <>
            <Link to={`/stock-log/${entry.id}/change`} className={linkLook}>
              {t("Replace by the right one")}
            </Link>
            <Button kind="danger" onClick={() => setOpen("undo")}>
              {t("Undo")}
            </Button>
          </>
        )}
      </div>
      {(open === "undo" || open === "refuse") && <Why entry={entry} what={open} onClose={() => setOpen(null)} />}
      {open === "check" && <Quality entry={entry} onClose={() => setOpen(null)} />}
    </>
  );
}

function AddPhoto({ entry }: { entry: Entry }) {
  const me = useMe();
  const add = useAct((file: File) => call("PUT", `stock/entries/${entry.id}/photo`, file));
  if (entry.made_by.id !== me.id) return null;
  return (
    <div className="mb-6 max-w-sm">
      <Field label={t("Add a photo")} name="photo" type="file" accept="image/jpeg,image/png,image/webp" disabled={add.isPending} onChange={(event) => event.target.files?.[0] && add.mutate(event.target.files[0])} />
      <Problem error={add.error} />
    </div>
  );
}

/** The menu price never moves by itself. Whoever runs the menu can type a new one next to the cost. */
function NewPrice({ sold }: { sold: SoldAs }) {
  const [asked, setAsked] = useState("");
  const save = useAct(
    (price: number | null) => call<{ price_asked: string | null }>("PUT", `menu/dishes/${sold.dish_id}/price`, { price }),
    (done) => setAsked(done.price_asked ?? ""),
  );
  return (
    <Form className="mt-4 grid max-w-sm gap-3 border-t border-line pt-4" onSubmit={({ price }) => save.mutate(paise(price))}>
      <p>{sold.cost === null ? t("{dish} is on the menu for {price}.", { dish: sold.dish, price: rupees(sold.price) }) : t("{dish} is on the menu for {price}. One portion of this batch cost {cost}.", { dish: sold.dish, price: rupees(sold.price), cost: rupees(sold.cost) })}</p>
      <div className="flex items-end gap-2">
        <MoneyField label={t("New price of {dish}", { dish: sold.dish })} name="price" defaultValue={inRupees(sold.price)} error={save.error} />
        <Button type="submit" disabled={save.isPending}>
          {t("Save the price")}
        </Button>
      </div>
      {asked && (
        <p role="status" className="rounded-md border border-accent px-3 py-2">
          {t("The Owner is asked: {asked}.", { asked })}
        </p>
      )}
    </Form>
  );
}

function Why({ entry, what, onClose }: { entry: Entry; what: "undo" | "refuse"; onClose: () => void }) {
  const save = useAct((text: string) => (what === "undo" ? post(`stock/entries/${entry.id}/undo`, { reason: text }) : post(`stock/entries/${entry.id}/look`, { is_fine: false, note: text })), onClose);
  return (
    <Dialog title={what === "undo" ? t("Undo this entry") : t("Refuse this waste")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={({ text }) => save.mutate(text ?? "")}>
        <p className="text-quiet">{t("Everything in it goes back to how it was. The entry stays in the list as undone.")}</p>
        <Field label={t("Why")} name="text" maxLength={300} autoComplete="off" error={save.error} />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} kind="danger" label={what === "undo" ? t("Undo it") : t("Refuse it")} />
      </Form>
    </Dialog>
  );
}

function Quality({ entry, onClose }: { entry: Entry; onClose: () => void }) {
  const [quality, setQuality] = useState<"passed" | "failed" | "again">("passed");
  const save = useAct((values: Record<string, string>) => post(`stock/entries/${entry.id}/quality`, { ...values, quality }), onClose);
  return (
    <Dialog title={t("How good is this batch?")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Segments
          label={t("Result")}
          value={quality}
          onChange={setQuality}
          options={[
            { value: "passed", name: t("Passed") },
            { value: "failed", name: t("Failed") },
            { value: "again", name: t("Look again") },
          ]}
        />
        <Field label={t("Grade (optional)")} name="grade" maxLength={30} autoComplete="off" error={save.error} />
        <Field label={quality === "failed" ? t("What is wrong with it") : t("Note (optional)")} name="note" maxLength={300} autoComplete="off" error={save.error} />
        <p className="text-quiet">{t("This changes no stock. Write down waste for what is thrown away.")}</p>
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- writing one */

export function NewEntryScreen() {
  const { kind } = useParams();
  const stock = useStock();
  const known = KINDS.find((one) => one.value === kind);
  if (!known) return <p>{t("Nothing here.")}</p>;
  if (!stock.data) return <Loading error={stock.error} />;
  return <EntryForm kind={known.value} title={known.title} stock={stock.data} />;
}

/** A draft typed again, or the right entry in place of a posted wrong one. */
export function ChangeEntryScreen() {
  const { entryId } = useParams();
  const stock = useStock();
  const { data: entry, error } = useLive<Entry>(`stock/entries/${entryId}`);
  if (!stock.data || !entry) return <Loading error={stock.error ?? error} />;
  if (entry.status === "undone") return <p>{t("This entry was undone already.")}</p>;
  return <EntryForm kind={entry.kind} title={entry.status === "draft" ? t("Change the draft") : t("The right entry")} stock={stock.data} old={entry} />;
}

const toLine = (items: StockItem[]) => (line: EntryLine): Line[] => {
  const item = items.find((one) => one.id === line.item_id);
  return item ? [{ ...line, key: String(line.id), item, amount: plain(line.amount), unit: line.unit, planned: plain(line.expected), rejected: Number(line.rejected) ? plain(line.rejected) : "", share: plain(line.share), use_by: line.use_by ?? "" }] : [];
};
const plain = (value: string | null) => (value === null ? "" : String(Number(value)));

function EntryForm({ kind, title, stock, old }: { kind: Kind; title: string; stock: Stock; old?: Entry }) {
  const go = useNavigate();
  const may = useMe().permissions;
  const manages = may.includes("manage_stock");
  const [key] = useState(newKey);
  const [ofDish, setOfDish] = useState(Boolean(old?.dish_id));
  const [placeId, setPlaceId] = useState<number | null>(old?.place_id ?? null);
  const [toId, setToId] = useState<number | null>(old?.lines[0]?.to_place_id ?? null);
  // A batch that someone chose on another screen
  const from = useLocation().state as { item_id?: number; batch_id?: number; batch?: string; amount?: string; why?: string; from?: string; used?: { item_id: number; amount: string }[] } | null;
  const [used, setUsed] = useState<Line[]>(() => {
    if (old) return old.lines.filter((line) => !line.is_made).flatMap(toLine(stock.items));
    if (from?.used) return from.used.flatMap((row) => stock.items.filter((one) => one.id === row.item_id).map((item) => newLine(item, { amount: plain(row.amount) })));
    const item = from && stock.items.find((one) => one.id === from.item_id);
    return item ? [newLine(item, { amount: from.amount, batch_id: from.batch_id, batch_number: from.batch })] : [];
  });
  const [made, setMade] = useState<Line[]>(() => old?.lines.filter((line) => line.is_made).flatMap(toLine(stock.items)) ?? []);
  const [hidden, setHidden] = useState(false);
  const recipes = useLive<{ dishes: { id: number; name: string; way: string }[] }>("stock/recipes", { on: kind === "waste" });
  const canPost = manages || !["count", "correction"].includes(kind);
  const save = useAct(
    ({ values, now }: { values: Record<string, string>; now: boolean }) => {
      const money = (name: string) => paise(values[name]) ?? 0;
      const body = {
        key,
        kind,
        note: values.note ?? "",
        shift: values.shift ?? "",
        place_id: kind === "move" ? null : placeId,
        why: values.why ?? "",
        dish_id: ofDish ? Number(values.dish_id) || null : null,
        portions: ofDish ? Number(values.portions) || null : null,
        in_batch: values.in_batch === "on",
        costs: { labour: money("labour"), energy: money("energy"), packing: money("packing"), recovered: money("recovered") },
        lines: ofDish
          ? []
          : [
              ...used.map((line) => ({ ...sent(line), ...(kind === "move" && { place_id: placeId, to_place_id: toId }), ...(kind === "waste" && { batch_id: line.batch_id ?? null }) })),
              ...made.map((line) => ({
                ...sent(line),
                is_made: true,
                expected: String(line.planned || "") || null,
                rejected: String(line.rejected || "0"),
                share: String(line.share || "") || null,
                batch_number: line.batch_number ?? "",
                use_by: line.use_by || null,
                place_id: placeId,
              })),
            ],
        post: now,
      };
      if (!old) return post<Entry>("stock/entries", body);
      if (old.status === "draft") return call<Entry>("PUT", `stock/entries/${old.id}`, body);
      return post<Entry>(`stock/entries/${old.id}/undo`, { reason: values.reason, instead: { ...body, post: true } });
    },
    (entry) => go(`/stock-log/${entry.id}`, { replace: true }),
  );
  const items = stock.items;
  const wrong = old?.status === "posted";
  const dishes = recipes.data?.dishes.filter((dish) => dish.way && dish.way !== "none") ?? [];
  const byPlace = kind === "count" && placeId ? items.filter((item) => item.place_id === placeId || item.placed.some((row) => row.place_id === placeId && Number(row.amount))) : [];
  const left = byPlace.filter((item) => !used.some((line) => line.item.id === item.id));
  return (
    <>
      <PageHead title={title} />
      <Form
        className="grid max-w-3xl gap-5"
        onSubmit={(values) => save.mutate({ values, now: canPost })}
      >
        {wrong && <Field label={t("What was wrong with the old entry")} name="reason" maxLength={300} autoComplete="off" error={save.error} />}
        {kind === "waste" && (
          <>
            <Choice label={t("Why")} name="why" defaultValue={old?.why ?? from?.why ?? ""} error={save.error}>
              <option value="">{t("Choose")}</option>
              {WHY.map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </Choice>
            <Segments
              label={t("What was thrown away")}
              value={ofDish ? "dish" : "items"}
              onChange={(value) => setOfDish(value === "dish")}
              options={[
                { value: "items", name: t("Items") },
                { value: "dish", name: t("A cooked dish") },
              ]}
            />
          </>
        )}
        {kind === "waste" && <Check name="in_batch" label={t("Already part of a batch")} hint={t("What a batch used has left the stock with it. Then this only says what was lost, and takes nothing out again.")} defaultChecked={old?.in_batch} />}
        {ofDish && (
          <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
            <Choice label={t("Dish")} name="dish_id" key={dishes.length} defaultValue={old?.dish_id ?? ""} error={save.error} hint={t("Its recipe says what it took. Dishes without a recipe are not in this list.")}>
              <option value="">{t("Choose")}</option>
              {dishes.map((dish) => (
                <option key={dish.id} value={dish.id}>
                  {dish.name}
                </option>
              ))}
            </Choice>
            <Field label={t("Portions")} name="portions" type="number" min={1} max={1000} inputMode="numeric" defaultValue={old?.portions ?? 1} error={save.error} />
          </div>
        )}
        {kind === "count" && (
          <div className="grid gap-2">
            {stock.places.length > 0 && <PlacePick label={t("Which place do you count?")} places={stock.places} value={placeId} onChange={setPlaceId} none={t("Everywhere")} />}
            <Check label={t("Hide what should be there")} hint={t("So that you count without looking at the figure.")} checked={hidden} onChange={(event) => setHidden(event.target.checked)} />
            {left.length > 0 && (
              <Button className="justify-self-start" onClick={() => setUsed([...used, ...left.map((item) => newLine(item))])}>
                {t("Add everything that is kept here")}
              </Button>
            )}
          </div>
        )}
        {kind === "move" && (
          <div className="flex flex-wrap gap-4">
            <PlacePick label={t("From")} places={stock.places} value={placeId} onChange={setPlaceId} none={t("Without a place")} />
            <PlacePick label={t("To")} places={stock.places} value={toId} onChange={setToId} none={t("Without a place")} />
          </div>
        )}
        {kind === "production" && <Made lines={made} items={items} onChange={setMade} onRecipe={(lines) => setUsed([...used.filter((line) => !lines.some((one) => one.item.id === line.item.id)), ...lines])} />}
        {!ofDish && (
          <section aria-label={kind === "production" ? t("What was used") : t("Items")}>
            {kind === "production" && <h2 className="mb-2">{t("What was used")}</h2>}
            <Lines
              lines={used}
              items={items.filter((item) => !used.some((line) => line.item.id === item.id))}
              onChange={setUsed}
              amountName={kind === "count" ? t("Counted") : kind === "correction" ? t("More, or −less") : t("Amount")}
              note={(line) => {
                const there = kind === "count" && placeId ? line.item.placed.find((row) => row.place_id === placeId)?.amount : line.item.on_hand;
                return !(kind === "count" && hidden) && (
                  <p className="mt-1 text-base text-quiet">
                    {t("{there} should be there{kind}", { there: amount(there ?? 0, line.item.unit), kind: kind === "waste" && Boolean(line.batch_id) && t(". From batch {batch_number}", { batch_number: String(line.batch_number) || t("without a number") }) })}
                  </p>
                );
              }}
            />
            {save.error?.fields.lines && (
              <p role="alert" className="mt-2 text-bad">
                {save.error.fields.lines}
              </p>
            )}
          </section>
        )}
        {kind === "production" && "cost" in (items[0] ?? {}) && <Costs old={old} />}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={kind === "correction" ? t("Why") : t("Note (optional)")} name="note" defaultValue={old?.note ?? from?.from} maxLength={500} autoComplete="off" error={save.error} />
          {(kind === "waste" || kind === "production") && <Field label={t("Shift (optional)")} name="shift" defaultValue={old?.shift} maxLength={30} list="shifts" autoComplete="off" error={save.error} />}
          <datalist id="shifts">
            {SHIFTS.map(([value]) => (
              <option key={value} value={value} />
            ))}
          </datalist>
          {["waste", "production", "correction"].includes(kind) && stock.places.length > 0 && <PlacePick label={kind === "production" ? t("Where it is kept now") : t("Place")} places={stock.places} value={placeId} onChange={setPlaceId} none={t("Not said")} />}
        </div>
        <Problem error={save.error} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" kind="main" disabled={save.isPending}>
            {canPost ? (wrong ? t("Replace the old entry") : t("Post it")) : t("Give it to the Manager")}
          </Button>
          {!wrong && canPost && (
            <Button disabled={save.isPending} onClick={(event) => save.mutate({ values: Object.fromEntries(new FormData(event.currentTarget.form!)) as Record<string, string>, now: false })}>
              {t("Keep as a draft")}
            </Button>
          )}
          <Button onClick={() => go(-1)}>{t("Back")}</Button>
        </div>
        {!canPost && <p className="text-quiet">{t("The Manager looks at it and posts it. Until then the stock stays as it is.")}</p>}
      </Form>
    </>
  );
}

type RecipeOf = { makes: string; lines: { item_id: number; amount: string; unit: string }[]; kept: (RecipeOf & { id: number; name: string; version: number; is_used: boolean; is_retired: boolean })[] };

/** One of each name, as it is now. The one in use stands first. */
export const newest = <K extends { name: string; version: number; is_used: boolean; is_retired: boolean }>(kept: K[]) =>
  kept.filter((one) => !one.is_retired && !kept.some((other) => other.name === one.name && other.version > one.version)).toSorted((a, b) => Number(b.is_used) - Number(a.is_used));

function Made({ lines, items, onChange, onRecipe }: { lines: Line[]; items: StockItem[]; onChange: (lines: Line[]) => void; onRecipe: (lines: Line[]) => void }) {
  const [choice, setChoice] = useState<{ line: Line; kept: RecipeOf["kept"] } | null>(null);
  const fill = useAct(async ({ line, by }: { line: Line; by?: RecipeOf }) => {
    const recipe = by ?? (await call<RecipeOf>("GET", `stock/recipes/item/${line.item.id}`));
    const ways = by ? [] : newest(recipe.kept);
    if (ways.length > 1) return setChoice({ line, kept: ways });
    setChoice(null);
    const factor = Number(line.item.units.find((unit) => unit.name === line.unit)!.factor);
    const times = (Number(line.planned) * factor) / Number(recipe.makes);
    onRecipe(
      recipe.lines.flatMap((part) => {
        const item = items.find((one) => one.id === part.item_id);
        return item ? [{ ...newLine(item), amount: String(Number((Number(part.amount) * times).toFixed(3))), unit: part.unit }] : [];
      }),
    );
  });
  const makes = items.filter((item) => item.is_made);
  return (
    <section aria-label={t("What was made")}>
      <h2 className="mb-2">{t("What was made")}</h2>
      {!makes.length && <p className="mb-3 text-quiet">{t("No item is marked as made here yet. The Manager does that on the item.")}</p>}
      <Lines
        lines={lines}
        items={makes.filter((item) => !lines.some((line) => line.item.id === item.id))}
        onChange={onChange}
        label={t("Add a product")}
        amountName={t("Good")}
        more={(line, change) => (
          <Small label={t("Rejected")}>
            <input className="control !w-24" inputMode="decimal" autoComplete="off" value={String(line.rejected ?? "")} onChange={(event) => change({ rejected: event.target.value })} />
          </Small>
        )}
        note={(line) => {
          const change = (part: Record<string, unknown>) => onChange(lines.map((one) => (one.key === line.key ? ({ ...one, ...part } as Line) : one)));
          return (
            <div className="mt-2 flex flex-wrap items-end gap-3">
              <Small label={t("Planned")}>
                <input className="control !w-24" inputMode="decimal" autoComplete="off" value={String(line.planned ?? "")} onChange={(event) => change({ planned: event.target.value })} />
              </Small>
              <Button disabled={!Number(line.planned) || fill.isPending} onClick={() => fill.mutate({ line })}>
                {t("Fill in the recipe")}
              </Button>
              <Small label={t("Batch number")}>
                <input className="control !w-32" autoComplete="off" maxLength={60} value={String(line.batch_number ?? "")} onChange={(event) => change({ batch_number: event.target.value })} />
              </Small>
              <Small label={t("Use by")}>
                <input className="control !w-auto" type="date" value={String(line.use_by ?? "")} onChange={(event) => change({ use_by: event.target.value })} />
              </Small>
              {lines.length > 1 && (
                <Small label={t("Part of the cost, %")}>
                  <input className="control !w-24" inputMode="decimal" autoComplete="off" value={String(line.share ?? "")} onChange={(event) => change({ share: event.target.value })} />
                </Small>
              )}
            </div>
          );
        }}
      />
      <Problem error={fill.error} />
      {choice && (
        <Dialog title={t("Which recipe?")} onClose={() => setChoice(null)}>
          <div className="grid gap-2">
            {choice.kept.map((one) => (
              <Button key={one.id} kind={one.is_used ? "main" : "plain"} onClick={() => fill.mutate({ line: choice.line, by: one })}>
                {t("{name}, makes {makes}", { name: one.name, makes: amount(one.makes, choice.line.item.unit) })}
              </Button>
            ))}
            <Button className="mt-3" onClick={() => setChoice(null)}>
              {t("Close")}
            </Button>
          </div>
        </Dialog>
      )}
    </section>
  );
}

function Costs({ old }: { old?: Entry }) {
  return (
    <details>
      <summary className="min-h-11 py-2 font-medium">{t("Other costs of this batch")}</summary>
      <p className="mb-3 text-quiet">{t("They count only when this is switched on under Stock, Places and rules.")}</p>
      <div className="grid gap-4 sm:grid-cols-4">
        <MoneyField label={t("Labour")} name="labour" defaultValue={inRupees(old?.costs?.labour || null)} />
        <MoneyField label={t("Gas and power")} name="energy" defaultValue={inRupees(old?.costs?.energy || null)} />
        <MoneyField label={t("Packing")} name="packing" defaultValue={inRupees(old?.costs?.packing || null)} />
        <MoneyField label={t("Recovered")} name="recovered" defaultValue={inRupees(old?.costs?.recovered || null)} />
      </div>
    </details>
  );
}



