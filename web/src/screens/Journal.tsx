import {
  ArrowDown,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  ChefHat,
  ClipboardCheck,
  type LucideIcon,
  Minus,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api, call } from "../api";
import { Finder } from "../Finder";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import {
  amount,
  bare,
  dayBefore,
  inOwn,
  itemsToFind,
  num,
  PlaceFind,
  query,
  Slot,
  type Stock,
  type StockItem,
  StockPage,
  unitName,
  useStock,
  WASTE_WHYS,
  whyName,
} from "../stock";
import { asButton, Button, Dialog, Foot, Note, Problem, post, Sheet, Skeleton, when } from "../ui";
import { many, t } from "../words";
import { Movements } from "./Movements";
import { ProductionReport } from "./Production";
import { Voucher } from "./Voucher";

type Line = {
  id: number;
  item_id: number;
  item: string;
  stock_unit: string;
  is_product: boolean;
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
  only_for_id: number | null;
  why: string;
  note: string;
};
export type EntryKind = "move" | "production" | "waste" | "correction" | "count";
export type Entry = {
  id: number;
  code: string;
  kind: EntryKind;
  status: "draft" | "posted" | "undone";
  happened_at: string;
  note: string;
  remarks: string;
  shift: string;
  place_id: number | null;
  place: string;
  why: string;
  photo: string | null;
  in_batch: boolean;
  of_entry: { id: number; code: string } | null;
  look: "" | "waiting" | "fine" | "refused";
  made_by: { name: string } | null;
  made_at: string;
  posted_by: { name: string } | null;
  posted_at: string | null;
  undone_by: { name: string } | null;
  undone_at: string | null;
  undone_why: string;
  replaces: number | null;
  replaced_by: number | null;
  batch: string;
  recipe_id: number | null;
  recipe: string;
  made_on: string | null;
  purchase: { id: number; supplier: string } | null;
  quality: string;
  grade: string;
  quality_note: string;
  can_change: boolean;
  lines: Line[];
  value?: string | null;
  cost?: string;
  worth?: Record<number, string>;
  costs?: Record<string, number>;
};

const KINDS: Record<EntryKind, { name: string; tint: string }> = {
  production: { name: t("Production"), tint: "bg-primary/10 text-primary" },
  move: { name: t("Transfer"), tint: "bg-[#0ea5e9]/10 text-[#0369a1] dark:text-[#7dd3fc]" },
  waste: { name: t("Waste"), tint: "bg-[#f59e0b]/15 text-[#b45309] dark:text-[#fcd34d]" },
  correction: { name: t("Correction"), tint: "bg-[#8b5cf6]/10 text-[#6d28d9] dark:text-[#c4b5fd]" },
  count: { name: t("Stock take"), tint: "bg-[#8b5cf6]/10 text-[#6d28d9] dark:text-[#c4b5fd]" },
};
const STATUS = {
  draft: [t("Draft"), t("Saved, stock not changed yet")],
  posted: [t("Posted"), t("Stock updated")],
  undone: [t("Reversed"), t("Stock put back; kept on record")],
} as const;
export const StatusMark = ({ status }: { status: Entry["status"] }) => (
  <span
    title={STATUS[status][1]}
    className={`inline-flex h-5 w-fit shrink-0 items-center rounded-full border px-2 text-xs font-medium ${{ draft: "border-dashed border-border", posted: "border-transparent bg-primary text-primary-foreground", undone: "border-border text-muted-foreground line-through" }[status]}`}
  >
    {STATUS[status][0]}
  </span>
);
const Chip = ({ kind }: { kind: EntryKind }) => (
  <span className={`w-fit rounded px-1.5 py-0.5 text-[11px] font-medium ${KINDS[kind].tint}`}>{KINDS[kind].name}</span>
);

/** The four kinds of entries a person can start, with the words around their forms. */
type Written = "move" | "production" | "waste" | "correction";
const WRITE: Record<Written, { url: string; name: string; short: string; help: string; icon: LucideIcon; manage?: boolean }> = {
  move: {
    url: "TRANSFER",
    name: t("Stock transfer"),
    short: t("transfer"),
    icon: ArrowLeftRight,
    manage: true,
    help: t("Move stock from one place to another, e.g. dry store to kitchen. The total you own does not change."),
  },
  production: {
    url: "PRODUCTION",
    name: t("Production or preparation"),
    short: t("production entry"),
    icon: ChefHat,
    help: t("Ingredients used up and the dish, sauce or batch they made. Stock of each moves together."),
  },
  waste: {
    url: "WASTE",
    name: t("Waste or spoilage"),
    short: t("waste entry"),
    icon: Trash2,
    help: t("Stock that was thrown away: spoiled, expired, dropped. It leaves stock and shows in the Waste reports."),
  },
  correction: {
    url: "CORRECTION",
    name: t("Stock correction"),
    short: t("correction"),
    icon: ClipboardCheck,
    manage: true,
    help: t("The count on the shelf differs from the system. Add or remove the difference and say why."),
  },
};
const VIEWS = [
  ["journal", t("Journal")],
  ["new", t("New entry")],
  ["report", t("Production report")],
  ["movements", t("Stock movements")],
] as const;

