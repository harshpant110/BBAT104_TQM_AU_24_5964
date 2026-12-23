"use client";

import { UserCog } from "lucide-react";
import { useState } from "react";
import { useFloors } from "@/hooks/use-tables";
import { useAssignWaiter, useWaiterCandidates } from "@/hooks/use-workspace";
import { useI18n } from "@/lib/i18n/context";
import { Panel, tableLabel } from "./shared";

/**
 * Which waiter looks after which table (tables.manage). The assignment
 * decides whose orders a waiter can see and who is told when food is ready.
 */
export function TableAssignmentsPanel({ branchId }: { branchId: string | null }) {
  const { t } = useI18n();
  const floors = useFloors(branchId);
  const waiters = useWaiterCandidates(branchId);
  const assign = useAssignWaiter(branchId);
  const [error, setError] = useState<string | null>(null);
  const tables = (floors.data ?? []).flatMap((f) => f.tables.map((x) => ({ ...x, floor: f.name })));
  const unassigned = tables.filter((x) => !x.assignedWaiter).length;

  return (
    <Panel
      title={t("Table assignments")}
      icon={UserCog}
      href="/tables"
      query={floors}
      what={t("tables")}
      isEmpty={tables.length === 0}
      empty={t("No tables are set up yet.")}
      action={unassigned > 0 ? <span className="text-xs text-warning">{t("{count} without a waiter", { count: unassigned })}</span> : undefined}
    >
      {error && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <ul className="flex max-h-72 flex-col divide-y divide-border/60 overflow-y-auto text-sm">
        {tables.map((x) => (
          <li key={x.id} className="flex items-center justify-between gap-3 py-1.5">
            <label htmlFor={`assign-${x.id}`} className="min-w-0 break-words text-foreground">
              {tableLabel(t, x, "")} <span className="text-xs text-muted-foreground">· {x.floor}</span>
            </label>
            <select
              id={`assign-${x.id}`}
              data-testid="assign-waiter"
              className="h-8 max-w-[55%] shrink-0 rounded-md border border-input bg-background px-2 text-sm"
              value={x.assignedWaiter?.id ?? ""}
              disabled={assign.isPending || !waiters.data}
              onChange={(e) => {
                setError(null);
                assign.mutate(
                  { tableId: x.id, waiterId: e.target.value || null },
                  { onError: () => setError(t("Could not change the waiter for {table}. Try again.", { table: tableLabel(t, x, "") })) },
                );
              }}
            >
              <option value="">{t("No waiter")}</option>
              {(waiters.data ?? []).map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
