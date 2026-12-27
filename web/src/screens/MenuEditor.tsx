import { ArrowUpDown, EyeOff, Layers, Leaf, Pause, Pencil, Percent, Play, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { type Category, call, type Dish, type MenuToEdit } from "../api";
import { DishPicture, Paused, pausedText } from "../catalogue";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { ImportDialog } from "../sheet";
import { say, sayWhy } from "../toast";
import { Button, Card, Loading, Mark, Note, Parts, post, rupees, Skeleton } from "../ui";
import { many, t } from "../words";
import { DishDialog } from "./DishDialog";
import { CategoryForm, CategoryOrder, Combo, Courses, Prices } from "./MenuDialogs";
import { PauseDish } from "./Workspace";

export const Veg = ({ dish }: { dish: Pick<Dish, "food_type"> }) =>
  dish.food_type === "veg" ? <Leaf aria-label={t("Veg")} className="size-3.5 shrink-0 text-[#059669] dark:text-[#34d399]" /> : null;

type Open =
  | { what: "add" | "prices" | "file" | "courses" | "order" | "new-category" }
  | { what: "edit" | "combo" | "pause"; dish: Dish }
  | { what: "category"; category: Category };

/** Categories, dishes and prices. Who may not change the menu looks at it here. */
export function MenuScreen() {
  const { permissions } = useMe();
  const manages = permissions.includes("manage_menu");
  const { data, error } = useLive<MenuToEdit>("menu/edit");
  const [view, setView] = useState("all");
  const [open, setOpen] = useState<Open | null>(null);
  const [note, setNote] = useState("");
  const close = () => setOpen(null);
  const resume = useAct((dish: Dish) => call("PUT", `dishes/${dish.id}/availability`, { is_available: true }));
  const removeDish = useAct((dish: Dish) => post(`menu/dishes/${dish.id}/remove`));
  const removeCategory = useAct((category: Category) => post(`menu/categories/${category.id}/remove`));

  const categories = data?.categories ?? [];
  const here = categories.find(({ id }) => view === `category ${id}`);
  const all = categories.flatMap((category) => category.dishes.map((dish) => ({ dish, category })));
  // Who comes back first stands first. What somebody has to switch on again comes last.
  const paused = all.filter(({ dish }) => pausedText(dish)).sort((a, b) => (a.dish.returns_at ?? "9").localeCompare(b.dish.returns_at ?? "9"));
  const isPaused = view === "paused";
  const shown = isPaused ? paused : here ? all.filter(({ category }) => category === here) : all;
  const views = [
    { value: "all", name: t("All items"), count: all.length },
    { value: "paused", name: t("Paused"), count: paused.length },
  ];
  const title = isPaused ? t("Paused") : (here?.name ?? t("All items"));

  const dropCategory = (category: Category) => {
    if (!confirm(t('Delete the "{name}" category? This cannot be undone.', { name: category.name }))) return;
    removeCategory.mutate(category, {
      onSuccess: () => (say(t('"{name}" deleted', { name: category.name })), here?.id === category.id && setView("all")),
      onError: sayWhy,
    });
  };
  const dropDish = (dish: Dish) => removeDish.mutate(dish, { onSuccess: () => say(t("{name} removed", { name: dish.name })), onError: sayWhy });
  const PauseButton = ({ dish }: { dish: Dish }) => {
    if (!permissions.includes("mark_availability")) return null;
    const off = Boolean(pausedText(dish));
    const label = off ? t("Resume sales for {name}", { name: dish.name }) : t("Pause sales for {name}", { name: dish.name });
    const press = () => (
      setNote(""),
      off
        ? resume.mutate(dish, { onSuccess: () => setNote(t("Sales resumed for {name}.", { name: dish.name })), onError: sayWhy })
        : setOpen({ what: "pause", dish })
    );
    const Icon = off ? Play : Pause;
    return (
      <Button size="small" className="h-8! gap-1 px-2.5 text-xs!" title={label} aria-label={label} disabled={resume.isPending} onClick={press}>
        <Icon aria-hidden className="size-3.5" /> {off ? t("Resume sales") : t("Pause sales")}
      </Button>
    );
  };
  const taxOf = (dish: Dish, category: Category) => Number(dish.gst_rate ?? category.gst_rate ?? data!.gst_rate);
  const stationOf = (dish: Dish) => data!.stations.find(({ id }) => id === dish.station_id)?.name;
  const square = "size-8! rounded-lg text-muted-foreground";

  return (
    <div className="flex flex-col gap-5 pb-12 sm:gap-6">
      <div className="flex flex-wrap items-center gap-4">
        {permissions.some((one) => ["declare_allergens", "confirm_allergens", "edit_restaurant"].includes(one)) && (
          <Link to="/allergens" className="text-sm font-medium text-primary underline underline-offset-4">
            {t("Allergen information")}
          </Link>
        )}
        {manages && (
          <Button size="small" onClick={() => setOpen({ what: "courses" })}>
            {t("Courses")}
          </Button>
        )}
      </div>
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t("Menu")}</h1>
        <p className="mt-0.5 text-xs text-muted-foreground sm:text-sm">
          {manages ? t("Categories, items, and pricing") : t("Categories, items, and pricing (view only)")}
        </p>
      </div>

      <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
        <Card className="gap-3.5 self-stretch shadow-xs">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-bold tracking-wider text-muted-foreground uppercase">{t("Categories")}</h2>
            {data && <span className="text-[11px] font-semibold text-muted-foreground tabular-nums">{categories.length}</span>}
          </div>
          {!data ? (
            <div className="flex flex-col gap-2">
              {[1, 2, 3, 4].map((n) => (
                <Skeleton key={n} className="h-9 rounded-xl!" />
              ))}
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-2.5 lg:hidden">
                <Parts
                  label={t("Category")}
                  value={view}
                  onChange={setView}
                  options={[
                    ...views,
                    ...categories.map((one) => ({
                      value: `category ${one.id}`,
                      name: one.name,
                      count: many(one.dishes.length, "{n} item", "{n} items") + (one.for_guests ? "" : t(" · hidden")),
                    })),
                  ]}
                />
                {here && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-border/50 bg-secondary/50 px-3 py-2">
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-xs font-semibold">{here.name}</span>
                      {!here.for_guests && (
                        <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                          <EyeOff aria-hidden className="size-3" /> {t("Hidden from website")}
                        </span>
                      )}
                    </span>
                    {manages && (
                      <span className="flex shrink-0 gap-1 *:h-8 *:gap-1 *:px-2 *:text-xs [&_svg]:size-3.5">
                        <Button kind="ghost" size="small" onClick={() => setOpen({ what: "category", category: here })}>
                          <Pencil aria-hidden /> {t("Edit")}
                        </Button>
                        <Button kind="ghost" size="small" className="text-destructive hover:bg-destructive/10" onClick={() => dropCategory(here)}>
                          <Trash2 aria-hidden /> {t("Delete")}
                        </Button>
                      </span>
                    )}
                  </div>
                )}
              </div>
              <div className="hidden flex-col gap-1 lg:flex">
                {views.map((one) => (
                  <button
                    key={one.value}
                    type="button"
                    aria-pressed={view === one.value}
                    onClick={() => setView(one.value)}
                    className="group flex items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-semibold text-muted-foreground transition-all hover:bg-secondary/70 hover:text-foreground active:scale-[0.99] aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:shadow-xs"
                  >
                    {one.name}
                    <span className="rounded-full px-2 py-0.5 font-mono text-[11px] tabular-nums group-aria-pressed:bg-primary-foreground/20">{one.count}</span>
                  </button>
                ))}
                {categories.map((one) => (
                  <div
                    key={one.id}
                    className={`group flex items-center justify-between rounded-xl py-1 pr-1.5 pl-3 text-xs transition-all ${here === one ? "bg-secondary font-semibold" : "font-medium text-muted-foreground hover:bg-secondary/60 hover:text-foreground"}`}
                  >
                    <button
                      type="button"
                      aria-pressed={here === one}
                      onClick={() => setView(`category ${one.id}`)}
                      className="min-w-0 flex-1 truncate py-1 text-left"
                    >
                      {one.name}
                    </button>
                    {!one.for_guests && (
                      <span title={t("Hidden from website")} className="mr-1 shrink-0 text-muted-foreground">
                        <EyeOff aria-label={t("Hidden from website")} className="size-3.5" />
                      </span>
                    )}
                    <span className={`shrink-0 px-1.5 font-mono text-muted-foreground ${manages ? "group-focus-within:hidden group-hover:hidden" : ""}`}>
                      {one.dishes.length}
                    </span>
                    {manages && (
                      <span className="hidden shrink-0 gap-0.5 group-focus-within:flex group-hover:flex [&_svg]:size-3.5">
                        <Button
                          kind="ghost"
                          size="icon"
                          className="size-6! rounded-md text-muted-foreground"
                          title={t("Edit category")}
                          aria-label={t("Edit category {name}", { name: one.name })}
                          onClick={() => setOpen({ what: "category", category: one })}
                        >
                          <Pencil aria-hidden />
                        </Button>
                        <Button
                          kind="ghost"
                          size="icon"
                          className="size-6! rounded-md text-muted-foreground hover:text-destructive"
                          title={t("Delete category")}
                          aria-label={t("Delete category {name}", { name: one.name })}
                          onClick={() => dropCategory(one)}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
          {manages && (
            <Button size="small" onClick={() => setOpen({ what: "new-category" })}>
              {t("Add category")}
            </Button>
          )}
          {manages && categories.length > 1 && (
            <Button size="small" onClick={() => setOpen({ what: "order" })}>
              <ArrowUpDown aria-hidden /> {t("Change category order")}
            </Button>
          )}
        </Card>

        <Card className="min-w-0 gap-4 shadow-xs sm:p-5!">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-base font-bold tracking-tight sm:text-lg">{title}</h2>
              <p className="text-xs text-muted-foreground">
                {isPaused ? t("Earliest return first") : data ? t("{count} dishes & items", { count: shown.length }) : t("Loading items…")}
              </p>
            </div>
            {manages && data && (
              <div className="flex flex-wrap items-center gap-2 [&_svg]:size-3.5">
                <Button size="small" onClick={() => setOpen({ what: "prices" })}>
                  <Percent aria-hidden /> {t("Change all prices")}
                </Button>
                <Button size="small" onClick={() => setOpen({ what: "file" })}>
                  <Upload aria-hidden /> {t("Import CSV")}
                </Button>
                <Button
                  kind="main"
                  size="small"
                  className="h-9! rounded-xl! font-semibold! shadow-xs"
                  disabled={!categories.length}
                  onClick={() => setOpen({ what: "add" })}
                >
                  {t("+ Add item")}
                </Button>
              </div>
            )}
          </div>
          {data && data.prices_waiting > 0 && (
            <p>
              <Mark tone="accent">{many(data.prices_waiting, "{n} price change waits for the Owner", "{n} price changes wait for the Owner")}</Mark>
            </p>
          )}
          {note && (
            <Note kind="success" onHide={() => setNote("")}>
              {note}
            </Note>
          )}
          {!data ? (
            error ? (
              <Loading error={error} />
            ) : (
              <div className="flex flex-col gap-2.5">
                {[1, 2, 3, 4, 5].map((n) => (
                  <Skeleton key={n} className="h-16 rounded-xl!" />
                ))}
              </div>
            )
          ) : !shown.length ? (
            isPaused ? (
              <p role="status" className="py-16 text-center text-sm text-muted-foreground">
                {t("No dishes are paused at this branch.")}
              </p>
            ) : (
              <div className="flex flex-col items-center gap-2 py-16 text-center">
                <p className="text-sm font-semibold">{t("No items yet")}</p>
                <p className="text-xs text-muted-foreground">{t("Add a category, then add your first menu item.")}</p>
              </div>
            )
          ) : (
            <>
              <ul className="flex flex-col divide-y divide-border/60 md:hidden">
                {shown.map(({ dish, category }) => (
                  <li key={dish.id} className="flex flex-col gap-2.5 py-3.5 first:pt-0 last:pb-0">
                    <div className="flex items-start gap-3">
                      <DishPicture src={dish.photo_thumb ?? dish.photo} icon="size-5" className="size-12 rounded-xl border border-border/50" />
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 text-sm font-semibold">
                          <Veg dish={dish} /> <span className="min-w-0 leading-tight break-words">{dish.name}</span>
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {[category.name, stationOf(dish), t("{rate}% tax", { rate: taxOf(dish, category) })].filter(Boolean).join(" · ")}
                        </p>
                        <span className="mt-1.5 block empty:hidden">
                          <Paused text={pausedText(dish)} />
                        </span>
                      </div>
                      <p className="shrink-0 text-sm font-bold tabular-nums">{rupees(dish.price)}</p>
                    </div>
                    {manages && (
                      <div className="flex flex-wrap justify-end gap-1.5 pt-1 [&_button]:h-8 [&_button]:px-2 [&_button]:text-xs [&_svg]:size-3.5">
                        <PauseButton dish={dish} />
                        <Button className={dish.is_meal ? "border-primary/30 bg-primary/5 text-primary" : ""} onClick={() => setOpen({ what: "combo", dish })}>
                          <Layers aria-hidden /> {t("Combo")}
                        </Button>
                        <Button onClick={() => setOpen({ what: "edit", dish })}>
                          <Pencil aria-hidden /> {t("Edit")}
                        </Button>
                        <Button
                          kind="danger"
                          size="icon"
                          className="w-8 border-destructive/30"
                          aria-label={t("Delete {name}", { name: dish.name })}
                          onClick={() => dropDish(dish)}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border/60 text-left tracking-wider text-muted-foreground uppercase *:h-10 *:px-2 *:font-bold">
                      <th>{t("Item")}</th>
                      <th>{t("Category")}</th>
                      <th>{t("Station")}</th>
                      <th className="text-right">{t("Price")}</th>
                      <th className="text-right">{t("Tax")}</th>
                      <th>
                        <span className="sr-only">{t("Actions")}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map(({ dish, category }) => (
                      <tr
                        key={dish.id}
                        className="border-b border-border/50 transition-colors last:border-0 hover:bg-muted/40 *:px-2 *:py-2.5 *:whitespace-nowrap"
                      >
                        <td className="text-sm font-semibold">
                          <div className="flex items-center gap-3">
                            <DishPicture src={dish.photo_thumb ?? dish.photo} icon="size-4" className="size-9 rounded-lg border border-border/40" />
                            <Veg dish={dish} />
                            <span className="flex min-w-0 flex-col items-start gap-1">
                              <span className="max-w-[28ch] whitespace-normal [overflow-wrap:anywhere]" title={dish.name}>
                                {dish.name}
                              </span>
                              <Paused text={pausedText(dish)} />
                            </span>
                          </div>
                        </td>
                        <td className="font-medium text-muted-foreground">{category.name}</td>
                        <td>
                          {stationOf(dish) ? (
                            <span className="inline-flex h-5 items-center rounded-lg bg-secondary px-2 text-[11px] font-medium">{stationOf(dish)}</span>
                          ) : (
                            <span className="text-muted-foreground/50">—</span>
                          )}
                        </td>
                        <td className="text-right font-bold tabular-nums">{rupees(dish.price)}</td>
                        <td className="text-right font-mono text-muted-foreground tabular-nums">{taxOf(dish, category)}%</td>
                        <td>
                          {manages && (
                            <div className="flex items-center justify-end gap-1">
                              <PauseButton dish={dish} />
                              <Button
                                kind="ghost"
                                size="icon"
                                className={`${square} hover:text-primary ${dish.is_meal ? "bg-primary/10 text-primary!" : ""}`}
                                title={t("Combo components")}
                                aria-label={t("Combo components for {name}", { name: dish.name })}
                                onClick={() => setOpen({ what: "combo", dish })}
                              >
                                <Layers aria-hidden className="size-4" />
                              </Button>
                              <Button
                                kind="ghost"
                                size="icon"
                                className={square}
                                title={t("Edit item")}
                                aria-label={t("Edit item {name}", { name: dish.name })}
                                onClick={() => setOpen({ what: "edit", dish })}
                              >
                                <Pencil aria-hidden className="size-4" />
                              </Button>
                              <Button
                                kind="ghost"
                                size="icon"
                                className={`${square} hover:text-destructive`}
                                title={t("Delete item")}
                                aria-label={t("Delete item {name}", { name: dish.name })}
                                onClick={() => dropDish(dish)}
                              >
                                <Trash2 aria-hidden className="size-4" />
                              </Button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      </div>

      {open && data && (
        <>
          {open.what === "pause" && (
            <PauseDish dish={open.dish} onClose={close} onDone={() => setNote(t("Sales paused for {name}.", { name: open.dish.name }))} />
          )}
          {(open.what === "add" || open.what === "edit") && <DishDialog menu={data} dish={open.what === "edit" ? open.dish : undefined} onClose={close} />}
          {open.what === "combo" && <Combo dish={open.dish} dishes={all.map(({ dish }) => dish)} onClose={close} />}
          {(open.what === "category" || open.what === "new-category") && (
            <CategoryForm category={open.what === "category" ? open.category : undefined} onClose={close} />
          )}
          {open.what === "order" && (
            <CategoryOrder categories={categories} onClose={close} onSaved={() => setNote(t("Category order saved. Every ordering screen now uses it."))} />
          )}
          {open.what === "courses" && <Courses courses={data.all_courses} onClose={close} />}
          {open.what === "prices" && <Prices menu={data} onClose={close} />}
          {open.what === "file" && <ImportDialog kind="menu" onClose={close} />}
        </>
      )}
    </div>
  );
}