/** Everything that moves stock by hand: the list, the forms, what the kitchen made, and each single movement. */
export function JournalScreen() {
  const [params, setParams] = useSearchParams();
  const { permissions } = useMe();
  const manages = permissions.includes("manage_stock");
  const [draft, setDraft] = useState<Entry | null>(null);
  const [told, setTold] = useState("");
  const view = VIEWS.find(([id]) => id === params.get("view"))?.[0] ?? "journal";
  const kinds = (Object.keys(WRITE) as Written[]).filter((kind) => manages || !WRITE[kind].manage);
  const kind = draft ? (draft.kind as Written) : kinds.find((one) => WRITE[one].url === params.get("type")?.toUpperCase());
  const go = (view: string, type = "") => (setDraft(null), setParams({ ...(view !== "journal" && { view }), ...(type && { type }) }));
  const edit = (entry: Entry) => (setParams({ view: "new" }, { replace: true }), setTold(""), setDraft(entry));
  const done = (entry: Entry) => (
    go("journal"),
    setTold(
      entry.status === "posted"
        ? t("{code} posted. Stock is updated.", { code: entry.code })
        : t("{code} saved as a draft. Stock has not changed; post it from the journal when ready.", { code: entry.code }),
    )
  );
  const start = kind && WRITE[kind];
  return (
    <StockPage
      side={
        view !== "new" &&
        permissions.includes("record_stock") && (
          <Button kind="main" className="relative top-4.5" onClick={() => go("new")}>
            {t("New stock journal")}
          </Button>
        )
      }
    >
      <div role="tablist" aria-label={t("Stock journal views")} className="flex gap-1 overflow-x-auto rounded-lg bg-muted p-1 sm:w-fit">
        {VIEWS.filter(([id]) => id !== "new" || permissions.includes("record_stock")).map(([id, name]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={view === id}
            onClick={() => go(id)}
            className="rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground aria-selected:bg-background aria-selected:text-foreground aria-selected:shadow-sm"
          >
            {name}
          </button>
        ))}
      </div>
      {view === "journal" && <EntryList told={told} onHide={() => setTold("")} onNew={() => go("new")} onEdit={edit} manages={manages} />}
      {view === "report" && <ProductionReport />}
      {view === "movements" && <Movements />}
      {view === "new" && !start && (
        <section aria-labelledby="pick-kind" className="flex flex-col gap-3">
          <div>
            <h2 id="pick-kind" className="text-lg font-semibold">
              {t("What do you want to record?")}
            </h2>
            <p className="text-sm text-muted-foreground">
              {t("Each kind moves stock differently, so pick the one that matches what happened. Nothing changes until you post.")}
            </p>
          </div>
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            {kinds.map((one) => {
              const { icon: Icon, name, help, url } = WRITE[one];
              return (
                <button
                  key={one}
                  type="button"
                  onClick={() => go("new", url)}
                  className="flex items-start gap-3 rounded-2xl border border-border/80 bg-card p-4 text-left shadow-2xs transition-colors hover:border-primary/50 hover:bg-muted/40"
                >
                  <span className="rounded-lg bg-muted p-2">
                    <Icon aria-hidden className="size-5" />
                  </span>
                  <span>
                    <b className="block text-base font-medium">{name}</b>
                    <span className="mt-0.5 block text-muted-foreground">{help}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}
      {view === "new" && start && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">
              {draft
                ? t("Edit draft {code}", { code: draft.code })
                : {
                    move: t("New stock transfer"),
                    production: t("New production entry"),
                    waste: t("New waste or spoilage"),
                    correction: t("New stock correction"),
                  }[kind!]}
            </h2>
            {!draft && (
              <Button kind="ghost" size="small" onClick={() => go("new")}>
                {t("Change type")}
              </Button>
            )}
          </div>
          {kind === "production" ? (
            <Voucher key={draft?.id} draft={draft ?? undefined} orderId={Number(params.get("order")) || undefined} onDone={done} />
          ) : (
            <EntryForm key={`${kind}${draft?.id}`} kind={kind!} draft={draft ?? undefined} onDone={done} onCancel={() => go("journal")} />
          )}
        </div>
      )}
    </StockPage>
  );
}

// ---------------------------------------------------------------- the list

/** Two lines of what left or came in, and how many more there are. */
function Few({ lines, sign }: { lines: Line[]; sign: "−" | "+" | "" }) {
  return (
    <div className="min-w-0">
      {lines.slice(0, 2).map((line) => (
        <p key={line.id} className="truncate">
          <span className={`tabular-nums ${{ "−": "text-destructive", "+": "text-success", "": "" }[sign]}`}>
            {sign}
            {num(Math.abs(Number(line.amount)))} {unitName(line.unit)}
          </span>{" "}
          {line.item}
        </p>
      ))}
      {lines.length > 2 && <p className="text-xs text-muted-foreground">{t("+{n} more", { n: lines.length - 2 })}</p>}
    </div>
  );
}
const goesOut = (entry: Entry) =>
  entry.lines.filter((line) => (entry.kind === "production" ? !line.is_made : entry.kind === "correction" ? Number(line.amount) < 0 : entry.kind !== "count"));
const comesIn = (entry: Entry) =>
  entry.lines.filter((line) => (entry.kind === "production" ? line.is_made : entry.kind === "correction" ? Number(line.amount) > 0 : entry.kind !== "waste"));
function Incoming({ entry, short }: { entry: Entry; short?: boolean }) {
  if (entry.kind !== "move") return <Few lines={comesIn(entry)} sign={entry.kind === "count" ? "" : "+"} />;
  if (short)
    return <span className="text-muted-foreground">{t("to {place}", { place: [...new Set(entry.lines.map((line) => line.to_place))].join(", ") })}</span>;
  return (
    <div>
      {entry.lines.slice(0, 2).map((line) => (
        <p key={line.id} className="flex items-center gap-1 truncate">
          <ArrowRight aria-hidden className="size-3.5 shrink-0" />
          {line.to_place}
        </p>
      ))}
    </div>
  );
}

const CLEAR = { text: "", kind: "", status: "", place_id: "", since: dayBefore(30), until: dayBefore(0) };
function EntryList({
  told,
  onHide,
  onNew,
  onEdit,
  manages,
}: {
  told: string;
  onHide: () => void;
  onNew: () => void;
  onEdit: (entry: Entry) => void;
  manages: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const { data: stock } = useStock();
  const [ask, setAsk] = useState(CLEAR);
  const [typed, setTyped] = useState("");
  const [sort, setSort] = useState({ by: "happened_at" as "happened_at" | "code", up: false });
  useEffect(() => {
    const timer = setTimeout(() => setAsk((now) => ({ ...now, text: typed.trim() })), 250);
    return () => clearTimeout(timer);
  }, [typed]);
  const questions = query(ask);
  const { data, error, refetch } = useLive<{ rows: Entry[]; more: boolean }>(`stock/entries?${questions}`, { keep: true });
  const isAsked = questions !== query(CLEAR);
  const rows = [...(data?.rows ?? [])].sort((a, b) => a[sort.by].localeCompare(b[sort.by]) * (sort.up ? 1 : -1));
  const drafts = rows.filter((entry) => entry.status === "draft").length;
  const set = (name: keyof typeof ask) => (value: string) => setAsk({ ...ask, [name]: value });
  const clear = () => (setTyped(""), setAsk(CLEAR));
  const openId = Number(params.get("entry")) || null;
  const open = (id: number | null) => setParams(id ? { entry: String(id) } : {}, { replace: true });
  const pick = (id: string, name: "kind" | "status" | "place_id", label: string, empty: string, options: [string, string][], className = "") => (
    <Slot small label={label} className={className}>
      <Finder
        id={id}
        value={ask[name]}
        empty={empty}
        options={[{ value: "", name: empty }, ...options.map(([value, name]) => ({ value, name }))]}
        onChange={set(name)}
      />
    </Slot>
  );
  const head = (by: typeof sort.by, name: string) => {
    const Icon = sort.by !== by ? ArrowUpDown : sort.up ? ArrowUp : ArrowDown;
    return (
      <button
        type="button"
        className="inline-flex items-center gap-1 font-medium hover:text-foreground"
        onClick={() => setSort({ by, up: sort.by === by && !sort.up })}
      >
        {name}
        <Icon aria-hidden className={`size-3.5 ${sort.by === by ? "" : "opacity-50"}`} />
      </button>
    );
  };
  const order = (by: typeof sort.by) => (sort.by !== by ? "none" : sort.up ? "ascending" : "descending");
  return (
    <div className="flex flex-col gap-4 text-sm">
      {told && (
        <Note kind="success" onHide={onHide}>
          {told}
        </Note>
      )}
      <div className="flex flex-col gap-3 rounded-2xl border border-border/80 bg-card p-3 shadow-2xs sm:p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              aria-label={t("Search by reference or item")}
              placeholder={t("Search reference (SJ-…, PR-…) or item")}
              className="control h-10! pl-9!"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
          </div>
          {isAsked && (
            <Button kind="ghost" size="small" onClick={clear}>
              <X aria-hidden /> {t("Clear filters")}
            </Button>
          )}
          {manages && (
            <a href={`${api}stock/entries/file.csv?${questions}`} download className={asButton()}>
              {t("Export CSV")}
            </a>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
          {(["since", "until"] as const).map((name) => (
            <Slot key={name} small label={name === "since" ? t("From") : t("To")}>
              <input
                type="date"
                className="control h-9!"
                min={name === "until" ? ask.since : undefined}
                max={name === "since" ? ask.until : undefined}
                value={ask[name]}
                onChange={(event) => set(name)(event.target.value)}
              />
            </Slot>
          ))}
          {pick(
            "entry-kind",
            "kind",
            t("Type"),
            t("All types"),
            (manages ? (["production", "move", "waste", "correction", "count"] as const) : (["production", "waste"] as const)).map((kind) => [
              kind,
              KINDS[kind].name,
            ]),
          )}
          {pick(
            "entry-status",
            "status",
            t("Status"),
            t("Any status"),
            (["draft", "posted", "undone"] as const).map((status) => [status, STATUS[status][0]]),
          )}
          {pick(
            "entry-place",
            "place_id",
            t("Place"),
            t("All places"),
            (stock?.places ?? []).map((place) => [String(place.id), place.name]),
            "max-md:col-span-2",
          )}
        </div>
      </div>
      <div aria-live="polite" className="flex items-center justify-between text-muted-foreground">
        <span>
          {data && many(rows.length, "{n} entry", "{n} entries")}
          {drafts > 0 && ` · ${many(drafts, "{n} draft not posted", "{n} drafts not posted")}`}
        </span>
        {data?.more && <span>{t("Showing the first {n}; narrow the dates to see more.", { n: rows.length })}</span>}
      </div>
      {error && !data ? (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-destructive">
          {t("Could not load the journal. Check the connection.")}
          <Button size="small" className="text-foreground" onClick={() => refetch()}>
            {t("Try again")}
          </Button>
        </div>
      ) : !data ? (
        <div className="flex flex-col gap-2">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-16 rounded-xl!" />
          ))}
        </div>
      ) : !rows.length ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border py-14 text-center">
          <p className="text-base font-medium">{isAsked ? t("No entries match these filters") : t("No stock journal entries in these dates")}</p>
          <p className="max-w-sm text-muted-foreground">
            {isAsked ? t("Try another search or clear the filters.") : t("Record a transfer, production batch, waste or correction and it shows here.")}
          </p>
          {isAsked ? (
            <Button size="small" onClick={clear}>
              {t("Clear filters")}
            </Button>
          ) : (
            <Button kind="main" size="small" onClick={onNew}>
              {t("New stock journal")}
            </Button>
          )}
        </div>
      ) : (
        <>
          <div className="overflow-hidden rounded-xl border border-border max-md:hidden">
            <table className="w-full table-fixed">
              <caption className="sr-only">{t("Stock journal entries")}</caption>
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:text-start [&>th]:font-medium">
                  <th scope="col" className="w-40" aria-sort={order("happened_at")}>
                    {head("happened_at", t("Date"))}
                  </th>
                  <th scope="col" className="w-44" aria-sort={order("code")}>
                    {head("code", t("Reference"))}
                  </th>
                  <th scope="col">{t("Out of stock")}</th>
                  <th scope="col">{t("Into stock / destination")}</th>
                  <th scope="col" className="w-28 text-end!">
                    {t("Value")}
                  </th>
                  <th scope="col" className="w-24">
                    {t("Status")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((entry) => (
                  <tr
                    key={entry.id}
                    onClick={() => open(entry.id)}
                    className={`cursor-pointer align-top hover:bg-muted/40 [&>td]:px-3 [&>td]:py-2.5 ${entry.status === "undone" ? "text-muted-foreground" : ""}`}
                  >
                    <td className="tabular-nums">{when(entry.happened_at)}</td>
                    <td className="[&>span]:mt-1 [&>span]:block">
                      <button type="button" className="font-medium text-foreground underline-offset-4 hover:underline">
                        {entry.code}
                      </button>
                      <Chip kind={entry.kind} />
                    </td>
                    <td>
                      <Few lines={goesOut(entry)} sign="−" />
                    </td>
                    <td>
                      <Incoming entry={entry} />
                    </td>
                    <td className="text-end tabular-nums">{entry.value == null ? <span className="text-muted-foreground">–</span> : bare(entry.value)}</td>
                    <td>
                      <StatusMark status={entry.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col gap-2 md:hidden">
            <li className="flex gap-2 text-xs">
              <span className="text-muted-foreground">{t("Sort:")}</span>
              {head("happened_at", t("Date"))}
              {head("code", t("Reference"))}
            </li>
            {rows.map((entry) => {
              const places = [...new Set(entry.lines.flatMap((line) => [line.place, line.to_place]).filter(Boolean))];
              return (
                <li key={entry.id}>
                  <button
                    type="button"
                    onClick={() => open(entry.id)}
                    className={`flex w-full flex-col gap-2 rounded-2xl border border-border/80 bg-card p-3 text-left shadow-2xs active:bg-muted/50 ${entry.status === "undone" ? "opacity-70" : ""}`}
                  >
                    <span className="flex w-full items-center gap-2">
                      <b className="font-semibold">{entry.code}</b>
                      <Chip kind={entry.kind} />
                      <span className="ml-auto">
                        <StatusMark status={entry.status} />
                      </span>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {when(entry.happened_at)}
                      {places.length > 0 && ` · ${places.join(", ")}`}
                    </span>
                    <span className="grid w-full grid-cols-2 gap-2">
                      <Few lines={goesOut(entry)} sign="−" />
                      <Incoming entry={entry} short />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {openId && <EntrySheet key={openId} id={openId} onClose={() => open(null)} onEdit={onEdit} />}
    </div>
  );
}

// ---------------------------------------------------------------- one entry

const Term = ({ name, wide, children }: { name: string; wide?: boolean; children: ReactNode }) => (
  <div className={wide ? "col-span-2" : ""}>
    <dt className="text-xs text-muted-foreground">{name}</dt>
    <dd className="whitespace-pre-wrap">{children}</dd>
  </div>
);
const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section aria-label={title}>
    <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
    {children}
  </section>
);

/** One entry from the side: what it moved, who wrote it, and what can still be done with it. */
export function EntrySheet({ id, onClose, onEdit }: { id: number; onClose: () => void; onEdit?: (entry: Entry) => void }) {
  const { data: entry, error } = useLive<Entry>(`stock/entries/${id}`);
  const { permissions } = useMe();
  const [asked, setAsked] = useState<"post" | "drop" | "undo" | "correct" | null>(null);
  const [told, setTold] = useState("");
  const manages = permissions.includes("manage_stock");
  const act = useAct(
    ({ what, reason }: { what: "post" | "drop" | "undo"; reason?: string }) =>
      post(`stock/entries/${id}/${what}`, reason === undefined ? undefined : { reason }),
    () =>
      asked === "drop"
        ? onClose()
        : (setTold(
            asked === "post" ? t("{code} posted. Stock is updated.", { code: entry!.code }) : t("{code} reversed. Stock was put back.", { code: entry!.code }),
          ),
          setAsked(null)),
  );
  const isMade = entry?.kind === "production";
  const isMove = entry?.kind === "move";
  const ask = (what: typeof asked) => (act.reset(), setAsked(what));
  const row = (line: Line) => {
    const isIn = isMade ? line.is_made : entry!.kind === "correction" ? Number(line.amount) > 0 : false;
    const plain = isMove || entry!.kind === "count";
    const worth = !isMade && entry!.worth?.[line.item_id];
    return (
      <li key={line.id} className="flex flex-col gap-1 px-3 py-2.5">
        <p className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 font-medium">{line.item}</span>
          <span className={`tabular-nums ${plain ? "" : isIn ? "text-success" : "text-destructive"}`}>
            {!plain && (isIn ? "+" : "−")}
            {num(Math.abs(Number(line.amount)))} {unitName(line.unit)}
          </span>
        </p>
        <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground empty:hidden">
          {isMove ? (
            <span className="flex items-center gap-1">
              {line.place || t("Not yet placed")} <ArrowRight aria-label={t("to")} className="size-3" /> {line.to_place}
            </span>
          ) : (
            line.place && <span>{isIn ? t("into {place}", { place: line.place }) : t("from {place}", { place: line.place })}</span>
          )}
          {(line.why || entry!.why) && <span>{whyName(line.why || entry!.why)}</span>}
          {line.unit !== line.stock_unit && <span>= {amount(Math.abs(Number(line.in_stock_unit)), line.stock_unit)}</span>}
          {worth && <span className="tabular-nums">{bare(worth)}</span>}
          {Number(line.rejected) > 0 && <span>{t("{n} rejected (not stocked)", { n: num(line.rejected) })}</span>}
          {entry!.look === "waiting" && <span className="font-medium text-warning">{t("Waste record: needs manager approval")}</span>}
        </p>
        {line.note && <p className="text-xs">{line.note}</p>}
      </li>
    );
  };
  const list = (title: string, lines: Line[]) => (
    <Part title={title}>
      <ul className="divide-y divide-border rounded-xl border border-border">{lines.map(row)}</ul>
    </Part>
  );
  return (
    <Sheet title={t("Journal entry")} onClose={onClose} className="w-full max-w-full overflow-y-auto sm:max-w-xl">
      <header className="border-b border-border p-4">
        <h2 className="flex flex-wrap items-center gap-2 pr-8 text-base font-medium">
          {entry?.code ?? t("Loading…")}
          {entry && <StatusMark status={entry.status} />}
        </h2>
        <p className="mt-1 text-muted-foreground">
          {entry &&
            (isMade
              ? t("Production: ingredients used and products made.")
              : `${entry.kind === "count" ? KINDS.count.name : WRITE[entry.kind].name}. ${STATUS[entry.status][1]}.`)}
        </p>
        <Button kind="ghost" size="small-icon" className="absolute top-3 right-3" aria-label={t("Close")} onClick={onClose}>
          <X />
        </Button>
      </header>
      {!entry ? (
        <div className="flex flex-col gap-3 p-4">
          {error ? (
            <p role="alert" className="text-destructive">
              {t("Could not load this entry.")}
            </p>
          ) : (
            <>
              <Skeleton className="h-16" />
              <Skeleton className="h-32" />
            </>
          )}
        </div>
      ) : (
        <div className="flex flex-1 flex-col gap-5 p-4 pb-0">
          {told && (
            <p role="status" className="rounded-lg bg-success/10 px-3 py-2 text-success">
              {told}
            </p>
          )}
          <dl className="grid grid-cols-2 gap-3">
            <Term name={isMade ? t("Made at") : t("Date and time")}>{when(entry.happened_at)}</Term>
            {isMade ? (
              <Term name={t("Batch cost")}>{entry.cost && entry.status !== "draft" ? bare(entry.cost) : t("Not costed")}</Term>
            ) : (
              <Term name={t("Value at average cost")}>
                {isMove ? t("No change") : entry.status === "draft" ? t("Worked out when posted") : entry.worth ? bare(sum(entry)) : t("Not available")}
              </Term>
            )}
            {isMade && (entry.shift || entry.place) && <Term name={t("Shift / place")}>{[entry.shift, entry.place].filter(Boolean).join(" · ")}</Term>}
            {entry.batch && <Term name={t("Batch ref.")}>{entry.batch}</Term>}
            {entry.note && (
              <Term wide name={isMade ? t("Narration") : entry.kind === "correction" ? t("Reason") : t("Purpose")}>
                {entry.note}
              </Term>
            )}
            {entry.remarks && (
              <Term wide name={t("Notes")}>
                {entry.remarks}
              </Term>
            )}
            {entry.undone_why && (
              <Term wide name={t("Reversed because")}>
                {entry.undone_why}
              </Term>
            )}
            {entry.replaces && (
              <Term wide name={t("Corrects")}>
                <OtherCode id={entry.replaces} />
              </Term>
            )}
            {entry.replaced_by && (
              <Term wide name={t("Replaced by")}>
                <OtherCode id={entry.replaced_by} />
              </Term>
            )}
          </dl>
          {isMade ? (
            <>
              {list(t("Consumed (out of stock)"), goesOut(entry))}
              {list(t("Produced (into stock)"), comesIn(entry))}
            </>
          ) : (
            list(t("Stock movement"), entry.lines)
          )}
          <Part title={t("Audit trail")}>
            <ol className="flex flex-col gap-2 border-l border-border pl-4">
              {(
                [
                  [t("Created"), entry.made_at, entry.made_by],
                  [t("Posted"), entry.posted_at, entry.posted_by],
                  [t("Reversed"), entry.undone_at, entry.undone_by],
                ] as const
              ).map(
                ([what, at, who]) =>
                  at && (
                    <li key={what}>
                      <b className="font-medium">{what}</b>{" "}
                      <span className="text-muted-foreground">
                        {when(at)}
                        {who && ` ${t("by {name}", { name: who.name })}`}
                      </span>
                    </li>
                  ),
              )}
            </ol>
          </Part>
          <footer className="sticky bottom-0 -mx-4 mt-auto flex flex-wrap gap-2 border-t border-border bg-popover px-4 py-3">
            {entry.can_change && (
              <>
                <Button kind="main" onClick={() => ask("post")}>
                  {t("Post journal")}
                </Button>
                {onEdit && entry.kind !== "count" && <Button onClick={() => onEdit(entry)}>{t("Edit draft")}</Button>}
                <Button kind="ghost" className="text-destructive" onClick={() => ask("drop")}>
                  {t("Delete draft")}
                </Button>
              </>
            )}
            {entry.status === "posted" && isMade && (
              <p className="w-full text-xs text-muted-foreground">
                {t("A posted voucher is never edited: its stock movements stay on record.")}{" "}
                {manages
                  ? t("To change it, Correct it (the old entry is reversed and a replacement is posted) or Reverse it.")
                  : t("Ask someone who may reverse production to correct it.")}
              </p>
            )}
            {entry.status === "posted" &&
              (manages ? (
                <>
                  {isMade && <Button onClick={() => ask("correct")}>{t("Correct")}</Button>}
                  <Button className="text-destructive" onClick={() => ask("undo")}>
                    {t("Reverse entry")}
                  </Button>
                </>
              ) : (
                !isMade && <p className="text-xs text-muted-foreground">{t("Posted entries cannot be edited. Ask a manager to reverse it if it is wrong.")}</p>
              ))}
          </footer>
        </div>
      )}
      {entry && (asked === "post" || asked === "drop") && (
        <Dialog
          title={asked === "post" ? t("Post {code}?", { code: entry.code }) : t("Delete draft {code}?", { code: entry.code })}
          about={
            asked === "drop"
              ? t("The draft never changed stock, so nothing else changes. This cannot be undone.")
              : isMade
                ? t("Ingredients leave stock and the products made enter stock now.")
                : t("Stock is updated now. After posting the entry cannot be edited; a manager can reverse it.")
          }
          onClose={() => setAsked(null)}
        >
          <div className="mb-4 empty:hidden">{act.error && <Problem error={act.error} />}</div>
          <Foot>
            <Button onClick={() => setAsked(null)} disabled={act.isPending}>
              {asked === "post" ? t("Not yet") : t("Keep it")}
            </Button>
            <Button kind={asked === "post" ? "main" : "danger"} autoFocus disabled={act.isPending} onClick={() => act.mutate({ what: asked })}>
              {asked === "drop" ? t("Delete draft") : act.isPending ? t("Posting…") : t("Post and update stock")}
            </Button>
          </Foot>
        </Dialog>
      )}
      {entry && asked === "undo" && (
        <ReasonDialog
          title={t("Reverse {code}?", { code: entry.code })}
          about={
            isMade
              ? t("The ingredients go back into stock and the products made come out. The entry stays on record as reversed.")
              : isMove
                ? t("The stock moves back to where it came from. The entry stays on record as reversed.")
                : t("Every stock change in this entry is put back. The entry stays on record as reversed.")
          }
          busy={act.isPending}
          error={act.error}
          onClose={() => setAsked(null)}
          onSay={(reason) => act.mutate({ what: "undo", reason })}
        />
      )}
      {entry && asked === "correct" && (
        <Dialog
          size="full"
          title={t("Correct {code}", { code: entry.code })}
          about={t("The old entry is reversed and this one is posted in its place, in one step.")}
          onClose={() => setAsked(null)}
        >
          <Voucher draft={entry} corrects={entry} onDone={(next) => (setAsked(null), setTold(t("{code} posted. Stock is updated.", { code: next.code })))} />
        </Dialog>
      )}
    </Sheet>
  );
}
const sum = (entry: Entry) =>
  entry.lines.reduce((all, line) => all + Number(entry.worth?.[line.item_id] ?? 0) * (entry.kind === "waste" || Number(line.amount) < 0 ? -1 : 1), 0);
const OtherCode = ({ id }: { id: number }) => <>{useLive<Entry>(`stock/entries/${id}`).data?.code}</>;

function ReasonDialog({
  title,
  about,
  busy,
  error,
  onClose,
  onSay,
}: {
  title: string;
  about: string;
  busy: boolean;
  error: Error | null;
  onClose: () => void;
  onSay: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <Dialog title={title} about={about} onClose={onClose}>
      <div className="mb-4 flex flex-col gap-3">
        <Slot label={t("Reason (required)")}>
          <input
            className="control"
            autoFocus
            maxLength={500}
            placeholder={t("e.g. Entered on the wrong item")}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </Slot>
        <Problem error={error} />
      </div>
      <Foot>
        <Button onClick={onClose} disabled={busy}>
          {t("Keep it")}
        </Button>
        <Button kind="danger" disabled={busy || reason.trim().length < 3} onClick={() => onSay(reason.trim())}>
          {busy ? t("Reversing…") : t("Reverse entry")}
        </Button>
      </Foot>
    </Dialog>
  );
}

// ---------------------------------------------------------------- writing a transfer, waste or a correction

type Row = { key: number; item: string; amount: string; unit: string; adds: boolean; from: number | null; to: number | null; why: string; note: string };
let last = 0;
const newRow = (more: Partial<Row> = {}): Row => ({
  key: ++last,
  item: "",
  amount: "",
  unit: "",
  adds: false,
  from: null,
  to: null,
  why: "",
  note: "",
  ...more,
});
/** A moment as the browser's own field wants it. */
export const localTime = (at = new Date()) => new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

const FORM = {
  move: {
    items: t("For each item: how much, where it is now and where it goes."),
    much: t("Quantity to move"),
    note: t("Purpose (optional)"),
    example: t("e.g. Issue for dinner service"),
  },
  waste: {
    items: t("What was thrown away, how much, and why."),
    much: t("Quantity wasted"),
    note: t("What happened (optional)"),
    example: t("e.g. Fridge 2 failed overnight"),
  },
  correction: {
    items: t("Choose Remove when there is less on the shelf than the system says, Add when there is more."),
    much: t("Difference"),
    note: t("Reason (required)"),
    example: t("e.g. Weekly count, found 2 kg less rice"),
  },
};

function EntryForm({
  kind,
  draft,
  onDone,
  onCancel,
}: {
  kind: Exclude<Written, "production">;
  draft?: Entry;
  onDone: (entry: Entry) => void;
  onCancel: () => void;
}) {
  const { data: stock } = useStock();
  const [key] = useState(() => crypto.randomUUID());
  const [at, setAt] = useState(() => localTime(draft && new Date(draft.happened_at)));
  const [note, setNote] = useState(draft?.note ?? "");
  const [remarks, setRemarks] = useState(draft?.remarks ?? "");
  const [rows, setRows] = useState<Row[]>(
    () =>
      draft?.lines.map((line) =>
        newRow({
          item: String(line.item_id),
          amount: String(Math.abs(Number(line.amount))),
          unit: line.unit,
          adds: Number(line.amount) > 0,
          from: line.place_id,
          to: line.to_place_id,
          why: line.why || draft.why,
          note: line.note,
        }),
      ) ?? [newRow()],
  );
  const [wrong, setWrong] = useState<Record<string, string>>({});
  const [step, setStep] = useState<"write" | "review" | "sure">("write");
  const words = FORM[kind];
  const save = useAct((isPosted: boolean) => {
    const body = {
      key,
      kind,
      happened_at: new Date(at).toISOString(),
      note,
      remarks,
      post: isPosted,
      lines: rows.map((row) => ({
        item_id: Number(row.item),
        amount: kind === "correction" && !row.adds ? `-${row.amount}` : row.amount,
        unit: row.unit,
        place_id: row.from,
        to_place_id: kind === "move" ? row.to : null,
        why: kind === "waste" ? row.why : "",
        note: row.note,
      })),
    };
    return call<Entry>(draft ? "PUT" : "POST", draft ? `stock/entries/${draft.id}` : "stock/entries", body);
  }, onDone);
  const store = (isPosted: boolean) => save.mutate(isPosted, { onError: () => setStep((now) => (now === "sure" ? "review" : now)) });

  const change = (row: Row, more: Partial<Row>) => {
    setRows(rows.map((one) => (one === row ? { ...row, ...more } : one)));
    setWrong(Object.fromEntries(Object.entries(wrong).filter(([name]) => !Object.keys(more).some((field) => name === `${row.key}.${field}`))));
  };
  function look() {
    const found: Record<string, string> = {};
    if (!at) found.at = t("Choose the date and time");
    else if (new Date(at) > new Date()) found.at = t("This is in the future");
    if (kind === "correction" && note.trim().length < 3) found.note = t("Say why the stock was wrong");
    const seen = new Set<string>();
    for (const row of rows) {
      const tell = (field: keyof Row, text: string) => (found[`${row.key}.${field}`] ??= text);
      const same = `${row.item} ${row.from} ${row.to}`;
      if (!row.item) tell("item", t("Choose an item"));
      else if (seen.has(same)) tell("item", t("Listed twice; combine into one row"));
      seen.add(same);
      if (!row.amount.trim()) tell("amount", t("Enter a quantity"));
      else if (!(Number(row.amount) > 0)) tell("amount", t("Must be more than zero"));
      else if (!/^\d*\.?\d{1,3}$/.test(row.amount.trim())) tell("amount", t("Up to 3 decimals"));
      if (kind === "move" && !row.to) tell("to", t("Choose where it goes"));
      else if (kind === "move" && row.to === row.from) tell("to", t("Must differ from From"));
      if (kind === "waste" && !row.why) tell("why", t("Choose a reason"));
      if (kind === "waste" && row.why === "other" && row.note.trim().length < 3) tell("note", t("Say what happened"));
    }
    setWrong(found);
    if (!Object.keys(found).length) return true;
    requestAnimationFrame(() => document.querySelector<HTMLElement>("form [aria-invalid=true]")?.focus());
    return false;
  }

  if (!stock) return <Skeleton className="h-28 rounded-xl!" />;
  if (!stock.items.length)
    return (
      <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
        {t("No stock items yet. Add them under Stock items first.")}{" "}
        <Link to="/inventory" className="font-medium text-foreground underline">
          {t("Stock items")}
        </Link>
      </p>
    );
  if (step !== "write") return <Review {...{ kind, stock, rows, at, note, draft, save, step, setStep, store }} />;
  const Wrong = ({ name }: { name: string }) => wrong[name] && <p className="text-xs text-destructive">{wrong[name]}</p>;
  const more = () => {
    const before = rows.at(-1);
    setRows([...rows, newRow(before && (kind === "move" ? { from: before.from, to: before.to } : { why: before.why }))]);
  };
  return (
    <form
      noValidate
      className="flex flex-col gap-6 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        if (look()) setStep("review");
      }}
    >
      <section aria-labelledby="entry-details" className="flex flex-col gap-3">
        <div>
          <h2 id="entry-details" className="text-base font-semibold">
            {t("1. Journal details")}
          </h2>
          <p className="text-muted-foreground">{WRITE[kind].help}</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Slot label={t("Date and time")}>
            <input
              type="datetime-local"
              className="control h-10!"
              max={localTime()}
              aria-invalid={wrong.at ? true : undefined}
              value={at}
              onChange={(event) => setAt(event.target.value)}
            />
            <Wrong name="at" />
          </Slot>
          <Slot label={t("Reference no.")}>
            <output className="flex h-10 items-center rounded-lg border border-dashed border-border px-3 text-muted-foreground">
              {draft?.code ?? t("Given when saved")}
            </output>
          </Slot>
          <Slot label={words.note} className="sm:col-span-2">
            <input
              className="control h-10!"
              maxLength={500}
              placeholder={words.example}
              aria-invalid={wrong.note ? true : undefined}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <Wrong name="note" />
          </Slot>
        </div>
      </section>
      <section aria-labelledby="entry-items" className="flex flex-col gap-3">
        <div>
          <h2 id="entry-items" className="text-base font-semibold">
            {t("2. Items")}
          </h2>
          <p className="text-muted-foreground">{words.items}</p>
        </div>
        <ol className="flex flex-col gap-3">
          {rows.map((row, i) => {
            const item = stock.items.find((one) => String(one.id) === row.item);
            const seen = item && look1(kind, row, item, stock);
            const set = (values: Partial<Row>) => change(row, values);
            const field = (name: "from" | "to", label: string, empty: string) => (
              <Slot label={label}>
                <PlaceFind
                  places={stock.places}
                  value={row[name]}
                  empty={empty}
                  wrong={Boolean(wrong[`${row.key}.${name}`])}
                  onChange={(id) => set({ [name]: id })}
                />
                <Wrong name={`${row.key}.${name}`} />
              </Slot>
            );
            return (
              <li key={row.key} className="rounded-2xl border border-border/80 bg-card p-3 shadow-2xs sm:p-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">{t("Item {n}", { n: i + 1 })}</span>
                  <Button
                    kind="ghost"
                    size="small-icon"
                    aria-label={t("Remove item {n}", { n: i + 1 })}
                    disabled={rows.length < 2}
                    onClick={() => setRows(rows.filter((one) => one !== row))}
                  >
                    <Trash2 />
                  </Button>
                </div>
                <div className="grid gap-3 md:grid-cols-12">
                  <div className="md:col-span-5">
                    <Finder
                      label={t("Item {n}", { n: i + 1 })}
                      className="[&>input]:h-10!"
                      value={row.item}
                      wrong={Boolean(wrong[`${row.key}.item`])}
                      options={itemsToFind(stock.items)}
                      empty={t("Search items…")}
                      none={t("No item matches")}
                      onChange={(id) => set({ item: id, unit: stock.items.find((one) => String(one.id) === id)?.unit ?? "" })}
                    />
                    {seen && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {t("In stock:")} <span className="tabular-nums">{amount(item.on_hand, item.unit)}</span>
                        {seen.place && (
                          <>
                            {" "}
                            · {seen.place}:{" "}
                            <span className={`tabular-nums ${seen.short ? "font-semibold text-destructive" : ""}`}>{amount(seen.there, item.unit)}</span>
                          </>
                        )}
                      </p>
                    )}
                    <Wrong name={`${row.key}.item`} />
                  </div>
                  {kind === "correction" && (
                    <fieldset className="md:col-span-3">
                      <legend className="sr-only">{t("Direction for item {n}", { n: i + 1 })}</legend>
                      <div className="grid h-10 grid-cols-2 rounded-lg border border-input p-0.5">
                        {[false, true].map((adds) => {
                          const Icon = adds ? Plus : Minus;
                          return (
                            <label
                              key={String(adds)}
                              className={`flex cursor-pointer items-center justify-center gap-1 rounded-md font-medium text-muted-foreground transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring/50 ${adds ? "has-checked:bg-success/10 has-checked:text-success" : "has-checked:bg-destructive/10 has-checked:text-destructive"}`}
                            >
                              <input type="radio" className="sr-only" name={`way-${row.key}`} checked={row.adds === adds} onChange={() => set({ adds })} />
                              <Icon aria-hidden className="size-3.5" /> {adds ? t("Add") : t("Remove")}
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>
                  )}
                  <div className="grid grid-cols-[1fr_6.5rem] gap-2 md:col-span-4">
                    <div>
                      <input
                        inputMode="decimal"
                        className="control h-10!"
                        aria-label={t("Quantity for item {n}", { n: i + 1 })}
                        placeholder={words.much}
                        aria-invalid={wrong[`${row.key}.amount`] ? true : undefined}
                        value={row.amount}
                        onChange={(event) => set({ amount: event.target.value.replace(",", ".") })}
                      />
                      <Wrong name={`${row.key}.amount`} />
                    </div>
                    <Finder
                      label={t("Unit for item {n}", { n: i + 1 })}
                      className="self-start [&>input]:h-10!"
                      off={!item}
                      empty={t("Unit")}
                      value={row.unit}
                      options={(item?.units ?? []).map((unit) => ({ value: unit.name, name: unitName(unit.name) }))}
                      onChange={(unit) => set({ unit })}
                    />
                  </div>
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {kind === "move" && field("from", t("From"), t("Not yet placed anywhere"))}
                  {kind === "move" && field("to", t("To"), t("Choose a place…"))}
                  {kind === "waste" && (
                    <Slot label={t("Reason")}>
                      <Finder
                        value={row.why}
                        empty={t("Choose or type a reason…")}
                        wrong={Boolean(wrong[`${row.key}.why`])}
                        options={WASTE_WHYS.map(([value, name]) => ({ value, name }))}
                        onChange={(why) => set({ why })}
                      />
                      <Wrong name={`${row.key}.why`} />
                    </Slot>
                  )}
                  {kind !== "move" &&
                    stock.places.length > 0 &&
                    field("from", kind === "waste" ? t("Taken from (optional)") : t("Place (optional)"), t("Not stated"))}
                  <Slot label={kind === "waste" && row.why === "other" ? t("Note (required)") : t("Note (optional)")} className="sm:max-lg:col-span-2">
                    <input
                      className="control h-10!"
                      maxLength={300}
                      aria-invalid={wrong[`${row.key}.note`] ? true : undefined}
                      value={row.note}
                      onChange={(event) => set({ note: event.target.value })}
                    />
                    <Wrong name={`${row.key}.note`} />
                  </Slot>
                </div>
                {kind !== "move" && seen?.worth != null && (
                  <p className="mt-2 text-end text-xs text-muted-foreground">{t("≈ {amount} at average cost", { amount: bare(seen.worth) })}</p>
                )}
              </li>
            );
          })}
        </ol>
        <Button className="self-start" onClick={more}>
          <Plus aria-hidden /> {t("Add another item")}
        </Button>
        {kind === "move" && stock.places.length < 2 && (
          <p className="rounded-lg bg-warning/10 px-3 py-2 text-warning">
            {t("You need at least two places to transfer between. Set them up under")}{" "}
            <Link to="/inventory/areas" className="font-medium underline">
              {t("Areas")}
            </Link>
            .
          </p>
        )}
      </section>
      <Slot label={t("Notes (optional)")}>
        <textarea
          rows={2}
          maxLength={1000}
          className="control"
          placeholder={t("Anything a manager should know when checking this entry")}
          value={remarks}
          onChange={(event) => setRemarks(event.target.value)}
        />
      </Slot>
      <Problem error={save.error} />
      <Bar>
        <Button kind="ghost" onClick={onCancel} disabled={save.isPending}>
          {t("Cancel")}
        </Button>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
          <span className="text-xs text-muted-foreground max-lg:hidden">{t("A draft changes no stock.")}</span>
          <Button disabled={save.isPending} onClick={() => look() && store(false)}>
            {save.isPending ? t("Saving…") : t("Save draft")}
          </Button>
          <Button type="submit" kind="main" disabled={save.isPending}>
            {t("Review and post")}
          </Button>
        </div>
      </Bar>
    </form>
  );
}
export const Bar = ({ children }: { children: ReactNode }) => (
  <div className="sticky bottom-0 z-20 -mx-4 flex flex-col-reverse gap-2 border-t border-border bg-background/95 px-4 py-3 backdrop-blur max-lg:bottom-[calc(4rem+env(safe-area-inset-bottom))] sm:flex-row sm:items-center sm:justify-between">
    {children}
  </div>
);

/** What a row takes, whether that much is there, and what it is worth. `place` says where was looked, when that is not simply the stock. */
function look1(kind: Exclude<Written, "production">, row: Row, item: StockItem, stock: Stock) {
  const takes = Number.isFinite(Number(row.amount)) ? inOwn(item, row.amount, row.unit) : 0;
  const placed = item.placed.reduce((all, one) => all + Number(one.amount), 0);
  const isByPlace = kind === "move" || row.from !== null;
  const there = !isByPlace
    ? Number(item.on_hand)
    : row.from
      ? Number(item.placed.find((one) => one.place_id === row.from)?.amount ?? 0)
      : Number(item.on_hand) - placed;
  const isOut = kind !== "correction" || !row.adds;
  return {
    takes,
    there,
    isOut,
    short: isOut && takes > there + 1e-9,
    place: !isByPlace ? "" : (stock.places.find((one) => one.id === row.from)?.name ?? t("not yet placed")),
    worth: item.cost != null && takes ? takes * Number(item.cost) : null,
  };
}

function Review({
  kind,
  stock,
  rows,
  at,
  note,
  draft,
  save,
  step,
  setStep,
  store,
}: {
  kind: Exclude<Written, "production">;
  stock: Stock;
  rows: Row[];
  at: string;
  note: string;
  draft?: Entry;
  save: { error: Error | null; isPending: boolean };
  step: string;
  setStep: (step: "write" | "review" | "sure") => void;
  store: (isPosted: boolean) => void;
}) {
  const place = (id: number | null) => stock.places.find((one) => one.id === id)?.name;
  const found = rows.map((row) => {
    const item = stock.items.find((one) => String(one.id) === row.item)!;
    return { row, item, ...look1(kind, row, item, stock) };
  });
  const short = found.filter((one) => one.short);
  const known = found.filter((one) => one.worth != null);
  const worth = known.reduce((all, one) => all + (one.isOut ? -one.worth! : one.worth!), 0);
  const where = [
    ...new Set(found.flatMap(({ row }) => [place(row.from) ?? (kind === "move" && t("Not yet placed")), kind === "move" && place(row.to)]).filter(Boolean)),
  ];
  const box = (title: string, look: string, empty: string, list: typeof found, aside?: string) => (
    <section className="overflow-hidden rounded-xl border border-border">
      <h3 className={`flex items-center justify-between border-b border-border px-4 py-2 font-semibold ${look}`}>
        {title}
        {aside && <span className="text-xs font-normal text-muted-foreground">{aside}</span>}
      </h3>
      {!list.length && <p className="px-4 py-3 text-muted-foreground">{empty}</p>}
      <ul className="divide-y divide-border">
        {list.map(({ row, item, isOut, worth }) => (
          <li key={row.key} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5">
            <span className="min-w-0 flex-1">
              <b className="font-medium">{item.name}</b>
              {kind !== "move" && (row.why || row.from) && (
                <span className="block text-xs text-muted-foreground">
                  {[
                    row.why && whyName(row.why),
                    row.from && (isOut ? t("from {place}", { place: place(row.from) }) : t("into {place}", { place: place(row.from) })),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              )}
            </span>
            <span className={`tabular-nums ${kind === "move" ? "" : isOut ? "text-destructive" : "text-success"}`}>
              {kind !== "move" && (isOut ? "−" : "+")}
              {amount(row.amount, row.unit)}
            </span>
            {kind === "move" && (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground max-sm:w-full">
                {place(row.from) ?? t("Not yet placed")} <ArrowRight aria-label={t("to")} className="size-3.5" />{" "}
                <b className="text-foreground">{place(row.to)}</b>
              </span>
            )}
            {kind !== "move" && worth != null && <span className="w-full text-end text-xs text-muted-foreground tabular-nums">{bare(worth)}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
  const facts: [string, ReactNode][] = [
    [t("Type"), <b className="font-medium">{WRITE[kind].name}</b>],
    [t("Date and time"), when(new Date(at).toISOString())],
    [t("Reference"), draft?.code ?? t("Given when saved")],
    [t("Places affected"), where.join(", ") || t("None stated")],
  ];
  return (
    <section aria-labelledby="review-title" className="flex flex-col gap-5 text-sm">
      <div>
        <h2 id="review-title" className="text-lg font-semibold">
          {{ move: t("Review stock transfer"), waste: t("Review waste or spoilage"), correction: t("Review stock correction") }[kind]}
        </h2>
        <p className="text-muted-foreground">
          {t("Nothing has changed yet.")} <b className="text-foreground">{t("Posting updates stock straight away")}</b>
          {t("; a posted entry cannot be edited, only reversed.")}
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-xl border border-border p-4 sm:grid-cols-4">
        {facts.map(([name, value]) => (
          <Term key={name} name={name}>
            {value}
          </Term>
        ))}
        {note.trim() && (
          <div className="col-span-full">
            <Term name={kind === "correction" ? t("Reason") : t("Purpose")}>{note}</Term>
          </div>
        )}
      </dl>
      {kind === "move" ? (
        box(t("Moving"), "bg-muted/40", "", found, t("The item's total does not change."))
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {box(
            t("Leaving stock"),
            "bg-destructive/5",
            t("Nothing leaves stock."),
            found.filter((one) => one.isOut),
          )}
          {box(
            t("Entering stock"),
            "bg-success/5",
            t("Nothing enters stock."),
            found.filter((one) => !one.isOut),
          )}
        </div>
      )}
      {kind !== "move" && known.length === found.length && (
        <p>
          {t("Value impact at average cost:")}{" "}
          <b className={`tabular-nums ${worth < 0 ? "text-destructive" : "text-success"}`}>
            {worth > 0 && "+"}
            {bare(worth)}
          </b>{" "}
          <span className="text-muted-foreground">{t("(estimate; the figure is fixed when posted)")}</span>
        </p>
      )}
      {short.length > 0 && (
        <div role="alert" className="rounded-lg bg-destructive/10 px-4 py-3 text-destructive">
          <p className="font-medium">{t("Not enough stock to post:")}</p>
          <ul className="mt-1 list-disc pl-5">
            {short.map(({ row, item, there, place }) => (
              <li key={row.key}>
                {t("{name}: {needed} needed, {there} {place}", {
                  name: item.name,
                  needed: amount(row.amount, row.unit),
                  there: amount(there, item.unit),
                  place: place || t("in stock"),
                })}
              </li>
            ))}
          </ul>
          <p className="mt-1">{t("Stock never goes below zero. Fix the quantity, choose another place, or save a draft and count first.")}</p>
        </div>
      )}
      <Problem error={save.error} />
      <Bar>
        <Button kind="ghost" onClick={() => setStep("write")} disabled={save.isPending}>
          {t("Back to edit")}
        </Button>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button onClick={() => store(false)} disabled={save.isPending}>
            {t("Save draft")}
          </Button>
          <Button kind="main" onClick={() => setStep("sure")} disabled={save.isPending || short.length > 0}>
            {t("Post journal")}
          </Button>
        </div>
      </Bar>
      {step === "sure" && (
        <Dialog
          title={{ move: t("Post this transfer?"), waste: t("Post this waste entry?"), correction: t("Post this correction?") }[kind]}
          about={
            kind === "move"
              ? many(found.length, "{n} item will move between places now.", "{n} items will move between places now.")
              : t("Stock changes now: {out} leaving, {in} entering.", {
                  out: found.filter((one) => one.isOut).length,
                  in: found.filter((one) => !one.isOut).length,
                })
          }
          onClose={() => setStep("review")}
        >
          <Foot>
            <Button onClick={() => setStep("review")} disabled={save.isPending}>
              {t("Not yet")}
            </Button>
            <Button kind="main" autoFocus onClick={() => store(true)} disabled={save.isPending}>
              {save.isPending ? t("Posting…") : t("Post and update stock")}
            </Button>
          </Foot>
        </Dialog>
      )}
    </section>
  );
}
