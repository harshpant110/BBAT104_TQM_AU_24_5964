import { useEffect, useId, useRef, useState } from "react";
import { dayName } from "./ui";
import { locale, t } from "./words";

const HIGH = 224;
const EDGE = { left: 48, right: 12, top: 8, bottom: 26 };
const FRAMED = { left: 48, right: 8, top: 8, bottom: 30 };
const short = (value: number) => new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(value);

/** Round steps for an axis that begins at 0: 1, 2 or 5 times a power of ten. */
function steps(top: number) {
  const rough = (top || 1) / 4;
  const ten = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].find((n) => n * ten >= rough)! * ten;
  return Array.from({ length: Math.ceil((top || 1) / step) + 1 }, (_, i) => i * step);
}

/** A soft line through all points that never swings above or below its neighbours. */
function curve(points: [number, number][]) {
  const slope = points.slice(1).map(([x, y], i) => (y - points[i]![1]) / (x - points[i]![0]));
  const lean = points.map((_, i) => {
    const [before, after] = [slope[i - 1], slope[i]];
    if (before === undefined || after === undefined) return before ?? after ?? 0;
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  });
  return points
    .map(([x, y], i) => {
      if (!i) return `M${x},${y}`;
      const [px, py] = points[i - 1]!;
      const third = (x - px) / 3;
      return `C${px + third},${py + lean[i - 1]! * third} ${x - third},${y - lean[i]! * third} ${x},${y}`;
    })
    .join("");
}

