import { Download, FileSpreadsheet } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { api, call } from "./api";
import { useAct } from "./live";
import { asButton, Button, Check, Dialog, Foot, Mark, Problem } from "./ui";
import { many, t } from "./words";

export const linkLook = "inline-flex min-h-8 items-center rounded-md border border-border px-4 font-medium hover:bg-secondary";

export type Reading = {
  rows: { line: number; name: string; what: "new" | "change" | "same" | "skipped" | "problem"; text: string }[];
  new: number;
  changed: number;
  same: number;
  problems: number;
  saved: boolean;
};

type Kind = "menu" | "items";
const IMPORTS: Record<Kind, { title: string; noun: string; key: string; needs: string; path: string }> = {
  menu: {
    title: t("Import menu items from CSV"),
    noun: t("menu items"),
    needs: t("Name, Category, Price, Food type"),
    path: "menu/file",
    key: t("Items are matched by code, or by name and category, so importing the same file again updates them instead of adding copies."),
  },
  items: {
    title: t("Import ingredients from CSV"),
    noun: t("ingredients"),
    needs: t("Name, Unit"),
    path: "stock/file",
    key: t(
      "Ingredients are matched by name. Opening stock is only applied to an ingredient that has no stock history, so a re-import never changes real counts.",
    ),
  },
};
type Import = Reading & { skipped: number; categories?: string[]; stations?: string[]; prices_wait?: number };
const FATE: Record<Import["rows"][number]["what"], string> = {
  new: t("New"),
  change: t("Update"),
  same: t("No change"),
  skipped: t("Skipped"),
  problem: t("Problem"),
};

