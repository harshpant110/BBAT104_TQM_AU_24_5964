/* What the waiter's screen and the guests' menu share: categories to jump to, and a dish with its choices. */
import { useEffect, useRef, useState } from "react";
import { type Dish, type Menu, type Named, newKey } from "./api";
import { Button, Check, Choice, Dialog, Field, FoodMark, MoneyField, paise, rupees, Segments, Stepper } from "./ui";
import { ours, t } from "./words";

export function CategoryBar({ categories }: { categories: Menu["categories"] }) {
  const [current, setCurrent] = useState(categories[0]?.id);
  const bar = useRef<HTMLDivElement>(null);
  const tapped = useRef(0);
  useEffect(() => {
    // The category whose heading was the last to pass under the bar.
    const look = () => {
      // A category near the end cannot scroll all the way up. After a tap, the tapped one stays marked.
      if (Date.now() - tapped.current < 1000) return;
      const passed = categories.filter((category) => (document.getElementById(`category-${category.id}`)?.getBoundingClientRect().top ?? 1e9) < 160);
      setCurrent((passed.at(-1) ?? categories[0])?.id);
    };
    addEventListener("scroll", look, { passive: true });
    return () => removeEventListener("scroll", look);
  }, [categories]);
  useEffect(() => {
    const chip = bar.current?.querySelector<HTMLElement>("[aria-current]");
    if (chip && bar.current) bar.current.scrollTo({ left: document.dir === "rtl" ? chip.offsetLeft + chip.offsetWidth + 60 - bar.current.clientWidth : chip.offsetLeft - 60, behavior: "smooth" });
  }, [current]);
  return (
    <div ref={bar} role="navigation" aria-label={t("Categories")} className="relative mt-2 flex gap-1 overflow-x-auto">
      {categories.map((category) => (
        <button
          key={category.id}
          type="button"
          aria-current={category.id === current || undefined}
          onClick={() => {
            tapped.current = Date.now();
            setCurrent(category.id);
            document.getElementById(`category-${category.id}`)?.scrollIntoView({ behavior: "smooth" });
          }}
          className="min-h-10 rounded-md px-3 font-medium whitespace-nowrap text-quiet hover:bg-raised aria-[current]:bg-raised aria-[current]:text-accent"
        >
          {category.name}
        </button>
      ))}
    </div>
  );
}

export function DishPhoto({ dish, className = "size-16" }: { dish: { photo: string | null; name: string }; className?: string }) {
  if (!dish.photo) return null;
  return <img src={dish.photo} alt="" loading="lazy" className={`${className} aspect-square shrink-0 rounded-md object-cover`} />;
}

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

/** One the restaurant added itself has its name as the code. */
export const allergenName = (code: string) => t(ALLERGENS[code]?.[0] ?? code);
type Said = { allergens: string[]; may_contain: string[] };

/** The allergens of a dish together with those of the chosen options. Nothing declared shows nothing. */
function Contains({ from }: { from: Said[] }) {
  const contains = [...new Set(from.flatMap((one) => one.allergens))];
  const may = [...new Set(from.flatMap((one) => one.may_contain))].filter((code) => !contains.includes(code));
  const list = (title: string, codes: string[]) =>
    codes.length > 0 && (
      <section aria-label={title}>
        <h3 className="mb-1 font-semibold">{title}</h3>
        <ul className="grid gap-1">
          {codes.map((code) => (
            <li key={code}>
              {allergenName(code)} {ALLERGENS[code] && <span className="text-quiet">{t(ALLERGENS[code][1])}</span>}
            </li>
          ))}
        </ul>
      </section>
    );
  if (!contains.length && !may.length) return null;
  return (
    <div className="grid gap-3 rounded-md border border-line p-3">
      {list(t("Contains"), contains)}
      {list(t("May contain"), may)}
    </div>
  );
}

