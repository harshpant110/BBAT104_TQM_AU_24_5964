import { type ReactNode, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { call, type Category, type Dish, type FoodType, type MenuToEdit, newKey, type OptionGroup } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { Actions, Button, Check, Choice, Dialog, Field, FoodMark, Form, inRupees, Loading, Mark, MoneyField, PageHead, paise, post, Problem, Section, Segments, Stepper } from "../ui";
import { DishPhoto, howMany, priceTag, SPICE } from "../dishes";
import { SoldOutButton } from "./Kitchen";

/** Categories and dishes in the order guests see them. */
export function MenuScreen() {
  const me = useMe();
  const { data, error } = useLive<MenuToEdit>("menu/edit");
  const [editing, setEditing] = useState<Category | "new" | null>(null);
  const sort = useAct(({ path, ids }: { path: string; ids: number[] }) => call("PUT", path, { ids }));
  if (!data) return <Loading error={error} />;

  const move = (path: string, ids: number[], from: number, by: number) => {
    const next = [...ids];
    next.splice(from + by, 0, ...next.splice(from, 1));
    sort.mutate({ path, ids: next });
  };
  const categoryIds = data.categories.map((category) => category.id);
  return (
    <>
      <PageHead title="Menu">
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setEditing("new")}>Add a category</Button>
          {data.categories.length > 0 && (
            <Link to="dish/new" className="inline-flex min-h-11 items-center rounded-md border border-accent bg-accent px-4 font-medium text-on-accent hover:brightness-110">
              Add a dish
            </Link>
          )}
        </div>
      </PageHead>
      <nav aria-label="More about the menu" className="mb-6 flex flex-wrap gap-x-6">
        {[["choices", "Shared choices"], ["kitchen", "Courses and stations"], ["prices", "Change many prices"], ["file", "Excel or CSV file"]].map(([to, name]) => (
          <Link key={to} to={to!} className="inline-flex min-h-11 items-center font-medium text-accent underline">
            {name}
          </Link>
        ))}
      </nav>
      {data.prices_waiting > 0 && (
        <p className="mb-5">
          <Mark tone="accent">{data.prices_waiting === 1 ? "A price change waits" : `${data.prices_waiting} price changes wait`} for the Owner</Mark>
        </p>
      )}
      <Problem error={sort.error} />
      {data.categories.length === 0 && <p className="text-quiet">Start with a category, such as Starters. Then add its dishes.</p>}
      {data.categories.map((category, i) => {
        const dishIds = category.dishes.map((dish) => dish.id);
        return (
          <section key={category.id} aria-label={category.name} className="mb-9">
            <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
              <h2>{category.name}</h2>
              {category.gst_rate && <Mark tone="quiet">GST {Number(category.gst_rate)}%</Mark>}
              {category.for_guests === false && <Mark tone="quiet">Only for staff</Mark>}
              {category.served_from && (
                <Mark tone="quiet">
                  {category.served_from.slice(0, 5)} to {category.served_until!.slice(0, 5)}
                </Mark>
              )}
              <span className="ml-auto flex gap-1">
                <Mover name={category.name} first={i === 0} last={i === data.categories.length - 1} busy={sort.isPending} onMove={(by) => move("menu/order", categoryIds, i, by)} />
                <Button onClick={() => setEditing(category)} aria-label={`Edit the category ${category.name}`}>
                  Edit
                </Button>
              </span>
            </div>
            <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
              {category.dishes.map((dish, j) => (
                <li key={dish.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
                  <Link to={`dish/${dish.id}`} className="flex min-w-56 flex-1 items-center gap-3 hover:text-accent">
                    {dish.photo ? <DishPhoto dish={dish} className="size-14" /> : <span className="grid size-14 shrink-0 place-items-center rounded-md border border-dashed border-line text-base text-quiet">Photo</span>}
                    <span className="min-w-0">
                      <span className="flex items-center gap-2 font-medium">
                        <FoodMark type={dish.food_type} />
                        {dish.name}
                      </span>
                      <span className="block text-base text-quiet tabular-nums">
                        {priceTag(dish)}
                        {dish.is_meal && ` · set meal of ${dish.parts.length}`}
                        {dish.gst_rate && ` · GST ${Number(dish.gst_rate)}%`}
                        {dish.option_groups.length > 0 && ` · ${dish.option_groups.map((group) => group.name).join(", ")}`}
                      </span>
                    </span>
                  </Link>
                  <span className="flex gap-1">
                    {me.permissions.includes("mark_availability") && (
                      <SoldOutButton dish={dish} />
                    )}
                    <Mover name={dish.name} first={j === 0} last={j === dishIds.length - 1} busy={sort.isPending} onMove={(by) => move(`menu/categories/${category.id}/order`, dishIds, j, by)} />
                  </span>
                </li>
              ))}
              {category.dishes.length === 0 && (
                <li className="px-4 py-3 text-quiet">
                  No dishes yet.{" "}
                  <Link to={`dish/new?category=${category.id}`} className="text-accent underline">
                    Add one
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

function Mover({ name, first, last, busy, onMove }: { name: string; first: boolean; last: boolean; busy: boolean; onMove: (by: -1 | 1) => void }) {
  return (
    <>
      <Button className="!px-3" disabled={first || busy} onClick={() => onMove(-1)} aria-label={`Move ${name} up`}>
        ↑
      </Button>
      <Button className="!px-3" disabled={last || busy} onClick={() => onMove(1)} aria-label={`Move ${name} down`}>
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
    <Dialog title={category ? category.name : "Add a category"} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label="Name" name="name" defaultValue={category?.name} autoComplete="off" maxLength={80} error={save.error} />
        <Field label="GST rate in percent (optional)" name="gst_rate" inputMode="decimal" defaultValue={category?.gst_rate ? Number(category.gst_rate) : ""} error={save.error} hint="Leave empty to use the restaurant’s rate." />
        <Check name="for_guests" label="Guests see it" hint="On the website and on their phones. Without it, only staff can order from it." defaultChecked={category?.for_guests ?? true} />
        <div className="grid grid-cols-2 gap-4">
          <Field label="Daily from" name="served_from" type="time" defaultValue={category?.served_from?.slice(0, 5)} error={save.error} />
          <Field label="Daily until" name="served_until" type="time" defaultValue={category?.served_until?.slice(0, 5)} error={save.error} />
        </div>
        <p className="-mt-2 text-base text-quiet">For example breakfast. Outside these hours guests cannot order it. Staff still can.</p>
        <Problem error={save.error ?? remove.error} />
        {category && (
          <button type="button" className="min-h-11 justify-self-start text-bad underline" disabled={remove.isPending} onClick={() => remove.mutate()}>
            Remove this category
          </button>
        )}
        <Actions onClose={onClose} busy={save.isPending} label={category ? "Save" : "Add"} />
      </Form>
    </Dialog>
  );
}

export type Group = { key: string; id?: number; name: string; pick_min: string; pick_max: string; options: { key: string; id?: number; name: string; price: string }[] };
const newOption = () => ({ key: newKey(), name: "", price: "" });
export const newGroup = (): Group => ({ key: newKey(), name: "", pick_min: "0", pick_max: "1", options: [newOption(), newOption()] });
export const groupToEdit = (group: OptionGroup): Group => ({
  key: String(group.id),
  id: group.id,
  name: group.name,
  pick_min: String(group.pick_min),
  pick_max: String(group.pick_max),
  options: group.options.map((option) => ({ key: String(option.id), id: option.id, name: option.name, price: inRupees(option.price) })),
});
export const groupToSave = (group: Group) => ({
  id: group.id,
  name: group.name,
  pick_min: Number(group.pick_min),
  pick_max: Number(group.pick_max),
  options: group.options.filter((option) => option.name.trim()).map((option) => ({ id: option.id, name: option.name, price: option.price ? paise(option.price) : 0 })),
});

/** One question with its answers. */
export function GroupFields({ group, bad, onChange, children }: { group: Group; bad: boolean; onChange: (group: Group) => void; children?: ReactNode }) {
  const change = (part: Partial<Group>) => onChange({ ...group, ...part });
  return (
    <fieldset className={`mb-4 rounded-lg border p-4 ${bad ? "border-bad" : "border-line"}`}>
      <legend className="sr-only">{group.name || "New question"}</legend>
      <div className="grid gap-4 sm:grid-cols-[1fr_7rem_7rem]">
        <Field label="Question" name={`_question_${group.key}`} value={group.name} maxLength={60} placeholder="Size" onChange={(event) => change({ name: event.target.value })} />
        <Field label="At least" name={`_min_${group.key}`} type="number" min={0} max={20} value={group.pick_min} onChange={(event) => change({ pick_min: event.target.value })} />
        <Field label="At most" name={`_max_${group.key}`} type="number" min={1} max={20} value={group.pick_max} onChange={(event) => change({ pick_max: event.target.value })} />
      </div>
      <p className="mt-1 mb-3 text-base text-quiet">The waiter sees: {howMany(Number(group.pick_min), Number(group.pick_max))}.</p>
      {group.options.map((option, i) => {
        const set = (part: Partial<typeof option>) => change({ options: group.options.map((one) => (one === option ? { ...one, ...part } : one)) });
        return (
          <div key={option.key} className="mb-2 grid grid-cols-[1fr_7rem_auto] gap-2">
            <input className="control" aria-label={`Answer ${i + 1}`} placeholder="Answer" maxLength={60} value={option.name} onChange={(event) => set({ name: event.target.value })} />
            <input className="control" aria-label={`Extra price for answer ${i + 1}`} placeholder="+ ₹0" inputMode="decimal" value={option.price} onChange={(event) => set({ price: event.target.value })} />
            <Button className="!px-3" aria-label={`Remove answer ${i + 1}`} disabled={group.options.length === 1} onClick={() => change({ options: group.options.filter((one) => one !== option) })}>
              ×
            </Button>
          </div>
        );
      })}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button onClick={() => change({ options: [...group.options, newOption()] })}>Add an answer</Button>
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
  if (!dish && dishId !== "new") return <PageHead title="This dish is no longer on the menu" />;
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
      <PageHead title={dish?.name ?? "Add a dish"}>
        <Link to="/menu" className="text-accent underline">
          Back to the menu
        </Link>
      </PageHead>
      <Form className="grid max-w-2xl gap-5 sm:grid-cols-2" onSubmit={(values) => save.mutate(values)}>
        <div className="sm:col-span-2">
          <Field label="Name" name="name" defaultValue={dish?.name} autoComplete="off" maxLength={120} error={save.error} />
        </div>
        <div className="sm:col-span-2">
          <Field label="Description (optional)" name="description" defaultValue={dish?.description} autoComplete="off" maxLength={500} error={save.error} hint="Guests read this on the menu." />
        </div>
        <div className="sm:col-span-2">
          <Segments
            label="How it is sold"
            value={sold}
            onChange={setSold}
            options={[
              { value: "whole", name: "One size" },
              { value: "half", name: "Whole and half" },
              { value: "kilo", name: "By weight" },
            ]}
          />
        </div>
        <MoneyField
          label={{ whole: "Price in rupees", half: "Price of a whole portion", kilo: "Price of a kilo" }[sold]}
          name="price"
          defaultValue={inRupees(dish?.price)}
          error={save.error}
          hint={menu.prices_need_owner && dish && me.role !== "owner" ? "Before GST. The Owner approves a new price first." : "Before GST."}
        />
        {sold === "half" && <MoneyField label="Price of half a portion" name="half_price" defaultValue={inRupees(dish?.half_price)} error={save.error} />}
        <Choice label="Category" name="category_id" defaultValue={dish?.category_id ?? search.get("category") ?? categories[0]?.id} error={save.error}>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </Choice>
        <fieldset>
          <legend className="font-medium">Type</legend>
          <div className="flex flex-wrap gap-x-5">
            {([["veg", "Veg"], ["egg", "Egg"], ["non_veg", "Non-veg"]] as [FoodType, string][]).map(([type, name]) => (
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
        <Field label="GST rate in percent (optional)" name="gst_rate" inputMode="decimal" defaultValue={dish?.gst_rate ? Number(dish.gst_rate) : ""} error={save.error} hint="Leave empty to use the category’s rate." />
        {menu.courses.length > 0 && (
          <Choice label="Course" name="course_id" defaultValue={dish?.course_id ?? ""} error={save.error} hint="Later courses wait until the waiter sends them.">
            <option value="">At once</option>
            {menu.courses.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </Choice>
        )}
        {menu.stations.length > 0 && (
          <Choice label="Kitchen station" name="station_id" defaultValue={dish?.station_id ?? ""} error={save.error}>
            <option value="">Any station</option>
            {menu.stations.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </Choice>
        )}

        <Choice label="How hot" name="spice" defaultValue={dish?.spice ?? 0} error={save.error}>
          {SPICE.map((name, level) => (
            <option key={level} value={level}>
              {name || "Say nothing"}
            </option>
          ))}
        </Choice>
        <div>
          <Check name="is_vegan" label="Vegan" hint="No milk, ghee, eggs or honey either." defaultChecked={dish?.is_vegan} />
          <Check name="is_halal" label="Halal" defaultChecked={dish?.is_halal} />
          <Check name="is_gluten_free" label="Gluten-free" defaultChecked={dish?.is_gluten_free} />
        </div>
        <details className="sm:col-span-2" open={Boolean(dish?.served_from || dish?.season_from) || undefined}>
          <summary className="min-h-11 py-2 font-medium text-accent">Only at certain times</summary>
          <p className="mb-3 text-quiet">Outside these times guests cannot order it. Staff still can.</p>
          <div className="grid gap-4 sm:grid-cols-4">
            <Field label="Daily from" name="served_from" type="time" defaultValue={dish?.served_from?.slice(0, 5)} error={save.error} />
            <Field label="Daily until" name="served_until" type="time" defaultValue={dish?.served_until?.slice(0, 5)} error={save.error} />
            <Field label="Season from" name="season_from" type="date" defaultValue={dish?.season_from ?? ""} error={save.error} />
            <Field label="Season until" name="season_until" type="date" defaultValue={dish?.season_until ?? ""} error={save.error} />
          </div>
        </details>

        <details className="sm:col-span-2" open={Boolean(dish && (dish.code || dish.barcode || dish.hsn || dish.cost_price || dish.prep_minutes || dish.calories || (dish.supply ?? "taxable") !== "taxable")) || undefined}>
          <summary className="min-h-11 py-2 font-medium text-accent">Codes, cost and tax details</summary>
          <div className="grid gap-4 pt-1 sm:grid-cols-3">
            <Field label="Short code" name="code" defaultValue={dish?.code} maxLength={30} autoComplete="off" error={save.error} hint="Finds the dish fast." />
            <Field label="Barcode" name="barcode" defaultValue={dish?.barcode} maxLength={40} autoComplete="off" error={save.error} />
            <Field label="HSN or SAC code" name="hsn" defaultValue={dish?.hsn} maxLength={8} inputMode="numeric" autoComplete="off" error={save.error} hint="Printed on the bill. 4, 6 or 8 digits." />
            <MoneyField label="What it costs you" name="cost_price" defaultValue={inRupees(dish?.cost_price)} error={save.error} hint="Only seen here and in reports." />
            <Field label="Minutes to make" name="prep_minutes" type="number" min={1} max={600} defaultValue={dish?.prep_minutes ?? undefined} error={save.error} />
            <Field label="Calories" name="calories" type="number" min={0} max={9999} defaultValue={dish?.calories ?? undefined} error={save.error} hint="Guests see it." />
            <div className="sm:col-span-2">
              <Choice label="GST treatment" name="supply" defaultValue={dish?.supply ?? "taxable"} error={save.error}>
                <option value="taxable">Taxable</option>
                <option value="nil">Nil-rated</option>
                <option value="exempt">Exempt</option>
                <option value="outside">Outside GST</option>
              </Choice>
            </div>
          </div>
        </details>

        <div className="sm:col-span-2">
          <Check label="This is a set meal" hint="It has one price and is made of other dishes, such as a thali. The kitchen sees each dish." checked={isMeal} disabled={sold === "kilo"} onChange={(event) => setIsMeal(event.target.checked)} />
          {isMeal && (
            <fieldset className={`mt-2 rounded-lg border p-4 ${save.error?.fields.parts ? "border-bad" : "border-line"}`}>
              <legend className="px-1 font-semibold">Dishes in this meal</legend>
              <ul className="divide-y divide-line">
                {parts.map((part) => (
                  <li key={part.dish_id} className="flex min-h-12 flex-wrap items-center justify-between gap-3 py-1.5">
                    {categories.flatMap((category) => category.dishes).find((one) => one.id === part.dish_id)?.name}
                    <span className="flex gap-2">
                      {!pick && (
                        <Stepper
                          label={`portions of dish ${part.dish_id}`}
                          max={20}
                          value={part.quantity}
                          onChange={(quantity) => setParts(parts.map((one) => (one === part ? { ...one, quantity } : one)))}
                        />
                      )}
                      <Button className="!px-3" aria-label="Take this dish out" onClick={() => setParts(parts.filter((one) => one !== part))}>
                        ×
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
              <Choice label="Add a dish" name="_add_part" value="" onChange={(event) => event.target.value && setParts([...parts, { dish_id: Number(event.target.value), quantity: 1 }])}>
                <option value="">Choose a dish</option>
                {fits
                  .filter((one) => !parts.some((part) => part.dish_id === one.id))
                  .map((one) => (
                    <option key={one.id} value={one.id}>
                      {one.name}
                    </option>
                  ))}
              </Choice>
              <Check label="The guest picks from these dishes" checked={pick} onChange={(event) => setPick(event.target.checked)} />
              {pick && (
                <div className="grid grid-cols-2 gap-4">
                  <Field label="At least" name="picks_min" type="number" min={0} max={20} defaultValue={dish?.picks_min ?? 1} error={save.error} />
                  <Field label="At most" name="picks_max" type="number" min={1} max={20} defaultValue={dish?.picks_max ?? 1} error={save.error} />
                </div>
              )}
            </fieldset>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
          {photo ? <PhotoPreview file={photo} /> : dish?.photo && <DishPhoto dish={dish} className="size-28" />}
          <label className="inline-flex min-h-11 cursor-pointer items-center rounded-md border border-line px-4 font-medium focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent hover:bg-raised">
            {photo || dish?.photo ? "Choose another photo" : "Choose a photo"}
            <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(event) => setPhoto(event.target.files?.[0] ?? null)} />
          </label>
          {dish?.photo && !photo && (
            <Button disabled={dropPhoto.isPending} onClick={() => dropPhoto.mutate()}>
              Remove the photo
            </Button>
          )}
          <span className="text-base text-quiet">It is cut to a square and saved with the dish.</span>
        </div>

        <div className="sm:col-span-2">
          <Section
            title="Choices for the guest"
            side={<Button onClick={() => setGroups([...groups, newGroup()])}>Add a question</Button>}
          >
            {menu.groups.length > 0 && (
              <div className="mb-4">
                <p className="font-medium">Shared with other dishes</p>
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
            {groups.length === 0 && <p className="text-quiet">None of its own. Add a question such as “Size” or “Extras” if guests can choose.</p>}
            {groups.map((group) => (
              <GroupFields key={group.key} group={group} bad={badOptions === group.name} onChange={(next) => setGroups(groups.map((one) => (one === group ? next : one)))}>
                <Button kind="danger" onClick={() => setGroups(groups.filter((one) => one !== group))}>
                  Remove this question
                </Button>
              </GroupFields>
            ))}
          </Section>
        </div>

        <div className="grid gap-4 sm:col-span-2">
          <Problem error={save.error ?? remove.error ?? dropPhoto.error} />
          {asked && (
            <p role="status" className="rounded-md border border-accent px-3 py-2">
              Saved, except the price. The Owner is asked: {asked}.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" kind="main" disabled={save.isPending}>
              {dish ? "Save" : "Add to the menu"}
            </Button>
            {dish && (
              <Button kind="danger" className="ml-auto" disabled={remove.isPending} onClick={() => remove.mutate()}>
                Take off the menu
              </Button>
            )}
          </div>
          {dish && <p className="text-base text-quiet">Old orders and bills keep the name and price they were made with.</p>}
        </div>
      </Form>
    </>
  );
}

type Saved = Dish & { price_asked: string | null };

function PhotoPreview({ file }: { file: File }) {
  const [url] = useState(() => URL.createObjectURL(file));
  return <img src={url} alt="The photo you chose" className="size-28 rounded-md object-cover" />;
}
