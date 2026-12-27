import { ArrowDown, ArrowUp, EyeOff, GripVertical, Minus, Plus, X } from "lucide-react";
import { type PointerEvent, useState } from "react";
import { type Category, call, type Dish, type MenuToEdit } from "../api";
import { useAct } from "../live";
import { say, sayWhy } from "../toast";
import { Button, Check, Choice, Dialog, Field, Foot, Form, Note, Problem, post, rupees, Switch } from "../ui";
import { many, t } from "../words";

/** A line with a switch at its end. */
export function SwitchLine({ label, hint, on, onChange }: { label: string; hint?: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-border/70 px-3.5 py-2.5">
      <span className="flex flex-col">
        <span className="font-medium">{label}</span>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </span>
      <Switch on={on} onChange={onChange} label={label} />
    </div>
  );
}

export function CategoryForm({ category, onClose }: { category?: Category; onClose: () => void }) {
  const [onSite, setOnSite] = useState(category?.for_guests ?? true);
  const save = useAct((values: Record<string, string>) => {
    const body = {
      name: values.name,
      for_guests: onSite,
      gst_rate: values.gst_rate || null,
      served_from: values.served_from || null,
      served_until: values.served_until || null,
    };
    return category ? call("PUT", `menu/categories/${category.id}`, body) : post("menu/categories", body);
  });
  const done = (name: string) => (say(category ? t('"{name}" updated', { name }) : t('"{name}" category added', { name })), onClose());
  const error = save.error;
  return (
    <Dialog title={category ? t("Edit category") : t("New category")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values, { onSuccess: () => done(values.name!) })}>
        <Field label={t("Name")} name="name" defaultValue={category?.name} placeholder={t("e.g. Starters")} autoComplete="off" maxLength={80} error={error} />
        <SwitchLine
          label={t("Show on website")}
          hint={t("Off hides this category from your website and online/QR ordering. It stays on the POS.")}
          on={onSite}
          onChange={setOnSite}
        />
        <details open={Boolean(category?.gst_rate || category?.served_from) || undefined}>
          <summary className="text-xs font-medium text-muted-foreground">{t("More details")}</summary>
          <div className="grid grid-cols-2 gap-3 pt-3 sm:grid-cols-3">
            <Field
              label={t("Tax rate %")}
              name="gst_rate"
              inputMode="decimal"
              defaultValue={category?.gst_rate ? Number(category.gst_rate) : ""}
              error={error}
            />
            <Field label={t("Daily from")} name="served_from" type="time" defaultValue={category?.served_from?.slice(0, 5)} error={error} />
            <Field label={t("Daily until")} name="served_until" type="time" defaultValue={category?.served_until?.slice(0, 5)} error={error} />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">{t("Outside these hours guests cannot order it, for example breakfast. Staff still can.")}</p>
        </details>
        <Problem error={error} />
        <Foot>
          <Button type="submit" kind="main" disabled={save.isPending}>
            {save.isPending ? t("Saving…") : category ? t("Save changes") : t("Add category")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

/** Pull a category to its place, or move it with the arrows. Nothing counts before it is saved. */
export function CategoryOrder({ categories, onClose, onSaved }: { categories: Category[]; onClose: () => void; onSaved: () => void }) {
  const now = categories.map(({ id }) => id);
  const [start, setStart] = useState(now); // the order this change began with
  const [ids, setIds] = useState(now);
  const [pulled, setPulled] = useState<number | null>(null);
  const [moved, setMoved] = useState("");
  const save = useAct(
    () => call("PUT", "menu/order", { ids, seen: start }),
    () => (onSaved(), onClose()),
  );
  const same = (a: number[], b: number[]) => String(a) === String(b);
  const changed = !same(ids, start);
  const outdated = !save.isPending && (!same(start, now) || save.error?.code === "menu_changed");
  const latest = () => (setStart(now), setIds(now), save.reset());
  const put = (id: number, to: number) => {
    if (to < 0 || to >= ids.length || ids[to] === id) return;
    setIds(ids.filter((one) => one !== id).toSpliced(to, 0, id));
    setMoved(t("{name}: position {position} of {total}", { name: categories.find((one) => one.id === id)!.name, position: to + 1, total: ids.length }));
  };
  const pull = (event: PointerEvent, id: number) => {
    const rows = [...event.currentTarget.closest("ul")!.children].filter((row) => row !== event.currentTarget.closest("li"));
    put(id, rows.filter((row) => row.getBoundingClientRect().top + row.clientHeight / 2 < event.clientY).length);
  };
  const locked = save.isPending || outdated;
  return (
    <Dialog
      title={t("Category order")}
      about={t("Drag the categories into the order staff and guests should see. It applies to every ordering screen once you save.")}
      onClose={onClose}
    >
      <p role="status" className="sr-only">
        {moved}
      </p>
      <ul className="mb-4 flex max-h-[calc(100dvh-14rem)] flex-col gap-2 overflow-y-auto overscroll-contain py-1">
        {ids.map((id, i) => {
          const one = categories.find((category) => category.id === id);
          if (!one) return null;
          return (
            <li
              key={id}
              className={`flex items-center gap-2 rounded-xl border bg-card py-1 pe-1 select-none ${pulled === id ? "border-primary shadow-md" : "border-border"}`}
            >
              <span
                title={t("Drag to move")}
                className="flex h-11 w-9 shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground active:cursor-grabbing"
                onPointerDown={(event) => !locked && !event.button && (event.currentTarget.setPointerCapture(event.pointerId), setPulled(id))}
                onPointerMove={(event) => pulled === id && pull(event, id)}
                onPointerUp={() => setPulled(null)}
                onPointerCancel={() => setPulled(null)}
              >
                <GripVertical aria-hidden className="size-5" />
              </span>
              <span className="w-5 shrink-0 text-end text-xs text-muted-foreground tabular-nums">{i + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 font-medium [overflow-wrap:anywhere]">{one.name}</span>
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  {many(one.dishes.length, "{n} item", "{n} items")}{" "}
                  {!one.for_guests && (
                    <>
                      <EyeOff aria-hidden className="ms-1 size-3" /> {t("Hidden from website")}
                    </>
                  )}
                </span>
              </span>
              <Button
                kind="ghost"
                size="icon"
                className="size-9!"
                disabled={!i || locked}
                aria-label={t("Move {name} up", { name: one.name })}
                onClick={() => put(id, i - 1)}
              >
                <ArrowUp aria-hidden />
              </Button>
              <Button
                kind="ghost"
                size="icon"
                className="size-9!"
                disabled={i === ids.length - 1 || locked}
                aria-label={t("Move {name} down", { name: one.name })}
                onClick={() => put(id, i + 1)}
              >
                <ArrowDown aria-hidden />
              </Button>
            </li>
          );
        })}
      </ul>
      {outdated ? (
        <div role="alert" className="mb-4 flex flex-wrap items-center gap-2 rounded-lg bg-warning/15 px-3 py-2">
          <span className="min-w-0 flex-1 basis-48">{t("Someone else changed the categories. Your order was not saved.")}</span>
          <Button size="small" onClick={latest}>
            {t("Load latest order")}
          </Button>
        </div>
      ) : (
        save.error && (
          <div className="mb-4">
            <Problem error={save.error} />
          </div>
        )
      )}
      <Foot>
        <Button kind="ghost" className="sm:mr-auto" disabled={!changed || locked} onClick={latest}>
          {t("Reset changes")}
        </Button>
        <Button disabled={save.isPending} onClick={onClose}>
          {t("Cancel")}
        </Button>
        <Button kind="main" disabled={!changed || locked} onClick={() => save.mutate()}>
          {save.isPending ? t("Saving…") : t("Save order")}
        </Button>
      </Foot>
    </Dialog>
  );
}

export function Courses({ courses, onClose }: { courses: MenuToEdit["all_courses"]; onClose: () => void }) {
  const add = useAct(
    ({ name, position }: { name: string; position: number | null }) => post("menu/courses", { name, position }),
    (_, { name }) => {
      say(t('"{name}" added', { name: name.trim() }));
      setName("");
      setPosition("");
    },
  );
  const change = useAct(({ path, body }: { path: string; body?: object }) => post(`menu/courses/${path}`, body));
  const [name, setName] = useState("");
  const [position, setPosition] = useState("");
  return (
    <Dialog
      title={t("Courses")}
      about={t("Kitchen tickets for later courses start on hold until fired. Order matters: lower numbers fire first.")}
      onClose={onClose}
    >
      <div className="grid gap-4">
        <div className="grid gap-2">
          {courses.map((one) => (
            <div key={one.id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
              <span className={one.is_active ? "" : "text-muted-foreground line-through"}>
                <span className="text-muted-foreground tabular-nums">{one.position}.</span> {one.name}
              </span>
              <span className="flex gap-1">
                <Button
                  kind="ghost"
                  size="small"
                  disabled={change.isPending}
                  onClick={() => change.mutate({ path: `${one.id}/use`, body: { is_active: !one.is_active } }, { onError: sayWhy })}
                >
                  {one.is_active ? t("Deactivate") : t("Activate")}
                </Button>
                <Button
                  kind="ghost"
                  size="small"
                  className="text-destructive hover:bg-destructive/10"
                  disabled={change.isPending}
                  onClick={() =>
                    confirm(t('Delete the "{name}" course? This cannot be undone.', { name: one.name })) &&
                    change.mutate({ path: `${one.id}/remove` }, { onSuccess: () => say(t('"{name}" deleted', { name: one.name })), onError: sayWhy })
                  }
                >
                  {t("Delete")}
                </Button>
              </span>
            </div>
          ))}
          {!courses.length && <p className="text-muted-foreground">{t("No courses yet.")}</p>}
        </div>
        <Form className="grid gap-2" onSubmit={() => add.mutate({ name, position: position ? Number(position) : null }, { onError: sayWhy })}>
          <Field
            label={t("Course name")}
            name="name"
            maxLength={40}
            autoComplete="off"
            value={name}
            onChange={(event) => setName(event.target.value)}
            error={add.error}
            className="control rounded-xl!"
          />
          <Field
            label={t("Order")}
            name="position"
            type="number"
            min={0}
            step={1}
            placeholder={t("Leave empty for last")}
            value={position}
            onChange={(event) => setPosition(event.target.value)}
            error={add.error}
            className="control rounded-xl!"
          />
          <Button type="submit" kind="main" disabled={add.isPending || !name.trim()}>
            {t("Add course")}
          </Button>
        </Form>
      </div>
    </Dialog>
  );
}

/** A dish the way the server wants it back. */
export const sameDish = (dish: Dish) => ({
  category_id: dish.category_id,
  name: dish.name,
  description: dish.description,
  price: dish.price,
  half_price: dish.half_price,
  per_kilo: dish.per_kilo,
  food_type: dish.food_type,
  gst_rate: dish.gst_rate,
  supply: dish.supply,
  hsn: dish.hsn,
  is_vegan: dish.is_vegan,
  is_halal: dish.is_halal,
  is_gluten_free: dish.is_gluten_free,
  spice: dish.spice,
  calories: dish.calories,
  prep_minutes: dish.prep_minutes,
  cost_price: dish.cost_price,
  code: dish.code,
  barcode: dish.barcode,
  course_id: dish.course_id,
  station_id: dish.station_id,
  served_from: dish.served_from,
  served_until: dish.served_until,
  season_from: dish.season_from,
  season_until: dish.season_until,
  is_meal: dish.is_meal,
  parts: dish.parts.map(({ dish_id, quantity }) => ({ dish_id, quantity })),
  picks_min: dish.picks_min,
  picks_max: dish.picks_max,
  option_groups: dish.option_groups
    .filter((group) => !group.is_shared)
    .map(({ id, name, pick_min, pick_max, options }) => ({
      id,
      name,
      pick_min,
      pick_max,
      options: options.map((one) => ({ id: one.id, name: one.name, price: one.price, is_usual: one.is_usual })),
    })),
});

/** Dishes that are sold together for one price: always the same ones, or those the guest picks. */
export function Combo({ dish, dishes, onClose }: { dish: Dish; dishes: Dish[]; onClose: () => void }) {
  const [picks, setPicks] = useState(dish.picks_max !== null);
  const [rows, setRows] = useState(() => dish.parts.map(({ dish_id, quantity }) => ({ dish_id, quantity })));
  const [least, setLeast] = useState(String(dish.picks_min ?? 1));
  const [most, setMost] = useState(String(dish.picks_max ?? 1));
  const [wrong, setWrong] = useState("");
  // No other combos, nothing by weight and nothing that asks the guest a question.
  const fits = dishes.filter((one) => one.id !== dish.id && !one.is_meal && !one.per_kilo && !one.option_groups.some((group) => group.pick_min));
  const free = fits.filter((one) => !rows.some((row) => row.dish_id === one.id));
  const save = useAct(
    () =>
      call("PUT", `menu/dishes/${dish.id}`, {
        ...sameDish(dish),
        is_meal: rows.length > 0,
        parts: picks ? rows.map((row) => ({ ...row, quantity: 1 })) : rows,
        picks_min: picks && rows.length ? Number(least) : null,
        picks_max: picks && rows.length ? Number(most) : null,
      }),
    onClose,
  );
  const change = (i: number, part: Partial<(typeof rows)[number]>) => setRows(rows.map((row, j) => (i === j ? { ...row, ...part } : row)));
  const press = () => {
    const problem = !picks
      ? ""
      : !rows.length
        ? t("Add at least one component before saving a customer-choice combo")
        : !(Number(most) >= 1)
          ? t("Maximum picks must be at least 1")
          : Number(least) > Number(most)
            ? t("Minimum picks cannot be greater than maximum picks")
            : "";
    setWrong(problem);
    if (!problem) save.mutate(undefined, { onSuccess: () => say(t("Combo components saved for {name}", { name: dish.name })), onError: sayWhy });
  };
  return (
    <Dialog title={t("{name} — combo components", { name: dish.name })} onClose={onClose}>
      <div className="mb-4 flex flex-col gap-3">
        <div role="group" aria-label={t("{name} — combo components", { name: dish.name })} className="flex gap-2 *:flex-1">
          <Button size="small" kind={picks ? "plain" : "main"} aria-pressed={!picks} onClick={() => setPicks(false)}>
            {t("Fixed recipe")}
          </Button>
          <Button size="small" kind={picks ? "main" : "plain"} aria-pressed={picks} onClick={() => setPicks(true)}>
            {t("Customer choice")}
          </Button>
        </div>
        <p className="text-muted-foreground">
          {picks
            ? t("Customers pick components with quantities. The same component can be picked more than once.")
            : t("Every sale includes exactly these components in these quantities.")}
        </p>
        {picks && (
          <div className="flex gap-3 *:flex-1">
            <Field
              label={t("Minimum picks")}
              name="picks_min"
              type="number"
              min={0}
              max={20}
              value={least}
              onChange={(event) => setLeast(event.target.value)}
              error={save.error}
            />
            <Field
              label={t("Maximum picks")}
              name="picks_max"
              type="number"
              min={1}
              max={20}
              value={most}
              onChange={(event) => setMost(event.target.value)}
              error={save.error}
            />
          </div>
        )}
        {!rows.length && (
          <p className="text-muted-foreground">{t("No components yet — this item sells as a regular menu item. Add components to make it a combo.")}</p>
        )}
        {rows.map((row, i) => (
          <div key={row.dish_id} className="flex items-center gap-2">
            <select
              className="control flex-1"
              aria-label={t("Component {n}", { n: i + 1 })}
              value={row.dish_id}
              onChange={(event) => change(i, { dish_id: Number(event.target.value) })}
            >
              {fits
                .filter((one) => one.id === row.dish_id || free.includes(one))
                .map((one) => (
                  <option key={one.id} value={one.id}>
                    {one.name} ({rupees(one.price)})
                  </option>
                ))}
            </select>
            {!picks && (
              <span className="flex items-center gap-1 [&_svg]:size-3">
                <Button size="icon" aria-label={t("Fewer")} disabled={row.quantity <= 1} onClick={() => change(i, { quantity: row.quantity - 1 })}>
                  <Minus aria-hidden />
                </Button>
                <span className="w-5 text-center tabular-nums">{row.quantity}</span>
                <Button size="icon" aria-label={t("More")} disabled={row.quantity >= 20} onClick={() => change(i, { quantity: row.quantity + 1 })}>
                  <Plus aria-hidden />
                </Button>
              </span>
            )}
            <Button
              kind="ghost"
              size="icon"
              className="text-muted-foreground hover:text-destructive [&_svg]:size-3.5"
              aria-label={t("Remove component")}
              onClick={() => setRows(rows.toSpliced(i, 1))}
            >
              <X aria-hidden />
            </Button>
          </div>
        ))}
        <Button size="small" className="w-fit" disabled={!free.length} onClick={() => setRows([...rows, { dish_id: free[0]!.id, quantity: 1 }])}>
          {t("Add component")}
        </Button>
        {wrong && (
          <p role="alert" className="font-medium text-destructive">
            {wrong}
          </p>
        )}
        <Problem error={save.error} />
      </div>
      <Foot>
        <Button kind="main" disabled={save.isPending} onClick={press}>
          {save.isPending ? t("Saving…") : t("Save combo")}
        </Button>
      </Foot>
    </Dialog>
  );
}

type NewPrices = { asked: string | null; dishes: { id: number; name: string; price: number; new_price: number }[] };

/** First what would change, then the change. */
export function Prices({ menu, onClose }: { menu: MenuToEdit; onClose: () => void }) {
  const [percent, setPercent] = useState("");
  const [category, setCategory] = useState("");
  const [whole, setWhole] = useState(true);
  const [seen, setSeen] = useState<NewPrices | null>(null);
  const send = useAct((save: boolean) =>
    post<NewPrices>("menu/prices", {
      percent,
      category_id: Number(category) || null,
      whole_rupees: whole,
      save,
      ...(save && { seen: Object.fromEntries(seen!.dishes.map((dish) => [dish.id, dish.new_price])) }),
    }),
  );
  const value = Number(percent);
  const isValid = percent.trim() !== "" && value >= -90 && value <= 500 && value !== 0;
  const total = menu.categories.filter((one) => !category || one.id === Number(category)).reduce((sum, one) => sum + one.dishes.length, 0);
  const again =
    <T,>(set: (value: T) => void) =>
    (value: T) => (setSeen(null), send.reset(), set(value));
  const apply = () =>
    send.mutate(true, {
      onSuccess: ({ asked, dishes }) => (
        say(asked ? t("The Owner is asked: {asked}.", { asked }) : t("Updated {count} dishes", { count: dishes.length })), onClose()
      ),
    });
  return (
    <Dialog title={t("Change all prices")} onClose={onClose}>
      <div className="mb-4 grid gap-4">
        <p className="text-muted-foreground">
          {t(
            "Enter a percentage. A positive number raises prices, a negative number lowers them (for example 10 for 10% more, −5 for 5% less). Bills already open or paid keep the price they were rung up at.",
          )}
        </p>
        <Field
          label={t("Percentage change")}
          name="percent"
          type="number"
          min={-90}
          max={500}
          step="any"
          placeholder={t("e.g. 10 or -5")}
          value={percent}
          onChange={(event) => again(setPercent)(event.target.value)}
          error={send.error}
        />
        <Choice
          label={t("Which dishes")}
          name="category_id"
          className="control h-10!"
          value={category}
          onChange={(event) => again(setCategory)(event.target.value)}
        >
          <option value="">{t("All dishes")}</option>
          {menu.categories.map((one) => (
            <option key={one.id} value={one.id}>
              {t("{name} only", { name: one.name })}
            </option>
          ))}
        </Choice>
        <Check label={t("Round to whole rupees")} checked={whole} onChange={(event) => again(setWhole)(event.target.checked)} />
        {seen && (
          <div className="rounded-lg bg-secondary/40 px-3 py-2">
            <p className="font-medium">{t("{count} of {total} dishes will change.", { count: seen.dishes.length, total })}</p>
            <ul className="mt-1 text-xs text-muted-foreground">
              {seen.dishes.slice(0, 5).map((dish) => (
                <li key={dish.id}>
                  {dish.name}: {rupees(dish.price)} → {rupees(dish.new_price)}
                </li>
              ))}
            </ul>
          </div>
        )}
        {menu.prices_need_owner && <Note>{t("The Owner approves new prices first.")}</Note>}
        <Problem error={send.error} />
      </div>
      <Foot>
        <Button disabled={!isValid || send.isPending} onClick={() => send.mutate(false, { onSuccess: setSeen })}>
          {t("Preview")}
        </Button>
        <Button kind="main" disabled={!seen?.dishes.length || send.isPending} onClick={apply}>
          {t("Apply to {count} dishes", { count: seen?.dishes.length ?? 0 })}
        </Button>
      </Foot>
    </Dialog>
  );
}
