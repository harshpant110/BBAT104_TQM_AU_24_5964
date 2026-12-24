import { type ReactNode, useId, useState } from "react";
import { newKey } from "./api";
import { useLive } from "./live";
import { Button } from "./ui";
import { t } from "./words";

/* What every stock screen shares: amounts, the list of items, and rows of items with an amount. Amounts travel as text, so no digit is lost. */

export type Unit = { name: string; factor: string };
export type StockItem = {
  id: number;
  name: string;
  code: string;
  unit: string;
  packs: { name: string; amount: string }[];
  units: Unit[];
  group: string;
  place_id: number | null;
  supplier_id: number | null;
  lowest: string | null;
  fill_to: string | null;
  look_above: string | null;
  is_made: boolean;
  keeps_days: number | null;
  is_active: boolean;
  on_hand: string;
  is_low: boolean;
  /** When it last moved. */
  last_at: string | null;
  placed: { place_id: number; amount: string }[];
  cost?: string | null;
  value?: number | null;
};
export type Named = { id: number; name: string };
export type Stock = { items: StockItem[]; places: Named[]; suppliers: Named[]; built_in_units: string[]; today: string; low: number; waste_waits: number; expiring: number; drafts: number };

export const useStock = (query = "") => useLive<Stock>(`stock/items${query}`, { keep: true });

/** 1.500 becomes 1.5. Nothing known becomes a dash. */
export const num = (value: string | number | null | undefined) => (value == null ? "–" : Number(value).toLocaleString("en-IN", { maximumFractionDigits: 3 }));
export const amount = (value: string | number | null | undefined, unit: string) => (value == null ? "–" : `${num(value)} ${unit}`);
/** What one unit costs. A gram can cost less than a paisa, so small prices show more digits. */
export const cost = (paise: string | number | null | undefined) =>
  paise == null ? t("Not known") : `₹${(Number(paise) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: Number(paise) < 100 ? 4 : 2 })}`;

export type Line = { key: string; item: StockItem; amount: string; unit: string } & Record<string, unknown>;
export const newLine = (item: StockItem, more: Record<string, unknown> = {}): Line => ({ key: newKey(), item, amount: "", unit: item.unit, ...more });

/** Finds an item by typing a part of its name or code. Enter takes the first. */
export function AddItem({ items, label = t("Add an item"), onPick }: { items: StockItem[]; label?: string; onPick: (item: StockItem) => void }) {
  const [text, setText] = useState("");
  const id = useId();
  const wanted = text.trim().toLowerCase();
  const found = wanted ? items.filter((item) => item.name.toLowerCase().includes(wanted) || item.code.toLowerCase() === wanted) : [];
  const shown = found.toSorted((a, b) => Number(b.name.toLowerCase().startsWith(wanted)) - Number(a.name.toLowerCase().startsWith(wanted))).slice(0, 8);
  const pick = (item: StockItem) => {
    onPick(item);
    setText("");
  };
  return (
    <div>
      <label htmlFor={id} className="mb-1 block font-medium">
        {label}
      </label>
      <input
        id={id}
        type="search"
        className="control max-w-md"
        placeholder={t("Type a part of its name")}
        autoComplete="off"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          if (shown[0]) pick(shown[0]);
        }}
      />
      {wanted && (
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={t("Found items")}>
          {shown.map((item) => (
            <Button key={item.id} onClick={() => pick(item)}>
              {item.name}
            </Button>
          ))}
          {!shown.length && <p className="text-quiet">{t("No item has this in its name.")}</p>}
        </div>
      )}
    </div>
  );
}

/** Rows of items, each with an amount in any unit that fits. `more` adds fields to a row, `note` a line below it. */
export function Lines({
  lines,
  items,
  onChange,
  label = t("Add an item"),
  start = {},
  amountName = t("Amount"),
  more,
  note,
}: {
  lines: Line[];
  items: StockItem[];
  onChange: (lines: Line[]) => void;
  label?: string;
  start?: Record<string, unknown> | ((item: StockItem) => Record<string, unknown>);
  amountName?: string;
  more?: (line: Line, change: (part: Partial<Line>) => void) => ReactNode;
  note?: (line: Line) => ReactNode;
}) {
  const change = (key: string, part: Partial<Line>) => onChange(lines.map((line) => (line.key === key ? ({ ...line, ...part } as Line) : line)));
  return (
    <div className="grid gap-3">
      {lines.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
          {lines.map((line) => (
            <li key={line.key} aria-label={line.item.name} className="px-4 py-3">
              <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
                <p className="w-full font-semibold sm:w-auto sm:min-w-40 sm:flex-1 sm:self-center">{line.item.name}</p>
                <Small label={amountName}>
                  <input className="control !w-28" inputMode="decimal" autoComplete="off" value={line.amount} onChange={(event) => change(line.key, { amount: event.target.value })} />
                </Small>
                <Small label={t("Unit")}>
                  <select className="control !w-auto min-w-24" value={line.unit} onChange={(event) => change(line.key, { unit: event.target.value })}>
                    {line.item.units.map((unit) => (
                      <option key={unit.name}>{unit.name}</option>
                    ))}
                  </select>
                </Small>
                {more?.(line, (part) => change(line.key, part))}
                <Button className="!px-3" aria-label={t("Remove {name}", { name: line.item.name })} onClick={() => onChange(lines.filter((one) => one !== line))}>
                  ×
                </Button>
              </div>
              {note?.(line)}
            </li>
          ))}
        </ul>
      )}
      {items.length > 0 && <AddItem items={items} label={label} onPick={(item) => onChange([...lines, newLine(item, typeof start === "function" ? start(item) : start)])} />}
    </div>
  );
}

/** A field with a small name above it, for rows. */
export function Small({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-0.5 block text-base text-quiet">{label}</span>
      {children}
    </label>
  );
}

export function PlacePick({ label, places, value, onChange, none = t("No place") }: { label: string; places: Named[]; value: number | null; onChange: (id: number | null) => void; none?: string }) {
  return (
    <Small label={label}>
      <select className="control !w-auto min-w-32" value={value ?? ""} onChange={(event) => onChange(event.target.value ? Number(event.target.value) : null)}>
        <option value="">{none}</option>
        {places.map((place) => (
          <option key={place.id} value={place.id}>
            {place.name}
          </option>
        ))}
      </select>
    </Small>
  );
}

/** What a row holds, the way the server wants it. */
export const sent = (line: Line) => ({ item_id: line.item.id, amount: line.amount.trim() || "0", unit: line.unit });

