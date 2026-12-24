import { type ReactNode, useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { linkLook } from "./sheet";
import { Rows } from "./ui";
import { locale, t } from "./words";

const LINES = 50;

/** True while the page goes to paper. */
function usePrinting() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const before = () => flushSync(() => setOn(true));
    const after = () => setOn(false);
    addEventListener("beforeprint", before);
    addEventListener("afterprint", after);
    return () => {
      removeEventListener("beforeprint", before);
      removeEventListener("afterprint", after);
    };
  }, []);
  return on;
}

export function PrintButton() {
  return (
    <button type="button" className={`${linkLook} print:hidden`} onClick={() => print()}>
      {t("Print")}
    </button>
  );
}

type Plain = string | number | null | undefined;

/** A long table: find a line, sort by a column, and go through it fifty at a time. Paper gets every line that fits. */
export function Browse<R>({ head, right, rows, cells, plain, foot, empty }: { head: string[]; right?: number[]; rows: R[]; cells: (row: R) => ReactNode[]; plain: (row: R) => Plain[]; foot?: ReactNode[]; empty?: string }) {
  const [text, setText] = useState("");
  const [sort, setSort] = useState<{ by: number; down: boolean } | null>(null);
  const [page, setPage] = useState(0);
  const printing = usePrinting();
  const wanted = text.trim().toLowerCase();
  const found = wanted ? rows.filter((row) => plain(row).join(" ").toLowerCase().includes(wanted)) : rows;
  const sorted = sort
    ? found.toSorted((a, b) => {
        const [one, two] = [plain(a)[sort.by], plain(b)[sort.by]];
        if (one == null || two == null) return Number(one == null) - Number(two == null); // what is not known stands last
        const order = typeof one === "number" && typeof two === "number" ? one - two : String(one).localeCompare(String(two), locale, { numeric: true });
        return sort.down ? -order : order;
      })
    : found;
  const pages = Math.ceil(sorted.length / LINES);
  const at = Math.min(page, Math.max(pages - 1, 0));
  const arrow = (i: number) => (sort?.by === i ? (sort.down ? " ↓" : " ↑") : "");
  // The first tap puts the largest amount or the first name on top, the second turns it round, the third gives the first order back.
  const next = (i: number) => {
    const down = Boolean(right?.includes(i));
    setSort(sort?.by !== i ? { by: i, down } : sort.down === down ? { by: i, down: !down } : null);
    setPage(0);
  };
  return (
    <>
      {rows.length > 8 && (
        <input
          type="search"
          aria-label={t("Search these lines")}
          placeholder={t("Search these lines")}
          className="control mb-3 max-w-72 print:hidden"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setPage(0);
          }}
        />
      )}
      <Rows
        head={head.map((name, i) =>
          rows.length > 1 && name ? (
            <button key={i} type="button" className="hover:text-ink" aria-label={t("Sort by {name}", { name })} onClick={() => next(i)}>
              {name}
              {arrow(i)}
            </button>
          ) : (
            name
          ),
        )}
        right={right}
        rows={(printing ? sorted : sorted.slice(at * LINES, (at + 1) * LINES)).map(cells)}
        foot={wanted ? undefined : foot}
        empty={wanted ? t("No line fits.") : empty}
      />
      {pages > 1 && (
        <div className="mt-3 flex items-center gap-3 print:hidden">
          <button type="button" className={`${linkLook} disabled:opacity-50`} disabled={at === 0} onClick={() => setPage(at - 1)}>
            {t("Back")}
          </button>
          <p className="text-quiet">{t("Lines {from} to {to} of {all}", { from: at * LINES + 1, to: Math.min((at + 1) * LINES, sorted.length), all: sorted.length.toLocaleString(locale) })}</p>
          <button type="button" className={`${linkLook} disabled:opacity-50`} disabled={at === pages - 1} onClick={() => setPage(at + 1)}>
            {t("Next")}
          </button>
        </div>
      )}
    </>
  );
}
