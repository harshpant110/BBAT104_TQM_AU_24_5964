import { useState } from "react";
import type { Dish, Menu } from "../api";
import { CategoryBar, DishDialog, DishFacts, DishPhoto, priceTag } from "../dishes";
import { useLive } from "../live";
import { FoodMark, Loading, Mark, PageHead, Segments, when } from "../ui";
import { t } from "../words";

/** The menu to look something up for a guest: prices, what is in a dish, what is sold out. Nothing is ordered here. */
export function MenuCardScreen() {
  const { data, error } = useLive<Menu>("menu");
  const [text, setText] = useState("");
  const [show, setShow] = useState<"all" | "veg" | "out">("all");
  const [open, setOpen] = useState<Dish | null>(null);
  if (!data) return <Loading error={error} />;
  const looked = text.trim().toLowerCase();
  const fits = (dish: Dish) => (show === "all" || (show === "veg" ? dish.food_type === "veg" : !dish.is_available)) && `${dish.name} ${dish.code} ${dish.description}`.toLowerCase().includes(looked);
  const categories = data.categories.map((category) => ({ ...category, dishes: category.dishes.filter(fits) })).filter((category) => category.dishes.length);
  const out = data.categories.flatMap((category) => category.dishes).filter((dish) => !dish.is_available).length;
  return (
    <>
      <PageHead title={t("Menu card")} />
      <div className="sticky top-0 z-5 -mx-4 mb-4 border-b border-line bg-ground px-4 py-2 md:mx-0 md:px-0">
        <div className="flex flex-wrap items-end gap-3">
          <input type="search" className="control max-w-96" aria-label={t("Search the menu")} placeholder={t("Name, short code or what is in it")} value={text} onChange={(event) => setText(event.target.value)} />
          <Segments label={t("Show")} value={show} onChange={setShow} options={[{ value: "all", name: t("All") }, { value: "veg", name: t("Veg") }, { value: "out", name: t("Sold out"), count: out }]} />
        </div>
        {!looked && show === "all" && <CategoryBar categories={categories} />}
      </div>
      {!categories.length && <p className="text-quiet">{show === "out" && !looked ? t("Everything is on sale.") : t("No dish fits.")}</p>}
      {categories.map((category) => (
        <section key={category.id} id={`category-${category.id}`} aria-label={category.name} className="mb-8 scroll-mt-36">
          <h2 className="mb-2">{category.name}</h2>
          <ul className="grid gap-x-8 lg:grid-cols-2">
            {category.dishes.map((dish) => (
              <li key={dish.id} className="border-t border-line">
                <button type="button" onClick={() => setOpen(dish)} className="flex w-full items-center gap-3 py-2.5 text-left hover:text-accent">
                  <DishPhoto dish={dish} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 font-medium">
                      <FoodMark type={dish.food_type} />
                      {dish.name}
                    </span>
                    {dish.description && <span className="line-clamp-1 text-base text-quiet">{dish.description}</span>}
                    <span className="text-base">
                      <DishFacts dish={dish} />
                    </span>
                    {!dish.is_available && <Mark tone="bad">{dish.returns_at ? t("Sold out until {at}", { at: when(dish.returns_at) }) : t("Sold out")}</Mark>}
                  </span>
                  <span className="tabular-nums">{priceTag(dish)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {open && <DishDialog dish={open} onClose={() => setOpen(null)} />}
    </>
  );
}
