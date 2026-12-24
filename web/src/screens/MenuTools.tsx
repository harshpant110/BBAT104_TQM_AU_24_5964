import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import { call, type MenuToEdit, newKey } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { type Reading, SheetLinks, SheetUpload } from "../sheet";
import { Actions, Button, Check, Choice, Dialog, Field, Form, Loading, PageHead, post, Problem, rupees, Rows, Section } from "../ui";
import { type Group, GroupFields, groupToEdit, groupToSave, newGroup, PhotoPreview } from "./MenuEditor";
import { t } from "../words";

function Tool({ title, children }: { title: string; children: (menu: MenuToEdit) => ReactNode }) {
  const { data, error } = useLive<MenuToEdit>("menu/edit");
  return (
    <>
      <PageHead title={title}>
        <Link to="/menu" className="text-accent underline">
          {t("Back to the menu")}
        </Link>
      </PageHead>
      {data ? children(data) : <Loading error={error} />}
    </>
  );
}

/* ---------------------------------------------------------------- questions many dishes share */

export function SharedChoicesScreen() {
  const [open, setOpen] = useState<MenuToEdit["groups"][number] | "new" | null>(null);
  return (
    <Tool title={t("Shared choices")}>
      {(menu) => (
        <>
          <p className="mb-5 max-w-2xl text-quiet">{t("A question such as “How spicy?” that many dishes ask. Change it here once, and it changes on every dish.")}</p>
          <ul className="mb-5 max-w-2xl divide-y divide-line rounded-lg border border-line bg-panel empty:hidden">
            {menu.groups.map((group) => (
              <li key={group.id} className="flex items-center justify-between gap-4 px-4 py-3">
                <span>
                  <span className="block font-semibold">{group.name}</span>
                  <span className="block text-quiet">{group.options.map((option) => option.name + (option.price ? ` +${rupees(option.price)}` : "")).join(", ")}</span>
                  <span className="block text-base text-quiet">{t("On {dish_ids}", { dish_ids: group.dish_ids.length === 1 ? t("1 dish") : t("{dish_ids} dishes", { dish_ids: group.dish_ids.length }) })}</span>
                </span>
                <Button onClick={() => setOpen(group)} aria-label={t("Edit {name}", { name: group.name })}>
                  {t("Edit")}
                </Button>
              </li>
            ))}
          </ul>
          <Button kind="main" onClick={() => setOpen("new")}>
            {t("Add a shared question")}
          </Button>
          {open && <SharedGroup group={open === "new" ? null : open} menu={menu} onClose={() => setOpen(null)} />}
        </>
      )}
    </Tool>
  );
}

