import { type ReactNode, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { call, type Category, type Dish, type FoodType, type MenuToEdit, newKey, type OptionGroup } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { Actions, Button, Check, Choice, Dialog, Field, FoodMark, Form, inRupees, Loading, Mark, MoneyField, PageHead, paise, post, Problem, Section, Segments, Stepper } from "../ui";
import { CategoryBar, DishPhoto, howMany, priceTag, SPICE } from "../dishes";
import { SoldOutButton } from "./Kitchen";
import { said, t } from "../words";

/** Categories and dishes in the order guests see them. */
export function MenuScreen() {
  const me = useMe();
  const { data, error } = useLive<MenuToEdit>("menu/edit");
  const [editing, setEditing] = useState<Category | "new" | null>(null);
  const [text, setText] = useState("");
  const [drag, setDrag] = useState<Drag | null>(null);
  const sort = useAct(({ path, ids }: { path: string; ids: number[] }) => call("PUT", path, { ids }));
  if (!data) return <Loading error={error} />;

  const move = (path: string, ids: number[], from: number, by: number) => {
    const next = [...ids];
    next.splice(from + by, 0, ...next.splice(from, 1));
    sort.mutate({ path, ids: next });
  };
  const categoryIds = data.categories.map((category) => category.id);
  const looked = text.trim().toLowerCase();
  const shown = data.categories
    .map((category) => ({ ...category, dishes: looked ? category.dishes.filter((dish) => `${dish.name} ${dish.code}`.toLowerCase().includes(looked)) : category.dishes }))
    .filter((category) => !looked || category.dishes.length);
  const grip = (path: string, ids: number[], at: number, name: string) =>
    !looked && ids.length > 1 && <Grip name={name} list={path} at={at} busy={sort.isPending} drag={drag} onDrag={setDrag} onDrop={(to) => to !== at && move(path, ids, at, to - at)} />;
  // Where the dragged row would land.
  const landing = (path: string, at: number) => (drag?.list !== path ? "" : drag.from === at ? "opacity-50" : drag.to === at ? (drag.from < at ? "shadow-[inset_0_-3px_var(--accent)]" : "shadow-[inset_0_3px_var(--accent)]") : "");
  return (
    <>
      <PageHead title={t("Menu")}>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setEditing("new")}>{t("Add a category")}</Button>
          {data.categories.length > 0 && (
            <Link to="dish/new" className="inline-flex min-h-11 items-center rounded-md border border-accent bg-accent px-4 font-medium text-on-accent hover:brightness-110">
              {t("Add a dish")}
            </Link>
          )}
        </div>
      </PageHead>
      <nav aria-label={t("More about the menu")} className="mb-6 flex flex-wrap gap-x-6">
        {[["choices", t("Shared choices")], ["kitchen", t("Courses and stations")], ["prices", t("Change many prices")], ["photos", t("Many photos")], ["file", t("Excel or CSV file")]].map(([to, name]) => (
          <Link key={to} to={to!} className="inline-flex min-h-11 items-center font-medium text-accent underline">
            {name}
          </Link>
        ))}
      </nav>
      {data.prices_waiting > 0 && (
        <p className="mb-5">
          <Mark tone="accent">{t("{a} for the Owner", { a: data.prices_waiting === 1 ? t("A price change waits") : t("{prices_waiting} price changes wait", { prices_waiting: data.prices_waiting }) })}</Mark>
        </p>
      )}
      <Problem error={sort.error} />
      {data.categories.length === 0 && <p className="text-quiet">{t("Start with a category, such as Starters. Then add its dishes.")}</p>}
      {data.categories.length > 0 && (
        <div className="sticky top-0 z-5 -mx-4 mb-4 border-b border-line bg-ground px-4 py-2 md:mx-0 md:px-0">
          <input type="search" className="control max-w-96" aria-label={t("Search the menu")} placeholder={t("Name or short code")} value={text} onChange={(event) => setText(event.target.value)} />
          {!looked && <CategoryBar categories={data.categories} />}
        </div>
      )}
      {looked && !shown.length && <p className="text-quiet">{t("Nothing on the menu matches “{text}”.", { text })}</p>}
      {shown.map((category, i) => {
        const dishIds = category.dishes.map((dish) => dish.id);
        return (
          <section key={category.id} id={`category-${category.id}`} aria-label={category.name} className="mb-9 scroll-mt-32">
            <div data-row="menu/order" className={`mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 ${landing("menu/order", i)}`}>
              {grip("menu/order", categoryIds, i, category.name)}
              <h2>{category.name}</h2>
              {category.gst_rate && <Mark tone="quiet">{t("GST {gst_rate}%", { gst_rate: Number(category.gst_rate) })}</Mark>}
              {category.for_guests === false && <Mark tone="quiet">{t("Only for staff")}</Mark>}
              {category.served_from && (
                <Mark tone="quiet">
                  {t("{served_from} to {served_until}", { served_from: category.served_from.slice(0, 5), served_until: category.served_until!.slice(0, 5) })}
                </Mark>
              )}
              <span className="ml-auto flex gap-1">
                {!looked && <Mover name={category.name} first={i === 0} last={i === data.categories.length - 1} busy={sort.isPending} onMove={(by) => move("menu/order", categoryIds, i, by)} />}
                <Button onClick={() => setEditing(category)} aria-label={t("Edit the category {name}", { name: category.name })}>
                  {t("Edit")}
                </Button>
              </span>
            </div>
            <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
              {category.dishes.map((dish, j) => (
                <li key={dish.id} data-row={`menu/categories/${category.id}/order`} className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 ${landing(`menu/categories/${category.id}/order`, j)}`}>
                  {grip(`menu/categories/${category.id}/order`, dishIds, j, dish.name)}
                  <Link to={`dish/${dish.id}`} className="flex min-w-56 flex-1 items-center gap-3 hover:text-accent">
                    {dish.photo ? <DishPhoto dish={dish} className="size-14" /> : <span className="grid size-14 shrink-0 place-items-center rounded-md border border-dashed border-line text-base text-quiet">{t("Photo")}</span>}
                    <span className="min-w-0">
                      <span className="flex items-center gap-2 font-medium">
                        <FoodMark type={dish.food_type} />
                        {dish.name}
                      </span>
                      <span className="block text-base text-quiet tabular-nums">
                        {priceTag(dish)}
                        {dish.is_meal && t(" · set meal of {parts}", { parts: dish.parts.length })}
                        {dish.gst_rate && t(" · GST {gst_rate}%", { gst_rate: Number(dish.gst_rate) })}
                        {dish.option_groups.length > 0 && ` · ${dish.option_groups.map((group) => group.name).join(", ")}`}
                      </span>
                    </span>
                  </Link>
                  <span className="flex gap-1">
                    {me.permissions.includes("mark_availability") && (
                      <SoldOutButton dish={dish} />
                    )}
                    {!looked && <Mover name={dish.name} first={j === 0} last={j === dishIds.length - 1} busy={sort.isPending} onMove={(by) => move(`menu/categories/${category.id}/order`, dishIds, j, by)} />}
                  </span>
                </li>
              ))}
              {category.dishes.length === 0 && (
                <li className="px-4 py-3 text-quiet">
                  {t("No dishes yet. ")}
                  <Link to={`dish/new?category=${category.id}`} className="text-accent underline">
                    {t("Add one")}
                  </Link>
                </li>
              )}
            </ul>
          </section>
        );
      })}
      {editing && <CategoryForm category={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

type Drag = { list: string; from: number; to: number };

/** Hold it and pull the row to its place. The arrows beside it do the same, one step at a time. */
function Grip({ name, list, at, busy, drag, onDrag, onDrop }: { name: string; list: string; at: number; busy: boolean; drag: Drag | null; onDrag: (drag: Drag | null) => void; onDrop: (to: number) => void }) {
  const mine = drag?.list === list && drag.from === at;
  return (
    <span
      title={t("Drag {name} to its place", { name })}
      className={`grid min-h-11 w-8 shrink-0 touch-none place-items-center rounded-md text-xl text-quiet select-none hover:bg-raised ${busy ? "opacity-50" : mine ? "cursor-grabbing" : "cursor-grab"}`}
      onPointerDown={(event) => {
        if (busy || event.button) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        onDrag({ list, from: at, to: at });
      }}
      onPointerMove={(event) => {
        if (!mine) return;
        if (event.clientY < 150) scrollBy(0, -12);
        if (event.clientY > innerHeight - 100) scrollBy(0, 12);
        const others = [...document.querySelectorAll(`[data-row="${list}"]`)].filter((_, i) => i !== at);
        const to = others.filter((row) => row.getBoundingClientRect().top + row.clientHeight / 2 < event.clientY).length;
        if (to !== drag.to) onDrag({ ...drag, to });
      }}
      onPointerUp={() => {
        if (mine) onDrop(drag.to);
        onDrag(null);
      }}
      onPointerCancel={() => onDrag(null)}
    >
      <span aria-hidden="true">⠿</span>
    </span>
  );
}

function Mover({ name, first, last, busy, onMove }: { name: string; first: boolean; last: boolean; busy: boolean; onMove: (by: -1 | 1) => void }) {
  return (
    <>
      <Button className="!px-3" disabled={first || busy} onClick={() => onMove(-1)} aria-label={t("Move {name} up", { name })}>
        ↑
      </Button>
      <Button className="!px-3" disabled={last || busy} onClick={() => onMove(1)} aria-label={t("Move {name} down", { name })}>
        ↓
      </Button>
    </>
  );
}

function CategoryForm({ category, onClose }: { category: Category | null; onClose: () => void }) {
  const save = useAct((values: Record<string, string>) => {
    const body = { name: values.name, gst_rate: values.gst_rate || null, for_guests: "for_guests" in values, served_from: values.served_from || null, served_until: values.served_until || null };
    return category ? call("PUT", `menu/categories/${category.id}`, body) : post("menu/categories", body);
  }, onClose);
  const remove = useAct(() => post(`menu/categories/${category!.id}/remove`), onClose);
  return (
    <Dialog title={category ? category.name : t("Add a category")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Name")} name="name" defaultValue={category?.name} autoComplete="off" maxLength={80} error={save.error} />
        <Field label={t("GST rate in percent (optional)")} name="gst_rate" inputMode="decimal" defaultValue={category?.gst_rate ? Number(category.gst_rate) : ""} error={save.error} hint={t("Leave empty to use the restaurant’s rate.")} />
        <Check name="for_guests" label={t("Guests see it")} hint={t("On the website and on their phones. Without it, only staff can order from it.")} defaultChecked={category?.for_guests ?? true} />
        <div className="grid grid-cols-2 gap-4">
          <Field label={t("Daily from")} name="served_from" type="time" defaultValue={category?.served_from?.slice(0, 5)} error={save.error} />
          <Field label={t("Daily until")} name="served_until" type="time" defaultValue={category?.served_until?.slice(0, 5)} error={save.error} />
        </div>
        <p className="-mt-2 text-base text-quiet">{t("For example breakfast. Outside these hours guests cannot order it. Staff still can.")}</p>
        <Problem error={save.error ?? remove.error} />
        {category && (
          <button type="button" className="min-h-11 justify-self-start text-bad underline" disabled={remove.isPending} onClick={() => remove.mutate()}>
            {t("Remove this category")}
          </button>
        )}
        <Actions onClose={onClose} busy={save.isPending} label={category ? t("Save") : t("Add")} />
      </Form>
    </Dialog>
  );
}

export type Group = { key: string; id?: number; name: string; pick_min: string; pick_max: string; options: { key: string; id?: number; name: string; price: string; is_usual: boolean }[] };
const newOption = () => ({ key: newKey(), name: "", price: "", is_usual: false });
export const newGroup = (): Group => ({ key: newKey(), name: "", pick_min: "0", pick_max: "1", options: [newOption(), newOption()] });
export const groupToEdit = (group: OptionGroup): Group => ({
  key: String(group.id),
  id: group.id,
  name: group.name,
  pick_min: String(group.pick_min),
  pick_max: String(group.pick_max),
  options: group.options.map((option) => ({ key: String(option.id), id: option.id, name: option.name, price: inRupees(option.price), is_usual: option.is_usual })),
});
export const groupToSave = (group: Group) => ({
  id: group.id,
  name: group.name,
  pick_min: Number(group.pick_min),
  pick_max: Number(group.pick_max),
  options: group.options.filter((option) => option.name.trim()).map((option) => ({ id: option.id, name: option.name, price: option.price ? paise(option.price) : 0, is_usual: option.is_usual })),
});

/** One question with its answers. */
export function GroupFields({ group, bad, onChange, children }: { group: Group; bad: boolean; onChange: (group: Group) => void; children?: ReactNode }) {
  const change = (part: Partial<Group>) => onChange({ ...group, ...part });
  return (
    <fieldset className={`mb-4 rounded-lg border p-4 ${bad ? "border-bad" : "border-line"}`}>
      <legend className="sr-only">{group.name || t("New question")}</legend>
      <div className="grid gap-4 sm:grid-cols-[1fr_7rem_7rem]">
        <Field label={t("Question")} name={`_question_${group.key}`} value={group.name} maxLength={60} placeholder={t("Size")} onChange={(event) => change({ name: event.target.value })} />
        <Field label={t("At least")} name={`_min_${group.key}`} type="number" min={0} max={20} value={group.pick_min} onChange={(event) => change({ pick_min: event.target.value })} />
        <Field label={t("At most")} name={`_max_${group.key}`} type="number" min={1} max={20} value={group.pick_max} onChange={(event) => change({ pick_max: event.target.value })} />
      </div>
      <p className="mt-1 mb-3 text-base text-quiet">{t("The waiter sees: {pick_min}.", { pick_min: howMany(Number(group.pick_min), Number(group.pick_max)) })}</p>
      {group.options.map((option, i) => {
        const set = (part: Partial<typeof option>) => change({ options: group.options.map((one) => (one === option ? { ...one, ...part } : one)) });
        return (
          <div key={option.key} className="mb-2 grid grid-cols-[1fr_7rem_auto] gap-2">
            <input className="control" aria-label={t("Answer {i}", { i: i + 1 })} placeholder={t("Answer")} maxLength={60} value={option.name} onChange={(event) => set({ name: event.target.value })} />
            <input className="control" aria-label={t("Extra price for answer {i}", { i: i + 1 })} placeholder="+ ₹0" inputMode="decimal" value={option.price} onChange={(event) => set({ price: event.target.value })} />
            <Button className="!px-3" aria-label={t("Remove answer {i}", { i: i + 1 })} disabled={group.options.length === 1} onClick={() => change({ options: group.options.filter((one) => one !== option) })}>
              ×
            </Button>
          </div>
        );
      })}
      {group.options.some((option) => option.name.trim()) && (
        <fieldset className="mt-3">
          <legend className="text-base text-quiet">{t("Chosen already when the dish opens")}</legend>
          <div className="flex flex-wrap gap-x-5">
            {group.options
              .filter((option) => option.name.trim())
              .map((option) => (
                <Check
                  key={option.key}
                  label={option.name}
                  checked={option.is_usual}
                  onChange={(event) => change({ options: group.options.map((one) => (one === option ? { ...one, is_usual: event.target.checked } : Number(group.pick_max) === 1 ? { ...one, is_usual: false } : one)) })}
                />
              ))}
          </div>
        </fieldset>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button onClick={() => change({ options: [...group.options, newOption()] })}>{t("Add an answer")}</Button>
        {children}
      </div>
    </fieldset>
  );
}

export function DishForm() {
  const { dishId } = useParams();
  const { data, error } = useLive<MenuToEdit>("menu/edit");
  if (!data) return <Loading error={error} />;
  const dish = data.categories.flatMap((category) => category.dishes).find((one) => one.id === Number(dishId));
  if (!dish && dishId !== "new") return <PageHead title={t("This dish is no longer on the menu")} />;
  return <EditDish key={dishId} dish={dish} menu={data} />;
}

const TIMES = ["served_from", "served_until", "season_from", "season_until"];
const YES_NO = ["is_vegan", "is_halal", "is_gluten_free"];
const number = (value: string | undefined) => (value ? Number(value) : null);

function EditDish({ dish, menu }: { dish?: Dish; menu: MenuToEdit }) {
  const { categories } = menu;
  const go = useNavigate();
  const me = useMe();
  const [search] = useSearchParams();
  const [photo, setPhoto] = useState<File | null>(null);
  const [groups, setGroups] = useState<Group[]>(() => dish?.option_groups.filter((group) => !group.is_shared).map(groupToEdit) ?? []);
  const [shared, setShared] = useState<number[]>(() => dish?.option_groups.filter((group) => group.is_shared).map((group) => group.id) ?? []);
  const [sold, setSold] = useState<"whole" | "half" | "kilo">(dish?.per_kilo ? "kilo" : dish && dish.half_price !== null ? "half" : "whole");
  const [isMeal, setIsMeal] = useState(dish?.is_meal ?? false);
  const [pick, setPick] = useState(dish ? dish.picks_max !== null : false);
  const [parts, setParts] = useState<{ dish_id: number; quantity: number }[]>(() => dish?.parts.map(({ dish_id, quantity }) => ({ dish_id, quantity })) ?? []);
  const [asked, setAsked] = useState("");
  const save = useAct(
    async (values: Record<string, string>) => {
      const body = {
        category_id: Number(values.category_id),
        name: values.name,
        description: values.description,
        price: paise(values.price),
        half_price: sold === "half" ? paise(values.half_price) : null,
        per_kilo: sold === "kilo",
        food_type: values.food_type,
        gst_rate: values.gst_rate || null,
        supply: values.supply,
        hsn: values.hsn,
        ...Object.fromEntries(YES_NO.map((name) => [name, name in values])),
        spice: Number(values.spice),
        calories: number(values.calories),
        prep_minutes: number(values.prep_minutes),
        cost_price: values.cost_price ? paise(values.cost_price) : null,
        code: values.code,
        barcode: values.barcode,
        course_id: number(values.course_id),
        station_id: number(values.station_id),
        is_meal: isMeal,
        parts: isMeal ? parts : [],
        picks_min: isMeal && pick ? Number(values.picks_min) : null,
        picks_max: isMeal && pick ? Number(values.picks_max) : null,
        shared_group_ids: shared,
        ...Object.fromEntries(TIMES.map((name) => [name, values[name] || null])),
        option_groups: groups.map(groupToSave),
      };
      const saved = dish ? await call<Saved>("PUT", `menu/dishes/${dish.id}`, body) : await post<Saved>("menu/dishes", body);
      if (saved.price_asked) setAsked(saved.price_asked);
      if (!photo) return !saved.price_asked;
      try {
        await call("PUT", `menu/dishes/${saved.id}/photo`, photo);
        return !saved.price_asked;
      } catch (problem) {
        // The dish itself is saved, so do not add it a second time: go on from the saved one.
        if (dish) throw problem;
        go(`/menu/dish/${saved.id}`, { replace: true });
        return false;
      }
    },
    (done) => done && go("/menu"),
  );
  const remove = useAct(() => post(`menu/dishes/${dish!.id}/remove`), () => go("/menu"));
  const dropPhoto = useAct(() => post(`menu/dishes/${dish!.id}/photo/remove`));
  // Of what can stand in a set meal: no other meals, nothing by weight and nothing that asks a question.
  const fits = categories.flatMap((category) => category.dishes).filter((one) => one.id !== dish?.id && !one.is_meal && !one.per_kilo && !one.option_groups.some((group) => group.pick_min));
  const badOptions = save.error?.fields.option_groups;
  return (
    <>
      <PageHead title={dish?.name ?? t("Add a dish")}>
        <Link to="/menu" className="text-accent underline">
          {t("Back to the menu")}
        </Link>
      </PageHead>
      <Form className="grid max-w-2xl gap-5 sm:grid-cols-2" onSubmit={(values) => save.mutate(values)}>
        <div className="sm:col-span-2">
          <Field label={t("Name")} name="name" defaultValue={dish?.name} autoComplete="off" maxLength={120} error={save.error} />
        </div>
        <div className="sm:col-span-2">
          <Field label={t("Description (optional)")} name="description" defaultValue={dish?.description} autoComplete="off" maxLength={500} error={save.error} hint={t("Guests read this on the menu.")} />
        </div>
        <div className="sm:col-span-2">
          <Segments
            label={t("How it is sold")}
            value={sold}
            onChange={setSold}
            options={[
              { value: "whole", name: t("One size") },
              { value: "half", name: t("Whole and half") },
              { value: "kilo", name: t("By weight") },
            ]}
          />
        </div>
        <MoneyField
          label={{ whole: t("Price in rupees"), half: t("Price of a whole portion"), kilo: t("Price of a kilo") }[sold]}
          name="price"
          defaultValue={inRupees(dish?.price)}
          error={save.error}
          hint={`${menu.prices_with_gst ? t("With GST inside.") : t("Before GST.")} ${menu.prices_need_owner && dish && me.role !== "owner" ? t("The Owner approves a new price first.") : ""}`}
        />
        {sold === "half" && <MoneyField label={t("Price of half a portion")} name="half_price" defaultValue={inRupees(dish?.half_price)} error={save.error} />}
        <Choice label={t("Category")} name="category_id" defaultValue={dish?.category_id ?? search.get("category") ?? categories[0]?.id} error={save.error}>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </Choice>
        <fieldset>
          <legend className="font-medium">{t("Type")}</legend>
          <div className="flex flex-wrap gap-x-5">
            {([["veg", t("Veg")], ["egg", t("Egg")], ["non_veg", t("Non-veg")]] as [FoodType, string][]).map(([type, name]) => (
              <Check
                key={type}
                type="radio"
                name="food_type"
                value={type}
                defaultChecked={(dish?.food_type ?? "veg") === type}
                label={
                  <span className="flex items-center gap-1.5">
                    <FoodMark type={type} />
                    {name}
                  </span>
                }
              />
            ))}
          </div>
        </fieldset>
        <Field label={t("GST rate in percent (optional)")} name="gst_rate" inputMode="decimal" defaultValue={dish?.gst_rate ? Number(dish.gst_rate) : ""} error={save.error} hint={t("Leave empty to use the category’s rate.")} />
        {menu.courses.length > 0 && (
          <Choice label={t("Course")} name="course_id" defaultValue={dish?.course_id ?? ""} error={save.error} hint={t("Later courses wait until the waiter sends them.")}>
            <option value="">{t("At once")}</option>
            {menu.courses.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </Choice>
        )}
        {menu.stations.length > 0 && (
          <Choice label={t("Kitchen station")} name="station_id" defaultValue={dish?.station_id ?? ""} error={save.error}>
            <option value="">{t("Any station")}</option>
            {menu.stations.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </Choice>
        )}

        <Choice label={t("How hot")} name="spice" defaultValue={dish?.spice ?? 0} error={save.error}>
          {SPICE.map((name, level) => (
            <option key={level} value={level}>
              {name ? said(name) : t("Say nothing")}
            </option>
          ))}
        </Choice>
        <div>
          <Check name="is_vegan" label={t("Vegan")} hint={t("No milk, ghee, eggs or honey either.")} defaultChecked={dish?.is_vegan} />
          <Check name="is_halal" label={t("Halal")} defaultChecked={dish?.is_halal} />
          <Check name="is_gluten_free" label={t("Gluten-free")} defaultChecked={dish?.is_gluten_free} />
        </div>
        <details className="sm:col-span-2" open={Boolean(dish?.served_from || dish?.season_from) || undefined}>
          <summary className="min-h-11 py-2 font-medium text-accent">{t("Only at certain times")}</summary>
          <p className="mb-3 text-quiet">{t("Outside these times guests cannot order it. Staff still can.")}</p>
          <div className="grid gap-4 sm:grid-cols-4">
            <Field label={t("Daily from")} name="served_from" type="time" defaultValue={dish?.served_from?.slice(0, 5)} error={save.error} />
            <Field label={t("Daily until")} name="served_until" type="time" defaultValue={dish?.served_until?.slice(0, 5)} error={save.error} />
            <Field label={t("Season from")} name="season_from" type="date" defaultValue={dish?.season_from ?? ""} error={save.error} />
            <Field label={t("Season until")} name="season_until" type="date" defaultValue={dish?.season_until ?? ""} error={save.error} />
          </div>
        </details>

        <details className="sm:col-span-2" open={Boolean(dish && (dish.code || dish.barcode || dish.hsn || dish.cost_price || dish.prep_minutes || dish.calories || (dish.supply ?? "taxable") !== "taxable")) || undefined}>
          <summary className="min-h-11 py-2 font-medium text-accent">{t("Codes, cost and tax details")}</summary>
          <div className="grid gap-4 pt-1 sm:grid-cols-3">
            <Field label={t("Short code")} name="code" defaultValue={dish?.code} maxLength={30} autoComplete="off" error={save.error} hint={t("Finds the dish fast.")} />
            <Field label={t("Barcode")} name="barcode" defaultValue={dish?.barcode} maxLength={40} autoComplete="off" error={save.error} />
            <Field label={t("HSN or SAC code")} name="hsn" defaultValue={dish?.hsn} maxLength={8} inputMode="numeric" autoComplete="off" error={save.error} hint={t("Printed on the bill. 4, 6 or 8 digits.")} />
            <MoneyField label={t("What it costs you")} name="cost_price" defaultValue={inRupees(dish?.cost_price)} error={save.error} hint={t("Only seen here and in reports.")} />
            <Field label={t("Minutes to make")} name="prep_minutes" type="number" min={1} max={600} defaultValue={dish?.prep_minutes ?? undefined} error={save.error} />
            <Field label={t("Calories")} name="calories" type="number" min={0} max={9999} defaultValue={dish?.calories ?? undefined} error={save.error} hint={t("Guests see it.")} />
            <div className="sm:col-span-2">
              <Choice label={t("GST treatment")} name="supply" defaultValue={dish?.supply ?? "taxable"} error={save.error}>
                <option value="taxable">{t("Taxable")}</option>
                <option value="nil">{t("Nil-rated")}</option>
                <option value="exempt">{t("Exempt")}</option>
                <option value="outside">{t("Outside GST")}</option>
              </Choice>
            </div>
          </div>
        </details>

        <div className="sm:col-span-2">
          <Check label={t("This is a set meal")} hint={t("It has one price and is made of other dishes, such as a thali. The kitchen sees each dish.")} checked={isMeal} disabled={sold === "kilo"} onChange={(event) => setIsMeal(event.target.checked)} />
          {isMeal && (
            <fieldset className={`mt-2 rounded-lg border p-4 ${save.error?.fields.parts ? "border-bad" : "border-line"}`}>
              <legend className="px-1 font-semibold">{t("Dishes in this meal")}</legend>
              <ul className="divide-y divide-line">
                {parts.map((part) => (
                  <li key={part.dish_id} className="flex min-h-12 flex-wrap items-center justify-between gap-3 py-1.5">
                    {categories.flatMap((category) => category.dishes).find((one) => one.id === part.dish_id)?.name}
                    <span className="flex gap-2">
                      {!pick && (
                        <Stepper
                          label={t("portions of dish {dish_id}", { dish_id: part.dish_id })}
                          max={20}
                          value={part.quantity}
                          onChange={(quantity) => setParts(parts.map((one) => (one === part ? { ...one, quantity } : one)))}
                        />
                      )}
                      <Button className="!px-3" aria-label={t("Take this dish out")} onClick={() => setParts(parts.filter((one) => one !== part))}>
                        ×
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
              <Choice label={t("Add a dish")} name="_add_part" value="" onChange={(event) => event.target.value && setParts([...parts, { dish_id: Number(event.target.value), quantity: 1 }])}>
                <option value="">{t("Choose a dish")}</option>
                {fits
                  .filter((one) => !parts.some((part) => part.dish_id === one.id))
                  .map((one) => (
                    <option key={one.id} value={one.id}>
                      {one.name}
                    </option>
                  ))}
              </Choice>
              <Check label={t("The guest picks from these dishes")} checked={pick} onChange={(event) => setPick(event.target.checked)} />
              {pick && (
                <div className="grid grid-cols-2 gap-4">
                  <Field label={t("At least")} name="picks_min" type="number" min={0} max={20} defaultValue={dish?.picks_min ?? 1} error={save.error} />
                  <Field label={t("At most")} name="picks_max" type="number" min={1} max={20} defaultValue={dish?.picks_max ?? 1} error={save.error} />
                </div>
              )}
            </fieldset>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
          {photo ? <PhotoPreview key={photo.name + photo.lastModified} file={photo} /> : dish?.photo && <DishPhoto dish={dish} className="size-28" />}
          <label className="inline-flex min-h-11 cursor-pointer items-center rounded-md border border-line px-4 font-medium focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent hover:bg-raised">
            {photo || dish?.photo ? t("Choose another photo") : t("Choose a photo")}
            <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(event) => setPhoto(event.target.files?.[0] ?? null)} />
          </label>
          {dish?.photo && !photo && (
            <Button disabled={dropPhoto.isPending} onClick={() => dropPhoto.mutate()}>
              {t("Remove the photo")}
            </Button>
          )}
          <span className="text-base text-quiet">{t("It is cut to a square and saved with the dish.")}</span>
        </div>

        <div className="sm:col-span-2">
          <Section
            title={t("Choices for the guest")}
            side={<Button onClick={() => setGroups([...groups, newGroup()])}>{t("Add a question")}</Button>}
          >
            {menu.groups.length > 0 && (
              <div className="mb-4">
                <p className="font-medium">{t("Shared with other dishes")}</p>
                {menu.groups.map((group) => (
                  <Check
                    key={group.id}
                    label={group.name}
                    hint={group.options.map((option) => option.name).join(", ")}
                    checked={shared.includes(group.id)}
                    onChange={() => setShared(shared.includes(group.id) ? shared.filter((id) => id !== group.id) : [...shared, group.id])}
                  />
                ))}
              </div>
            )}
            {groups.length === 0 && <p className="text-quiet">{t("None of its own. Add a question such as “Size” or “Extras” if guests can choose.")}</p>}
            {groups.map((group) => (
              <GroupFields key={group.key} group={group} bad={badOptions === group.name} onChange={(next) => setGroups(groups.map((one) => (one === group ? next : one)))}>
                <Button kind="danger" onClick={() => setGroups(groups.filter((one) => one !== group))}>
                  {t("Remove this question")}
                </Button>
              </GroupFields>
            ))}
          </Section>
        </div>

        <div className="grid gap-4 sm:col-span-2">
          <Problem error={save.error ?? remove.error ?? dropPhoto.error} />
          {asked && (
            <p role="status" className="rounded-md border border-accent px-3 py-2">
              {t("Saved, except the price. The Owner is asked: {asked}.", { asked })}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" kind="main" disabled={save.isPending}>
              {dish ? t("Save") : t("Add to the menu")}
            </Button>
            {dish && (
              <Button kind="danger" className="ml-auto" disabled={remove.isPending} onClick={() => remove.mutate()}>
                {t("Take off the menu")}
              </Button>
            )}
          </div>
          {dish && <p className="text-base text-quiet">{t("Old orders and bills keep the name and price they were made with.")}</p>}
        </div>
      </Form>
    </>
  );
}

type Saved = Dish & { price_asked: string | null };

export function PhotoPreview({ file }: { file: File }) {
  const [url] = useState(() => URL.createObjectURL(file));
  return <img src={url} alt={t("The photo you chose")} className="size-28 rounded-md object-cover" />;
}

