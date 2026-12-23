import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { type AuditPage, call } from "../api";
import { useMe } from "../session";
import { SheetLinks } from "../sheet";
import { Button, Choice, Field, Loading, PageHead, Problem, when } from "../ui";

export function AuditLog() {
  // Filters live in the address, so Back works and a view can be bookmarked.
  const [filters, setFilters] = useSearchParams();
  const log = useQuery({
    queryKey: ["audit", filters.toString()],
    queryFn: () => call<AuditPage>("GET", `audit?${filters}`),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
  const page = Number(filters.get("page") ?? 1);

  function change(name: string, value: string) {
    setFilters((current) => {
      const next = new URLSearchParams(current);
      if (name !== "page") next.delete("page");
      if (value) next.set(name, value);
      else next.delete(name);
      return next;
    });
  }

  const takes = useMe().permissions.includes("export_reports");
  const wanted = new URLSearchParams([...filters].filter(([name]) => name !== "page")).toString();
  if (!log.data) return <Loading error={log.error} />;
  const { entries, more, actions, people } = log.data;
  return (
    <>
      <PageHead title="Audit log">{takes && <SheetLinks all="audit/file" query={wanted} />}</PageHead>
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Choice label="Action" name="action" value={filters.get("action") ?? ""} onChange={(e) => change("action", e.target.value)}>
          <option value="">Everything</option>
          {actions.map((action) => (
            <option key={action.code} value={action.code}>
              {action.name}
            </option>
          ))}
        </Choice>
        <Choice label="Person" name="person" value={filters.get("person") ?? ""} onChange={(e) => change("person", e.target.value)}>
          <option value="">Everyone</option>
          {people.map((person) => (
            <option key={person.id} value={person.id}>
              {person.name}
            </option>
          ))}
        </Choice>
        <Field label="From" name="since" type="date" value={filters.get("since") ?? ""} onChange={(e) => change("since", e.target.value)} />
        <Field label="To" name="until" type="date" value={filters.get("until") ?? ""} onChange={(e) => change("until", e.target.value)} />
      </div>
      <Problem error={log.error} />
      {entries.length === 0 && <p className="text-quiet">Nothing matches these filters.</p>}
      <ol className="divide-y divide-line rounded-lg border border-line bg-panel empty:hidden">
        {entries.map((entry) => (
          <li key={entry.id} className="grid gap-x-6 px-4 py-3 md:grid-cols-[11rem_1fr]">
            <time dateTime={entry.at} className="text-base text-quiet">
              {when(entry.at)}
            </time>
            <div className="min-w-0">
              <p>
                <span className="font-semibold">{entry.action}</span>
                {entry.subject && <>: {entry.subject}</>}
              </p>
              {entry.reason && <p>Reason: {entry.reason}</p>}
              <p className="text-base text-quiet wrap-anywhere">
                {[entry.who && `${entry.who}, ${entry.role}`, describe(entry.details), entry.address && `from ${entry.address}`].filter(Boolean).join(" · ")}
              </p>
            </div>
          </li>
        ))}
      </ol>
      {(page > 1 || more) && (
        <div className="mt-4 flex items-center gap-3">
          <Button disabled={page <= 1} onClick={() => change("page", String(page - 1))}>
            Newer
          </Button>
          <Button disabled={!more} onClick={() => change("page", String(page + 1))}>
            Older
          </Button>
          <p className="text-quiet">Page {page}</p>
        </div>
      )}
    </>
  );
}

/** {"name": ["Old", "New"], "added": ["x"]} becomes "name: Old → New · added: x" */
function describe(details: Record<string, unknown>) {
  return Object.entries(details)
    .filter(([, value]) => !(Array.isArray(value) && value.length === 0))
    .map(([key, value]) => {
      const name = key.replaceAll("_", " ");
      if (!Array.isArray(value)) return `${name}: ${value}`;
      if (key === "added" || key === "removed") return `${name}: ${value.join(", ").replaceAll("_", " ")}`;
      return `${name}: ${value[0] || "empty"} → ${value[1] || "empty"}`;
    })
    .join(" · ");
}
