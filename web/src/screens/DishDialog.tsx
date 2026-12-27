import { ImagePlus, Plus, Trash2, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { call, type Dish, type MenuToEdit, newKey, type OptionGroup } from "../api";
import { SPICE } from "../dishes";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { num, useStock } from "../stock";
import { say, sayWhy } from "../toast";
import { Body, Button, Check, Choice, Dialog, Field, Form, inRupees, Problem, paise, post, TextArea } from "../ui";
import { many, said, t } from "../words";
import { SwitchLine } from "./MenuDialogs";

type Group = {
  key: string;
  id?: number;
  name: string;
  choose: "one" | "maybe" | "many";
  most: string;
  others: number;
  isShared: boolean;
  isChanged: boolean;
  options: { key: string; id?: number; name: string; price: string; is_usual: boolean }[];
};
const HOW: Record<Group["choose"], string> = { one: t("Pick one (must choose)"), maybe: t("Pick one (optional)"), many: t("Pick several (extras)") };
const option = (name = "", is_usual = false) => ({ key: newKey(), name, price: "", is_usual });
const STARTS: [string, () => Partial<Group>][] = [
  [t("+ Size"), () => ({ name: t("Size"), choose: "one", options: [option(t("Regular"), true), option(t("Large"))] })],
  [t("+ Extras"), () => ({ name: t("Extras"), choose: "many", most: "3", options: [option(t("Extra cheese"))] })],
  [t("+ Other group"), () => ({ options: [option()] })],
];
const toEdit = (group: OptionGroup, others: number, isShared: boolean): Group => ({
  key: String(group.id),
  id: group.id,
  name: group.name,
  choose: group.pick_max > 1 ? "many" : group.pick_min ? "one" : "maybe",
  most: String(Math.max(2, group.pick_max)),
  others,
  isShared,
  isChanged: false,
  options: group.options.map((one) => ({
    key: String(one.id),
    id: one.id,
    name: one.name,
    price: one.price ? inRupees(one.price) : "",
    is_usual: one.is_usual,
  })),
});
const toSave = ({ id, name, choose, most, options }: Group) => ({
  id,
  name,
  pick_min: choose === "one" ? 1 : 0,
  pick_max: choose === "many" ? Number(most) : 1,
  options: options.map((one) => ({ id: one.id, name: one.name, price: one.price ? paise(one.price) : 0, is_usual: one.is_usual })),
});

/** What is still wrong with the questions, in words. */
function wrongWith(groups: Group[]) {
  for (const { name, choose, most, options } of groups) {
    const label = name.trim() ? `"${name.trim()}"` : "";
    if (!label) return t("Give every option group a name, for example Size or Extras.");
    if (options.some((one) => !one.name.trim())) return t("{label} has an empty option. Fill it in or remove it.", { label });
    const bad = options.find((one) => one.price.trim() && !(Number(one.price) >= 0));
    if (bad) return t('{label}: the extra price of "{name}" must be 0 or more.', { label, name: bad.name });
    if (choose === "many" && !(Number(most) >= 2)) return t('{label}: "pick up to" must be at least 2.', { label });
  }
  return "";
}

const round = "control rounded-xl!";
const narrow = `${round} w-fit! max-w-full [field-sizing:content]`;

export function DishDialog({ menu, dish, onClose }: { menu: MenuToEdit; dish?: Dish; onClose: () => void }) {
  const { permissions } = useMe();
  const { categories } = menu;
  const [photo, setPhoto] = useState<{ file?: File; url: string | null }>({ url: dish?.photo ?? null });
  const [category, setCategory] = useState(String(dish?.category_id ?? ""));
  const [byWeight, setByWeight] = useState(dish?.per_kilo ?? false);
  const [isVeg, setIsVeg] = useState(dish?.food_type === "veg");
  const usersOf = (group: OptionGroup) => menu.groups.find(({ id }) => id === group.id)?.dish_ids.filter((id) => id !== dish?.id).length ?? 0;
  const [groups, setGroups] = useState<Group[]>(() => dish?.option_groups.map((group) => toEdit(group, usersOf(group), group.is_shared)) ?? []);
  const [stock, setStock] = useState<StockRule | null>(null);
  const tax = String(Number(dish?.gst_rate ?? categories.find(({ id }) => String(id) === category)?.gst_rate ?? menu.gst_rate));

  const save = useAct(async (values: Record<string, string>) => {
    const own = values.gst_rate !== tax; // as shown means: the rate of the category or the restaurant, as before
    const price = paise(byWeight ? values.per_kilo : values.price);
    const body = {
      category_id: Number(category),
      name: values.name,
      description: values.description,
      price,
      half_price: byWeight || !values.half_price ? null : paise(values.half_price),
      per_kilo: byWeight,
      food_type: isVeg ? "veg" : "has_egg" in values ? "egg" : "non_veg",
      gst_rate: own ? values.gst_rate || null : (dish?.gst_rate ?? null),
      supply: values.supply,
      hsn: values.hsn === menu.hsn ? (dish?.hsn ?? "") : values.hsn,
      station_id: Number(values.station_id) || null,
      course_id: Number(values.course_id) || null,
      option_groups: groups.filter((group) => !group.isShared || group.isChanged).map(toSave),
      shared_group_ids: groups.filter((group) => group.isShared).map((group) => group.id),
      is_meal: dish?.is_meal ?? false,
      parts: dish?.parts.map(({ dish_id, quantity }) => ({ dish_id, quantity })) ?? [],
      picks_min: dish?.picks_min ?? null,
      picks_max: dish?.picks_max ?? null,
      is_vegan: "is_vegan" in values,
      is_halal: "is_halal" in values,
      is_gluten_free: "is_gluten_free" in values,
      spice: Number(values.spice),
      calories: whole(values.calories),
      prep_minutes: whole(values.prep_minutes),
      cost_price: values.cost_price ? paise(values.cost_price) : null,
      code: values.code,
      barcode: values.barcode,
      served_from: values.served_from || null,
      served_until: values.served_until || null,
      season_from: values.season_from || null,
      season_until: values.season_until || null,
    };
    const saved = await (dish ? call<Saved>("PUT", `menu/dishes/${dish.id}`, body) : post<Saved>("menu/dishes", body));
    // The dish itself is saved now. What goes wrong with its photo is said, and does not undo it.
    if (photo.file) await call("PUT", `menu/dishes/${saved.id}/photo`, photo.file).catch(sayWhy);
    else if (dish?.photo && !photo.url) await post(`menu/dishes/${saved.id}/photo/remove`).catch(sayWhy);
    if (stock) await call("PUT", `stock/recipes/dish/${saved.id}`, stock);
    return saved;
  });
  const error = save.error;
  const submit = (values: Record<string, string>) => {
    const wrong = !category ? t("Choose a category") : wrongWith(groups) || (stock ? wrongStock(stock) : "");
    if (wrong) return say(wrong, true);
    save.mutate(values, {
      onSuccess: (saved) => {
        say(
          saved.price_asked
            ? t("Saved, except the price. The Owner is asked: {asked}.", { asked: saved.price_asked })
            : dish
              ? stock
                ? t('"{name}" updated and stock tracking saved', { name: saved.name })
                : t('"{name}" updated', { name: saved.name })
              : t('"{name}" added to menu', { name: saved.name }),
        );
        onClose();
      },
      onError: (problem) => !Object.keys(problem.fields).length && sayWhy(problem),
    });
  };
  const wide = "flex flex-col gap-2";
  return (
    <Dialog framed title={dish ? t("Edit menu item") : t("New menu item")} size={dish ? "item" : "usual"} onClose={onClose}>
      <Form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
        <Body>
          <div className={wide}>
            <span className="font-medium">{t("Photo")}</span>
            <PhotoPick photo={photo} onChange={setPhoto} />
          </div>
          <Field
            label={t("Name")}
            name="name"
            className={round}
            placeholder={t("e.g. Margherita Pizza")}
            defaultValue={dish?.name}
            autoFocus
            autoComplete="off"
            maxLength={120}
            error={error}
          />
          <TextArea
            label={t("Description")}
            name="description"
            className={round}
            placeholder={t("Optional")}
            defaultValue={dish?.description}
            maxLength={500}
            error={error}
          />
          <Choice
            label={t("Category")}
            name="category_id"
            className={narrow}
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            error={error}
          >
            {!category && <option value="">{t("Select category")}</option>}
            {categories.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </Choice>
          <div className="grid grid-cols-2 gap-4">
            <Field
              key={String(byWeight)}
              label={menu.prices_with_gst ? t("Price (incl. tax)") : t("Price (excl. tax)")}
              name="price"
              className={round}
              inputMode="decimal"
              autoComplete="off"
              disabled={byWeight}
              defaultValue={dish && !byWeight ? inRupees(dish.price) : ""}
              error={byWeight ? null : error}
            />
            <Field key={tax} label={t("Tax rate %")} name="gst_rate" className={round} inputMode="decimal" defaultValue={tax} error={error} />
            <Field
              label={t("HSN/SAC code")}
              name="hsn"
              className={round}
              inputMode="numeric"
              maxLength={8}
              autoComplete="off"
              defaultValue={dish?.hsn || menu.hsn}
              error={error}
            />
            <Choice label={t("GST treatment")} name="supply" className={narrow} defaultValue={dish?.supply ?? "taxable"} error={error}>
              <option value="taxable">{t("Taxable")}</option>
              <option value="exempt">{t("Exempt")}</option>
              <option value="nil">{t("Nil-rated")}</option>
              <option value="outside">{t("Outside GST (non-GST supply)")}</option>
            </Choice>
          </div>
          <Field
            key={`half ${byWeight}`}
            label={t("Half portion price (optional)")}
            name="half_price"
            className={round}
            inputMode="decimal"
            autoComplete="off"
            disabled={byWeight}
            placeholder={t("Leave empty if there is no half/full choice")}
            defaultValue={dish?.half_price != null ? inRupees(dish.half_price) : ""}
            error={error}
            hint={t("When set, the POS asks Half / Full / Custom. The price above is the Full portion.")}
          />
          <div className={wide}>
            <SwitchLine label={t("Sold by weight")} on={byWeight} onChange={setByWeight} />
            {byWeight && (
              <Field
                label={t("Price per kg")}
                name="per_kilo"
                className={round}
                inputMode="decimal"
                autoComplete="off"
                defaultValue={dish?.per_kilo ? inRupees(dish.price) : ""}
                error={error && { ...error, fields: { per_kilo: error.fields.price! } }}
                hint={t("Weighed items are priced by weight at the till; they cannot have portions or be combos.")}
              />
            )}
          </div>
          <Choice label={t("Kitchen station")} name="station_id" className={narrow} defaultValue={dish?.station_id ?? ""} error={error}>
            <option value="">{t("None")}</option>
            {menu.stations.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </Choice>
          <Choice label={t("Default course")} name="course_id" className={narrow} defaultValue={dish?.course_id ?? ""} error={error}>
            <option value="">{t("No course")}</option>
            {menu.all_courses
              .filter((one) => one.is_active || one.id === dish?.course_id)
              .map((one) => (
                <option key={one.id} value={one.id}>
                  {one.name}
                </option>
              ))}
          </Choice>
          <SwitchLine label={t("Vegetarian")} on={isVeg} onChange={setIsVeg} />
          {dish && permissions.includes("manage_stock") && <StockTracking dish={dish} value={stock} onChange={setStock} />}
          <Options menu={menu} dish={dish} groups={groups} onChange={setGroups} />
          <More dish={dish} isVeg={isVeg} error={error} />
          {error && !Object.keys(error.fields).length && <Problem error={error} />}
        </Body>
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border/60 bg-muted/40 p-3 sm:p-4">
          {dish && (
            <Button className="h-10! rounded-xl! px-4! text-xs!" onClick={onClose}>
              {t("Cancel")}
            </Button>
          )}
          <Button
            type="submit"
            kind="main"
            className={`h-10! rounded-xl! font-semibold shadow-xs max-sm:w-full ${dish ? "px-6! max-sm:shrink" : "px-5!"}`}
            disabled={save.isPending}
          >
            {save.isPending ? (dish ? t("Saving…") : t("Adding…")) : dish ? t("Save changes") : t("Add item")}
          </Button>
        </div>
      </Form>
    </Dialog>
  );
}
type Saved = Dish & { price_asked: string | null };
type Err = ReturnType<typeof useAct>["error"];
const whole = (text: string | undefined) => (text ? Number(text) : null);

function PhotoPick({ photo, onChange }: { photo: { file?: File; url: string | null }; onChange: (photo: { file?: File; url: string | null }) => void }) {
  useEffect(() => () => void (photo.file && URL.revokeObjectURL(photo.url!)), [photo]);
  if (photo.url)
    return (
      <span className="relative size-28 overflow-hidden rounded-xl border border-border">
        <img src={photo.url} alt="" className="size-full object-cover" />
        <button
          type="button"
          aria-label={t("Remove photo")}
          onClick={() => onChange({ url: null })}
          className="absolute top-1.5 right-1.5 flex size-6 min-h-0! items-center pointer-coarse:size-9 justify-center rounded-full bg-background/80 shadow-xs hover:bg-background"
        >
          <X aria-hidden className="size-3.5" />
        </button>
      </span>
    );
  return (
    <label className="flex size-24 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border/80 text-muted-foreground transition-all focus-within:ring-3 focus-within:ring-ring/50 hover:border-primary/60 hover:bg-primary/5 hover:text-primary active:scale-95">
      <ImagePlus aria-hidden className="size-5" />
      <span className="text-xs font-medium">{t("Add photo")}</span>
      <input
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        onChange={({ target }) => target.files?.[0] && onChange({ file: target.files[0], url: URL.createObjectURL(target.files[0]) })}
      />
    </label>
  );
}

/** What this restaurant can say about a dish beyond the usual. Closed, unless something in it is filled in. */
function More({ dish, isVeg, error }: { dish?: Dish; isVeg: boolean; error: Err }) {
  const used =
    dish &&
    (dish.food_type === "egg" ||
      dish.is_vegan ||
      dish.is_halal ||
      dish.is_gluten_free ||
      dish.spice ||
      dish.calories ||
      dish.prep_minutes ||
      dish.cost_price ||
      dish.code ||
      dish.barcode ||
      dish.served_from ||
      dish.season_from);
  return (
    <details open={Boolean(used) || undefined} className="rounded-lg border border-border p-3">
      <summary className="font-semibold">{t("More details")}</summary>
      <div className="grid grid-cols-2 gap-4 pt-3 sm:grid-cols-3">
        <div className="col-span-full flex flex-wrap gap-x-5">
          {!isVeg && <Check name="has_egg" label={t("Egg, no meat or fish")} defaultChecked={dish?.food_type === "egg"} />}
          <Check name="is_vegan" label={t("Vegan")} defaultChecked={dish?.is_vegan} />
          <Check name="is_halal" label={t("Halal")} defaultChecked={dish?.is_halal} />
          <Check name="is_gluten_free" label={t("Gluten-free")} defaultChecked={dish?.is_gluten_free} />
        </div>
        <Choice label={t("How hot")} name="spice" defaultValue={dish?.spice ?? 0} error={error}>
          {SPICE.map((name, level) => (
            <option key={level} value={level}>
              {name ? said(name) : t("Say nothing")}
            </option>
          ))}
        </Choice>
        <Field label={t("Calories")} name="calories" type="number" min={0} max={9999} defaultValue={dish?.calories ?? ""} error={error} />
        <Field label={t("Minutes to make")} name="prep_minutes" type="number" min={1} max={600} defaultValue={dish?.prep_minutes ?? ""} error={error} />
        <Field
          label={t("What it costs you")}
          name="cost_price"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={dish?.cost_price != null ? inRupees(dish.cost_price) : ""}
          error={error}
        />
        <Field label={t("Short code")} name="code" maxLength={30} autoComplete="off" defaultValue={dish?.code} error={error} />
        <Field label={t("Barcode")} name="barcode" maxLength={40} autoComplete="off" defaultValue={dish?.barcode} error={error} />
        <p className="col-span-full -mb-2 text-xs text-muted-foreground">{t("Outside these times guests cannot order it. Staff still can.")}</p>
        <Field label={t("Daily from")} name="served_from" type="time" defaultValue={dish?.served_from?.slice(0, 5)} error={error} />
        <Field label={t("Daily until")} name="served_until" type="time" defaultValue={dish?.served_until?.slice(0, 5)} error={error} />
        <Field label={t("Season from")} name="season_from" type="date" defaultValue={dish?.season_from ?? ""} error={error} />
        <Field label={t("Season until")} name="season_until" type="date" defaultValue={dish?.season_until ?? ""} error={error} />
      </div>
    </details>
  );
}

/** Sizes and extras. A question of another dish can be used here too: from then on both have the same one. */
function Options({ menu, dish, groups, onChange }: { menu: MenuToEdit; dish?: Dish; groups: Group[]; onChange: (groups: Group[]) => void }) {
  const own = menu.categories
    .flatMap((category) => category.dishes)
    .filter((one) => one.id !== dish?.id)
    .flatMap((one) => one.option_groups.filter((group) => !group.is_shared).map((group) => ({ ...group, users: 1 })));
  const others = [...menu.groups.map((group) => ({ ...group, users: group.dish_ids.length })), ...own].filter(
    ({ id }) => !groups.some((group) => group.id === id),
  );
  const change = (key: string, part: Partial<Group>) => onChange(groups.map((group) => (group.key === key ? { ...group, ...part, isChanged: true } : group)));
  const tall = "control h-11!";
  const Small = ({ children }: { children: ReactNode }) => <span className="mb-1 block text-xs font-medium">{children}</span>;
  return (
    <section aria-label={t("Options")} className="flex flex-col gap-3 rounded-lg border border-border p-3">
      <div>
        <h3 className="font-semibold">{t("Options")}</h3>
        <p className="text-xs text-muted-foreground">
          {t("Sizes and extras customers can choose for this item, each with an extra price. Example: Size (Regular, Large +100), Extras (Extra cheese +40).")}
        </p>
      </div>
      {groups.map((group, n) => {
        const set = (key: string, part: Partial<Group["options"][number]>) =>
          change(group.key, {
            options: group.options.map((one) =>
              one.key === key ? { ...one, ...part } : part.is_usual && group.choose !== "many" ? { ...one, is_usual: false } : one,
            ),
          });
        return (
          <fieldset key={group.key} className="flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-3">
            <legend className="px-1 text-xs text-muted-foreground">{t("Group {n}", { n: n + 1 })}</legend>
            <Field
              label={t("Group name")}
              name={`_name ${group.key}`}
              className={tall}
              maxLength={60}
              placeholder={t("Size, Extras, Cheese…")}
              value={group.name}
              onChange={(event) => change(group.key, { name: event.target.value })}
            />
            <div className={`grid items-end gap-2 ${group.choose === "many" ? "grid-cols-[1fr_5rem]" : ""}`}>
              <Choice
                label={t("How customers choose")}
                name={`_how ${group.key}`}
                className={tall}
                value={group.choose}
                onChange={(event) => change(group.key, { choose: event.target.value as Group["choose"] })}
              >
                {Object.entries(HOW).map(([value, name]) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </Choice>
              {group.choose === "many" && (
                <Field
                  label={t("Up to")}
                  name={`_most ${group.key}`}
                  className={tall}
                  inputMode="numeric"
                  value={group.most}
                  onChange={(event) => change(group.key, { most: event.target.value.replace(/\D/g, "").slice(0, 2) })}
                />
              )}
            </div>
            <ul className="flex flex-col gap-2">
              {group.options.map((one) => (
                <li key={one.key} className="grid grid-cols-[1fr_4.75rem_2.5rem] items-end gap-2">
                  <label>
                    <Small>{t("Option")}</Small>
                    <input
                      className={tall}
                      maxLength={60}
                      placeholder={t("Large")}
                      value={one.name}
                      onChange={(event) => set(one.key, { name: event.target.value })}
                    />
                  </label>
                  <label>
                    <Small>{t("Extra price")}</Small>
                    <input
                      className={tall}
                      inputMode="decimal"
                      placeholder="0"
                      value={one.price}
                      onChange={(event) => set(one.key, { price: event.target.value })}
                    />
                  </label>
                  <Button
                    kind="ghost"
                    className="h-11! w-10 p-0!"
                    aria-label={t("Remove option {name}", { name: one.name })}
                    disabled={group.options.length < 2}
                    onClick={() => change(group.key, { options: group.options.filter((other) => other !== one) })}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                  <label className="col-span-3 -mt-1 flex min-h-8 items-center gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      checked={one.is_usual}
                      onChange={(event) => set(one.key, { is_usual: event.target.checked })}
                    />{" "}
                    {t("Pre-selected")}
                  </label>
                </li>
              ))}
            </ul>
            <Button size="tall" onClick={() => change(group.key, { options: [...group.options, option()] })}>
              <Plus aria-hidden /> {t("Add an option")}
            </Button>
            {group.others > 0 && (
              <p role="note" className="text-xs text-warning">
                {many(
                  group.others,
                  "Shared with {n} other item: changing these options changes them too.",
                  "Shared with {n} other items: changing these options changes them too.",
                )}
              </p>
            )}
            <Button kind="ghost" className="h-10! self-end text-destructive" onClick={() => onChange(groups.filter((one) => one !== group))}>
              {t("Remove this group from the item")}
            </Button>
          </fieldset>
        );
      })}
      <div className="flex flex-wrap gap-2">
        {STARTS.map(([name, start]) => (
          <Button
            key={name}
            size="tall"
            onClick={() =>
              onChange([
                ...groups,
                { key: newKey(), name: "", choose: "maybe", most: "2", others: 0, isShared: false, isChanged: true, options: [], ...start() },
              ])
            }
          >
            {name}
          </Button>
        ))}
      </div>
      {others.length > 0 && (
        <Choice
          label={t("Use a group from another item")}
          name="_other"
          className={tall}
          value=""
          onChange={(event) => {
            const found = others.find(({ id }) => id === Number(event.target.value));
            if (found) onChange([...groups, toEdit(found, found.users, true)]);
          }}
        >
          <option value="">{t("Choose a group…")}</option>
          {others.map((group) => (
            <option key={group.id} value={group.id}>
              {t("{name} (options: {options}, items: {items})", { name: group.name, options: group.options.length, items: group.users })}
            </option>
          ))}
        </Choice>
      )}
    </section>
  );
}

type StockRule = { way: "none" | "recipe" | "item"; note: string; lines: { item_id: number; amount: string; unit: string }[] };
const WAYS: [StockRule["way"], string, string][] = [
  ["none", t("Not tracked"), t("Selling it never changes stock.")],
  ["recipe", t("Recipe"), t("Deducts the ingredients below for each one sold.")],
  ["item", t("Stock item"), t("Deducts one stock item as-is (bottled drinks, packaged goods).")],
];
const wrongStock = ({ way, lines }: StockRule) =>
  way === "none"
    ? ""
    : way === "item" && !lines[0]?.item_id
      ? t("Choose the stock item to deduct.")
      : !lines.length || lines.some((line) => !line.item_id)
        ? t("Add at least one ingredient with a quantity before saving a recipe.")
        : lines.some((line) => !(Number(line.amount) > 0))
          ? t("Please enter a valid positive quantity for all selected recipe ingredients.")
          : "";

/** What leaves the stock when this dish is sold. `value` is empty until something changes. */
function StockTracking({ dish, value, onChange }: { dish: Dish; value: StockRule | null; onChange: (rule: StockRule) => void }) {
  const { data } = useLive<{ way: StockRule["way"] | ""; note: string; lines: StockRule["lines"] }>(`stock/recipes/dish/${dish.id}`);
  const stock = useStock().data;
  if (dish.is_meal)
    return (
      <p className="rounded-xl border border-border/60 bg-muted/20 p-3.5 text-xs text-muted-foreground">
        {t("Combos deduct stock through their component items. Tracking is configured on individual component items.")}
      </p>
    );
  if (!data || !stock) return <p className="animate-pulse p-4 text-center text-xs text-muted-foreground">{t("Loading inventory stock rules…")}</p>;
  const rule = value ?? {
    way: data.way || "none",
    note: data.note,
    lines: data.lines.map(({ item_id, amount, unit }) => ({ item_id, amount: String(Number(amount)), unit })),
  };
  const { way, lines } = rule;
  const set = (part: Partial<StockRule>) => onChange({ ...rule, ...part });
  const items = stock.items.filter((item) => item.is_active || lines.some((line) => line.item_id === item.id));
  const line = (i: number, part: Partial<StockRule["lines"][number]>) => set({ lines: lines.map((one, j) => (i === j ? { ...one, ...part } : one)) });
  const pick = (id: string) => ({ item_id: Number(id), unit: items.find((item) => item.id === Number(id))?.unit ?? "" });
  const one = lines[0] ?? { item_id: 0, amount: "1", unit: "" };
  return (
    <section aria-label={t("Stock tracking")} className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card/60 p-4 shadow-2xs">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">{t("Inventory & Stock Tracking")}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground/90">{WAYS.find(([name]) => name === way)![2]}</p>
        </div>
        <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">{t("Auto-deduct on sale")}</span>
      </div>
      <div role="radiogroup" aria-label={t("Stock tracking")} className="grid grid-cols-3 gap-1 rounded-xl border border-border/50 bg-muted/60 p-1">
        {WAYS.map(([name, label]) => (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={way === name}
            onClick={() => way !== name && set({ way: name, lines: name === "none" ? [] : lines.slice(0, name === "item" ? 1 : undefined) })}
            className="rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground transition-all aria-checked:bg-background aria-checked:font-semibold aria-checked:text-foreground aria-checked:shadow-xs"
          >
            {label}
          </button>
        ))}
      </div>
      {way === "item" && (
        <div className="grid gap-2.5 pt-1 sm:grid-cols-[1fr_110px]">
          <Choice
            label={t("Stock item to deduct")}
            name="_item"
            className="control h-10! rounded-xl!"
            value={one.item_id || ""}
            onChange={(event) => set({ lines: [{ ...one, ...pick(event.target.value) }] })}
          >
            <option value="">{t("Choose stock item…")}</option>
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {t("{name} ({unit}) — Current Stock: {amount}", { name: item.name, unit: item.unit, amount: num(item.on_hand) })}
              </option>
            ))}
          </Choice>
          <Field
            label={one.unit ? t("Deduct Qty ({unit})", { unit: one.unit }) : t("Deduct Qty")}
            name="_quantity"
            className="control h-10! rounded-xl!"
            inputMode="decimal"
            value={one.amount}
            onChange={(event) => set({ lines: [{ ...one, amount: event.target.value }] })}
          />
        </div>
      )}
      {way === "recipe" && (
        <div className="flex flex-col gap-2 pt-1">
          <span className="text-xs font-medium">{t("Recipe Ingredients (Bill of Materials)")}</span>
          {lines.map((row, i) => (
            <div key={i} className="grid grid-cols-[1fr_96px_36px] items-center gap-2">
              <select
                aria-label={t("Ingredient")}
                className="control h-9! rounded-xl! text-xs!"
                value={row.item_id || ""}
                onChange={(event) => line(i, pick(event.target.value))}
              >
                <option value="">{t("Select ingredient…")}</option>
                {items
                  .filter((item) => item.id === row.item_id || !lines.some((other) => other.item_id === item.id))
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
              </select>
              <span className="relative flex items-center">
                <input
                  aria-label={t("Quantity {unit}", { unit: row.unit })}
                  className="control h-9! rounded-xl! pr-7! text-xs!"
                  inputMode="decimal"
                  placeholder={t("Qty")}
                  value={row.amount}
                  onChange={(event) => line(i, { amount: event.target.value })}
                />
                <span className="pointer-events-none absolute right-2 text-[10px] font-semibold text-muted-foreground uppercase">{row.unit}</span>
              </span>
              <Button
                kind="ghost"
                size="icon"
                className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                aria-label={t("Remove ingredient")}
                onClick={() => set({ lines: lines.toSpliced(i, 1) })}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          ))}
          <Button
            className="mt-1 h-8! gap-1.5 self-start rounded-xl! border-dashed px-3! text-xs! text-primary [&_svg]:size-3.5"
            onClick={() => set({ lines: [...lines, { item_id: 0, amount: "", unit: "" }] })}
          >
            <Plus aria-hidden /> {t("Add ingredient line")}
          </Button>
        </div>
      )}
      {(way === "item" ? !one.item_id : way === "recipe" && !lines.some((row) => row.item_id)) && (
        <p className="rounded-lg border border-warning/20 bg-warning/10 p-2 text-[11px] font-medium text-warning">
          {way === "item"
            ? t("⚠️ Please select the stock item to deduct on checkout.")
            : t("⚠️ Add at least one ingredient line so recipe stock is deducted when ordered.")}
        </p>
      )}
    </section>
  );
}
