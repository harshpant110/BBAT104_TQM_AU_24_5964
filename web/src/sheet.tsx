import { type ReactNode, useEffect, useState } from "react";
import { call } from "./api";
import { useAct } from "./live";
import { Button, Check, Field, Mark, Problem, Rows, type Tone } from "./ui";
import { t } from "./words";

/* Spreadsheets: links to download one, and a form that shows what an uploaded one would change. */

export const linkLook = "inline-flex min-h-11 items-center rounded-md border border-line px-4 font-medium hover:bg-raised";

/** `all` is the address without its ending. Questions such as dates go in `query`. */
export function SheetLinks({ all, query = "", empty }: { all: string; query?: string; empty?: string }) {
  return (
    <div className="flex flex-wrap gap-2 print:hidden">
      {[
        ["xlsx", t("Excel")],
        ["csv", "CSV"],
      ].map(([kind, name]) => (
        <a key={kind} href={`/api/${all}.${kind}${query && `?${query}`}`} className={linkLook}>
          {name}
        </a>
      ))}
      {empty && (
        <a href={`/api/${empty}`} className={linkLook}>
          {t("Empty file with an example")}
        </a>
      )}
    </div>
  );
}

export type Reading = {
  rows: { line: number; name: string; what: "new" | "change" | "same" | "problem"; text: string }[];
  new: number;
  changed: number;
  same: number;
  problems: number;
  saved: boolean;
};
const WHAT: Record<Reading["rows"][number]["what"], [string, Tone]> = { new: [t("New"), "good"], change: [t("Changes"), "accent"], same: [t("As it is"), "quiet"], problem: [t("Problem"), "bad"] };

export function SheetUpload<R extends Reading>({ path, thing, label, more, children }: { path: string; thing: string; label: string; more?: (seen: R) => ReactNode; children?: ReactNode }) {
  const [file, setFile] = useState<File | null>(null);
  const [skip, setSkip] = useState(false);
  const [seen, setSeen] = useState<R | null>(null);
  const send = useAct((save: boolean) => call<R>("POST", `${path}${path.includes("?") ? "&" : "?"}save=${save}&skip_problems=${skip}`, file), setSeen);
  const { mutate } = send;
  useEffect(() => {
    setSeen(null);
    if (file) mutate(false); // another file, or another answer beside it: look again
  }, [file, path, mutate]);
  const ready = seen && !seen.saved && seen.new + seen.changed > 0 && (!seen.problems || skip);
  return (
    <>
      <div className="mb-5 grid max-w-2xl gap-4 sm:grid-cols-2">
        <Field label={t("File")} name="file" type="file" accept=".xlsx,.csv" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        {children}
      </div>
      <Problem error={send.error} />
      {seen?.saved && (
        <p role="status" className="text-good">
          {t("Done: {new} new, {changed} changed.", { new: seen.new, changed: seen.changed })}{more?.(seen)}
        </p>
      )}
      {seen && !seen.saved && (
        <>
          <p className="mb-3">
            {t("{new} new, {changed} changed, {same} as they are", { new: seen.new, changed: seen.changed, same: seen.same })}{seen.problems > 0 && <span className="font-semibold text-bad">{t(", {problems} with a problem", { problems: seen.problems })}</span>}.{more?.(seen)}
          </p>
          <Rows
            head={[t("Line"), thing, "", t("What")]}
            empty={t("The file has no lines.")}
            rows={seen.rows
              .filter((row) => row.what !== "same")
              .toSorted((a, b) => Number(b.what === "problem") - Number(a.what === "problem"))
              .map((row) => [row.line, row.name, <Mark key="what" tone={WHAT[row.what][1]}>{WHAT[row.what][0]}</Mark>, row.text])}
          />
          {seen.problems > 0 && <Check label={t("Leave out the lines with a problem")} checked={skip} onChange={(event) => setSkip(event.target.checked)} />}
          <Button kind="main" className="mt-4" disabled={!ready || send.isPending} onClick={() => send.mutate(true)}>
            {label}
          </Button>
        </>
      )}
    </>
  );
}