function saveProblems(found: Import) {
  const cell = (text: string | number) =>
    `"${String(text)
      .replace(/^[=+\-@]/, "'$&")
      .replaceAll('"', '""')}"`;
  const lines = found.rows.filter((row) => row.what === "problem").map((row) => [row.line, row.name, row.text].map(cell).join(","));
  const url = URL.createObjectURL(new Blob([`﻿${["Line,Name,Problem", ...lines].join("\r\n")}`], { type: "text/csv" }));
  Object.assign(document.createElement("a"), { href: url, download: "import-errors.csv" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A filled-in file: what it would change, then the change. */
export function ImportDialog({ kind, onClose }: { kind: Kind; onClose: () => void }) {
  const { title, noun, key, needs, path } = IMPORTS[kind];
  const [file, setFile] = useState<File | null>(null);
  const [update, setUpdate] = useState(true);
  const [skip, setSkip] = useState(false);
  const [seen, setSeen] = useState<Import | null>(null);
  const send = useAct(
    ({ save, file, update }: { save: boolean; file: File; update: boolean }) =>
      call<Import>("POST", `${path}?save=${save}&update=${update}&skip_problems=${skip}`, file),
    setSeen,
  );
  const look = (file: File | null, update: boolean) => (
    setFile(file), setUpdate(update), setSeen(null), setSkip(false), send.reset(), file && send.mutate({ save: false, file, update })
  );
  const good = seen ? seen.new + seen.changed : 0;
  const problems = seen?.rows.filter((row) => row.what === "problem") ?? [];
  const rows = seen?.rows.filter((row) => row.what !== "problem") ?? [];
  const download = (more: string) => `${api}${kind === "menu" ? "menu/file.csv" : "stock/files/empty.csv"}?${more}`;
  const Problems = ({ label }: { label: string }) => (
    <Button size="small" className="self-start" onClick={() => saveProblems(seen!)}>
      <Download aria-hidden /> {label}
    </Button>
  );
  if (seen?.saved)
    return (
      <Dialog title={title} size="import" onClose={onClose}>
        <div role="status" className="mb-4 flex flex-col gap-3">
          <p className="font-medium">{t("Import finished.")}</p>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(
              [
                [seen.new, t("added")],
                [seen.changed, t("updated")],
                [seen.same + seen.skipped, t("unchanged")],
                [seen.problems, t("skipped (errors)")],
              ] as const
            ).map(([n, name]) => (
              <li key={name} className="rounded-lg bg-secondary p-3">
                <b className="block text-lg tabular-nums">{n}</b>
                {name}
              </li>
            ))}
          </ul>
          {Boolean(seen.prices_wait) && <p>{t("New prices wait for the Owner: {n}.", { n: seen.prices_wait! })}</p>}
          {seen.problems > 0 && <Problems label={t("Download the rows that were skipped")} />}
        </div>
        <Foot>
          <Button onClick={() => look(null, true)}>{t("Import another file")}</Button>
          <Button kind="main" onClick={onClose}>
            {t("Done")}
          </Button>
        </Foot>
      </Dialog>
    );
  return (
    <Dialog title={title} size="import" onClose={onClose}>
      <div className="mb-4 flex flex-col gap-4">
        <ol className="flex list-decimal flex-col gap-1 pl-5 text-muted-foreground [&_b]:font-medium [&_b]:text-foreground">
          <li>{t("Download the example file and open it in Excel, Google Sheets or LibreOffice.")}</li>
          <li>
            {t("Replace the sample rows with yours. Required columns:")} <b>{needs}</b>.
          </li>
          <li>
            {t("Save as")} <b>CSV</b> {t("and choose it below. You will see exactly what will change before anything is saved.")}
          </li>
        </ol>
        <p className="text-xs text-muted-foreground">{key}</p>
        <div className="flex flex-wrap gap-2">
          <a href={download("example=true")} className={asButton("plain", "small")}>
            <FileSpreadsheet aria-hidden /> {t("Download example file")}
          </a>
          <a href={download("empty=true")} className={asButton("ghost", "small")}>
            {t("Blank template")}
          </a>
          {kind === "menu" && (
            <Link to="/menu/photos" className={asButton("ghost", "small")}>
              {t("Add many photos")}
            </Link>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-2 font-medium">
            {t("CSV file")}
            <input
              key={String(seen === null && !file)}
              type="file"
              accept=".csv,.xlsx,text/csv"
              onChange={(event) => look(event.target.files?.[0] ?? null, update)}
              className="block w-full font-normal file:mr-3 file:rounded-lg file:border-0 file:bg-secondary file:px-3 file:py-2 file:text-sm file:font-medium file:text-foreground"
            />
          </label>
          <Check label={t("Update {noun} that already exist", { noun })} checked={update} onChange={(event) => look(file, event.target.checked)} />
        </div>
        <Problem error={send.error} />
        {send.isPending && !seen && (
          <p role="status" className="text-muted-foreground">
            {t("Checking the file…")}
          </p>
        )}
        {seen && (
          <section aria-label={t("What will happen")} className="flex flex-col gap-3">
            <ul className="flex flex-wrap gap-2">
              {[
                t("{n} new", { n: seen.new }),
                t("{n} to update", { n: seen.changed }),
                t("{n} unchanged", { n: seen.same }),
                ...(seen.skipped ? [t("{n} skipped", { n: seen.skipped })] : []),
              ].map((text) => (
                <li key={text}>
                  <Mark tone="quiet">{text}</Mark>
                </li>
              ))}
              <li>
                <Mark tone={problems.length ? "bad" : "quiet"}>{many(problems.length, "{n} row with a problem", "{n} rows with problems")}</Mark>
              </li>
            </ul>
            {(seen.categories?.length || seen.stations?.length) && (
              <div className="rounded-lg bg-secondary/60 p-3 text-xs">
                {Boolean(seen.categories?.length) && (
                  <p>
                    <b>{t("New categories will be created:")}</b> {seen.categories!.join(", ")}
                  </p>
                )}
                {Boolean(seen.stations?.length) && (
                  <p>
                    <b>{t("New kitchen stations will be created:")}</b> {seen.stations!.join(", ")}
                  </p>
                )}
                <p className="mt-1 text-muted-foreground">{t("Spot a typo? Fix the file and choose it again before importing.")}</p>
              </div>
            )}
            {problems.length > 0 && (
              <div role="alert" className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
                <p className="font-medium text-destructive">{t("Fix these rows in your file (line numbers match the spreadsheet):")}</p>
                <ul className="flex max-h-40 flex-col gap-1.5 overflow-y-auto text-xs">
                  {problems.slice(0, 50).map((row) => (
                    <li key={row.line}>
                      <b>{t("Line {line}", { line: row.line })}</b>
                      {row.name && ` · ${row.name}`}: {row.text}
                    </li>
                  ))}
                  {problems.length > 50 && <li>{t("…and {n} more. Download the full list.", { n: problems.length - 50 })}</li>}
                </ul>
                <Problems label={t("Download problem list")} />
                {good > 0 && (
                  <Check
                    label={many(
                      good,
                      "Import the {n} good row anyway and skip the ones with problems",
                      "Import the {n} good rows anyway and skip the ones with problems",
                    )}
                    checked={skip}
                    onChange={(event) => setSkip(event.target.checked)}
                  />
                )}
              </div>
            )}
            {rows.length > 0 && (
              <div className="max-h-48 overflow-auto rounded-lg border border-border">
                <table className="w-full text-xs">
                  <caption className="sr-only">{t("Rows that will be imported")}</caption>
                  <thead className="sticky top-0 bg-secondary text-left">
                    <tr className="*:px-2 *:py-1.5">
                      <th>{t("Line")}</th>
                      <th>{t("Name")}</th>
                      <th>{t("What happens")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, 200).map((row) => (
                      <tr key={row.line} className="border-t border-border align-top *:px-2 *:py-1">
                        <td className="text-muted-foreground tabular-nums">{row.line}</td>
                        <td className="break-words">{row.name}</td>
                        <td>
                          {FATE[row.what]}
                          {row.text && <span className="text-muted-foreground"> · {row.text}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {rows.length > 200 && (
              <p className="text-xs text-muted-foreground">
                {t("Showing the first {count} rows; all {total} will be processed.", { count: 200, total: seen.rows.length })}
              </p>
            )}
          </section>
        )}
      </div>
      <Foot>
        <Button onClick={onClose}>{t("Cancel")}</Button>
        <Button
          kind="main"
          disabled={!good || (problems.length > 0 && !skip) || send.isPending}
          onClick={() => file && send.mutate({ save: true, file, update })}
        >
          {send.isPending && seen ? t("Importing…") : good ? t("Import {n} {noun}", { n: good, noun }) : t("Import")}
        </Button>
      </Foot>
    </Dialog>
  );
}
