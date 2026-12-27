/* The menu to read. Ordering starts from "Order online" or from the code on a table. */
import { Leaf } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import type { Dish } from "../api";
import { Catalogue, DishPicture, SearchMenu } from "../catalogue";
import { DishFacts, priceTag } from "../dishes";
import { Dialog, FoodMark, rupees } from "../ui";
import { t } from "../words";
import { type GuestMenu, type Site, useGet } from "./data";
import { Allergens, Grey, glow, mainLink, PageHead, priceNote, WIDE } from "./parts";
import { useSearch } from "./Shop";

export function MenuPage({ site }: { site: Site }) {
  document.title = t("Menu");
  const { data, error, refetch } = useGet<GuestMenu>("/menu?at_table=true&later=true", 60);
  const [open, setOpen] = useState<Dish | null>(null);
  const [veg, setVeg] = useState(false);
  const { text, setText, categories, nothing } = useSearch(data, veg ? (dish) => dish.food_type === "veg" : undefined, () => setVeg(false));
  return (
    <>
      <PageHead title={t("Menu")}>
        <p>{t("Tap a dish for its details and options.")}</p>
        <p>{priceNote(site)}</p>
      </PageHead>
      <div className={`${WIDE} pb-20 [&_h2]:mt-6 [&_h2]:font-display [&_h2]:text-3xl [&_h2]:text-primary`}>
        <Catalogue
          categories={categories}
          bar="bg-background -mx-5 px-5 pt-3 sm:-mx-8 sm:px-8"
          grid="md:grid-cols-2 md:gap-x-12"
          top={
            <div className="flex gap-2">
              <SearchMenu className="min-w-0 flex-1" label={t("Search the menu")} value={text} onChange={setText} />
              <button
                type="button"
                aria-pressed={veg}
                onClick={() => setVeg(!veg)}
                className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border border-input bg-card px-3.5 text-sm font-medium aria-pressed:border-success aria-pressed:bg-success/10 ${glow}`}
              >
                <Leaf className="size-4 text-success" aria-hidden /> {t("Veg only")}
              </button>
            </div>
          }
          empty={data ? nothing : error ? <Again again={() => void refetch()} /> : <Grey className="my-8 h-64" />}
          card={(dish) => <DishRow dish={dish} onOpen={() => setOpen(dish)} />}
        />
        <p className="mt-10 text-center">
          <Link to="/order-online" className={mainLink}>
            {t("Order online")}
          </Link>
        </p>
      </div>
      {open && <AboutDish dish={open} onClose={() => setOpen(null)} />}
    </>
  );
}

export function Again({ again }: { again: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 py-16 text-center">
      <p role="alert">{t("We could not load the restaurant's details. Please try again.")}</p>
      <button type="button" className={mainLink} onClick={again}>
        {t("Try again")}
      </button>
    </div>
  );
}

const servedText = (dish: Dish) => dish.served && t("Served {from}–{to}", { from: dish.served[0], to: dish.served[1] });

function DishRow({ dish, onOpen }: { dish: Dish; onOpen: () => void }) {
  const notes = [servedText(dish), dish.option_groups.length > 0 && t("Options available")].filter(Boolean);
  return (
    <button type="button" onClick={onOpen} className={`group flex w-full items-start gap-4 border-b border-border py-4 text-start ${glow}`}>
      <DishPicture src={dish.photo_thumb ?? dish.photo} icon="size-7" className="size-24 rounded-md sm:size-28" />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-start gap-2 text-lg">
          <FoodMark type={dish.food_type} className="mt-0.5" />
          <span className="min-w-0 flex-1 leading-snug font-medium group-hover:text-primary">
            <bdi>{dish.name}</bdi>
          </span>
          <span className="shrink-0 text-primary tabular-nums">{priceTag(dish)}</span>
        </span>
        {dish.description && (
          <span className="line-clamp-2 text-muted-foreground">
            <bdi>{dish.description}</bdi>
          </span>
        )}
        <Allergens of={[dish]} />
        {notes.length > 0 && <span className="text-sm text-muted-foreground">{notes.join(" · ")}</span>}
      </span>
    </button>
  );
}

function AboutDish({ dish, onClose }: { dish: Dish; onClose: () => void }) {
  const kind = { veg: t("Vegetarian"), egg: t("Contains egg"), non_veg: t("Non-vegetarian") }[dish.food_type];
  return (
    <Dialog title={dish.name} bare onClose={onClose}>
      <DishPicture src={dish.photo} thumb={dish.photo_thumb} sizes="(max-width: 640px) 100vw, 520px" icon="size-12" className="aspect-square w-full" />
      <div className="flex flex-col gap-3 p-5 text-base">
        <div className="flex items-start gap-2.5">
          <FoodMark type={dish.food_type} className="mt-1.5" />
          <p className="flex-1 font-display text-2xl leading-snug text-primary">
            <bdi>{dish.name}</bdi>
          </p>
          <span className="mt-1 text-lg font-medium tabular-nums">{priceTag(dish)}</span>
        </div>
        <p className="text-muted-foreground">
          <bdi>{dish.description || kind}</bdi>
        </p>
        <p className="text-sm empty:hidden">
          <DishFacts dish={dish} />
        </p>
        <Allergens of={[dish]} />
        {dish.served && <p className="text-sm font-medium">{servedText(dish)}</p>}
        {dish.option_groups.map((group) => (
          <section key={group.id} className="border-t border-border pt-3">
            <h3 className="font-medium">
              {group.name} <small className="text-sm font-normal text-muted-foreground">{group.pick_min ? t("Choose when ordering") : t("Optional")}</small>
            </h3>
            <ul className="mt-1.5 grid gap-1 text-muted-foreground">
              {group.options.map((option) => (
                <li key={option.id} className="flex justify-between gap-4">
                  <span>
                    {option.name}
                    <Allergens of={[option]} className="text-xs" />
                  </span>
                  <span className="shrink-0 tabular-nums">{option.price > 0 && `+${rupees(option.price)}`}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
