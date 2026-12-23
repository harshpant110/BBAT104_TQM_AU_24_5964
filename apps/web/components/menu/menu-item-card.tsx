"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { cn } from "@/lib/utils";
import { MenuItemImage } from "./menu-item-image";
import { PauseBadge } from "./pause-badge";

/**
 * One dish on any ordering screen. With `onSelect` the whole card is the button (POS). Without it the card
 * carries its own `action` (guest screens) and lies on its side on phones, so descriptions and allergen
 * notes keep a readable width.
 */
export function MenuItemCard({
  name,
  imageUrl,
  isVeg,
  price,
  priceNote,
  description,
  pauseLabel,
  onSelect,
  action,
  children,
}: {
  name: string;
  imageUrl?: string | null;
  isVeg: boolean;
  price: string;
  priceNote?: string;
  description?: string | null;
  pauseLabel?: string;
  onSelect?: () => void;
  action?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const { t } = useI18n();
  const veg = t(isVeg ? "site.veg" : "site.nonVeg");
  const card = "flex h-full w-full min-w-0 overflow-hidden rounded-2xl border border-border bg-card text-left shadow-sm";
  const image = (
    <div className={cn("relative aspect-square shrink-0 self-start overflow-hidden", onSelect ? "w-full" : "w-28 rounded-xl sm:w-full sm:rounded-none")}>
      <MenuItemImage src={imageUrl} alt="" className={cn("absolute inset-0", pauseLabel && "opacity-50 grayscale")} iconClassName="h-8 w-8" />
      <VegMark isVeg={isVeg} label={veg} className="absolute start-2 top-2" />
      {onSelect && pauseLabel && (
        <span className="absolute inset-x-2 bottom-2 flex rounded-md bg-card">
          <PauseBadge label={pauseLabel} />
        </span>
      )}
    </div>
  );

  if (onSelect)
    return (
      <button
        type="button"
        title={name}
        aria-label={[name, price, veg, pauseLabel].filter(Boolean).join(", ")}
        disabled={!!pauseLabel}
        onClick={onSelect}
        className={cn(
          card,
          "touch-manipulation flex-col transition-all enabled:hover:-translate-y-0.5 enabled:hover:border-primary/50 enabled:hover:shadow-md enabled:active:scale-[0.97]",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed disabled:bg-muted/30",
        )}
      >
        {image}
        <span className="flex w-full min-w-0 flex-1 flex-col gap-1 p-2.5">
          <span className="line-clamp-2 min-h-[2.75em] text-sm font-medium leading-snug text-foreground [hyphens:auto] [overflow-wrap:break-word]">{name}</span>
          <span className="mt-auto flex items-baseline justify-between gap-2">
            <span className="text-base font-semibold tabular-nums text-foreground">{price}</span>
            {priceNote && <span className="truncate text-[11px] tabular-nums text-muted-foreground">{priceNote}</span>}
          </span>
          {children}
        </span>
      </button>
    );

  return (
    <article className={cn(card, "flex-row p-2.5 sm:flex-col sm:p-0")}>
      {image}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 ps-3 sm:p-3">
        <h3 className="text-base font-semibold leading-snug text-foreground [overflow-wrap:anywhere] sm:line-clamp-2" title={name}>{name}</h3>
        <PauseBadge label={pauseLabel} />
        {description && <Description text={description} />}
        {children}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="text-lg font-bold tabular-nums text-foreground">{price}</span>
          {action}
        </div>
      </div>
    </article>
  );
}

/** The usual square-and-dot food mark, with the words for people who cannot tell the colours apart. */
export function VegMark({ isVeg, label, className }: { isVeg: boolean; label: string; className?: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn("flex h-5 w-5 shrink-0 items-center justify-center rounded border-2 bg-card", isVeg ? "border-success" : "border-destructive", className)}
    >
      <span className={cn("h-2 w-2 rounded-full", isVeg ? "bg-success" : "bg-destructive")} />
    </span>
  );
}

// Two lines keep the cards even; a longer text opens on tap instead of being lost.
function Description({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const body = <span className={cn("text-sm leading-snug text-muted-foreground", !open && "line-clamp-2")}>{text}</span>;
  if (text.length <= 60) return <p className="flex">{body}</p>;
  return (
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-start text-start">
      {body}
    </button>
  );
}
