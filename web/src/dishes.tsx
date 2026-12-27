/* What the waiter's screen and the guests' menu share: categories to jump to, and a dish with its choices. */
import { FileText, Minus, Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { type Dish, newKey } from "./api";
import { Button, Dialog, Foot, paise, rupees } from "./ui";
import { ours, t } from "./words";

/** What the kitchen declares, and who has to mind it. */
export const ALLERGENS: Record<string, [name: string, who: string]> = {
  gluten: ["Gluten", "for people with coeliac disease or a wheat allergy"],
  milk: ["Milk", "for people with a milk allergy or lactose intolerance"],
  eggs: ["Eggs", "for people with an egg allergy"],
  nuts: ["Tree nuts", "for people with an allergy to cashew, almond or other nuts"],
  peanuts: ["Peanuts", "for people with a peanut allergy"],
  soy: ["Soy", "for people with a soy allergy"],
  sesame: ["Sesame", "for people with a sesame allergy"],
  mustard: ["Mustard", "for people with a mustard allergy"],
  fish: ["Fish", "for people with a fish allergy"],
  shellfish: ["Shellfish", "for people with an allergy to prawns or crab"],
  molluscs: ["Molluscs", "for people with an allergy to squid or mussels"],
  celery: ["Celery", "for people with a celery allergy"],
  lupin: ["Lupin", "for people with a lupin allergy"],
  sulphites: ["Sulphites", "for people with asthma or a sulphite intolerance"],
};

let own: Record<string, string> = {}; // what the restaurant calls something else than we do, or added itself
export const ownAllergens = (names: Record<string, string>) => void (own = names);
export const allergenName = (code: string) => own[code] ?? t(ALLERGENS[code]?.[0] ?? code);
type Said = { allergens: string[]; may_contain: string[] };

export const SPICE = ["", "Mild", "Medium hot", "Very hot"];
export const DishFacts = ({ dish }: { dish: Dish }) => {
  const facts = [
    dish.is_vegan && t("Vegan"),
    dish.is_halal && t("Halal"),
    dish.is_gluten_free && t("Gluten-free"),
    dish.spice > 0 && t(SPICE[dish.spice]!),
    dish.calories !== null && t("{n} kcal", { n: dish.calories }),
  ].filter(Boolean);
  return facts.length > 0 && <span className="text-muted-foreground">{facts.join(", ")}</span>;
};

/** A dish the way someone chose it. */
export type Chosen = {
  quantity: number;
  options: number[];
  note: string;
  portion?: "half" | "own";
  /** The dishes picked for a set meal. One picked twice is listed twice. */
  picks?: number[];
  // Only staff can fill in the rest.
  portion_name?: string;
  portion_price?: number;
  gross_grams?: number;
  tare_grams?: number;
  course_id?: number;
  seat?: number;
  allergy?: string;
};

const kilos = (grams: number) => `${(grams / 1000).toFixed(3)} kg`;
const netGrams = (item: Chosen) => (item.gross_grams ?? 0) - (item.tare_grams ?? 0);
const optionsOf = (dish: Dish, item: Chosen) => dish.option_groups.flatMap((group) => group.options).filter((option) => item.options.includes(option.id));

/** What one line comes to before GST. The server works it out again. */
export function priceOf(dish: Dish | undefined, item: Chosen) {
  if (!dish) return 0;
  const base = dish.per_kilo
    ? Math.floor((dish.price * Math.max(0, netGrams(item)) + 500) / 1000)
    : item.portion === "own"
      ? (item.portion_price ?? 0)
      : item.portion === "half"
        ? (dish.half_price ?? dish.price)
        : dish.price;
  return (base + optionsOf(dish, item).reduce((sum, option) => sum + option.price, 0)) * item.quantity;
}

/** Everything that was chosen, in words. */
export function choicesOf(dish: Dish | undefined, item: Chosen) {
  if (!dish) return "";
  const picks = dish.parts.flatMap((part) => {
    const n = item.picks?.filter((id) => id === part.dish_id).length ?? 0;
    return n > 1 ? [`${n} × ${part.name}`] : n ? [part.name] : [];
  });
  return [
    item.portion === "half" && t("half"),
    item.portion === "own" && item.portion_name,
    dish.per_kilo && kilos(netGrams(item)),
    ...optionsOf(dish, item).map((option) => option.name),
    ...picks,
  ]
    .filter(Boolean)
    .join(", ");
}

/** Whether something has to be chosen or could be, so one tap is not enough to add it. */
export const hasChoices = (dish: Dish) => dish.option_groups.length > 0 || dish.half_price !== null || dish.per_kilo || dish.picks_max !== null;

export const priceTag = (dish: Dish) =>
  dish.per_kilo
    ? t("{price} a kilo", { price: rupees(dish.price) })
    : dish.half_price !== null
      ? t("{price}, half {half}", { price: rupees(dish.price), half: rupees(dish.half_price) })
      : rupees(dish.price);

/** One more on the list, or the same line with a higher number. */
export function put<T extends Chosen & { id: string; dish_id: number }>(
  items: T[],
  dish: Dish,
  chosen: Chosen,
  most: number,
): (T | (Chosen & { id: string; dish_id: number }))[] {
  const known = ({ quantity: _, ...rest }: Chosen) => JSON.stringify(Object.entries(rest).toSorted(([a], [b]) => (a < b ? -1 : 1)));
  const same = dish.per_kilo ? undefined : items.find(({ id: _, dish_id, ...item }) => dish_id === dish.id && known(item) === known(chosen));
  if (same) return items.map((item) => (item === same ? { ...item, quantity: Math.min(most, item.quantity + chosen.quantity) } : item));
  return [...items, { id: newKey(), dish_id: dish.id, ...chosen }];
}

/** What has been chosen for a dish so far, and what is still missing. */
export function usePicks(dish: Dish) {
  const [portion, setPortion] = useState<"" | "half" | "own">("");
  const [picks, setPicks] = useState<number[]>([]);
  const [options, setOptions] = useState(() =>
    dish.option_groups.flatMap((group) => group.options.filter((option) => option.is_usual).map((option) => option.id)),
  );
  const taken = (group: Dish["option_groups"][number]) => group.options.filter((option) => options.includes(option.id)).length;
  const flip = (group: Dish["option_groups"][number], id: number) => {
    const others = options.filter((one) => group.pick_max > 1 || !group.options.some((option) => option.id === one));
    setOptions(options.includes(id) ? options.filter((one) => one !== id) : group.pick_max > 1 && taken(group) >= group.pick_max ? options : [...others, id]);
  };
  const open = dish.option_groups.find((one) => taken(one) < one.pick_min);
  const chosen: Chosen = {
    quantity: 1,
    note: "",
    options: options.toSorted((a, b) => a - b),
    ...(portion && { portion }),
    ...(dish.picks_max !== null && { picks: picks.toSorted((a, b) => a - b) }),
  };
  return {
    portion,
    setPortion,
    picks,
    setPicks,
    options,
    flip,
    chosen,
    missing: picks.length < (dish.picks_min ?? 0) ? { min: dish.picks_min!, name: dish.name } : open && { min: open.pick_min, name: open.name },
    /** Everything that has its own allergens: the dish and what was chosen for it. */
    said: [dish, ...optionsOf(dish, chosen), ...dish.parts.filter((part) => dish.picks_max === null || picks.includes(part.dish_id))] as Said[],
  };
}

/** What is still to be chosen for a dish: portion, weight, the parts of a meal, options, and at the till who it is for. */
/** `Contents` shows what is in the dish: the site has its own wording for guests. */
export function PickDish({
  dish,
  staff,
  Contents = Declared,
  onClose,
  onAdd,
}: {
  dish: Dish;
  staff?: { seats: boolean };
  Contents?: (props: { of: Said[] }) => ReactNode;
  onClose: () => void;
  onAdd: (chosen: Chosen) => void;
}) {
  const { portion, setPortion, picks, setPicks, options, flip, missing, said, ...rest } = usePicks(dish);
  const [own, setOwn] = useState({ name: "", price: "" });
  const [weight, setWeight] = useState({ gross: "", tare: "" });
  const [guest, setGuest] = useState({ seat: "", allergy: "" });
  const [problem, setProblem] = useState("");
  const net = (Number(weight.gross) || 0) - (Number(weight.tare) || 0);
  const chosen: Chosen = {
    ...rest.chosen,
    ...(portion === "own" && { portion_name: own.name.trim() || ours("Custom"), portion_price: paise(own.price) ?? 0 }),
    ...(dish.per_kilo && { gross_grams: Number(weight.gross) || 0, tare_grams: Number(weight.tare) || 0 }),
    ...(Number(guest.seat) > 0 && { seat: Number(guest.seat) }),
    ...(guest.allergy.trim() && { allergy: guest.allergy.trim() }),
  };
  const add = () => {
    if (dish.per_kilo && net <= 0) return setProblem(t("Enter a weight in grams"));
    if (portion === "own" && !paise(own.price)) return setProblem(ours("Enter a price for the custom portion"));
    if (missing) return setProblem(ours("Choose at least {min} option(s) for {name}", missing));
    onAdd(chosen);
  };
  const tile = (on: boolean) =>
    `rounded-lg border px-3 py-2 text-sm transition-colors ${on ? "border-primary bg-accent text-accent-foreground" : "border-border hover:bg-secondary"}`;
  const portions = [["half", t("Half"), dish.half_price], ["", t("Full"), dish.price], ...(staff ? [["own", ours("Custom"), null] as const] : [])] as const;
  return (
    <Dialog title={dish.name} onClose={onClose}>
      <div className="flex flex-col gap-5 py-2">
        <Contents of={said} />
        {dish.half_price !== null && !dish.per_kilo && (
          <Part title={t("Portion")}>
            <div role="group" aria-label={t("Portion")} className={`grid gap-2 ${staff ? "grid-cols-3" : "grid-cols-2"}`}>
              {portions.map(([value, name, price]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={portion === value}
                  onClick={() => setPortion(value)}
                  className={`flex flex-col items-center ${tile(portion === value)}`}
                >
                  {name}
                  {price !== null && <span className="text-xs text-muted-foreground tabular-nums">{rupees(price)}</span>}
                </button>
              ))}
            </div>
            {portion === "own" && (
              <div className="grid grid-cols-[1fr_7rem] gap-2">
                <input
                  className="control"
                  aria-label={ours("Custom portion label")}
                  placeholder={ours("Label, e.g. Quarter")}
                  maxLength={40}
                  value={own.name}
                  onChange={(event) => setOwn({ ...own, name: event.target.value })}
                />
                <input
                  className="control"
                  aria-label={t("Price")}
                  placeholder={t("Price")}
                  inputMode="decimal"
                  value={own.price}
                  onChange={(event) => setOwn({ ...own, price: event.target.value })}
                />
              </div>
            )}
          </Part>
        )}
        {dish.per_kilo && (
          <Part title={t("Weight (grams)")}>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ["gross", t("Gross (grams)")],
                  ["tare", t("Tare (grams)")],
                ] as const
              ).map(([field, name]) => (
                <input
                  key={field}
                  className="control"
                  aria-label={name}
                  placeholder={name}
                  inputMode="numeric"
                  value={weight[field]}
                  onChange={(event) => setWeight({ ...weight, [field]: event.target.value.replace(/\D/g, "") })}
                />
              ))}
            </div>
            {net > 0 && (
              <p className="text-xs text-muted-foreground tabular-nums">
                {t("{weight} × {price}/kg = {amount}", { weight: kilos(net), price: rupees(dish.price), amount: rupees(priceOf(dish, chosen)) })}
              </p>
            )}
          </Part>
        )}
        {dish.picks_max !== null && (
          <Part title={dish.name} side={<span aria-live="polite">{t("{count} of {max} selected", { count: picks.length, max: dish.picks_max })}</span>}>
            {dish.parts.map((part) => {
              const n = picks.filter((id) => id === part.dish_id).length;
              return (
                <div key={part.dish_id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{part.name}</span>
                    {!part.is_available && <span className="block text-xs font-medium text-destructive">{t("Not available")}</span>}
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    <Button
                      className="size-11! px-0!"
                      aria-label={t("Remove one {name}", { name: part.name })}
                      disabled={!n}
                      onClick={() => setPicks(picks.toSpliced(picks.indexOf(part.dish_id), 1))}
                    >
                      <Minus />
                    </Button>
                    <span className="w-8 text-center text-sm tabular-nums" aria-label={t("Quantity")}>
                      {n}
                    </span>
                    <Button
                      className="size-11! px-0!"
                      aria-label={t("Add one {name}", { name: part.name })}
                      disabled={!part.is_available || picks.length >= dish.picks_max!}
                      onClick={() => setPicks([...picks, part.dish_id])}
                    >
                      <Plus />
                    </Button>
                  </span>
                </div>
              );
            })}
          </Part>
        )}
        {staff && (
          <Part title={ours("Diner")}>
            <div className={staff.seats ? "grid grid-cols-[7rem_1fr] gap-2" : "grid"}>
              {staff.seats && (
                <input
                  className="control"
                  aria-label={ours("Seat (optional)")}
                  placeholder={ours("Seat (optional)")}
                  inputMode="numeric"
                  maxLength={2}
                  value={guest.seat}
                  onChange={(event) => setGuest({ ...guest, seat: event.target.value.replace(/\D/g, "") })}
                />
              )}
              <input
                className="control"
                aria-label={ours("Allergy note (optional)")}
                placeholder={ours("Allergy note (optional)")}
                maxLength={200}
                value={guest.allergy}
                onChange={(event) => setGuest({ ...guest, allergy: event.target.value })}
              />
            </div>
          </Part>
        )}
        {dish.option_groups.map((group) => (
          <Part key={group.id} title={group.name} side={group.pick_max === 1 ? t("Choose 1") : t("Choose up to {max}", { max: group.pick_max })}>
            {group.options.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={options.includes(option.id)}
                onClick={() => flip(group, option.id)}
                className={`flex items-center justify-between ${tile(options.includes(option.id))}`}
              >
                {option.name}
                {option.price > 0 && <span className="text-xs text-muted-foreground">+{rupees(option.price)}</span>}
              </button>
            ))}
          </Part>
        ))}
        {problem && (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {problem}
          </p>
        )}
      </div>
      <Foot>
        <Button kind="main" onClick={add}>
          {t("Add to cart")}
        </Button>
      </Foot>
    </Dialog>
  );
}

const Part = ({ title, side, children }: { title: string; side?: ReactNode; children: ReactNode }) => (
  <section aria-label={title} className="flex flex-col gap-2">
    <div className="flex items-center justify-between">
      <h3 className="text-sm font-medium">{title}</h3>
      {side && <span className="text-xs text-muted-foreground">{side}</span>}
    </div>
    <div className="flex flex-col gap-1.5">{children}</div>
  </section>
);

/** Only what the kitchen declared, in one box. */
function Declared({ of: from }: { of: Said[] }) {
  const contains = [...new Set(from.flatMap((one) => one.allergens))];
  const may = [...new Set(from.flatMap((one) => one.may_contain))].filter((code) => !contains.includes(code));
  if (!contains.length && !may.length) return null;
  return (
    <div className="flex items-start gap-2 rounded-xl border border-border bg-secondary/40 p-3 text-xs">
      <FileText className="size-4 shrink-0" aria-hidden />
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {[...contains.map((code) => [code, t("Contains")] as const), ...may.map((code) => [code, t("May contain")] as const)].map(([code, how]) => (
          <li key={code}>
            <span className="font-medium">{allergenName(code)}</span>: {how}
          </li>
        ))}
      </ul>
    </div>
  );
}
