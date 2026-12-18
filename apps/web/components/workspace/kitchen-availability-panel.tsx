"use client";

import { useRef, useState } from "react";
import type { MenuItemPauseDto } from "@nodedr-restaurant/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UtensilsCrossed } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PauseSalesDialog } from "@/components/menu/pause-sales-dialog";
import { useMenuPauseLabels } from "@/hooks/use-menu-pauses";
import { api, ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";
import { Panel } from "./shared";

interface KitchenDish {
  id: string;
  name: string;
  pausedUntil: string | null;
  category: { name: string } | null;
}

/**
 * RestroFlow KIT-016: the kitchen marks a dish unavailable (it disappears from
 * the POS, QR and website menus until the pause ends) and back. No prices shown.
 */
export function KitchenAvailabilityPanel({ branchId }: { branchId: string | null }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const q = useQuery({
    queryKey: ["menu", "kitchen-availability", branchId],
    queryFn: () => api.get<KitchenDish[]>(`/menu/kitchen/availability?branchId=${branchId}`),
    enabled: !!branchId,
    refetchInterval: 60_000,
  });
  const pause = useMutation({
    mutationFn: ({ id, change }: { id: string; change: MenuItemPauseDto }) =>
      api.patch(`/menu/kitchen/items/${id}/pause?branchId=${branchId}`, change),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["menu"] });
      setPausing(null);
    },
  });
  const labels = useMenuPauseLabels(q.data);
  const [find, setFind] = useState("");
  const [pausing, setPausing] = useState<KitchenDish | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const dishes = (q.data ?? []).filter((d) => d.name.toLowerCase().includes(find.trim().toLowerCase()));
  const pausedCount = (q.data ?? []).filter((d) => labels.has(d.id)).length;

  return (
    <Panel
      title={t("Dish availability")}
      icon={UtensilsCrossed}
      query={q}
      what={t("dishes")}
      isEmpty={(q.data?.length ?? 0) === 0}
      empty={t("No dishes are on the menu yet.")}
      action={pausedCount > 0 ? <Badge variant="destructive">{t("{count} unavailable", { count: pausedCount })}</Badge> : undefined}
    >
      <Input aria-label={t("Find a dish")} placeholder={t("Find a dish")} value={find} onChange={(e) => setFind(e.target.value)} className="mb-2" />
      {pause.error && !pausing && (
        <p role="alert" className="mb-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {pause.error instanceof ApiError ? pause.error.message : t("Something went wrong. Try again.")}
        </p>
      )}
      <ul className="flex max-h-72 flex-col divide-y divide-border/60 overflow-y-auto text-sm">
        {dishes.map((d) => {
          const label = labels.get(d.id);
          return (
            <li key={d.id} className="flex items-center justify-between gap-3 py-1.5" data-testid="kitchen-dish">
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-foreground">{d.name}</span>
                <span className="text-xs text-muted-foreground">{label ?? d.category?.name ?? ""}</span>
              </span>
              {label ? (
                <Button size="sm" variant="outline" disabled={pause.isPending} onClick={() => pause.mutate({ id: d.id, change: { resume: true } })}>
                  {t("Available again")}
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  className="border-destructive/40 text-destructive"
                  onClick={(e) => {
                    trigger.current = e.currentTarget;
                    pause.reset();
                    setPausing(d);
                  }}
                >
                  {t("Mark unavailable")}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {pausing && (
        <PauseSalesDialog
          itemName={pausing.name}
          pending={pause.isPending}
          triggerRef={trigger}
          error={pause.error instanceof ApiError ? pause.error.message : undefined}
          onClose={() => setPausing(null)}
          onPause={(change) => pause.mutate({ id: pausing.id, change })}
        />
      )}
    </Panel>
  );
}
