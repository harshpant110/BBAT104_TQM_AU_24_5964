import { cn } from "@/lib/utils";

/**
 * A figure that always fits its card. It is drawn at `max` rem and gets smaller only when the
 * whole number would not fit the width it has, down to 0.75rem; past that it wraps. No digit is ever hidden.
 */
export function FitValue({ value, max, className }: { value: string; max: number; className?: string }) {
  // 0.62em is about the width of a bold tabular digit, the widest thing these values hold a lot of.
  const fit = `calc(100cqi / ${(Math.max(value.length, 1) * 0.62).toFixed(2)})`;
  return (
    <span className="@container block w-full min-w-0">
      <span
        data-slot="fit-value"
        style={{ fontSize: `clamp(0.75rem, ${fit}, ${max}rem)` }}
        className={cn("block leading-tight tabular-nums [overflow-wrap:anywhere]", className)}
      >
        {value}
      </span>
    </span>
  );
}
