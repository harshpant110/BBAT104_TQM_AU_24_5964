import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { call, type Category, type Dish, type FoodType, type Menu } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { Actions, Button, Check, Choice, Dialog, Field, FoodMark, Form, inRupees, Loading, Mark, MoneyField, PageHead, paise, post, Problem, rupees, Section } from "../ui";
import { DishPhoto, howMany } from "./PickDishes";

/** Categories and dishes in the order guests see them. */
export function MenuScreen() {
  const me = useMe();
  const { data, error } = useLive<Menu>("menu/edit");
  const [editing, setEditing] = useState<Category | "new" | null>(null);
  const sort = useAct(({ path, ids }: { path: string; ids: number[] }) => call("PUT", path, { ids }));
  const available = useAct(({ id, is_available }: { id: number; is_available: boolean }) => call("PUT", `dishes/${id}/availability`, { is_available }));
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
      <Problem error={sort.error ?? available.error} />
      {data.categories.length === 0 && <p className="text-quiet">Start with a category, such as Starters. Then add its dishes.</p>}
      {data.categories.map((category, i) => {
        const dishIds = category.dishes.map((dish) => dish.id);
        return (
          <section key={category.id} aria-label={category.name} className="mb-9">
            <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
              <h2>{category.name}</h2>
              {category.gst_rate && <Mark tone="quiet">GST {Number(category.gst_rate)}%</Mark>}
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
                        {rupees(dish.price)}
                        {dish.gst_rate && ` · GST ${Number(dish.gst_rate)}%`}
                        {dish.option_groups.length > 0 && ` · ${dish.option_groups.map((group) => group.name).join(", ")}`}
                      </span>
                    </span>
                  </Link>
                  <span className="flex gap-1">
                    {me.permissions.includes("mark_availability") && (
                      <Button
                        disabled={available.isPending}
                        className={dish.is_available ? "" : "border-bad text-bad"}
                        onClick={() => available.mutate({ id: dish.id, is_available: !dish.is_available })}
                        aria-label={`${dish.name}: ${dish.is_available ? "mark sold out" : "available again"}`}
                      >
                        {dish.is_available ? "Available" : "Sold out"}
                      </Button>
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
    const body = { name: values.name, gst_rate: values.gst_rate || null };
    return category ? call("PUT", `menu/categories/${category.id}`, body) : post("menu/categories", body);
  }, onClose);
  const remove = useAct(() => post(`menu/categories/${category!.id}/remove`), onClose);
  return (
    <Dialog title={category ? category.name : "Add a category"} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label="Name" name="name" defaultValue={category?.name} autoComplete="off" maxLength={80} error={save.error} />
        <Field label="GST rate in percent (optional)" name="gst_rate" inputMode="decimal" defaultValue={category?.gst_rate ? Number(category.gst_rate) : ""} error={save.error} hint="Leave empty to use the restaurant’s rate." />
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

type Group = { key: string; name: string; pick_min: string; pick_max: string; options: { key: string; name: string; price: string }[] };
const newOption = () => ({ key: crypto.randomUUID(), name: "", price: "" });

export function DishForm() {
  const { dishId } = useParams();
  const { data, error } = useLive<Menu>("menu/edit");
  if (!data) return <Loading error={error} />;
  const dish = data.categories.flatMap((category) => category.dishes).find((one) => one.id === Number(dishId));
  if (!dish && dishId !== "new") return <PageHead title="This dish is no longer on the menu" />;
  return <EditDish key={dishId} dish={dish} categories={data.categories} />;
}

function EditDish({ dish, categories }: { dish?: Dish; categories: Category[] }) {
  const go = useNavigate();
  const [search] = useSearchParams();
  const [photo, setPhoto] = useState<File | null>(null);
  const [groups, setGroups] = useState<Group[]>(
    () =>
      dish?.option_groups.map((group) => ({
        key: String(group.id),
        name: group.name,
        pick_min: String(group.pick_min),
        pick_max: String(group.pick_max),
        options: group.options.map((option) => ({ key: String(option.id), name: option.name, price: inRupees(option.price) })),
      })) ?? [],
  );
  const save = useAct(
    async (values: Record<string, string>) => {
      const body = {
        category_id: Number(values.category_id),
        name: values.name,
        description: values.description,
        price: paise(values.price),
        food_type: values.food_type,
        gst_rate: values.gst_rate || null,
        option_groups: groups.map((group) => ({
          name: group.name,
          pick_min: Number(group.pick_min),
          pick_max: Number(group.pick_max),
          options: group.options.filter((option) => option.name.trim()).map((option) => ({ name: option.name, price: option.price ? paise(option.price) : 0 })),
        })),
      };
      const saved = dish ? await call<Dish>("PUT", `menu/dishes/${dish.id}`, body) : await post<Dish>("menu/dishes", body);
      if (!photo) return true;
      try {
        await call("PUT", `menu/dishes/${saved.id}/photo`, photo);
        return true;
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
  const change = (key: string, part: Partial<Group>) => setGroups(groups.map((group) => (group.key === key ? { ...group, ...part } : group)));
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
        <MoneyField label="Price in rupees" name="price" defaultValue={inRupees(dish?.price)} error={save.error} hint="Before GST." />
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
            side={<Button onClick={() => setGroups([...groups, { key: crypto.randomUUID(), name: "", pick_min: "0", pick_max: "1", options: [newOption(), newOption()] }])}>Add a question</Button>}
          >
            {groups.length === 0 && <p className="text-quiet">None. Add a question such as “Size” or “Extras” if guests can choose.</p>}
            {groups.map((group) => (
              <fieldset key={group.key} className={`mb-4 rounded-lg border p-4 ${badOptions === group.name ? "border-bad" : "border-line"}`}>
                <legend className="sr-only">{group.name || "New question"}</legend>
                <div className="grid gap-4 sm:grid-cols-[1fr_7rem_7rem]">
                  <Field label="Question" name={`_question_${group.key}`} value={group.name} maxLength={60} placeholder="Size" onChange={(event) => change(group.key, { name: event.target.value })} />
                  <Field label="At least" name={`_min_${group.key}`} type="number" min={0} max={20} value={group.pick_min} onChange={(event) => change(group.key, { pick_min: event.target.value })} />
                  <Field label="At most" name={`_max_${group.key}`} type="number" min={1} max={20} value={group.pick_max} onChange={(event) => change(group.key, { pick_max: event.target.value })} />
                </div>
                <p className="mt-1 mb-3 text-base text-quiet">The waiter sees: {howMany(Number(group.pick_min), Number(group.pick_max))}.</p>
                {group.options.map((option, i) => {
                  const set = (part: Partial<typeof option>) => change(group.key, { options: group.options.map((one) => (one === option ? { ...one, ...part } : one)) });
                  return (
                    <div key={option.key} className="mb-2 grid grid-cols-[1fr_7rem_auto] gap-2">
                      <input className="control" aria-label={`Answer ${i + 1}`} placeholder="Answer" maxLength={60} value={option.name} onChange={(event) => set({ name: event.target.value })} />
                      <input className="control" aria-label={`Extra price for answer ${i + 1}`} placeholder="+ ₹0" inputMode="decimal" value={option.price} onChange={(event) => set({ price: event.target.value })} />
                      <Button className="!px-3" aria-label={`Remove answer ${i + 1}`} disabled={group.options.length === 1} onClick={() => change(group.key, { options: group.options.filter((one) => one !== option) })}>
                        ×
                      </Button>
                    </div>
                  );
                })}
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button onClick={() => change(group.key, { options: [...group.options, newOption()] })}>Add an answer</Button>
                  <Button kind="danger" onClick={() => setGroups(groups.filter((one) => one !== group))}>
                    Remove this question
                  </Button>
                </div>
              </fieldset>
            ))}
          </Section>
        </div>

        <div className="grid gap-4 sm:col-span-2">
          <Problem error={save.error ?? remove.error ?? dropPhoto.error} />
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

function PhotoPreview({ file }: { file: File }) {
  const [url] = useState(() => URL.createObjectURL(file));
  return <img src={url} alt="The photo you chose" className="size-28 rounded-md object-cover" />;
}

/** To print and put on the tables. Guests scan it to read the menu; they cannot order with it. */
export function QrScreen() {
  const address = `${location.origin}/menu`;
  return (
    <>
      <div className="print:hidden">
        <PageHead title="QR code">
          <Button kind="main" onClick={() => print()}>
            Print
          </Button>
        </PageHead>
        <p className="mb-6 max-w-xl text-quiet">
          Guests scan this to open your menu on their phone, without an account. It always shows today’s prices and what is sold out. It leads to{" "}
          <a href="/menu" target="_blank" className="break-all text-accent underline" rel="noreferrer">
            {address}
          </a>
          .
        </p>
      </div>
      <figure className="w-72 rounded-lg bg-white p-6 text-center text-black print:mx-auto print:w-[12cm]">
        <img src="/api/menu/qr.svg" alt={`QR code for ${address}`} className="w-full" />
        <figcaption className="mt-3 text-xl font-semibold">Scan to see our menu</figcaption>
      </figure>
    </>
  );
}
