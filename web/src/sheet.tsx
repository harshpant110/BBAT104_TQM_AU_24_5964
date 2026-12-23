import { type ReactNode, useEffect, useState } from "react";
import { call } from "./api";
import { useAct } from "./live";
import { Button, Check, Field, Mark, Problem, Rows, type Tone } from "./ui";

/* Spreadsheets: links to download one, and a form that shows what an uploaded one would change. */

export const linkLook = "inline-flex min-h-11 items-center rounded-md border border-line px-4 font-medium hover:bg-raised";

/** `all` is the address without its ending. Questions such as dates go in `query`. */
export function SheetLinks({ all, query = "", empty }: { all: string; query?: string; empty?: string }) {
  return (
    <div className="flex flex-wrap gap-2 print:hidden">
      {[
        ["xlsx", "Excel"],
        ["csv", "CSV"],
      ].map(([kind, name]) => (
        <a key={kind} href={`/api/${all}.${kind}${query && `?${query}`}`} className={linkLook}>
          {name}
        </a>
      ))}
      {empty && (
        <a href={`/api/${empty}`} className={linkLook}>
          Empty file with an example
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
const WHAT: Record<Reading["rows"][number]["what"], [string, Tone]> = { new: ["New", "good"], change: ["Changes", "accent"], same: ["As it is", "quiet"], problem: ["Problem", "bad"] };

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
        <Field label="File" name="file" type="file" accept=".xlsx,.csv" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        {children}
      </div>
      <Problem error={send.error} />
      {seen?.saved && (
        <p role="status" className="text-good">
          Done: {seen.new} new, {seen.changed} changed.{more?.(seen)}
        </p>
      )}
      {seen && !seen.saved && (
        <>
          <p className="mb-3">
            {seen.new} new, {seen.changed} changed, {seen.same} as they are{seen.problems > 0 && <span className="font-semibold text-bad">, {seen.problems} with a problem</span>}.{more?.(seen)}
          </p>
          <Rows
            head={["Line", thing, "", "What"]}
            empty="The file has no lines."
            rows={seen.rows
              .filter((row) => row.what !== "same")
              .toSorted((a, b) => Number(b.what === "problem") - Number(a.what === "problem"))
              .map((row) => [row.line, row.name, <Mark key="what" tone={WHAT[row.what][1]}>{WHAT[row.what][0]}</Mark>, row.text])}
          />
          {seen.problems > 0 && <Check label="Leave out the lines with a problem" checked={skip} onChange={(event) => setSkip(event.target.checked)} />}
          <Button kind="main" className="mt-4" disabled={!ready || send.isPending} onClick={() => send.mutate(true)}>
            {label}
          </Button>
        </>
      )}
    </>
  );
}
