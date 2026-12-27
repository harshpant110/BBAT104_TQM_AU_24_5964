import type { ReactNode } from "react";
import { NavLink, useLocation } from "react-router";
import { api } from "./api";
import { Finder, type Found } from "./Finder";
import { useLive } from "./live";
import { useMe } from "./session";
import { asFile, Card, PageHead, useShown } from "./ui";
import { locale, t } from "./words";

/* What every stock screen shares: amounts, items, units, and the head of the page with its parts. Amounts travel as text, so no digit is lost. */

export type Unit = { name: string; factor: string };
export type StockItem = {
  id: number;
  name: string;
  code: string;
  unit: string;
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
  /** In how many recipes of dishes it is. */
  recipes: number;
  placed: { place_id: number; amount: string }[];
  cost?: string | null;
  value?: number | null;
};
export type Named = { id: number; name: string };
/** `costs`: a batch also counts labour and such. `untracked`: dishes nobody has said anything about, so selling them takes nothing out of stock. */
export type Stock = {
  items: StockItem[];
  places: Named[];
  suppliers: Named[];
  built_in_units: string[];
  today: string;
  costs: boolean;
  untracked: string[];
  low: number;
  waste_waits: number;
  expiring: number;
  drafts: number;
};

export const useStock = (query = "") => useLive<Stock>(`stock/items${query}`, { keep: true });

/** How a unit is written on the screen. */
export const unitName = (unit: string) => ({ l: "L", ml: "mL", piece: t("pcs"), dozen: t("doz."), pack: t("pack"), box: t("box") })[unit] ?? unit;
/** 1.500 becomes 1.5. Nothing known becomes a dash. */
export const num = (value: string | number | null | undefined) => (value == null ? "–" : Number(value).toLocaleString(locale, { maximumFractionDigits: 3 }));
export const signed = (value: string | number) => `${Number(value) > 0 ? "+" : ""}${num(value)}`;
export const amount = (value: string | number | null | undefined, unit: string) => (value == null ? "–" : `${num(value)} ${unitName(unit)}`);
/** What one unit costs. A gram can cost less than a paisa, so small prices show more digits. */
export const cost = (paise: string | number | null | undefined) =>
  paise == null
    ? t("Not known")
    : `₹${(Number(paise) / 100).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: Number(paise) < 100 ? 4 : 2 })}`;
/** Costs in tables stand without the sign of the rupee. */
export const bare = (paise: string | number | null | undefined) =>
  paise == null ? "–" : (Number(paise) / 100).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** PO-0042: how orders, receipts and such are called on paper. */
export const code = (kind: string, id: number) => `${kind}-${String(id).padStart(4, "0")}`;

export const WASTE_WHYS = [
  ["spoiled", t("Spoiled")],
  ["expired", t("Expired")],
  ["too_much", t("Over-prepared")],
  ["damaged", t("Dropped / damaged")],
  ["sent_back", t("Returned / plate waste")],
  ["trimmings", t("Preparation trim")],
  ["temperature", t("Temperature / storage issue")],
  ["mistake", t("Prep error")],
  ["other", t("Other")],
] as const;
export const whyName = (why: string) => WASTE_WHYS.find(([key]) => key === why)?.[1] ?? why;
export const SHIFTS = [
  ["Morning", t("Morning")],
  ["Afternoon", t("Afternoon")],
  ["Evening", t("Evening")],
  ["Night", t("Night")],
] as const;
export const GROUPS = [
  "Vegetables",
  "Fruits",
  "Dairy & eggs",
  "Meat & poultry",
  "Fish & seafood",
  "Rice, grains & flour",
  "Pulses & lentils",
  "Spices & masala",
  "Oils & fats",
  "Sauces & condiments",
  "Bakery",
  "Beverages",
  "Bar & liquor",
  "Packaging & takeaway",
  "Cleaning & hygiene",
  "Gas & fuel",
];
export const AREAS = ["Dry store", "Walk-in fridge", "Freezer", "Kitchen line", "Bar", "Dessert counter", "Dispatch / packing"];
/** The usual order of a kitchen, then by name. */
export const byRank = (list: string[]) => (a: string, b: string) => {
  const place = (name: string) => (list.indexOf(name) + list.length + 1) % (list.length + 1);
  return place(a) - place(b) || a.localeCompare(b);
};

const PARTS: [string, string, string?][] = [
  [t("Stock items"), "/inventory"],
  [t("Areas"), "/inventory/areas"],
  [t("Stock take"), "/inventory/stock-take"],
  [t("Shopping list"), "/inventory/shopping-list"],
  [t("Stock journal"), "/inventory/journal", "see_stock"],
  [t("Stock report"), "/inventory/stock-report"],
  [t("Dish recipes"), "/recipes"],
  [t("Production BOMs"), "/inventory/recipes"],
  [t("Yield analysis"), "/inventory/yield-analysis"],
  [t("Suppliers"), "/inventory/suppliers"],
  [t("Purchase Orders"), "/inventory/purchase-orders"],
  [t("Procurement"), "/inventory/procurement"],
  [t("Returns & prices"), "/inventory/purchase-returns"],
  [t("Transfers"), "/inventory/transfers"],
  [t("Waste"), "/inventory/waste", "see_stock"],
];

