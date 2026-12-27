import { Mail, Phone } from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";
import { api, call } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import {
  AREAS,
  Asks,
  amount,
  byRank,
  CsvAsk,
  DayAsk,
  dayBefore,
  GROUPS,
  inOwn,
  type Named,
  num,
  PickAsk,
  query,
  SHIFTS,
  Slot,
  type Stock,
  type StockItem,
  StockPage,
  signed,
  UnitPick,
  unitName,
  useStock,
  WASTE_WHYS,
  whyName,
} from "../stock";
import { say, sayWhy } from "../toast";
import { asFile, Button, Card, Dialog, Field, Foot, Form, Loading, Mark, Problem, post, rupees, Skeleton, when } from "../ui";
import { many, t } from "../words";
import type { Entry } from "./Journal";

const Heading = ({ children }: { children: ReactNode }) => <h2 className="text-sm font-semibold">{children}</h2>;
export const Nothing = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="flex flex-col items-center gap-2 px-4 py-16 text-center">
    <p className="text-sm font-medium">{title}</p>
    {children && <p className="text-sm text-muted-foreground">{children}</p>}
  </div>
);
export const Waiting = ({ rows = 4, className = "h-12", error }: { rows?: number; className?: string; error?: Error | null }) =>
  error ? (
    <Loading error={error} />
  ) : (
    <div className="flex flex-col gap-2 p-4">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className={`rounded-lg! ${className}`} />
      ))}
    </div>
  );

// ---------------------------------------------------------------- what to buy

type ToBuy = {
  item_id: number;
  item: string;
  group: string;
  place: string;
  goal: string;
  unit: string;
  on_hand: string;
  lowest: string | null;
  days_left: string | null;
  buy: string;
  supplier: string;
  cost: string | null;
};
type Ageing = { id: number; item: string; unit: string; left: string; place: string; days: number; is_past: boolean };

