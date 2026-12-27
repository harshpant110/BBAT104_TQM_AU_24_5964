import { ExternalLink, FileText, Plus, RefreshCw, Search, Trash2, TriangleAlert } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { call } from "../api";
import { allergenName, ownAllergens } from "../dishes";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import type { Named } from "../stock";
import { Button, Card, dayName, Form, Loading, Problem, post, when } from "../ui";
import { said, t } from "../words";

type Kind = "item" | "dish" | "option";
type State = "pending" | "reviewed" | "verify";
type Word = "contains" | "may" | "no";
type Row = {
  kind: Kind;
  id: number;
  name: string;
  is_active: boolean;
  is_said: boolean;
  state: State;
  complete: boolean;
  reviewed: boolean;
  why: string[];
  alternatives: boolean;
  contains: string[];
  may: string[];
  no: string[];
  unknown: string[];
};
type Listed = { code: string; name: string };
type All = { settings: { enabled: boolean; list: Listed[]; source: string; version: string }; starting: Listed[]; suppliers: Named[]; rows: Row[] };
type Source = {
  supplier_id: number | null;
  supplier?: string;
  reference: string;
  evidence_date: string;
  valid_until: string | null;
  says: Record<string, Word>;
};
type Version = {
  id: number;
  scope: string;
  sources: Source[];
  by: string | null;
  at: string;
  confirmed: { id: number; by: string; at: string; look_again: string | null; is_complete: boolean }[];
};
type Full = Row & {
  seen: string;
  made_of: { kind: Kind; id: number; name: string }[];
  comes_to_complete: boolean;
  is_origin_unknown: boolean;
  versions: Version[];
};
type Key = { kind: Kind; id: number };

const STATES: Record<State, string> = { pending: t("Pending review"), reviewed: t("REVIEWED"), verify: t("REVIEWED — VERIFICATION REQUIRED") };
const WORDS: Record<Word, string> = { contains: t("Contains"), may: t("May contain"), no: t("Declared absent") };
const declared = (row: Row) => [...row.contains, ...row.may];
/** Something besides the review itself is still open. */
const isOpen = (row: Row) => row.unknown.length > 0 || row.why.some((line) => !line.endsWith(": Declaration or composition needs review"));

const State = ({ state, className }: { state: State; className: string }) => (
  <span
    className={`inline-flex w-fit items-center rounded-md border font-semibold ${state === "pending" ? "border-warning/30 bg-warning/10 text-warning" : "border-success/30 bg-success/10 text-success"} ${className}`}
  >
    {STATES[state]}
  </span>
);

const KINDS: [Kind | "", string][] = [
  ["", t("All")],
  ["dish", t("Menu items")],
  ["item", t("Ingredients")],
  ["option", t("Modifiers")],
];
const CLASSES: [string, string, (row: Row) => boolean][] = [
  ["", t("All"), () => true],
  ["pending", t("Pending review"), (row) => row.state === "pending"],
  ["reviewed", t("Reviewed"), (row) => row.state === "reviewed"],
  ["verify", t("Reviewed — verification required"), (row) => row.state === "verify"],
  ["contains", t("Contains declared allergens"), (row) => declared(row).length > 0],
  ["none", t("No declared allergens"), (row) => row.is_said && !declared(row).length],
  ["open", t("Unresolved warnings"), isOpen],
];
const USED: [string, string, (row: Row) => boolean][] = [
  ["active", t("Active"), (row) => row.is_active],
  ["retired", t("Retired"), (row) => !row.is_active],
  ["", t("All"), () => true],
];