/** The frame of every page about stock but the first. */
export function StockPage({
  title = t("Inventory"),
  about = t("Stock, daily production, purchasing, and food waste"),
  side,
  oneLine,
  children,
}: {
  title?: string;
  about?: string;
  side?: ReactNode;
  oneLine?: boolean;
  children: ReactNode;
}) {
  const { permissions } = useMe();
  const { pathname } = useLocation();
  const row = useShown<HTMLElement>(pathname);
  const parts = [
    ...PARTS.filter(([, , needs = "manage_stock"]) => permissions.includes(needs)),
    ...(permissions.includes("declare_allergens") ? [[t("Allergen information"), "/allergens"]] : []),
  ];
  return (
    <div className="flex flex-col gap-6">
      <div className="-mb-6">
        <PageHead title={title} about={about} oneLine={oneLine}>
          {side}
        </PageHead>
      </div>
      <nav ref={row} aria-label={t("Inventory sections")} className="flex gap-1 overflow-x-auto border-b border-border print:hidden">
        {parts.map(([name, to]) => (
          <NavLink
            key={to}
            to={to!}
            aria-current={pathname === to ? "page" : undefined}
            end={to === "/inventory"}
            className="-mb-px border-b-2 border-transparent px-3 pb-3 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-foreground"
          >
            {name}
          </NavLink>
        ))}
      </nav>
      {children}
    </div>
  );
}

/** The card with the questions above a list. */
export const Asks = ({ className = "grid-cols-2 sm:grid-cols-3 lg:grid-cols-6", children }: { className?: string; children: ReactNode }) => (
  <Card className={`grid! print:hidden ${className}`}>{children}</Card>
);
/** A field with its name above it. The name belongs to whatever stands inside. */
export const Slot = ({ label, small, className = "", children }: { label: ReactNode; small?: boolean; className?: string; children: ReactNode }) => (
  <label className={`flex min-w-0 flex-col ${small ? "gap-1" : "gap-1.5"} ${className}`}>
    <span className={small ? "text-xs font-medium text-muted-foreground" : "text-sm leading-none font-medium"}>{label}</span>
    {children}
  </label>
);
export const DayAsk = ({ label, value, onChange, small }: { label: string; value: string; onChange: (day: string) => void; small?: boolean }) => (
  <Slot label={label} small={small}>
    <input type="date" className="control" value={value} onChange={(event) => onChange(event.target.value)} />
  </Slot>
);
export function PickAsk({
  label,
  value,
  options,
  all = t("All"),
  onChange,
}: {
  label: string;
  value: string;
  options: readonly (readonly [string | number, string])[];
  all?: string;
  onChange: (value: string) => void;
}) {
  return (
    <Slot label={label}>
      <select className="control" value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{all}</option>
        {options.map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </select>
    </Slot>
  );
}
export const CsvAsk = ({ path }: { path: string }) => (
  <div className="flex items-end">
    <a href={`${api}${path}`} download className={asFile}>
      {t("Export CSV")}
    </a>
  </div>
);
export const query = (values: Record<string, string | number | boolean | null | undefined>) =>
  new URLSearchParams(Object.entries(values).flatMap(([key, value]) => (value === "" || value == null ? [] : [[key, String(value)]]))).toString();

/** The day so many days before today, as the browser knows it. */
export function dayBefore(days: number) {
  const day = new Date(Date.now() - days * 86_400_000);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
}

export const itemsToFind = (items: StockItem[]): Found[] =>
  [...items]
    .sort((a, b) => Number(a.is_made) - Number(b.is_made) || a.name.localeCompare(b.name))
    .map((item) => ({
      value: String(item.id),
      name: item.name,
      hint: item.group,
      aside: amount(item.on_hand, item.unit),
      warn: Number(item.on_hand) <= 0,
      group: item.is_made ? t("Finished products") : t("Raw materials"),
    }));
export function UnitPick({ item, value, onChange, className = "" }: { item?: StockItem; value: string; onChange: (unit: string) => void; className?: string }) {
  return (
    <select
      aria-label={t("Unit")}
      className={`control ${className}`}
      disabled={!item}
      value={value || item?.unit || ""}
      onChange={(event) => onChange(event.target.value)}
    >
      {!item && <option value="">{t("Unit")}</option>}
      {item?.units.map((unit) => (
        <option key={unit.name} value={unit.name}>
          {unitName(unit.name)}
        </option>
      ))}
    </select>
  );
}
export const PlaceFind = ({
  label,
  id,
  places,
  value,
  onChange,
  empty,
  wrong,
}: {
  label?: string;
  id?: string;
  places: Named[];
  value: number | null;
  onChange: (id: number | null) => void;
  empty: string;
  wrong?: boolean;
}) => (
  <Finder
    label={label}
    id={id}
    value={value ? String(value) : ""}
    wrong={wrong}
    empty={empty}
    none={t("No place matches")}
    options={[{ value: "", name: empty }, ...places.map((place) => ({ value: String(place.id), name: place.name }))]}
    onChange={(found) => onChange(found ? Number(found) : null)}
  />
);
/** What was typed, in the item's own unit. */
export const inOwn = (item: StockItem, typed: string, unit: string) =>
  Number(typed) * Number(item.units.find((one) => one.name === (unit || item.unit))?.factor ?? 1);

/** Rows of the few items of an order, an offer or a request: what, how many, and perhaps the price of one. */
export type Bought = { key: number; item: string; amount: string; price: string };
let next = 1;
export const newBought = (): Bought => ({ key: next++, item: "", amount: "", price: "" });
