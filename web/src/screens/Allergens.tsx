import { type ReactNode, useState } from "react";
import { call, type FoodType } from "../api";
import { allergenName } from "../dishes";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { Actions, Button, Check, Choice, Dialog, Field, FoodMark, Form, Loading, Mark, PageHead, post, Problem, Segments, when, dayName } from "../ui";
import { said, t } from "../words";

type Kind = "item" | "dish" | "option";
type State = "none" | "adds_up" | "new" | "changed" | "due" | "old" | "fine";
type Word = "contains" | "may" | "no";
type Row = { kind: Kind; id: number; name: string; group: string; food_type: FoodType | null; state: State; contains: string[]; may: string[]; unknown: string[] };
type List = { list: string[]; source: string; starting: string[]; today: string; rows: Row[] };
type Version = { id: number; says: Record<string, Word>; source: string; source_name: string; proof: string; holds_until: string | null; by: string | null; at: string; confirmed: { by: string; at: string; look_again: string | null }[] };
type Full = Row & { made_of: Row[]; versions: Version[] };

const names = (codes: string[]) => codes.map(allergenName).join(", ");
const STATES: Record<State, ReactNode> = {
  none: <Mark tone="quiet">{t("Nothing said")}</Mark>,
  adds_up: <Mark tone="quiet">{t("From its ingredients")}</Mark>,
  new: <Mark tone="accent">{t("To confirm")}</Mark>,
  changed: <Mark tone="bad">{t("Changed, look again")}</Mark>,
  due: <Mark tone="bad">{t("Look again")}</Mark>,
  old: <Mark tone="bad">{t("Date has passed")}</Mark>,
  fine: <Mark tone="good">{t("Confirmed")}</Mark>,
};
const TO_DO: State[] = ["none", "new", "changed", "due", "old"];
const KINDS: [Kind, string][] = [
  ["dish", t("Dishes")],
  ["item", t("Ingredients")],
  ["option", t("Options")],
];

/** Who said what about the allergens in each thing, and what that adds up to for each dish. */
export function AllergensScreen() {
  const { data, error } = useLive<List>("allergens");
  const me = useMe();
  const confirms = me.permissions.includes("confirm_allergens");
  const [kind, setKind] = useState<Kind>("dish");
  const [text, setText] = useState("");
  const [onlyToDo, setOnlyToDo] = useState(false);
  const [open, setOpen] = useState<Row | "list" | null>(null);
  if (!data) return <Loading error={error} />;
  const ofKind = data.rows.filter((row) => row.kind === kind);
  const toDo = (row: Row) => TO_DO.includes(row.state);
  const wanted = text.trim().toLowerCase();
  const shown = ofKind.filter((row) => (!onlyToDo || toDo(row)) && `${row.name} ${row.group}`.toLowerCase().includes(wanted));
  return (
    <>
      <PageHead title={t("Allergens")}>{confirms && data.list.length > 0 && <Button onClick={() => setOpen("list")}>{t("The list")}</Button>}</PageHead>
      {data.list.length === 0 ? (
        <div className="max-w-2xl">
          <p className="mb-5">{t("Nothing about allergens is written down or shown to guests yet. It begins with the list of allergens your restaurant looks at, and where that list comes from.")}</p>
          {confirms ? (
            <Button kind="main" onClick={() => setOpen("list")}>
              {t("Choose the allergens")}
            </Button>
          ) : (
            <p className="text-quiet">{t("A Manager chooses it.")}</p>
          )}
        </div>
      ) : (
        <>
          <p className="mb-5 max-w-3xl text-quiet">
            {t("A dish adds up what is said about its ingredients. Guests see what it contains and what it may contain. What nobody said is unknown, and guests see nothing about it.")}
          </p>
          <div className="mb-5 flex flex-wrap items-end gap-x-6 gap-y-3">
            <Segments label={t("What to show")} value={kind} onChange={setKind} options={KINDS.map(([value, name]) => ({ value, name, count: data.rows.filter((row) => row.kind === value && toDo(row)).length }))} />
            <Field label={t("Find")} name="find" type="search" value={text} onChange={(event) => setText(event.target.value)} />
            <Check label={t("Only what needs somebody")} checked={onlyToDo} onChange={(event) => setOnlyToDo(event.target.checked)} />
          </div>
          <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
            {shown.map((row) => (
              <li key={row.id}>
                <button type="button" onClick={() => setOpen(row)} className="grid w-full items-center gap-x-6 gap-y-1 px-4 py-3 text-left hover:bg-raised sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto]">
                  <span>
                    <span className="flex items-center gap-2 font-medium">
                      {row.food_type && <FoodMark type={row.food_type} />} {row.name}
                    </span>
                    {row.group && <span className="text-base text-quiet">{row.group}</span>}
                  </span>
                  <Total row={row} />
                  <span>{STATES[row.state]}</span>
                </button>
              </li>
            ))}
            {shown.length === 0 && <li className="px-4 py-3 text-quiet">{ofKind.length ? t("Nothing found.") : t("Nothing here yet.")}</li>}
          </ul>
        </>
      )}
      {open === "list" && <ListForm data={data} onClose={() => setOpen(null)} />}
      {open && open !== "list" && <OneThing key={`${open.kind}${open.id}`} row={open} data={data} onOpen={setOpen} onClose={() => setOpen(null)} />}
    </>
  );
}