/** One figure per day as a line. Pointing at it, or the arrow keys, tell the figure of a day. Amounts are in rupees. `framed`: with both axes drawn. */
export function DayLine({
  label,
  days,
  colour,
  tell,
  framed,
}: {
  label: string;
  days: { day: string; value: number }[];
  colour: string;
  tell: (value: number) => string;
  framed?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [at, setAt] = useState<number | null>(null);
  const id = useId();
  useEffect(() => {
    const watch = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    if (box.current) watch.observe(box.current);
    return () => watch.disconnect();
  }, []);
  const marks = steps(Math.max(...days.map((one) => one.value), 0));
  const top = marks.at(-1)!;
  const edge = framed ? FRAMED : EDGE;
  const wide = Math.max(width - edge.left - edge.right, 1);
  const low = HIGH - edge.bottom;
  const x = (i: number) => edge.left + (days.length > 1 ? (i / (days.length - 1)) * wide : wide / 2);
  const y = (value: number) => low - (Math.max(value, 0) / top) * (low - edge.top);
  const every = Math.ceil(days.length / Math.max(Math.floor(wide / 64), 1));
  const shown = at === null ? null : days[at];
  const move = (by: number) => setAt((now) => Math.min(Math.max((now ?? days.length) + by, 0), days.length - 1));
  return (
    <div ref={box} className="relative h-56 w-full">
      <svg
        viewBox={`0 0 ${width} ${HIGH}`}
        className="h-56 w-full touch-pan-y outline-none"
        role="img"
        aria-label={label}
        aria-describedby={id}
        tabIndex={0}
        onPointerMove={(event) => {
          const { left } = event.currentTarget.getBoundingClientRect();
          setAt(Math.min(Math.max(Math.round(((event.clientX - left - edge.left) / wide) * (days.length - 1)), 0), days.length - 1));
        }}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={(event) => (event.key === "ArrowLeft" ? move(-1) : event.key === "ArrowRight" ? move(1) : null)}
      >
        {marks.map((mark) => (
          <g key={mark}>
            <line x1={edge.left} x2={width - edge.right} y1={y(mark)} y2={y(mark)} stroke="var(--border)" strokeDasharray="3 3" />
            <text x={edge.left - 8} y={y(mark)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
              {short(mark)}
            </text>
          </g>
        ))}
        {days.map((one, i) =>
          i % every === 0 ? (
            <text
              key={one.day}
              x={x(i)}
              y={framed ? low + 16 : HIGH - 8}
              textAnchor={i === 0 && !framed ? "start" : i === days.length - 1 ? "end" : "middle"}
              className="fill-muted-foreground text-[11px]"
            >
              {dayName(one.day, { day: "numeric", month: "short" })}
            </text>
          ) : null,
        )}
        {framed && (
          <path
            d={`M${edge.left},${edge.top}V${low}H${width - edge.right}${marks.map((mark) => `M${edge.left},${y(mark)}h-6`).join("")}${days.map((_, i) => (i % every ? "" : `M${x(i)},${low}v6`)).join("")}`}
            fill="none"
            stroke="var(--muted-foreground)"
          />
        )}
        {shown && <line x1={x(at!)} x2={x(at!)} y1={edge.top} y2={low} stroke="var(--muted-foreground)" strokeOpacity="0.4" />}
        <path d={curve(days.map((one, i) => [x(i), y(one.value)]))} fill="none" stroke={colour} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        {(shown || days.length === 1) && <circle cx={x(at ?? 0)} cy={y((shown ?? days[0]!).value)} r="4" fill={colour} stroke="var(--card)" strokeWidth="2" />}
      </svg>
      {shown && (
        <div
          role="status"
          className="pointer-events-none absolute top-2 z-10 rounded-lg bg-popover px-3 py-2 text-xs whitespace-nowrap shadow-md ring-1 ring-foreground/10"
          style={x(at!) > width / 2 ? { right: width - x(at!) + 12 } : { left: x(at!) + 12 }}
        >
          <span className="block text-muted-foreground">{dayName(shown.day, { weekday: "short", day: "numeric", month: "short" })}</span>
          <span className="font-semibold tabular-nums">{tell(shown.value)}</span>
        </div>
      )}
      <table id={id} className="sr-only">
        <caption>{label}</caption>
        <thead>
          <tr>
            <th scope="col">{t("Day")}</th>
            <th scope="col">{t("Amount")}</th>
          </tr>
        </thead>
        <tbody>
          {days.map((one) => (
            <tr key={one.day}>
              <td>{new Date(`${one.day}T12:00:00`).toLocaleDateString(locale)}</td>
              <td>{tell(one.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** What is most, as lying bars with their names before them. Pointing at a row tells its figure. */
export function LyingBars({ label, rows, tell }: { label: string; rows: { name: string; value: number }[]; tell: (value: number) => string }) {
  const top = steps(Math.max(...rows.map((row) => row.value), 0)).at(-1)!;
  return (
    <ul aria-label={label} className="flex flex-col text-[11px]" style={{ height: Math.max(120, rows.length * 30) }}>
      {rows.map((row) => (
        <li key={row.name} className="group relative flex min-h-0 flex-1 items-stretch pr-4 hover:bg-muted-foreground/10">
          <span className="flex w-[122px] shrink-0 items-center justify-end text-right leading-tight text-muted-foreground">
            <span className="line-clamp-2">{row.name}</span>
          </span>
          <span aria-hidden className="w-2 shrink-0 self-center border-t border-muted-foreground" style={{ marginLeft: 2, width: 6 }} />
          <span className="flex min-w-0 flex-1 items-center border-l border-muted-foreground">
            <span aria-hidden className="h-4/5 rounded-r bg-primary" style={{ width: `${(Math.max(row.value, 0) / top) * 100}%` }} />
          </span>
          <span className="sr-only group-hover:not-sr-only group-hover:pointer-events-none group-hover:absolute! group-hover:top-1/2 group-hover:right-6 group-hover:z-10 group-hover:-translate-y-1/2 group-hover:rounded-lg group-hover:bg-popover group-hover:px-3! group-hover:py-2! group-hover:text-xs group-hover:font-semibold group-hover:whitespace-nowrap group-hover:tabular-nums group-hover:shadow-md group-hover:ring-1 group-hover:ring-foreground/10">
            {tell(row.value)}
          </span>
        </li>
      ))}
    </ul>
  );
}