export const SPICE = ["", "Mild", "Medium hot", "Very hot"];
export const DishFacts = ({ dish }: { dish: Dish }) => {
  const facts = [
    dish.is_vegan && t("Vegan"),
    dish.is_halal && t("Halal"),
    dish.is_gluten_free && t("Gluten-free"),
    dish.spice > 0 && t(SPICE[dish.spice]!),
    dish.calories !== null && t("{n} kcal", { n: dish.calories }),
  ].filter(Boolean);
  return facts.length > 0 && <span className="text-quiet">{facts.join(", ")}</span>;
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
  dish.per_kilo ? t("{price} a kilo", { price: rupees(dish.price) }) : dish.half_price !== null ? t("{price}, half {half}", { price: rupees(dish.price), half: rupees(dish.half_price) }) : rupees(dish.price);

/** One more on the list, or the same line with a higher number. */
export function put<T extends Chosen & { id: string; dish_id: number }>(items: T[], dish: Dish, chosen: Chosen, most: number): (T | (Chosen & { id: string; dish_id: number }))[] {
  const known = ({ quantity: _, ...rest }: Chosen) => JSON.stringify(Object.entries(rest).toSorted(([a], [b]) => (a < b ? -1 : 1)));
  const same = dish.per_kilo ? undefined : items.find(({ id: _, dish_id, ...item }) => dish_id === dish.id && known(item) === known(chosen));
  if (same) return items.map((item) => (item === same ? { ...item, quantity: Math.min(most, item.quantity + chosen.quantity) } : item));
  return [...items, { id: newKey(), dish_id: dish.id, ...chosen }];
}

type DishDialogProps = {
  dish: Dish;
  note?: string;
  most?: number;
  /** What only staff can choose: another portion, the course, the seat. */
  staff?: { courses: Named[]; seats: boolean };
  onClose: () => void;
  onAdd?: (chosen: Chosen) => void;
};
/** A dish with everything about it. Without `onAdd` it can only be read. */
export function DishDialog({ dish, note: noteLabel = t("Note for the kitchen (optional)"), most = 99, staff, onClose, onAdd }: DishDialogProps) {
  const [quantity, setQuantity] = useState(1);
  const [picked, setPicked] = useState<number[]>(() => dish.option_groups.flatMap((one) => one.options.filter((option) => option.is_usual).map((option) => option.id)));
  const [note, setNote] = useState("");
  const [portion, setPortion] = useState<"" | "half" | "own">("");
  const [portionName, setPortionName] = useState("");
  const [portionPrice, setPortionPrice] = useState("");
  const [gross, setGross] = useState("");
  const [tare, setTare] = useState("");
  const [picks, setPicks] = useState<number[]>([]);
  const [course, setCourse] = useState("");
  const [seat, setSeat] = useState("");
  const byWeight = dish.per_kilo && Boolean(staff);
  const chosen: Chosen = {
    quantity: byWeight ? 1 : quantity,
    options: picked.toSorted((a, b) => a - b),
    note: note.trim(),
    ...(portion && { portion }),
    ...(portion === "own" && { portion_name: portionName.trim(), portion_price: paise(portionPrice) ?? 0 }),
    ...(byWeight && { gross_grams: Number(gross) || 0, tare_grams: Number(tare) || 0 }),
    ...(dish.picks_max !== null && { picks: picks.toSorted((a, b) => a - b) }),
    ...(course && { course_id: Number(course) }),
    ...(seat && { seat: Number(seat) }),
  };
  const group = dish.option_groups.find((one) => one.options.filter((option) => picked.includes(option.id)).length < one.pick_min);
  const missing =
    byWeight && netGrams(chosen) <= 0
      ? t("Enter the weight")
      : portion === "own" && (!chosen.portion_name || !chosen.portion_price)
        ? ours("Name the portion and its price")
        : group
          ? t("Choose {what}", { what: group.name })
          : picks.length < (dish.picks_min ?? 0)
            ? t("Choose {n} more", { n: dish.picks_min! - picks.length })
            : "";
  const said: Said[] = [
    dish,
    ...(onAdd ? optionsOf(dish, chosen) : dish.option_groups.flatMap((one) => one.options)),
    ...dish.parts.filter((part) => dish.picks_max === null || !onAdd || picks.includes(part.dish_id)),
  ];
  return (
    <Dialog title={dish.name} onClose={onClose}>
      <div className="grid gap-5">
        {dish.photo && !onAdd && <img src={dish.photo} alt="" className="aspect-[4/3] w-full rounded-md object-cover" />}
        <p className="flex flex-wrap items-center gap-2">
          <FoodMark type={dish.food_type} />
          <span className="tabular-nums">{priceTag(dish)}</span>
          <DishFacts dish={dish} />
        </p>
        {dish.description && <p className="text-quiet"><bdi>{dish.description}</bdi></p>}
        {dish.per_kilo && !staff && <p>{t("Sold by weight. Please order it with our staff.")}</p>}
        {onAdd && !dish.per_kilo && (dish.half_price !== null || staff) && (
          <Portions dish={dish} own={Boolean(staff)} value={portion} onChange={setPortion} />
        )}
        {portion === "own" && (
          <div className="grid grid-cols-2 gap-4">
            <Field label={ours("Name of the portion")} name="portion_name" value={portionName} maxLength={40} autoComplete="off" onChange={(event) => setPortionName(event.target.value)} />
            <MoneyField label={ours("Its price")} name="portion_price" value={portionPrice} onChange={(event) => setPortionPrice(event.target.value)} />
          </div>
        )}
        {byWeight && (
          <div className="grid grid-cols-2 gap-4">
            <Field label={ours("Weight in grams")} name="gross_grams" inputMode="numeric" value={gross} autoComplete="off" onChange={(event) => setGross(event.target.value.replace(/\D/g, ""))} />
            <Field label={ours("Container in grams")} name="tare_grams" inputMode="numeric" value={tare} autoComplete="off" placeholder="0" onChange={(event) => setTare(event.target.value.replace(/\D/g, ""))} />
          </div>
        )}
        {dish.is_meal && <MealParts dish={dish} picks={picks} onChange={onAdd && dish.picks_max !== null ? setPicks : undefined} />}
        {dish.option_groups.map((one) => {
          const mine = one.options.map((option) => option.id);
          const taken = picked.filter((id) => mine.includes(id));
          const single = one.pick_max === 1 && one.pick_min === 1;
          return (
            <fieldset key={one.id}>
              <legend className="mb-1 font-semibold">
                {one.name} <span className="font-normal text-quiet">{howMany(one.pick_min, one.pick_max)}</span>
              </legend>
              {one.options.map((option) => {
                const label = (
                  <>
                    {option.name}
                    {option.price > 0 && <span className="text-quiet"> +{rupees(option.price)}</span>}
                  </>
                );
                return onAdd ? (
                  <Check
                    key={option.id}
                    type={single ? "radio" : "checkbox"}
                    name={single ? `group-${one.id}` : undefined}
                    label={label}
                    checked={picked.includes(option.id)}
                    disabled={!single && !picked.includes(option.id) && taken.length >= one.pick_max}
                    onChange={() =>
                      setPicked(single ? [...picked.filter((id) => !mine.includes(id)), option.id] : picked.includes(option.id) ? picked.filter((id) => id !== option.id) : [...picked, option.id])
                    }
                  />
                ) : (
                  <p key={option.id} className="py-1">
                    {label}
                  </p>
                );
              })}
            </fieldset>
          );
        })}
        <Contains from={said} />
        {onAdd ? (
          <>
            <Field label={noteLabel} name="note" value={note} maxLength={200} autoComplete="off" onChange={(event) => setNote(event.target.value)} />
            {staff && (staff.courses.length > 0 || staff.seats) && (
              <div className="grid grid-cols-2 gap-4">
                {staff.courses.length > 0 && !dish.is_meal && (
                  <Choice label={ours("Course")} name="course_id" value={course} onChange={(event) => setCourse(event.target.value)}>
                    <option value="">{ours("{course} (usual)", { course: staff.courses.find((one) => one.id === dish.course_id)?.name ?? ours("At once") })}</option>
                    {dish.course_id != null && <option value="0">{ours("At once")}</option>}
                    {staff.courses
                      .filter((one) => one.id !== dish.course_id)
                      .map((one) => (
                        <option key={one.id} value={one.id}>
                          {one.name}
                        </option>
                      ))}
                  </Choice>
                )}
                {staff.seats && <Field label={ours("Seat (optional)")} name="seat" type="number" min={1} max={99} inputMode="numeric" value={seat} onChange={(event) => setSeat(event.target.value)} />}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              {byWeight ? <span className="text-quiet tabular-nums">{kilos(Math.max(0, netGrams(chosen)))}</span> : <Stepper label={dish.name} max={most} value={quantity} onChange={setQuantity} />}
              <div className="flex gap-2">
                <Button onClick={onClose}>{t("Close")}</Button>
                <Button kind="main" disabled={Boolean(missing)} onClick={() => onAdd(chosen)}>
                  {missing || t("Add, {price}", { price: rupees(priceOf(dish, chosen)) })}
                </Button>
              </div>
            </div>
          </>
        ) : (
          <div className="grid">
            <Button onClick={onClose}>{t("Close")}</Button>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function Portions({ dish, own, value, onChange }: { dish: Dish; own: boolean; value: "" | "half" | "own"; onChange: (value: "" | "half" | "own") => void }) {
  const choices = [
    { value: "" as const, name: `${t("Whole")}, ${rupees(dish.price)}` },
    ...(dish.half_price !== null ? [{ value: "half" as const, name: `${t("Half")}, ${rupees(dish.half_price)}` }] : []),
    ...(own ? [{ value: "own" as const, name: ours("Other size") }] : []),
  ];
  return <Segments label={t("Portion")} value={value} onChange={onChange} options={choices} />;
}

/** What is in a set meal. With `onChange` the guest picks from it. */
function MealParts({ dish, picks, onChange }: { dish: Dish; picks: number[]; onChange?: (picks: number[]) => void }) {
  return (
    <section aria-label={t("In this meal")}>
      <h3 className="mb-1 font-semibold">
        {t("In this meal")} {dish.picks_max !== null && <span className="font-normal text-quiet">{howMany(dish.picks_min!, dish.picks_max)}</span>}
      </h3>
      <ul className="divide-y divide-line">
        {dish.parts.map((part) => {
          const n = picks.filter((id) => id === part.dish_id).length;
          return (
            <li key={part.dish_id} className="flex min-h-11 items-center justify-between gap-3 py-1">
              <span className="flex items-center gap-2">
                <FoodMark type={part.food_type} />
                {dish.picks_max === null && part.quantity > 1 && `${part.quantity} × `}
                {part.name}
                {!part.is_available && <span className="text-quiet">{t("Sold out")}</span>}
              </span>
              {onChange && part.is_available && (
                <Stepper
                  label={part.name}
                  min={0}
                  max={n + dish.picks_max! - picks.length}
                  value={n}
                  onChange={(next) => onChange([...picks.filter((id) => id !== part.dish_id), ...Array<number>(next).fill(part.dish_id)])}
                />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function howMany(min: number, max: number) {
  if (min === max) return t("choose {n}", { n: min });
  return min ? t("choose {min} to {max}", { min, max }) : max === 1 ? t("optional") : t("up to {n}", { n: max });
}