function SharedGroup({ group, menu, onClose }: { group: MenuToEdit["groups"][number] | null; menu: MenuToEdit; onClose: () => void }) {
  const [draft, setDraft] = useState<Group>(() => (group ? groupToEdit(group) : newGroup()));
  const [dishes, setDishes] = useState(group?.dish_ids ?? []);
  const save = useAct(() => {
    const body = { ...groupToSave(draft), dish_ids: dishes };
    return group ? call("PUT", `menu/groups/${group.id}`, body) : post("menu/groups", body);
  }, onClose);
  const remove = useAct(() => post(`menu/groups/${group!.id}/remove`), onClose);
  return (
    <Dialog title={group?.name ?? t("A question for many dishes")} wide onClose={onClose}>
      <Form onSubmit={() => save.mutate()}>
        <GroupFields group={draft} bad={Boolean(save.error?.fields.option_groups)} onChange={setDraft} />
        <h3 className="font-semibold">{t("Which dishes ask it")}</h3>
        <div className="mb-4 max-h-72 overflow-y-auto">
          {menu.categories.map((category) => {
            const ids = category.dishes.map((dish) => dish.id);
            const all = ids.length > 0 && ids.every((id) => dishes.includes(id));
            return (
              <details key={category.id} className="border-t border-line">
                <summary className="flex min-h-11 items-center justify-between gap-3 py-2 font-medium">
                  {category.name}
                  <span className="font-normal text-quiet">
                    {t("{ids} of {ids2}", { ids: ids.filter((id) => dishes.includes(id)).length, ids2: ids.length })}
                  </span>
                </summary>
                <Check label={t("All of {name}", { name: category.name })} checked={all} onChange={() => setDishes(all ? dishes.filter((id) => !ids.includes(id)) : [...new Set([...dishes, ...ids])])} />
                {category.dishes.map((dish) => (
                  <Check key={dish.id} label={dish.name} checked={dishes.includes(dish.id)} onChange={() => setDishes(dishes.includes(dish.id) ? dishes.filter((id) => id !== dish.id) : [...dishes, dish.id])} />
                ))}
              </details>
            );
          })}
        </div>
        <Problem error={save.error ?? remove.error} />
        {group && (
          <button type="button" className="min-h-11 text-bad underline" disabled={remove.isPending} onClick={() => remove.mutate()}>
            {t("Remove this question everywhere")}
          </button>
        )}
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- courses and stations */

export function CoursesScreen() {
  return (
    <Tool title={t("Courses and stations")}>
      {(menu) => (
        <div className="grid max-w-2xl gap-4">
          <Section title={t("Courses")}>
            <p className="mb-3 text-quiet">{t("In the order they are served, such as Starters, Mains, Desserts. The kitchen gets the first course at once. The next ones wait until the waiter sends them. Without courses, everything goes at once.")}</p>
            <NameList path="menu/courses" rows={menu.courses} what="course" />
          </Section>
          <Section title={t("Kitchen stations")}>
            <p className="mb-3 text-quiet">{t("Such as Tandoor or Bar. Each station gets a ticket of its own with just its dishes, and a tablet can show one station. Choose the station of each dish on the dish itself.")}</p>
            <NameList path="menu/stations" rows={menu.stations} what="station" />
          </Section>
        </div>
      )}
    </Tool>
  );
}

type Row = { key: string; id?: number; name: string; target_minutes?: string };
export function NameList({ path, rows, what }: { path: string; rows: { id: number; name: string; target_minutes?: number | null }[]; what: "course" | "station" | "place" }) {
  const start = () => rows.map((row): Row => ({ key: String(row.id), id: row.id, name: row.name, target_minutes: String(row.target_minutes ?? "") }));
  const [draft, setDraft] = useState<Row[] | null>(null);
  const list = draft ?? start();
  const thing = { course: t("course"), station: t("station"), place: t("place") }[what];
  const save = useAct(
    () =>
      call("PUT", path, {
        rows: list.filter((row) => row.name.trim()).map((row) => ({ id: row.id, name: row.name, ...(what === "station" && { target_minutes: Number(row.target_minutes) || null }) })),
      }),
    () => setDraft(null),
  );
  const change = (i: number, part: Partial<Row>) => setDraft(list.map((row, j) => (i === j ? { ...row, ...part } : row)));
  const swap = (i: number, j: number) => setDraft(list.map((row, k) => (k === i ? list[j]! : k === j ? list[i]! : row)));
  return (
    <Form className="grid gap-2" onSubmit={() => save.mutate()}>
      {list.map((row, i) => (
        <div key={row.key} className="flex gap-2">
          <input className="control" aria-label={t("Name of {what} {i}", { what: thing, i: i + 1 })} maxLength={40} value={row.name} onChange={(event) => change(i, { name: event.target.value })} />
          {what === "station" && (
            <input
              className="control !w-28"
              type="number"
              min={1}
              max={240}
              aria-label={t("Minutes until late, {what} {i}", { what: thing, i: i + 1 })}
              placeholder={t("Minutes")}
              value={row.target_minutes}
              onChange={(event) => change(i, { target_minutes: event.target.value })}
            />
          )}
          <Button className="!px-3" aria-label={t("Move {name} up", { name: row.name })} disabled={i === 0} onClick={() => swap(i, i - 1)}>
            ↑
          </Button>
          <Button className="!px-3" aria-label={t("Remove {name}", { name: row.name || thing })} onClick={() => setDraft(list.filter((_, j) => j !== i))}>
            ×
          </Button>
        </div>
      ))}
      {what === "station" && list.length > 0 && <p className="text-base text-quiet">{t("A ticket is late after these minutes. Empty means the time of the whole kitchen.")}</p>}
      <Problem error={save.error} />
      <div className="flex gap-2">
        <Button onClick={() => setDraft([...list, { key: newKey(), name: "" }])}>{t("Add a {what}", { what: thing })}</Button>
        {draft && (
          <Button type="submit" kind="main" disabled={save.isPending}>
            {t("Save")}
          </Button>
        )}
      </div>
    </Form>
  );
}

/* ---------------------------------------------------------------- many prices at once */

type NewPrices = { asked: string | null; dishes: { id: number; name: string; category: string; price: number; new_price: number; half_price: number | null; new_half_price: number | null }[] };

export function PricesScreen() {
  const me = useMe();
  const [found, setFound] = useState<{ rows: NewPrices["dishes"]; body: object } | null>(null);
  const [said, setSaid] = useState("");
  const look = useAct((body: object) => post<NewPrices>("menu/prices", body).then((result) => ({ rows: result.dishes, body })), (result) => {
    setFound(result);
    setSaid("");
  });
  const save = useAct(
    () => post<NewPrices>("menu/prices", { ...found!.body, save: true, seen: Object.fromEntries(found!.rows.map((row) => [row.id, row.new_price])) }),
    (result) => {
      setSaid(result.asked ? t("The Owner is asked. The prices change when they say yes.") : t("The prices of {dishes} dishes are changed.", { dishes: result.dishes.length }));
      setFound(null);
    },
  );
  return (
    <Tool title={t("Change many prices")}>
      {(menu) => (
        <>
          <Form
            className="mb-6 grid max-w-2xl items-end gap-4 sm:grid-cols-2"
            onSubmit={(values) => look.mutate({ category_id: values.category_id ? Number(values.category_id) : null, percent: values.percent || "0", whole_rupees: "whole_rupees" in values })}
          >
            <Choice label={t("Which dishes")} name="category_id" error={look.error}>
              <option value="">{t("The whole menu")}</option>
              {menu.categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </Choice>
            <Field label={t("By how many percent")} name="percent" type="number" step="0.01" min={-90} max={500} placeholder={t("5, or -10")} error={look.error} />
            <Check name="whole_rupees" label={t("Round to whole rupees")} defaultChecked />
            <Button type="submit" disabled={look.isPending}>
              {t("Show the new prices")}
            </Button>
          </Form>
          <Problem error={look.error ?? save.error} />
          {said && (
            <p role="status" className="text-good">
              {said}
            </p>
          )}
          {found && (
            <>
              <Rows
                head={[t("Dish"), t("Category"), t("Now"), t("New")]}
                right={[2, 3]}
                empty={t("No price changes.")}
                rows={found.rows.map((row) => [
                  row.name,
                  row.category,
                  <>
                    {rupees(row.price)}
                    {row.half_price !== null && t(", half {half_price}", { half_price: rupees(row.half_price) })}
                  </>,
                  <strong key="new">
                    {rupees(row.new_price)}
                    {row.new_half_price !== null && t(", half {new_half_price}", { new_half_price: rupees(row.new_half_price) })}
                  </strong>,
                ])}
              />
              {found.rows.length > 0 && (
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <Button kind="main" disabled={save.isPending} onClick={() => save.mutate()}>
                    {menu.prices_need_owner && me.role !== "owner" ? t("Ask the Owner for these prices") : t("Change {rows} prices", { rows: found.rows.length })}
                  </Button>
                  <span className="text-quiet">{t("Open orders keep the price they were made with.")}</span>
                </div>
              )}
            </>
          )}
        </>
      )}
    </Tool>
  );
}

/* ---------------------------------------------------------------- the menu as a file */

type MenuReading = Reading & { categories: string[]; prices_wait: number };

export function MenuFileScreen() {
  const [food, setFood] = useState("");
  return (
    <Tool title={t("The menu as a file")}>
      {() => (
        <>
          <Section title={t("Download")}>
            <SheetLinks all="menu/file" empty="menu/file.xlsx?empty=true" />
          </Section>
          <Section title={t("Upload")}>
            <p className="mb-4 max-w-2xl text-quiet">{t("First you see what would change. Nothing is saved before you say so. A dish is found by its code, or by its name in its category. Empty cells change nothing, and no dish is ever removed.")}</p>
            <SheetUpload<MenuReading>
              path={`menu/file?food_type=${food}`}
              thing={t("Dish")}
              label={t("Save to the menu")}
              more={(seen) => (
                <>
                  {seen.categories.length > 0 && !seen.saved && t(" New categories: {categories}.", { categories: seen.categories.join(", ") })}
                  {seen.prices_wait > 0 && (seen.saved ? t(" The Owner is asked about {prices_wait} new prices.", { prices_wait: seen.prices_wait }) : t(" {prices_wait} new prices wait for the Owner.", { prices_wait: seen.prices_wait }))}
                </>
              )}
            >
              <Choice label={t("New dishes without a food type are")} name="food_type" value={food} onChange={(event) => setFood(event.target.value)}>
                <option value="">{t("Not accepted")}</option>
                <option value="veg">{t("Veg")}</option>
                <option value="egg">{t("Egg")}</option>
                <option value="non_veg">{t("Non-veg")}</option>
              </Choice>
            </SheetUpload>
          </Section>
        </>
      )}
    </Tool>
  );
}

/* ---------------------------------------------------------------- many photos at once */

const plain = (text: string) => text.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** The dish whose name is in the name of the file, such as "Butter Chicken (2).jpg". The longest name wins: "Dal Makhani" before "Dal". */
function dishOf(file: File, dishes: { id: number; name: string }[]) {
  const name = ` ${plain(file.name.replace(/\.\w+$/, ""))} `;
  return dishes.filter((dish) => name.includes(` ${plain(dish.name)} `)).sort((a, b) => b.name.length - a.name.length)[0]?.id ?? null;
}

export function PhotosScreen() {
  const [chosen, setChosen] = useState<{ file: File; dish: number | null; wrong?: string }[]>([]);
  const [saved, setSaved] = useState(0);
  const save = useAct(async () => {
    const left: typeof chosen = [];
    let done = 0;
    for (const one of chosen) {
      if (!one.dish) continue;
      // One photo that is refused does not stop the others.
      await call("PUT", `menu/dishes/${one.dish}/photo`, one.file).then(() => done++, (error: Error) => left.push({ ...one, wrong: error.message }));
    }
    setSaved(done);
    setChosen(left);
  });
  return (
    <Tool title={t("Many photos")}>
      {(menu) => {
        const dishes = menu.categories.flatMap((category) => category.dishes);
        const ready = chosen.filter((one) => one.dish).length;
        return (
          <div className="max-w-3xl">
            <p className="mb-5 text-quiet">{t("Choose many photos at once. Each goes to the dish whose name is in the name of its file, such as Butter Chicken.jpg. You see them first and can change the dish. A photo takes the place of the one before.")}</p>
            <label className="mb-5 inline-flex min-h-11 cursor-pointer items-center rounded-md border border-line px-4 font-medium focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent hover:bg-raised">
              {t("Choose photos")}
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(event) => (setSaved(0), setChosen([...(event.target.files ?? [])].map((file) => ({ file, dish: dishOf(file, dishes) }))))}
              />
            </label>
            {saved > 0 && <p role="status" className="mb-5 font-medium text-good">{t("Photos saved: {saved}", { saved })}</p>}
            <ul className="mb-5 divide-y divide-line rounded-lg border border-line bg-panel empty:hidden">
              {chosen.map(({ file, dish, wrong }, i) => (
                <li key={file.name + file.lastModified} className="flex flex-wrap items-center gap-4 px-4 py-3">
                  <PhotoPreview file={file} />
                  <div className="min-w-56 flex-1">
                    <Choice label={file.name} name={`dish-${i}`} value={dish ?? ""} onChange={(event) => setChosen(chosen.map((one, at) => (at === i ? { ...one, dish: Number(event.target.value) || null } : one)))}>
                      <option value="">{t("Leave this photo out")}</option>
                      {dishes.map((one) => (
                        <option key={one.id} value={one.id}>
                          {one.name}
                        </option>
                      ))}
                    </Choice>
                    {wrong && <p role="alert" className="mt-1 text-bad">{wrong}</p>}
                  </div>
                </li>
              ))}
            </ul>
            {chosen.length > 0 && (
              <Button kind="main" disabled={!ready || save.isPending} onClick={() => save.mutate()}>
                {save.isPending ? t("Saving") : t("Save {ready}", { ready: ready === 1 ? t("1 photo") : t("{n} photos", { n: ready }) })}
              </Button>
            )}
          </div>
        );
      }}
    </Tool>
  );
}
