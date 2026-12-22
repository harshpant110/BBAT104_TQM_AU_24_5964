"use client";

import type { PublicMenuCategory, PublicMenuItem, PublicRestaurant } from "@nodedr-restaurant/types";
import { ArrowRight, ShoppingBag, UtensilsCrossed } from "lucide-react";
import Link from "next/link";
import { VegMark } from "@/components/menu/menu-item-card";
import { MenuItemImage } from "@/components/menu/menu-item-image";
import { UploadImage } from "@/components/ui/upload-image";
import { formatCurrency } from "@/lib/format";
import { useI18n } from "@/lib/i18n/context";
import { LOCALE_TAGS } from "@/lib/i18n/locales";
import { hoursToday, pickDishes, todayIn } from "@/lib/restaurant-website";
import { cn } from "@/lib/utils";
import { ContactDetails, CTA, CTA_SAFFRON, Empty, Hours, HoursHeading, MoreLink, OpenBadge, Photos, SectionTitle, Threads } from "./parts";
import { useSite } from "./site-layout";
import { usePublicMenu } from "./use-public-restaurant";

export function HomePage() {
  const { t } = useI18n();
  const r = useSite();
  const menu = usePublicMenu();
  const categories = menu.data?.categories ?? [];
  return (
    <>
      <Hero r={r} />
      <WaysToEat />
      <Story r={r} />
      <Dishes categories={categories} currency={menu.data?.currency ?? r.currency} loading={menu.isLoading} />
      <Highlights r={r} categories={categories} />
      {r.foodPhotos.length > 0 && (
        <section aria-labelledby="home-food" className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
          <SectionTitle className="mb-8"><span id="home-food">{t("site.food")}</span></SectionTitle>
          <Photos photos={r.foodPhotos.slice(0, 3)} label={t("site.food")} />
        </section>
      )}
      <section aria-labelledby="home-visit" className="bg-secondary">
        <div className="mx-auto grid max-w-6xl gap-14 px-5 py-20 sm:px-8 md:grid-cols-2">
          <div>
            <SectionTitle className="mb-6"><span id="home-visit"><HoursHeading /></span></SectionTitle>
            <Hours r={r} />
          </div>
          <div>
            <SectionTitle className="mb-6">{t("site.visit")}</SectionTitle>
            <ContactDetails r={r} />
            {r.onlineBooking && <div className="mt-6"><MoreLink href="/book">{t("site.bookTable")}</MoreLink></div>}
          </div>
        </div>
      </section>
    </>
  );
}

function Hero({ r }: { r: PublicRestaurant }) {
  const { t } = useI18n();
  const today = hoursToday(r, todayIn(r.timezone));
  return (
    <section className="relative isolate overflow-hidden bg-wine text-[#F7ECD6]">
      {r.heroImageUrl && (
        <>
          <UploadImage src={r.heroImageUrl} width={1920} height={1080} sizes="100vw" priority alt="" className="absolute inset-0 -z-20 h-full w-full object-cover motion-safe:animate-in motion-safe:fade-in motion-safe:duration-1000" />
          {/* Only there so the words stay readable on any photo. */}
          <div className="absolute inset-0 -z-10 bg-linear-to-t from-wine via-wine/70 to-wine/10" aria-hidden />
        </>
      )}
      <div className="mx-auto flex min-h-[min(82svh,46rem)] max-w-6xl flex-col justify-end px-5 pb-14 pt-28 sm:px-8 sm:pb-20">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <OpenBadge open={r.openNow} />
          {today && <span className="text-sm tabular-nums opacity-90">{t("Today {hours}", { hours: today })}</span>}
        </p>
        <h1 className="mt-4 max-w-4xl font-display text-[clamp(3rem,9vw,6.5rem)] leading-[0.98] text-balance">{r.name}</h1>
        <Threads className="mt-5" />
        {r.tagline && <p className="mt-5 max-w-xl text-lg leading-relaxed sm:text-xl">{r.tagline}</p>}
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/order-online" className={CTA_SAFFRON}>{t("Order online")}</Link>
          <Link href="/our-menu" className={`${CTA} border border-white/60 hover:bg-white/10`}>{t("site.viewMenu")}</Link>
        </div>
      </div>
    </section>
  );
}

function WaysToEat() {
  const { t } = useI18n();
  const ways = [
    { href: "/order-online?type=dine-in", title: t("Dine-in"), text: t("At the table already? Order from your phone and pay by UPI or card."), icon: UtensilsCrossed },
    { href: "/order-online?type=takeaway", title: t("Takeaway"), text: t("Order ahead, pay online and collect it from us."), icon: ShoppingBag },
  ];
  return (
    <section aria-label={t("How would you like to eat?")} className="border-b border-border">
      <div className="mx-auto grid max-w-6xl divide-y divide-border sm:grid-cols-2 sm:divide-x sm:divide-y-0 rtl:sm:divide-x-reverse">
        {ways.map((w) => (
          <Link key={w.href} href={w.href} className="group flex items-center gap-5 px-5 py-8 transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring sm:px-8">
            <w.icon className="h-8 w-8 shrink-0 text-primary" strokeWidth={1.5} aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block font-display text-2xl text-primary">{w.title}</span>
              <span className="mt-1 block text-muted-foreground">{w.text}</span>
            </span>
            <ArrowRight className="h-5 w-5 shrink-0 text-primary transition-transform group-hover:translate-x-1 motion-reduce:transition-none rtl:-scale-x-100" aria-hidden />
          </Link>
        ))}
      </div>
    </section>
  );
}