export function ShoppingListScreen() {
  const { data, error } = useLive<{ rows: ToBuy[] }>("stock/shopping-list");
  const { data: old } = useLive<{ batches: Ageing[]; days: number }>("stock/expiring");
  const groups = Object.entries(Object.groupBy(data?.rows ?? [], (row) => row.group || t("Other")));
  const days = old?.days ?? 7;
  return (
    <StockPage
      side={
        <div className="flex gap-2 print:hidden">
          <a className={asFile} href={`${api}stock/files/shopping.csv`}>
            {t("Download CSV")}
          </a>
          <button type="button" className={asFile} onClick={() => print()}>
            {t("Print")}
          </button>
        </div>
      }
    >
      <section id="expiring" aria-label={t("Expiring soon")} className="flex flex-col gap-2">
        <Heading>{t("Use these first (expiring in {n} days)", { n: days })}</Heading>
        {old?.batches.length ? (
          <Card className="px-0!">
            <ul className="divide-y divide-border">
              {old.batches.map((batch) => (
                <li key={batch.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                  <span className="font-medium">
                    {batch.item}
                    {batch.place && <span className="font-normal text-muted-foreground"> · {batch.place}</span>}
                  </span>
                  <span className="flex items-center gap-2 tabular-nums">
                    {amount(batch.left, batch.unit)}
                    <Mark tone={batch.is_past || batch.days < 2 ? "bad" : "quiet"}>
                      {batch.is_past ? t("Expired") : batch.days < 1 ? t("Today") : many(batch.days, "{n} day", "{n} days")}
                    </Mark>
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t("Nothing expires in the next {n} days. Add an expiry date when receiving stock to see it here.", { n: days })}
          </p>
        )}
      </section>
      <section aria-label={t("To buy")} className="flex flex-col gap-2">
        <Heading>{t("To buy")}</Heading>
        {!data ? (
          <Waiting rows={1} className="h-40" error={error} />
        ) : (
          !groups.length && (
            <Card className="py-12! text-center text-muted-foreground">
              {t("Nothing is at or below its minimum. Set a minimum on each item to get a shopping list.")}
            </Card>
          )
        )}
        {groups.map(([group, rows]) => (
          <Card key={group} className="gap-4! px-0!">
            <h3 className="border-b border-border px-4 py-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{group}</h3>
            <ul className="divide-y divide-border">
              {rows!.map((row) => (
                <li key={row.item_id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                  <div>
                    <b className="font-medium">{row.item}</b>
                    <p className="text-xs text-muted-foreground">
                      {t("{amount} left", { amount: amount(row.on_hand, row.unit) })}
                      {row.days_left != null && ` ${t("(about {n} days at the recent pace)", { n: num(row.days_left) })}`}
                      {`, ${t("minimum {lowest}, order up to {goal}", { lowest: num(row.lowest ?? 0), goal: num(row.goal) })}`}
                      {row.supplier && ` · ${row.supplier}`}
                      {row.place && ` · ${row.place}`}
                    </p>
                  </div>
                  <div className="text-end tabular-nums">
                    <b className="text-base font-semibold">{amount(row.buy, row.unit)}</b>
                    {row.cost && Number(row.buy) > 0 && (
                      <p className="text-xs text-muted-foreground">{t("about {amount}", { amount: rupees(Number(row.cost) * Number(row.buy)) })}</p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </section>
    </StockPage>
  );
}

// ---------------------------------------------------------------- suppliers

export type Supplier = {
  id: number;
  name: string;
  contact: string;
  phone: string;
  email: string;
  address: string;
  gstin: string;
  notes: string;
  is_active: boolean;
};

export function SuppliersScreen() {
  const { data, error } = useLive<Supplier[]>("suppliers");
  const [text, setText] = useState("");
  const [open, setOpen] = useState<Supplier | "new" | null>(null);
  const shown = data?.filter((one) => one.is_active && one.name.toLowerCase().includes(text.trim().toLowerCase()));
  return (
    <StockPage
      oneLine
      side={
        <Button kind="main" size="small" onClick={() => setOpen("new")}>
          {t("New supplier")}
        </Button>
      }
    >
      <input
        type="search"
        aria-label={t("Search suppliers…")}
        placeholder={t("Search suppliers…")}
        className="control max-w-sm"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <Card className="gap-4! divide-y divide-border px-2!">
        {!shown ? (
          <Waiting className="h-14" error={error} />
        ) : (
          !shown.length && <Nothing title={t("No suppliers yet")}>{t("Add a supplier before creating your first purchase order.")}</Nothing>
        )}
        {shown?.map((one) => (
          <div key={one.id} className="flex items-center justify-between gap-4 px-4 py-3">
            <button type="button" className="text-left" title={t("Change supplier")} onClick={() => setOpen(one)}>
              <span className="block font-medium">{one.name}</span>
              <span className="text-xs text-muted-foreground">{one.contact || t("No contact person on file")}</span>
            </button>
            <div className="flex items-center gap-4 text-xs text-muted-foreground">
              {(
                [
                  [Phone, one.phone, "tel"],
                  [Mail, one.email, "mailto"],
                ] as const
              ).map(
                ([Icon, value, how]) =>
                  value && (
                    <a key={how} href={`${how}:${value}`} className="flex items-center gap-1">
                      <Icon aria-hidden className="size-3.5" /> {value}
                    </a>
                  ),
              )}
            </div>
          </div>
        ))}
      </Card>
      {open && <SupplierDialog supplier={open === "new" ? undefined : open} onClose={() => setOpen(null)} />}
    </StockPage>
  );
}

function SupplierDialog({ supplier, onClose }: { supplier?: Supplier; onClose: () => void }) {
  const save = useAct(
    (data: Record<string, string>) =>
      call<Supplier>(supplier ? "PUT" : "POST", supplier ? `suppliers/${supplier.id}` : "suppliers", { ...data, is_active: !data.off }),
    (kept) => (say(supplier ? t("Saved") : t("{name} added", { name: kept.name })), onClose()),
  );
  const field = (name: "name" | "contact" | "phone" | "email" | "address" | "gstin" | "notes", label: string, more = {}) => (
    <Field label={label} name={name} defaultValue={supplier?.[name]} error={save.error} {...more} />
  );
  return (
    <Dialog size="small" title={supplier?.name ?? t("New supplier")} onClose={onClose}>
      <Form onSubmit={(data) => save.mutate(data)}>
        <div className="mb-4 flex flex-col gap-4">
          {field("name", t("Business name"), { required: true, autoFocus: true })}
          {field("contact", t("Contact person"))}
          {field("phone", t("Phone"), { type: "tel" })}
          {field("email", t("Email"), { type: "email" })}
          <details>
            <summary className="cursor-pointer text-xs text-muted-foreground">{t("More details")}</summary>
            <div className="mt-3 flex flex-col gap-4">
              {field("address", t("Address"))}
              {field("gstin", "GSTIN")}
              {field("notes", t("Notes"))}
              {supplier && (
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="off" className="accent-primary" /> {t("Not used any more")}
                </label>
              )}
            </div>
          </details>
          <Problem error={save.error} />
        </div>
        <Foot>
          <Button type="submit" kind="main" disabled={save.isPending}>
            {supplier ? t("Save") : save.isPending ? t("Adding…") : t("Add supplier")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- places

export function AreasScreen() {
  const { data, error } = useStock();
  const { data: moves } = useLive<{ rows: Entry[] }>("stock/entries?kind=move&status=posted");
  const [name, setName] = useState("");
  const [moving, setMoving] = useState(false);
  const places = data?.places ?? [];
  const add = useAct(
    (rows: Partial<Named>[]) => call("PUT", "stock/places", { rows }),
    () => setName(""),
  );
  const heads = [t("Total"), ...places.map((one) => one.name), t("Unassigned")];
  const lines = moves?.rows.flatMap((entry) => entry.lines.map((line) => ({ entry, line }))).slice(0, 20) ?? [];
  return (
    <StockPage
      side={
        <Button kind="main" disabled={places.length < 2} onClick={() => setMoving(true)}>
          {t("Move stock")}
        </Button>
      }
    >
      <Card>
        <p className="font-medium">{t("Places you keep stock")}</p>
        <div className="flex flex-wrap gap-2">
          {places.map((one) => (
            <span key={one.id} className="[&>span]:text-sm">
              <Mark tone="quiet">{one.name}</Mark>
            </span>
          ))}
          {data && !places.length && (
            <span className="text-muted-foreground">{t("No places yet. Add the dry store, fridge, freezer and so on to track what is where.")}</span>
          )}
        </div>
        <Form className="flex flex-wrap gap-2" onSubmit={() => name.trim() && add.mutate([...places, { name: name.trim() }], { onError: sayWhy })}>
          <input
            list="area-names"
            className="control max-w-56"
            aria-label={t("New place")}
            placeholder={t("Add a place…")}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <datalist id="area-names">
            {AREAS.filter((area) => !places.some((one) => one.name === area)).map((area) => (
              <option key={area} value={area} />
            ))}
          </datalist>
          <Button type="submit" size="small" className="self-center" disabled={!name.trim() || add.isPending}>
            {t("Add place")}
          </Button>
        </Form>
        <p className="text-xs text-muted-foreground">
          {t(
            "An item’s total is still the one number sales, production and waste move. Each place says how much of it is there; what is not placed yet shows as Unassigned. Count a place under Stock take to fill it in.",
          )}
        </p>
      </Card>
      {!data ? (
        <Waiting rows={1} className="h-48" error={error} />
      ) : (
        places.length > 0 && (
          <Card className="gap-4! overflow-x-auto px-0!">
            <table className="w-full">
              <thead>
                <tr className="border-b border-border text-xs text-muted-foreground [&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
                  <th className="text-start">{t("Item")}</th>
                  {heads.map((head, i) => (
                    <th key={i} className="text-end">
                      {head}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => {
                  const there = places.map((one) => Number(item.placed.find((row) => row.place_id === one.id)?.amount ?? 0));
                  const rest = Math.round((Number(item.on_hand) - there.reduce((a, b) => a + b, 0)) * 1000) / 1000;
                  return (
                    <tr key={item.id} className="border-b border-border last:border-0 [&>td]:px-3 [&>td]:py-2">
                      <td className="font-medium">{item.name}</td>
                      <td className="text-end tabular-nums">
                        {num(item.on_hand)} <span className="text-muted-foreground">{unitName(item.unit)}</span>
                      </td>
                      {[...there, rest].map((value, i) => (
                        <td key={i} className="text-end tabular-nums">
                          {value < 0 ? (
                            <b className="font-semibold text-destructive">{t("Recount")}</b>
                          ) : value ? (
                            num(value)
                          ) : (
                            <span className="text-muted-foreground">–</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        )
      )}
      {lines.length > 0 && (
        <section aria-label={t("Recent moves")} className="flex flex-col gap-2">
          <Heading>{t("Recent moves")}</Heading>
          <Card className="px-0!">
            <ul className="divide-y divide-border">
              {lines.map(({ entry, line }) => (
                <li key={line.id} className="flex flex-wrap justify-between gap-2 px-4 py-2.5">
                  <span>
                    <b className="font-medium">{line.item}</b> {line.place || t("Unassigned")} → {line.to_place}
                  </span>
                  <span className="text-muted-foreground tabular-nums">
                    {amount(line.amount, line.unit)} · {entry.made_by?.name} · {when(entry.happened_at)}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}
      {moving && data && <MoveDialog stock={data} onClose={() => setMoving(false)} />}
    </StockPage>
  );
}

function MoveDialog({ stock, onClose }: { stock: Stock; onClose: () => void }) {
  const [key] = useState(() => crypto.randomUUID());
  const [line, setLine] = useState({ item: "", from: "", to: "", amount: "", unit: "" });
  const set = (more: Partial<typeof line>) => setLine({ ...line, ...more });
  const item = stock.items.find((one) => String(one.id) === line.item);
  const move = useAct(
    () =>
      post("stock/entries", {
        key,
        kind: "move",
        post: true,
        lines: [{ item_id: item!.id, amount: line.amount, unit: line.unit, place_id: Number(line.from) || null, to_place_id: Number(line.to) }],
      }),
    () => (say(t("Stock moved")), onClose()),
  );
  const pick = (name: "from" | "to", label: string, empty: string, other = "") => (
    <select aria-label={label} className="control" value={line[name]} onChange={(event) => set({ [name]: event.target.value })}>
      <option value="">{empty}</option>
      {stock.places
        .filter((one) => String(one.id) !== other)
        .map((one) => (
          <option key={one.id} value={one.id}>
            {one.name}
          </option>
        ))}
    </select>
  );
  return (
    <Dialog title={t("Move stock")} about={t("From one place to another. The item’s total does not change.")} onClose={onClose}>
      <Form onSubmit={() => move.mutate()}>
        <div className="mb-4 flex flex-col gap-3">
          <select aria-label={t("Item")} className="control" value={line.item} onChange={(event) => set({ item: event.target.value, unit: "" })}>
            <option value="">{t("Choose item…")}</option>
            {stock.items.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-2">
            {pick("from", t("From"), t("Unassigned"))}
            {pick("to", t("To"), t("To…"), line.from)}
          </div>
          <div className="grid grid-cols-[1fr_6rem] gap-2">
            <input
              aria-label={t("Quantity")}
              placeholder={t("Quantity")}
              inputMode="decimal"
              className="control"
              value={line.amount}
              onChange={(event) => set({ amount: event.target.value })}
            />
            <UnitPick item={item} value={line.unit} onChange={(unit) => set({ unit })} />
          </div>
          <Problem error={move.error} />
        </div>
        <Foot>
          <Button onClick={onClose}>{t("Cancel")}</Button>
          <Button type="submit" kind="main" disabled={!item || !line.to || !line.amount.trim() || move.isPending}>
            {t("Move")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

/** Between branches, and this restaurant has one. */
export const TransfersScreen = () => (
  <StockPage about={t("Move stock between your branches")}>
    <Card>
      <p className="text-muted-foreground">{t("Add a second branch to transfer stock between locations.")}</p>
    </Card>
    <Card>
      <p className="py-8 text-center text-muted-foreground">{t("No transfers yet.")}</p>
    </Card>
  </StockPage>
);

// ---------------------------------------------------------------- counting

type Counted = { name: string; unit: string; before: number; after: number };

export function StockTakeScreen() {
  const { data, error } = useStock();
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [area, setArea] = useState<number | null>(null);
  const [blind, setBlind] = useState(false);
  const [note, setNote] = useState("");
  const [counts, setCounts] = useState<Record<number, { typed: string; unit: string }>>({});
  const [done, setDone] = useState<Counted[] | null>(null);
  const rank = byRank(GROUPS);
  const inArea = (item: StockItem) => (area ? Number(item.placed.find((row) => row.place_id === area)?.amount ?? 0) : Number(item.on_hand));
  const items = (data?.items ?? [])
    .filter((item) => !area || item.place_id === area || item.placed.some((row) => row.place_id === area))
    .sort((a, b) => rank(a.group, b.group) || a.name.localeCompare(b.name));
  const filled = (data?.items ?? []).filter((item) => counts[item.id]?.typed.trim());
  const save = useAct(
    () =>
      post("stock/entries", {
        key,
        kind: "count",
        note,
        place_id: area,
        post: true,
        lines: filled.map((item) => ({ item_id: item.id, amount: counts[item.id]!.typed, unit: counts[item.id]!.unit, place_id: area })),
      }),
    () => {
      setDone(
        filled.map((item) => ({ name: item.name, unit: item.unit, before: inArea(item), after: inOwn(item, counts[item.id]!.typed, counts[item.id]!.unit) })),
      );
      setCounts({});
      setNote("");
      setKey(crypto.randomUUID());
      say(t("Stock take saved"));
    },
  );
  if (done) {
    const changed = done.filter((row) => row.before !== row.after);
    return (
      <StockPage>
        <Card className="px-5!">
          <h2 className="text-lg font-semibold">{t("Count saved")}</h2>
          <p className="text-muted-foreground">
            {t("{n} item(s) counted, {m} different from the system. Each difference is in the Stock journal as an adjustment.", {
              n: done.length,
              m: changed.length,
            })}
          </p>
          <ul className="flex flex-col gap-1">
            {changed.map((row) => (
              <li key={row.name} className="flex justify-between">
                {row.name}
                <span className={`tabular-nums ${row.after < row.before ? "text-destructive" : ""}`}>
                  {num(row.before)} → {amount(row.after, row.unit)} ({signed(row.after - row.before)})
                </span>
              </li>
            ))}
          </ul>
          <Button kind="main" className="self-start" onClick={() => setDone(null)}>
            {t("Start another count")}
          </Button>
        </Card>
      </StockPage>
    );
  }
  return (
    <StockPage>
      <Card>
        <div className="flex flex-wrap items-center gap-2">
          {[{ id: 0, name: t("All areas") }, ...(data?.places ?? [])].map((place) => (
            <button
              key={place.id}
              type="button"
              aria-pressed={(area ?? 0) === place.id}
              onClick={() => setArea(place.id || null)}
              className="rounded-full border border-border px-3 py-1 text-muted-foreground aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
            >
              {place.name}
            </button>
          ))}
          <label className="ml-auto flex items-center gap-2 text-muted-foreground">
            <input type="checkbox" className="accent-primary" checked={blind} onChange={(event) => setBlind(event.target.checked)} />{" "}
            {t("Blind count (hide system quantity)")}
          </label>
        </div>
        <p className="text-muted-foreground">
          {t("Type what is really on the shelf. Leave an item empty to skip it. Nothing changes until you press Save count.")}
        </p>
      </Card>
      {!data ? (
        <Waiting rows={1} className="h-64" error={error} />
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {items.map((item, i) => {
            const row = counts[item.id] ?? { typed: "", unit: item.unit };
            const set = (more: Partial<typeof row>) => setCounts({ ...counts, [item.id]: { ...row, ...more } });
            const apart = row.typed.trim() && !blind ? Math.round((inOwn(item, row.typed, row.unit) - inArea(item)) * 1000) / 1000 : 0;
            const home = data.places.find((one) => one.id === item.place_id)?.name ?? t("No storage area");
            return (
              <Fragment key={item.id}>
                {item.group !== items[i - 1]?.group && (
                  <li>
                    <h2 className="mt-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{item.group || t("Other")}</h2>
                  </li>
                )}
                <li className="grid grid-cols-[1fr_6rem_5rem] items-center gap-2 rounded-lg border border-border p-2 sm:grid-cols-[1fr_8rem_6rem_7rem]">
                  <div className="max-sm:col-span-3">
                    <p className="text-base font-medium">{item.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {home}
                      {!blind &&
                        ` · ${area ? t("recorded here: {amount}", { amount: amount(inArea(item), item.unit) }) : t("system: {amount}", { amount: amount(item.on_hand, item.unit) })}`}
                    </p>
                  </div>
                  <input
                    inputMode="decimal"
                    className="control"
                    aria-label={t("Counted {name}", { name: item.name })}
                    placeholder={t("Counted")}
                    value={row.typed}
                    onChange={(event) => set({ typed: event.target.value })}
                  />
                  <UnitPick item={item} value={row.unit} onChange={(unit) => set({ unit })} />
                  <span className={`text-end tabular-nums max-sm:hidden ${apart < 0 ? "text-destructive" : ""}`}>{apart ? signed(apart) : ""}</span>
                </li>
              </Fragment>
            );
          })}
        </ul>
      )}
      <div className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t border-border bg-background py-3 text-sm">
        <input
          className="control max-w-xs"
          aria-label={t("Note")}
          placeholder={t("Note (optional)")}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <span className="text-muted-foreground">{t("{n} counted", { n: filled.length })}</span>
        {save.error && (
          <span role="alert" className="text-destructive">
            {save.error.message}
          </span>
        )}
        <Button kind="main" className="ml-auto" disabled={!filled.length || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? t("Saving…") : t("Save count")}
        </Button>
      </div>
    </StockPage>
  );
}

// ---------------------------------------------------------------- from opening to closing

type ReportRow = { item_id: number; item: string; unit: string; is_made: boolean; place: string } & Record<
  "opening" | "received" | "used" | "made" | "sold" | "wasted" | "corrected" | "closing",
  string
>;
const FLOWS = [
  ["received", t("Purchases / receipts")],
  ["used", t("Manufacturing used")],
  ["made", t("Manufacturing produced")],
  ["sold", t("Sales")],
  ["wasted", t("Waste")],
  ["corrected", t("Adjustments")],
] as const;

export function StockReportScreen() {
  const [ask, setAsk] = useState({ since: `${dayBefore(0).slice(0, 8)}01`, until: dayBefore(0) });
  const [only, setOnly] = useState({ item: "", type: "", place: "" });
  const { data, error } = useLive<{ rows: ReportRow[] }>(`stock/report?${query(ask)}`, { keep: true });
  const all = data?.rows ?? [];
  const rows = all.filter(
    (row) =>
      (!only.item || only.item === String(row.item_id)) && (!only.type || row.is_made === (only.type === "made")) && (!only.place || row.place === only.place),
  );
  return (
    <StockPage>
      <Asks>
        <DayAsk label={t("From")} value={ask.since} onChange={(since) => setAsk({ ...ask, since })} />
        <DayAsk label={t("To")} value={ask.until} onChange={(until) => setAsk({ ...ask, until })} />
        <PickAsk
          label={t("Item")}
          all={t("All items")}
          value={only.item}
          options={all.map((row) => [row.item_id, row.item])}
          onChange={(item) => setOnly({ ...only, item })}
        />
        <PickAsk
          label={t("Type")}
          all={t("Raw and finished")}
          value={only.type}
          options={[
            ["raw", t("Raw materials")],
            ["made", t("Finished products")],
          ]}
          onChange={(type) => setOnly({ ...only, type })}
        />
        <PickAsk
          label={t("Location")}
          all={t("All locations")}
          value={only.place}
          options={[...new Set(all.map((row) => row.place).filter(Boolean))].map((name) => [name, name])}
          onChange={(place) => setOnly({ ...only, place })}
        />
        <CsvAsk path={`stock/files/report.csv?${query(ask)}`} />
      </Asks>
      <Card className="gap-4! overflow-x-auto px-0!">
        {!data ? (
          <Waiting rows={5} className="h-10" error={error} />
        ) : !rows.length ? (
          <p className="py-14 text-center text-muted-foreground">{t("No stock items or movements match these filters.")}</p>
        ) : (
          <table className="w-full whitespace-nowrap">
            <thead>
              <tr className="border-b border-border [&>th]:h-10 [&>th]:px-2 [&>th]:text-end [&>th]:font-medium">
                <th className="text-start!">{t("Item")}</th>
                <th className="text-start!">{t("Location")}</th>
                <th>{t("Opening")}</th>
                {FLOWS.map(([key, name]) => (
                  <th key={key}>{name}</th>
                ))}
                <th>{t("Closing")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.item_id} className="border-b border-border last:border-0 hover:bg-muted/50 [&>td]:p-2 [&>td]:text-end [&>td]:tabular-nums">
                  <td className="text-start! font-medium">
                    {row.item} <small className="text-xs text-muted-foreground">{unitName(row.unit)}</small>
                  </td>
                  <td className="text-start! text-muted-foreground">{row.place || "–"}</td>
                  <td>{num(row.opening)}</td>
                  {FLOWS.map(([key]) => (
                    <td key={key}>{signed(row[key])}</td>
                  ))}
                  <td className="font-semibold">{num(row.closing)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </StockPage>
  );
}

// ---------------------------------------------------------------- food thrown away

type Summary = {
  entries: number;
  in_batch: number;
  waiting: number;
  items: { name: string; unit: string; amount: string }[];
  reasons: { why: string; unit: string; amount: string }[];
  days: { day: string; entries: number }[];
};
const stateOf = (entry: Entry) =>
  entry.status === "undone"
    ? entry.look === "refused"
      ? t("Rejected")
      : t("Reversed")
    : entry.status === "draft"
      ? t("Draft")
      : entry.look === "waiting"
        ? t("Needs review")
        : t("Recorded");

export function WasteScreen() {
  const { data: stock } = useStock();
  const { permissions } = useMe();
  const [ask, setAsk] = useState({ since: dayBefore(7), until: dayBefore(0), item_id: "", why: "", shift: "", is_made: "" });
  const set = (name: keyof typeof ask) => (value: string) => setAsk({ ...ask, [name]: value });
  const { data, error } = useLive<{ rows: Entry[] }>(`stock/entries?${query({ kind: "waste", ...ask })}`, { keep: true });
  const { data: sum } = useLive<Summary>(`stock/waste?${query(ask)}`, { keep: true });
  const [adding, setAdding] = useState(false);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const reviews = permissions.includes("manage_stock");
  const act = useAct(({ entry, what }: { entry: Entry; what: "yes" | "no" | "undo" }) => {
    const note = notes[entry.id]?.trim() ?? "";
    return what === "undo"
      ? post(`stock/entries/${entry.id}/undo`, { reason: note })
      : post(`stock/entries/${entry.id}/look`, { is_fine: what === "yes", note });
  });
  const most = Math.max(1, ...(sum?.days ?? []).map((day) => day.entries));
  const rows = (data?.rows ?? [])
    .filter((entry) => entry.status !== "draft")
    .flatMap((entry) => entry.lines.map((line, i) => ({ entry, line, first: i === 0 })));
  const box = (title: string, list: ReactNode) => (
    <Card className="gap-2!">
      <Heading>{title}</Heading>
      <ul className="flex flex-col gap-1">{list}</ul>
    </Card>
  );
  return (
    <StockPage
      side={
        <Button kind="main" onClick={() => setAdding(true)}>
          {t("Record waste")}
        </Button>
      }
    >
      <Asks className="grid-cols-2 sm:grid-cols-3 lg:grid-cols-7">
        <DayAsk label={t("From")} value={ask.since} onChange={set("since")} />
        <DayAsk label={t("To")} value={ask.until} onChange={set("until")} />
        <PickAsk label={t("Item")} value={ask.item_id} options={(stock?.items ?? []).map((item) => [item.id, item.name])} onChange={set("item_id")} />
        <PickAsk label={t("Reason")} value={ask.why} options={WASTE_WHYS} onChange={set("why")} />
        <PickAsk label={t("Shift")} value={ask.shift} options={SHIFTS} onChange={set("shift")} />
        <PickAsk
          label={t("Type")}
          value={ask.is_made}
          options={[
            ["false", t("Ingredients")],
            ["true", t("Finished food")],
          ]}
          onChange={set("is_made")}
        />
        {reviews && <CsvAsk path={`stock/entries/file.csv?${query({ kind: "waste", ...ask })}`} />}
      </Asks>
      {sum && sum.entries > 0 && (
        <section aria-label={t("Waste summary")} className="grid gap-4 md:grid-cols-3">
          {box(
            t("By item"),
            sum.items.map((row) => (
              <li key={row.name + row.unit} className="flex justify-between">
                {row.name}
                <span className="tabular-nums">{amount(row.amount, row.unit)}</span>
              </li>
            )),
          )}
          {box(
            t("By reason"),
            sum.reasons.map((row) => (
              <li key={row.why + row.unit} className="flex justify-between">
                {whyName(row.why)}
                <span className="tabular-nums">{amount(row.amount, row.unit)}</span>
              </li>
            )),
          )}
          {box(
            t("Entries per day"),
            sum.days.map((row) => (
              <li key={row.day} className="flex items-center gap-2">
                <span className="w-20 text-muted-foreground">{row.day.slice(5)}</span>
                <span className="h-2 rounded bg-primary" style={{ width: `${(100 * row.entries) / most}%` }} />
                <span className="tabular-nums">{row.entries}</span>
              </li>
            )),
          )}
          <p className="text-xs text-muted-foreground md:col-span-3">
            {t("Quantities only; no cost is shown.")}
            {sum.in_batch > 0 && ` ${t("{n} loss(es) already inside production entries are not counted again.", { n: sum.in_batch })}`}
            {sum.waiting > 0 && ` ${t("{n} waiting for a manager.", { n: sum.waiting })}`}
          </p>
        </section>
      )}
      <Card className="gap-4! overflow-x-auto px-0!">
        {!data ? (
          <Waiting error={error} />
        ) : !rows.length ? (
          <Nothing title={t("No waste recorded for these filters")}>{t("Use Record waste when food is thrown away.")}</Nothing>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="border-b border-border [&>th]:h-10 [&>th]:px-2 [&>th]:text-start [&>th]:font-medium">
                <th>{t("When")}</th>
                <th>{t("Item")}</th>
                <th className="text-end!">{t("Quantity")}</th>
                <th>{t("Reason")}</th>
                <th>{t("Status")}</th>
                <th>{t("By")}</th>
                {reviews && <th>{t("Review")}</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ entry, line, first }) => (
                <tr key={line.id} className="border-b border-border last:border-0 hover:bg-muted/50 [&>td]:p-2">
                  <td className="whitespace-nowrap text-muted-foreground">
                    {when(entry.happened_at)}
                    {entry.shift && ` · ${SHIFTS.find(([shift]) => shift === entry.shift)?.[1] ?? entry.shift}`}
                  </td>
                  <td className="font-medium">
                    {line.item}
                    <Small>{line.is_product ? t("Finished food") : t("Ingredient")}</Small>
                  </td>
                  <td className="text-end whitespace-nowrap tabular-nums">{amount(line.amount, line.unit)}</td>
                  <td>
                    {whyName(line.why || entry.why)}
                    {entry.in_batch && (
                      <Small>
                        {t("Already in production")}
                        {entry.of_entry && ` (${entry.of_entry.code})`}
                      </Small>
                    )}
                    {(line.note || entry.note) && <Small>{line.note || entry.note}</Small>}
                    {entry.photo && first && (
                      <a href={entry.photo} target="_blank" rel="noreferrer" className="block text-xs text-primary underline">
                        {t("Photo")}
                      </a>
                    )}
                  </td>
                  <td>
                    <Mark tone={entry.look === "waiting" && entry.status === "posted" ? "accent" : "quiet"}>{stateOf(entry)}</Mark>
                    {entry.undone_why && <Small>{entry.undone_why}</Small>}
                  </td>
                  <td className="text-muted-foreground">{entry.made_by?.name}</td>
                  {reviews && (
                    <td>
                      {entry.status === "posted" && first && (
                        <div className="flex min-w-56 flex-col gap-1">
                          <input
                            className="control"
                            aria-label={t("Reason or note")}
                            placeholder={t("Reason / note")}
                            value={notes[entry.id] ?? ""}
                            onChange={(event) => setNotes({ ...notes, [entry.id]: event.target.value })}
                          />
                          <div className="flex gap-1 [&>button]:h-6 [&>button]:px-2 [&>button]:text-xs">
                            {(
                              [
                                ["yes", t("Approve"), "main"],
                                ["no", t("Reject"), "plain"],
                                ["undo", t("Reverse"), "danger"],
                              ] as const
                            )
                              .filter(([what]) => what === "undo" || entry.look === "waiting")
                              .map(([what, name, kind]) => (
                                <Button
                                  key={what}
                                  kind={kind}
                                  disabled={act.isPending}
                                  onClick={() => act.mutate({ entry, what }, { onError: sayWhy, onSuccess: () => say(t("Saved")) })}
                                >
                                  {name}
                                </Button>
                              ))}
                          </div>
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {adding && stock && <WasteDialog stock={stock} onClose={() => setAdding(false)} />}
    </StockPage>
  );
}
export const Small = ({ children }: { children: ReactNode }) => <span className="block text-xs font-normal text-muted-foreground">{children}</span>;

function WasteDialog({ stock, onClose }: { stock: Stock; onClose: () => void }) {
  const [key] = useState(() => crypto.randomUUID());
  const [itemId, setItemId] = useState("");
  const [unit, setUnit] = useState("");
  const [why, setWhy] = useState("spoiled");
  const [inBatch, setInBatch] = useState(false);
  const item = stock.items.find((one) => String(one.id) === itemId);
  const { data: batches } = useLive<{ rows: Entry[] }>(`stock/entries?${query({ kind: "production", status: "posted", item_id: itemId })}`, {
    on: inBatch && Boolean(itemId),
  });
  const save = useAct(
    async (data: Record<string, string>) => {
      const entry = await post<Entry>("stock/entries", {
        key,
        kind: "waste",
        why,
        note: data.note,
        shift: data.shift,
        in_batch: inBatch,
        of_entry_id: inBatch ? Number(data.batch) || null : null,
        post: true,
        lines: [{ item_id: Number(itemId), amount: data.amount, unit: unit || item?.unit }],
      });
      const photo = data.photo as unknown as File;
      // The waste is written down already, so a photo that fails must not make a person write it again.
      if (photo.size)
        await call("PUT", `stock/entries/${entry.id}/photo`, photo).catch(() =>
          say(t("The photo could not be uploaded. The waste is recorded without it."), true),
        );
      return entry;
    },
    (entry) => (say(entry.look === "waiting" ? t("Recorded. A manager will review it.") : t("Waste recorded")), onClose()),
  );
  const of = (is_made: boolean) =>
    stock.items
      .filter((one) => one.is_made === is_made)
      .map((one) => (
        <option key={one.id} value={one.id}>
          {one.name}
        </option>
      ));
  return (
    <Dialog title={t("Record food waste")} onClose={onClose}>
      <Form onSubmit={(data) => save.mutate(data)}>
        <div className="mb-4 flex flex-col gap-3">
          <Slot label={t("Item")}>
            <select className="control" value={itemId} onChange={(event) => (setItemId(event.target.value), setUnit(""))}>
              <option value="">{t("Choose…")}</option>
              <optgroup label={t("Finished food")}>{of(true)}</optgroup>
              <optgroup label={t("Ingredients")}>{of(false)}</optgroup>
            </select>
          </Slot>
          <div className="grid grid-cols-[1fr_6rem] gap-2">
            <Slot label={t("Quantity")}>
              <input name="amount" inputMode="decimal" className="control" />
            </Slot>
            <Slot label={t("Unit")}>
              <UnitPick item={item} value={unit} onChange={setUnit} />
            </Slot>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Slot label={t("Reason")}>
              <select className="control" value={why} onChange={(event) => setWhy(event.target.value)}>
                {WASTE_WHYS.map(([value, name]) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </select>
            </Slot>
            <Slot label={t("Shift")}>
              <select name="shift" className="control">
                <option value="">{t("None")}</option>
                {SHIFTS.map(([value, name]) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </select>
            </Slot>
          </div>
          <input name="note" className="control" aria-label={t("Note")} placeholder={why === "other" ? t("What happened? (required)") : t("Note (optional)")} />
          <label className="flex flex-col gap-1.5">
            {t("Photo (optional)")}
            <input type="file" name="photo" accept="image/*" capture="environment" />
          </label>
          <fieldset className="flex flex-col gap-2 rounded-lg border border-border p-3">
            <legend className="px-1 text-xs font-medium text-muted-foreground">{t("Is this already counted in a production entry?")}</legend>
            {[t("No, take it off stock now"), t("Yes, the batch simply made less (stock is not changed again)")].map((text, i) => (
              <label key={i} className="flex items-center gap-2">
                <input type="radio" className="accent-primary" checked={inBatch === Boolean(i)} onChange={() => setInBatch(Boolean(i))} /> {text}
              </label>
            ))}
            {inBatch && (
              <select name="batch" aria-label={t("Production entry")} className="control">
                <option value="">{t("Choose the production entry…")}</option>
                {batches?.rows.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.code} · {when(entry.happened_at)}
                  </option>
                ))}
              </select>
            )}
          </fieldset>
          <Problem error={save.error} />
        </div>
        <Foot>
          <Button type="submit" kind="main" disabled={save.isPending || !itemId}>
            {save.isPending ? t("Saving…") : t("Record waste")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}
