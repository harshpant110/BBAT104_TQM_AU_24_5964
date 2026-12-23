"use client";

import type { GuestBill } from "@nodedr-restaurant/types";
import { CustomerAllergens } from "@/components/allergens/customer-allergens";
import { Minus, Plus, Trash2 } from "lucide-react";
import { PauseBadge } from "@/components/menu/pause-badge";
import { useI18n } from "@/lib/i18n/context";
import type { BasketLine } from "@/lib/kiosk-basket";
import { IconButton } from "./kiosk-ui";

/** Basket rows with quantity steppers; `locked` freezes edits (submit in flight / outcome unknown). */
export function BasketLines({
  lines,
  bill,
  pauseLabels,
  fmt,
  locked,
  onChange,
}: {
  lines: BasketLine[];
  /** The same basket priced (basketBill), line by line in the same order. */
  bill: GuestBill;
  pauseLabels: ReadonlyMap<string, string>;
  fmt: (n: number) => string;
  locked: boolean;
  onChange: (key: string, delta: number) => void;
}) {
  const { t } = useI18n();
  return (
    <ul className="flex flex-col divide-y divide-border">
      {lines.map((l, n) => (
        <li key={l.key} className="flex flex-col gap-1.5 py-3.5">
          <div className="flex items-start justify-between gap-4">
            <p className="min-w-0 text-[1.15rem] font-semibold leading-snug [overflow-wrap:anywhere]">{l.name}</p>
            <p className="shrink-0 text-[1.15rem] font-bold tabular-nums">{fmt(bill.lines[n].amount)}</p>
          </div>
          {l.modifierLabel && <p className="text-[0.95rem] leading-snug text-muted-foreground">{l.modifierLabel}</p>}
          <CustomerAllergens information={l.allergenInformation} />
          <PauseBadge label={pauseLabels.get(l.menuItemId)} />
          <div className="flex items-center justify-between gap-3">
            <p className="text-[1rem] tabular-nums text-muted-foreground">{l.quantity} × {fmt(bill.lines[n].unitPrice)}</p>
            <div className="flex shrink-0 items-center gap-2">
              <IconButton
                label={l.quantity === 1 ? t("kiosk.basket.remove", { name: l.name }) : t("kiosk.basket.less", { name: l.name })}
                disabled={locked}
                onClick={() => onChange(l.key, -1)}
              >
                {l.quantity === 1 ? <Trash2 className="h-5 w-5" aria-hidden /> : <Minus className="h-5 w-5" aria-hidden />}
              </IconButton>
              <span className="w-8 text-center text-[1.35rem] font-bold tabular-nums" aria-live="polite">
                {l.quantity}
              </span>
              <IconButton label={t("kiosk.basket.more", { name: l.name })} disabled={locked || l.weightGrams != null || pauseLabels.has(l.menuItemId)} onClick={() => onChange(l.key, 1)}>
                <Plus className="h-5 w-5" aria-hidden />
              </IconButton>
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