const Total = ({ row }: { row: Row }) => (
  <span className="text-base">
    {row.contains.length > 0 && <span className="block font-semibold">{t("Contains {contains}", { contains: names(row.contains) })}</span>}
    {row.may.length > 0 && <span className="block">{t("May contain {may}", { may: names(row.may) })}</span>}
    {row.unknown.length > 0 && <span className="block text-quiet">{row.unknown.length > 5 ? t("{unknown} are not known", { unknown: row.unknown.length }) : t("Not known: {unknown}", { unknown: names(row.unknown) })}</span>}
    {!row.contains.length && !row.may.length && !row.unknown.length && <span className="block">{t("None of them")}</span>}
  </span>
);

function OneThing({ row, data, onOpen, onClose }: { row: Row; data: List; onOpen: (row: Row) => void; onClose: () => void }) {
  const me = useMe();
  const path = `allergens/${row.kind}/${row.id}`;
  const { data: full, error } = useLive<Full>(path);
  const [writes, setWrites] = useState(false);
  if (!full) {
    return (
      <Dialog title={row.name} onClose={onClose} wide>
        <Loading error={error} />
      </Dialog>
    );
  }
  const latest = full.versions[0];
  const declares = me.permissions.includes("declare_allergens");
  if (writes) return <SayForm row={full} latest={latest} path={path} data={data} onClose={() => setWrites(false)} />;
  return (
    <Dialog title={row.name} onClose={onClose} wide>
      <div className="grid gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <Total row={full} />
          {STATES[full.state]}
        </div>
        {full.made_of.length > 0 && (
          <section>
            <h3 className="mb-2 font-semibold">{t("Its ingredients")}</h3>
            <ul className="divide-y divide-line rounded-lg border border-line">
              {full.made_of.map((item) => (
                <li key={item.id}>
                  <button type="button" onClick={() => onOpen(item)} className="grid w-full items-center gap-x-4 px-3 py-2 text-left hover:bg-raised sm:grid-cols-[1fr_2fr_auto]">
                    <span className="font-medium">{item.name}</span>
                    <Total row={item} />
                    {STATES[item.state]}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {latest && me.permissions.includes("confirm_allergens") && full.state !== "old" && full.state !== "fine" && <Confirm key={latest.id} version={latest} state={full.state} today={data.today} />}
        {declares && (
          <Button kind={latest ? "plain" : "main"} className="justify-self-start" onClick={() => setWrites(true)}>
            {latest ? t("Write a new version") : full.made_of.length ? t("Add something to this") : t("Say what is in it")}
          </Button>
        )}
        {full.versions.length > 0 && (
          <section>
            <h3 className="mb-2 font-semibold">{t("What was said")}</h3>
            <ol className="grid gap-3">
              {full.versions.map((version, i) => (
                <li key={version.id} className={`rounded-lg border border-line p-3 text-base ${i ? "text-quiet" : ""}`}>
                  <p className="font-semibold">
                    {version.by ? `${version.by}, ${when(version.at)}` : when(version.at)}
                    {i ? "" : t(", the one that counts")}
                  </p>
                  {(["contains", "may", "no"] as Word[]).map((word) => {
                    const found = Object.keys(version.says).filter((code) => version.says[code] === word);
                    return found.length > 0 && <p key={word}>{`${WORDS[word]}: ${names(found)}`}</p>;
                  })}
                  {Object.keys(version.says).length === 0 && <p>{t("Nothing is known.")}</p>}
                  <p>
                    {said(version.source_name)}
                    {version.proof && `, ${version.proof}`}
                    {version.holds_until && t(". Holds until {holds_until}", { holds_until: dayName(version.holds_until) })}
                  </p>
                  {version.confirmed.map((one) => (
                    <p key={one.at}>
                      {t("Confirmed by {by}, {at}{look_again}", { by: one.by, at: when(one.at), look_again: one.look_again && t(", to look at again on {look_again}", { look_again: dayName(one.look_again) }) })}
                    </p>
                  ))}
                </li>
              ))}
            </ol>
          </section>
        )}
        <Button className="justify-self-end" onClick={onClose}>
          {t("Close")}
        </Button>
      </div>
    </Dialog>
  );
}

const WHY: Partial<Record<State, string>> = {
  changed: t("Its recipe, its supplier or its name changed since somebody looked."),
  due: t("The day to look again has come."),
};

function Confirm({ version, state, today }: { version: Version; state: State; today: string }) {
  const confirm = useAct((values: Record<string, string>) => post(`allergens/statements/${version.id}/confirm`, { looked: "looked" in values, look_again: values.look_again || null }));
  const [looked, setLooked] = useState(false);
  return (
    <Form className="grid gap-3 rounded-lg border border-accent p-3" onSubmit={(values) => confirm.mutate(values)}>
      <h3 className="font-semibold">{t("Confirm the newest version")}</h3>
      {WHY[state] && <p>{WHY[state]}</p>}
      <Check name="looked" label={t("I looked at where this comes from: {source_name}{proof}", { source_name: said(version.source_name).toLowerCase(), proof: version.proof ? `, ${version.proof}` : "" })} checked={looked} onChange={(event) => setLooked(event.target.checked)} />
      <Field label={t("Look at it again on (optional)")} name="look_again" type="date" min={today} error={confirm.error} />
      <Problem error={confirm.error} />
      <Button kind="main" type="submit" className="justify-self-start" disabled={!looked || confirm.isPending}>
        {t("Confirm")}
      </Button>
    </Form>
  );
}

const WORDS: Record<Word, string> = { contains: t("Contains"), may: t("May contain"), no: t("Does not contain") };

function SayForm({ row, latest, path, data, onClose }: { row: Full; latest?: Version; path: string; data: List; onClose: () => void }) {
  const [says, setSays] = useState<Record<string, Word>>(() => Object.fromEntries(Object.entries(latest?.says ?? {}).filter(([code]) => data.list.includes(code))));
  const save = useAct((values: Record<string, string>) => post(path, { after: latest?.id ?? null, says, source: values.source, proof: values.proof, holds_until: values.holds_until || null }), onClose);
  const set = (code: string, word: string) => {
    const { [code]: _, ...rest } = says;
    setSays(word ? { ...rest, [code]: word as Word } : rest);
  };
  return (
    <Dialog title={row.name} onClose={onClose} wide>
      <Form className="grid gap-5" onSubmit={(values) => save.mutate(values)}>
        {row.made_of.length > 0 && <p className="text-quiet">{t("What its ingredients contain is added by itself. Write down only what comes on top, such as the oil of a shared fryer.")}</p>}
        <ul className="divide-y divide-line">
          {data.list.map((code) => (
            <li key={code} className="flex flex-wrap items-center justify-between gap-3 py-2">
              <span className="font-medium">{allergenName(code)}</span>
              <select className="control w-auto" aria-label={allergenName(code)} value={says[code] ?? ""} onChange={(event) => set(code, event.target.value)}>
                <option value="">{t("Not known")}</option>
                {(Object.keys(WORDS) as Word[]).map((word) => (
                  <option key={word} value={word}>
                    {WORDS[word]}
                  </option>
                ))}
              </select>
            </li>
          ))}
        </ul>
        <div className="grid gap-4 sm:grid-cols-2">
          <Choice label={t("How do you know?")} name="source" defaultValue={latest?.source ?? "label"} error={save.error}>
            <option value="label">{t("It is on the label")}</option>
            <option value="supplier">{t("The supplier says so")}</option>
            <option value="check">{t("We checked it ourselves")}</option>
          </Choice>
          <Field label={t("Holds until (optional)")} name="holds_until" type="date" min={data.today} error={save.error} />
        </div>
        <Field label={t("Where can it be read? (optional)")} name="proof" maxLength={200} hint={t("Such as: label of lot 44, or the supplier's letter of May.")} error={save.error} />
        <p className="text-quiet">{t("A new version has to be confirmed by a Manager. “Does not contain” counts only after that.")}</p>
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

function ListForm({ data, onClose }: { data: List; onClose: () => void }) {
  const [chosen, setChosen] = useState(data.list.length ? data.list : data.starting);
  const [own, setOwn] = useState("");
  const all = [...data.starting, ...chosen.filter((code) => !data.starting.includes(code))];
  const save = useAct((values: Record<string, string>) => call("PUT", "allergens/list", { allergens: all.filter((code) => chosen.includes(code)), source: values.source }), onClose);
  const add = () => {
    if (own.trim() && !chosen.includes(own.trim())) setChosen([...chosen, own.trim()]);
    setOwn("");
  };
  return (
    <Dialog title={t("The allergens we look at")} onClose={onClose} wide>
      <Form className="grid gap-5" onSubmit={(values) => save.mutate(values)}>
        <div className="grid grid-cols-2 sm:grid-cols-3">
          {all.map((code) => (
            <Check key={code} label={allergenName(code)} checked={chosen.includes(code)} onChange={() => setChosen(chosen.includes(code) ? chosen.filter((one) => one !== code) : [...chosen, code])} />
          ))}
        </div>
        <div className="flex items-end gap-3">
          <Field label={t("Another one (optional)")} name="own" maxLength={40} value={own} onChange={(event) => setOwn(event.target.value)} />
          <Button onClick={add}>{t("Add")}</Button>
        </div>
        <Field label={t("Where does this list come from?")} name="source" defaultValue={data.source} maxLength={200} required={chosen.length > 0} hint={t("Such as: food labelling rules of FSSAI, and what our guests ask for.")} error={save.error} />
        {data.list.some((code) => !chosen.includes(code)) && <p>{t("What was said about the ones you take out is kept, but guests no longer see it.")}</p>}
        {chosen.length === 0 && <p>{t("With an empty list nothing about allergens is shown anywhere.")}</p>}
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