/** Who said what about the allergens in each thing, what a Manager made of it, and what that adds up to for each dish. */
export function AllergensScreen() {
  const { data, error, refetch, isFetching } = useLive<All>("allergens", { every: 15 });
  const rights = useMe().permissions;
  const [open, setOpen] = useState<Key | null>(null);
  if (data)
    ownAllergens(
      Object.fromEntries(
        data.settings.list.filter(({ code, name }) => data.starting.find((one) => one.code === code)?.name !== name).map(({ code, name }) => [code, name]),
      ),
    );
  const active = data?.rows.filter((row) => row.is_active) ?? [];
  const count = (test: (row: Row) => boolean) => active.filter(test).length;
  const pending = count((row) => row.state === "pending");
  const done = active.length - pending;
  const openOnes = count(isOpen);
  const on = data?.settings.enabled;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t("Food safety")}</p>
          <h1 className="text-[32px] leading-tight">{t("Allergen management")}</h1>
          <p className="text-sm text-muted-foreground">{t("Source declarations, recipe dependencies and review history")}</p>
        </div>
        <Button disabled={isFetching} onClick={() => void refetch()}>
          <RefreshCw aria-hidden /> {t("Refresh")}
        </Button>
      </div>
      <p className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">
        {t("This records declarations; it does not certify food safety. Review the workflow and local requirements with a qualified professional.")}
      </p>
      {on && pending > 0 && (
        <p className="text-sm font-medium text-warning">
          {t("{count} active products have allergen declarations awaiting manager review.", { count: pending })}
        </p>
      )}
      {on && active.length > 0 && !pending && (
        <p className="rounded-xl border border-success/30 bg-success/10 p-3 text-sm font-medium text-success">
          {openOnes
            ? t("{count} declaration reviews completed. Separate verification warnings remain open.", { count: done })
            : t("All {count} active declaration reviews are completed.", { count: done })}
        </p>
      )}
      {on && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Figure label={t("Active products")} count={active.length} />
          <Figure label={t("Declaration reviews completed")} count={done} ink="text-success" className={done ? "bg-success/5!" : ""} />
          <Figure label={t("Allergen verification pending")} count={count((row) => !row.complete)} ink="text-warning" />
          <Figure label={t("Contains declared allergens")} count={count((row) => declared(row).length > 0)} />
          <Figure label={t("No declared allergens")} count={count((row) => row.is_said && !declared(row).length)} />
          <Figure label={t("Unresolved warnings")} count={openOnes} ink="text-warning" />
        </div>
      )}
      {!data && <Loading error={error} />}
      {data && rights.includes("declare_allergens") && <Settings key={data.settings.version} data={data} />}
      {data && on && (
        <div className="grid items-start gap-5 xl:grid-cols-[340px_minmax(0,1fr)]">
          <Products rows={data.rows} open={open} onOpen={setOpen} />
          {open ? (
            <Evidence key={`${open.kind}${open.id}`} thing={open} data={data} onOpen={setOpen} />
          ) : (
            <p className="rounded-2xl border border-dashed border-border p-12 text-center text-muted-foreground">
              {t("Select a product to inspect its evidence and dependencies.")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

const PICK = "control h-[38px] bg-background! text-foreground";
const Figure = ({ label, count, ink = "", className = "" }: { label: string; count: number; ink?: string; className?: string }) => (
  <Card className={className}>
    <span className="text-xs text-muted-foreground">{label}</span>
    <span className={`text-2xl font-semibold tabular-nums ${count ? ink : ""}`}>{count}</span>
  </Card>
);

/** A small grey name above a list of choices or a field. */
function Under({ label, small, children }: { label: string; small?: boolean; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className={`flex flex-col gap-1 ${small ? "text-xs text-muted-foreground" : "text-sm"}`}>
      <label htmlFor={id}>{label}</label>
      {children(id)}
    </div>
  );
}

function Products({ rows, open, onOpen }: { rows: Row[]; open: Key | null; onOpen: (row: Key) => void }) {
  const [text, setText] = useState("");
  const [kind, setKind] = useState("");
  const [sort, setSort] = useState("");
  const [used, setUsed] = useState("active");
  const wanted = text.trim().toLowerCase();
  const fits = [CLASSES.find(([value]) => value === sort)![2], USED.find(([value]) => value === used)![2]];
  const shown = rows.filter((row) => (!kind || row.kind === kind) && row.name.toLowerCase().includes(wanted) && fits.every((test) => test(row)));
  const pick = (label: string, value: string, options: readonly (readonly [string, string, ...unknown[]])[], onChange: (value: string) => void) => (
    <Under small label={label}>
      {(id) => (
        <select id={id} className={PICK} value={value} onChange={(event) => onChange(event.target.value)}>
          {options.map(([one, name]) => (
            <option key={one} value={one}>
              {name}
            </option>
          ))}
        </select>
      )}
    </Under>
  );
  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4" aria-label={t("Products to review")}>
      <span className="relative">
        <Search className="pointer-events-none absolute inset-y-0 left-3 my-auto size-4 text-muted-foreground" aria-hidden />
        <input
          type="search"
          className="control pl-9"
          aria-label={t("Search products")}
          placeholder={t("Search products")}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </span>
      {pick(t("Product type"), kind, KINDS, setKind)}
      {pick(t("Classification"), sort, CLASSES, setSort)}
      {pick(t("Product status"), used, USED, setUsed)}
      <div className="flex max-h-[650px] flex-col gap-1 overflow-y-auto">
        {shown.map((row) => (
          <button
            key={`${row.kind}${row.id}`}
            type="button"
            aria-pressed={open?.kind === row.kind && open.id === row.id}
            onClick={() => onOpen(row)}
            className={`flex shrink-0 flex-col items-start gap-1 rounded-xl border p-3 text-left text-xs text-muted-foreground transition-colors aria-pressed:border-primary! aria-pressed:bg-primary/5! ${row.state === "pending" ? "border-transparent hover:bg-secondary" : "border-success/25 bg-success/5 hover:bg-success/10"}`}
          >
            <span className="text-sm font-medium text-foreground">{row.name}</span>
            <span>
              {declared(row).length
                ? t("Contains: {list}", { list: declared(row).map(allergenName).join(", ") })
                : row.is_said
                  ? t("No declared allergens")
                  : t("No declaration yet")}
            </span>
            <State state={row.state} className="mt-0.5 px-2 py-0.5 text-[11px]" />
            {row.state !== "pending" && isOpen(row) && <span className="text-[11px] text-warning">{t("Verification warnings remain")}</span>}
          </button>
        ))}
        {!shown.length && <p className="py-5 text-sm text-muted-foreground">{t("No matching products")}</p>}
      </div>
    </section>
  );
}

/** What all of it adds up to, as staff read it. */
function Summary({ row, list }: { row: Row; list: Listed[] }) {
  const calm = row.complete || row.reviewed;
  const Icon = calm ? FileText : TriangleAlert;
  return (
    <div className={`flex flex-col gap-2 rounded-xl border p-3 text-xs ${calm ? "border-border bg-secondary/40" : "border-warning/40 bg-warning/10"}`}>
      <p className="flex items-start gap-2 font-medium">
        <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
        {row.complete
          ? t("Allergen declarations reviewed")
          : row.reviewed
            ? t("Allergen declarations reviewed. Allergens not listed are not confirmed absent.")
            : t("Allergen information incomplete")}
      </p>
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {list.map(({ code }) => {
          const word = (["contains", "may", "no"] as Word[]).find((one) => row[one].includes(code));
          return (
            <li key={code}>
              <span className="font-medium">{allergenName(code)}</span>: {word ? WORDS[word] : t("Unknown")}
            </li>
          );
        })}
      </ul>
      {row.alternatives && <p className="text-muted-foreground">{t("Includes possible suppliers or recipe alternatives.")}</p>}
      <p className="text-muted-foreground">{t("Declarations do not rule out cross-contact. Confirm your requirements with staff.")}</p>
    </div>
  );
}

function Evidence({ thing, data, onOpen }: { thing: Key; data: All; onOpen: (thing: Key) => void }) {
  const rights = useMe().permissions;
  const path = `allergens/${thing.kind}/${thing.id}`;
  const { data: full, error } = useLive<Full>(path, { every: 15 });
  if (!full) return <Loading error={error} />;
  const latest = full.versions[0];
  return (
    <section className="flex min-w-0 flex-col gap-5 rounded-2xl border border-border bg-card p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium tracking-wider text-muted-foreground uppercase">{t("Evidence workspace")}</p>
          <h2 className="text-2xl font-semibold">{full.name}</h2>
        </div>
        <State state={full.state} className="px-2.5 py-1 text-xs" />
      </div>
      <Summary row={full} list={data.settings.list} />
      {full.why.length > 0 && (
        <details open className="text-sm">
          <summary className="cursor-pointer font-medium">
            {full.state === "pending" ? t("Why information is incomplete") : t("Unresolved verification warnings")}
          </summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
            {full.why.map((line) => {
              const cut = line.lastIndexOf(": ");
              return (
                <li key={line}>
                  {line.slice(0, cut)}: {said(line.slice(cut + 2))}
                </li>
              );
            })}
          </ul>
        </details>
      )}
      {full.is_origin_unknown && (
        <p className="text-sm text-muted-foreground">
          {t("Stock provenance is incomplete. Review all possible sources; this does not identify the batch served.")}
        </p>
      )}
      {full.made_of.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">{t("Composition dependencies")}</h3>
          <div className="flex flex-wrap gap-2">
            {full.made_of.map((part) => (
              <Button key={`${part.kind}${part.id}`} size="small" onClick={() => onOpen(part)}>
                {part.name} <ExternalLink className="size-3!" aria-hidden />
              </Button>
            ))}
          </div>
        </div>
      )}
      {rights.includes("declare_allergens") && <Declare key={latest?.id ?? 0} path={path} latest={latest} data={data} />}
      {rights.includes("confirm_allergens") && latest && <Review key={`review${latest.id}`} full={full} version={latest} />}
      <History versions={full.versions} list={data.settings.list} />
    </section>
  );
}

function History({ versions, list }: { versions: Version[]; list: Listed[] }) {
  return (
    <div className="flex flex-col gap-3 border-t border-border pt-5">
      <div>
        <h3 className="font-semibold">{t("Declaration and review history")}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{t("Saved dates use the restaurant time zone.")}</p>
      </div>
      {!versions.length && <p className="text-sm text-muted-foreground">{t("No declarations recorded yet")}</p>}
      {versions.map((version, i) => (
        <details key={version.id} open={i === 0} className="rounded-xl border border-border p-3">
          <summary className="cursor-pointer text-sm font-medium">
            {t("Revision {number}", { number: versions.length - i })} · {when(version.at)} {version.by && `· ${version.by}`}
          </summary>
          <div className="mt-3 flex flex-col gap-3">
            <p className="text-sm">{version.scope}</p>
            {version.sources.map((source, j) => (
              <div key={j} className="rounded-lg bg-secondary/50 p-3 text-sm">
                <p className="font-medium">{source.reference}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("Evidence date")}: {dayName(source.evidence_date)} · {source.supplier || t("Whole-product or internal source")}
                </p>
                {source.valid_until && (
                  <p className="mt-1 text-xs">
                    {t("Source valid until")}: {when(source.valid_until)}
                  </p>
                )}
                <p className="mt-2 text-xs">
                  {[...new Set([...list.map((one) => one.code), ...Object.keys(source.says)])]
                    .map((code) => `${allergenName(code)}: ${source.says[code] ? WORDS[source.says[code]] : t("Unknown")}`)
                    .join(" · ")}
                </p>
              </div>
            ))}
            {version.confirmed.map((one) => (
              <div key={one.id} className="flex flex-col gap-1 text-xs text-muted-foreground">
                <State state={one.is_complete ? "reviewed" : "verify"} className="px-2 py-0.5 text-[11px]" />
                <p>{t("Reviewed by {name} on {date}", { name: one.by, date: when(one.at) })}</p>
                <p>{one.look_again ? `${t("Next review")}: ${when(one.look_again)}` : t("No review deadline set")}</p>
              </div>
            ))}
          </div>
        </details>
      ))}
    </div>
  );
}

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
/** What a datetime field holds: the time on this device. */
const local = (at: string | null) => (at ? new Date(new Date(at).getTime() - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : "");
const world = (typed: string) => (typed ? new Date(typed).toISOString() : null);

function Declare({ path, latest, data }: { path: string; latest?: Version; data: All }) {
  const list = data.settings.list;
  const empty = (): Source => ({ supplier_id: null, reference: "", evidence_date: today(), valid_until: null, says: {} });
  const [sources, setSources] = useState<Source[]>(
    () =>
      latest?.sources.map((source) => ({
        ...source,
        says: Object.fromEntries(Object.entries(source.says).filter(([code]) => list.some((one) => one.code === code))),
      })) ?? [empty()],
  );
  const [scope, setScope] = useState(latest?.scope ?? "");
  const save = useAct(() => post(path, { after: latest?.id ?? null, scope, sources: sources.map(({ supplier: _, ...source }) => source) }));
  const [wrong, setWrong] = useState(false);
  const submit = () => {
    const bad = !scope.trim() || sources.some((source) => !source.reference.trim() || !source.evidence_date);
    setWrong(bad);
    if (!bad) save.mutate();
  };
  const change = (i: number, part: Partial<Source>) => setSources(sources.map((source, j) => (j === i ? { ...source, ...part } : source)));
  const say = (i: number, code: string, word: string) => {
    const { [code]: _, ...rest } = sources[i]!.says;
    change(i, { says: word ? { ...rest, [code]: word as Word } : rest });
  };
  return (
    <details open={!latest} className="border-t border-border pt-4">
      <summary className="cursor-pointer font-medium">{latest ? t("Record a new declaration revision") : t("Record source declarations")}</summary>
      <Form className="mt-4 flex flex-col gap-4" onSubmit={submit}>
        <Under label={t("Whole-product and source coverage")}>
          {(id) => (
            <textarea
              id={id}
              required
              rows={2}
              maxLength={2000}
              className="control bg-background!"
              value={scope}
              onChange={(event) => setScope(event.target.value)}
              placeholder={t("Describe which product, recipe and possible sources this declaration covers.")}
            />
          )}
        </Under>
        {sources.map((source, i) => (
          <fieldset key={i} className="flex flex-col gap-3 rounded-xl border border-border p-4">
            <legend className="px-2 text-sm font-medium">{t("Source {number}", { number: i + 1 })}</legend>
            <Under label={t("Supplier")}>
              {(id) => (
                <select
                  id={id}
                  className={PICK}
                  value={source.supplier_id ?? ""}
                  onChange={(event) => change(i, { supplier_id: Number(event.target.value) || null })}
                >
                  <option value="">{t("Whole-product or internal source")}</option>
                  {source.supplier_id && !data.suppliers.some((one) => one.id === source.supplier_id) && (
                    <option value={source.supplier_id}>{source.supplier}</option>
                  )}
                  {data.suppliers.map((one) => (
                    <option key={one.id} value={one.id}>
                      {one.name}
                    </option>
                  ))}
                </select>
              )}
            </Under>
            <Under label={t("Source reference")}>
              {(id) => (
                <input
                  id={id}
                  required
                  maxLength={2000}
                  autoComplete="off"
                  className="control"
                  value={source.reference}
                  onChange={(event) => change(i, { reference: event.target.value })}
                  placeholder={t("Document title, product specification or reference")}
                />
              )}
            </Under>
            <div className="grid gap-3 sm:grid-cols-2">
              <Under label={t("Evidence date")}>
                {(id) => (
                  <input
                    id={id}
                    required
                    type="date"
                    max={today()}
                    className="control"
                    value={source.evidence_date}
                    onChange={(event) => change(i, { evidence_date: event.target.value })}
                  />
                )}
              </Under>
              <Under label={t("Source valid until (your local time)")}>
                {(id) => (
                  <input
                    id={id}
                    type="datetime-local"
                    className="control"
                    value={local(source.valid_until)}
                    onChange={(event) => change(i, { valid_until: world(event.target.value) })}
                  />
                )}
              </Under>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {list.map(({ code }) => (
                <Under key={code} label={allergenName(code)}>
                  {(id) => (
                    <select id={id} className={PICK} value={source.says[code] ?? ""} onChange={(event) => say(i, code, event.target.value)}>
                      {(["contains", "may", "no"] as Word[]).map((word) => (
                        <option key={word} value={word}>
                          {WORDS[word]}
                        </option>
                      ))}
                      <option value="">{t("Unknown")}</option>
                    </select>
                  )}
                </Under>
              ))}
            </div>
            {sources.length > 1 && (
              <Button kind="ghost" size="small" className="self-start" onClick={() => setSources(sources.filter((_, j) => j !== i))}>
                <Trash2 aria-hidden /> {t("Remove source")}
              </Button>
            )}
          </fieldset>
        ))}
        <Button className="self-start" onClick={() => setSources([...sources, empty()])}>
          <Plus aria-hidden /> {t("Add another source")}
        </Button>
        <p className="text-xs text-muted-foreground">{t("Saving creates a new revision. It does not approve the declaration or remove earlier history.")}</p>
        {wrong ? (
          <p role="alert" className="text-sm text-destructive">
            {t("Complete the source references, dates and coverage before saving.")}
          </p>
        ) : (
          <Problem error={save.error} />
        )}
        <Button type="submit" kind="main" className="self-start" disabled={save.isPending}>
          {t("Save declaration revision")}
        </Button>
      </Form>
    </details>
  );
}

function Review({ full, version }: { full: Full; version: Version }) {
  const [looked, setLooked] = useState(false);
  const [until, setUntil] = useState(local(version.confirmed[0]?.look_again ?? null));
  const save = useAct(
    () => post<Full>(`allergens/statements/${version.id}/confirm`, { looked, seen: full.seen, look_again: world(until) }),
    () => setLooked(false),
  );
  return (
    <Form className="flex flex-col items-start gap-3 border-t border-border pt-4" onSubmit={() => save.mutate()}>
      <h3 className="font-medium">{t("Record a review")}</h3>
      <div className="self-stretch rounded-lg border border-success/30 bg-success/10 p-3 text-xs text-success">
        <p className="font-semibold">
          {full.comes_to_complete ? t("Outcome to be recorded: REVIEWED") : t("Outcome to be recorded: REVIEWED — VERIFICATION REQUIRED")}
        </p>
        {!full.comes_to_complete && (
          <p className="mt-1 text-foreground">{t("Incomplete evidence, unknown allergens, or unresolved warnings remain and will stay flagged.")}</p>
        )}
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" required className="mt-1" checked={looked} onChange={(event) => setLooked(event.target.checked)} />
        <span>{t("I inspected the recorded declaration, ingredient evidence, and unresolved warnings for this product.")}</span>
      </label>
      <p className="text-xs text-muted-foreground">
        {t("This confirmation cannot override unknown ingredients or positive declarations. It is not a safety certification.")}
      </p>
      <Under label={t("Next review (your local time)")}>
        {(id) => <input id={id} type="datetime-local" className="control" value={until} onChange={(event) => setUntil(event.target.value)} />}
      </Under>
      {!until && <p className="text-xs text-muted-foreground">{t("No review deadline set")}</p>}
      <Problem error={save.error} />
      {save.data && (
        <p role="status" className="text-sm font-medium text-success">
          {save.data.state === "reviewed" ? t("Review recorded as REVIEWED.") : t("Review recorded as REVIEWED — VERIFICATION REQUIRED.")}
        </p>
      )}
      <Button type="submit" kind="main" disabled={!looked || save.isPending}>
        {t("Record review of this version")}
      </Button>
    </Form>
  );
}

function Settings({ data }: { data: All }) {
  const now = data.settings;
  const [on, setOn] = useState(now.enabled);
  const [list, setList] = useState(now.list);
  const [source, setSource] = useState(now.source);
  const [wrong, setWrong] = useState("");
  const save = useAct(() => call("PUT", "allergens/list", { enabled: on, allergens: list, source, version: now.version }));
  const change = (i: number, part: Partial<Listed>) => setList(list.map((one, j) => (j === i ? { ...one, ...part } : one)));
  const submit = () => {
    const bad =
      on && !list.length
        ? t("Select at least one allergen before enabling declarations")
        : list.some((one) => !one.name.trim())
          ? t("Enter an allergen name between 1 and 120 characters.")
          : new Set(list.map((one) => one.code)).size < list.length
            ? t("Allergen codes must be unique")
            : "";
    setWrong(bad);
    if (!bad) save.mutate();
  };
  return (
    <details open={!now.enabled} className="rounded-2xl border border-border bg-card p-5">
      <summary className="cursor-pointer font-medium">{t("Branch allergen list and settings")}</summary>
      <Form className="mt-5 flex flex-col gap-4" noValidate onSubmit={submit}>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={on} onChange={(event) => setOn(event.target.checked)} />
          {t("Enable allergen declarations for this branch")}
        </label>
        <p className="max-w-3xl text-sm text-muted-foreground">
          {t("Choose the list with your food-safety professional. Country and language do not establish which allergens you must track.")}
        </p>
        {list.map((one, i) => (
          <div key={i} className="flex items-end gap-2">
            <div className="flex-1">
              <Under label={t("Allergen code")}>
                {(id) => (
                  <input
                    id={id}
                    className="control"
                    placeholder="milk"
                    autoComplete="off"
                    maxLength={64}
                    value={one.code}
                    onChange={(event) => change(i, { code: event.target.value })}
                  />
                )}
              </Under>
            </div>
            <div className="flex-[2]">
              <Under label={t("Display name")}>
                {(id) => (
                  <input
                    id={id}
                    className="control"
                    placeholder={t("Milk")}
                    autoComplete="off"
                    maxLength={120}
                    value={one.name}
                    onChange={(event) => change(i, { name: event.target.value })}
                  />
                )}
              </Under>
            </div>
            <Button kind="ghost" aria-label={t("Remove allergen")} onClick={() => setList(list.filter((_, j) => j !== i))}>
              <Trash2 aria-hidden />
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setList([...list, { code: "", name: "" }])}>
            <Plus aria-hidden /> {t("Add allergen")}
          </Button>
          {!list.length && (
            <Button
              kind="soft"
              onClick={() => (
                setList(data.starting), setOn(true), source.trim() || setSource("Standard 14-allergen template (review with a food-safety professional)")
              )}
            >
              {t("Load common allergen list (template)")}
            </Button>
          )}
        </div>
        <Under label={t("List source or local requirements")}>
          {(id) => <input id={id} className="control" maxLength={2000} value={source} onChange={(event) => setSource(event.target.value)} />}
        </Under>
        <p className="text-xs text-muted-foreground">{t("Changing this list requires declarations to be reviewed again. Existing history is retained.")}</p>
        {wrong ? (
          <p role="alert" className="text-sm text-destructive">
            {wrong}
          </p>
        ) : (
          <Problem error={save.error} />
        )}
        <Button type="submit" kind="main" className="self-start" disabled={save.isPending}>
          {t("Save settings")}
        </Button>
      </Form>
    </details>
  );
}