function Story({ r }: { r: PublicRestaurant }) {
  const { t } = useI18n();
  const photo = r.gallery[0];
  const opening = r.about?.split(/\n{2,}/)[0];
  return (
    <section aria-labelledby="home-story" className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-20 sm:px-8 md:grid-cols-12 md:gap-14 md:py-28">
      {photo && (
        <div className="md:col-span-5">
          <UploadImage src={photo.url} width={900} height={1125} sizes="(min-width: 768px) 40vw, 100vw" alt={photo.altText ?? photo.caption ?? ""} className="aspect-[4/5] h-auto w-full rounded-md object-cover" />
        </div>
      )}
      <div className={photo ? "md:col-span-7" : "md:col-span-10"}>
        <SectionTitle><span id="home-story">{t("site.about")}</span></SectionTitle>
        {opening ? (
          <>
            <p className="mt-6 text-pretty text-xl leading-relaxed sm:text-[1.4rem]">{opening}</p>
            <div className="mt-6"><MoreLink href="/about">{t("More about us")}</MoreLink></div>
          </>
        ) : (
          <div className="mt-6"><Empty>{t("site.aboutEmpty")}</Empty></div>
        )}
      </div>
    </section>
  );
}

function Dishes({ categories, currency, loading }: { categories: PublicMenuCategory[]; currency: string; loading: boolean }) {
  const { t, locale } = useI18n();
  const dishes = pickDishes(categories, 5);
  return (
    <section aria-labelledby="home-dishes" className="bg-wine text-[#F7ECD6]">
      <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <SectionTitle className="text-saffron"><span id="home-dishes">{t("From the menu")}</span></SectionTitle>
          <Link href="/our-menu" className="group inline-flex min-h-11 items-center gap-2 font-medium underline decoration-saffron decoration-2 underline-offset-[6px] focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-saffron">
            {t("See the full menu")} <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1 motion-reduce:transition-none rtl:-scale-x-100" aria-hidden />
          </Link>
        </div>
        {loading ? (
          <div className="h-80 animate-pulse rounded-md bg-white/10" aria-busy="true" />
        ) : dishes.length === 0 ? (
          <p className="rounded-md border border-dashed border-white/30 px-5 py-6 opacity-85">{t("site.menuEmpty")}</p>
        ) : (
          <ul className="grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-4">
            {dishes.map((d, n) => <Dish key={d.id} dish={d} large={n === 0} price={formatCurrency(d.price, currency, LOCALE_TAGS[locale])} />)}
          </ul>
        )}
      </div>
    </section>
  );
}

function Dish({ dish, large, price }: { dish: PublicMenuItem; large: boolean; price: string }) {
  const { t } = useI18n();
  return (
    <li className={cn("group flex flex-col", large && "col-span-2 md:row-span-2")}>
      <div className="overflow-hidden rounded-md">
        <MenuItemImage src={large ? dish.imageUrl : (dish.thumbnailUrl ?? dish.imageUrl)} alt={dish.name} className="aspect-square w-full transition-transform duration-500 [&_img]:object-cover group-hover:scale-[1.03] motion-reduce:transform-none" />
      </div>
      <div className="mt-3 flex items-start gap-2.5">
        <VegMark isVeg={!!dish.isVeg} label={t(dish.isVeg ? "site.veg" : "site.nonVeg")} className="mt-0.5" />
        <div className="min-w-0">
          <h3 className={cn("leading-snug", large ? "font-display text-2xl" : "font-medium")}>{dish.name}</h3>
          <p className="mt-0.5 tabular-nums text-saffron">{price}</p>
          {large && dish.description && <p className="mt-1.5 max-w-md opacity-85">{dish.description}</p>}
        </div>
      </div>
    </li>
  );
}

/** Counted from the restaurant's own settings and menu, never claimed: a line without a fact behind it is not shown. */
function Highlights({ r, categories }: { r: PublicRestaurant; categories: PublicMenuCategory[] }) {
  const { t } = useI18n();
  const items = categories.flatMap((c) => c.items);
  const veg = items.filter((i) => i.isVeg).length;
  const today = hoursToday(r, todayIn(r.timezone));
  const facts = [
    items.length > 0 && { title: t("{count} dishes", { count: items.length }), text: t("in {count} parts of the menu", { count: categories.length }) },
    veg > 0 && { title: t("{count} vegetarian", { count: veg }), text: t("marked with the green dot on every menu") },
    today && { title: today, text: t("Open today") },
    r.onlineTakeaway && { title: t("Takeaway"), text: t("ordered online, collected from us") },
    r.onlineBooking && { title: t("Table booking"), text: t("online, any time") },
  ].filter((f) => !!f);
  if (facts.length === 0) return null;
  return (
    <section aria-label={t("At a glance")} className="mx-auto max-w-6xl px-5 pt-16 sm:px-8">
      <ul className="grid gap-x-8 border-t border-border sm:grid-cols-2 lg:grid-cols-3">
        {facts.map((f) => (
          <li key={f.title} className="flex flex-col border-b border-border py-5">
            <span className="font-display text-2xl text-primary">{f.title}</span>
            <span className="text-muted-foreground">{f.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
