"use client";

import type { PublicRestaurant } from "@nodedr-restaurant/types";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { VegMark } from "@/components/menu/menu-item-card";
import { MenuItemImage } from "@/components/menu/menu-item-image";
import { guestPriceNote } from "@/components/order/guest-bill";
import { UploadImage } from "@/components/ui/upload-image";
import { formatCurrency } from "@/lib/format";
import { useI18n } from "@/lib/i18n/context";
import { LOCALE_TAGS } from "@/lib/i18n/locales";
import { addressLines, hasHours, hoursToday, pickDishes, todayIn } from "@/lib/restaurant-website";
import { cn } from "@/lib/utils";
import { ContactDetails, CTA_LINE, CTA_WINE, Hours, HoursHeading, MoreLink, OpenBadge, Photos, SectionTitle } from "./parts";
import { useSite } from "./site-layout";
import { usePublicMenu } from "./use-public-restaurant";

const BAND = "mx-auto max-w-6xl px-5 sm:px-8";

/** Everything here is what the restaurant published; a part it has not filled in is left out, never made up. */
export function HomePage() {
  const { t } = useI18n();
  const r = useSite();
  return (
    <>
      <Hero r={r} />
      <SignatureDishes />
      <Story r={r} />
      <Experience r={r} />
      {r.foodPhotos.length > 0 && (
        <section aria-labelledby="home-food" className={cn(BAND, "pb-20 md:pb-28")}>
          <SectionTitle className="mb-8 md:mb-12"><span id="home-food">{t("site.food")}</span></SectionTitle>
          <Photos photos={r.foodPhotos.slice(0, 3)} label={t("site.food")} />
        </section>
      )}
      <Visit r={r} />
    </>
  );
}

// The cusped arch of a North Indian doorway frames the opening photo; nothing else on the site is shaped like it.
const ARCH = "M0 1V.36C0 .21 .1 .16 .24 .125 .37 .092 .46 .06 .5 0 .54 .06 .63 .092 .76 .125 .9 .16 1 .21 1 .36V1Z";

function Hero({ r }: { r: PublicRestaurant }) {
  const { t } = useI18n();
  const today = hoursToday(r, todayIn(r.timezone));
  return (
    <section className="overflow-hidden">
      <div className={cn(BAND, "grid items-center gap-x-14 gap-y-12 py-12 sm:py-16 lg:min-h-[min(46rem,calc(100svh-4.5rem))]", r.heroImageUrl && "lg:grid-cols-[1.15fr_1fr]")}>
        <div className="motion-safe:animate-in motion-safe:fade-in motion-safe:duration-700">
          <h1 className="max-w-2xl font-display text-[clamp(3.25rem,8.5vw,6.5rem)] leading-[0.95] tracking-[-0.02em] text-primary text-balance">{r.name}</h1>
          <span className="mt-8 block h-px w-24 bg-saffron" aria-hidden />
          {r.tagline && <p className="mt-8 max-w-md text-pretty text-xl leading-relaxed text-muted-foreground">{r.tagline}</p>}
          <div className="mt-10 flex flex-wrap gap-3">
            <Link href="/order-online" className={CTA_WINE}>{t("Order online")}</Link>
            <Link href="/our-menu" className={CTA_LINE}>{t("site.viewMenu")}</Link>
          </div>
          {(r.openNow !== null || today) && (
            <p className="mt-8 flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
              <OpenBadge open={r.openNow} />
              {today && <span className="text-sm tabular-nums">{t("Today {hours}", { hours: today })}</span>}
            </p>
          )}
        </div>
        {r.heroImageUrl && (
          <div className="relative mx-auto w-full max-w-[27rem] p-3 lg:max-w-none">
            <svg className="absolute h-0 w-0" aria-hidden><clipPath id="hero-arch" clipPathUnits="objectBoundingBox"><path d={ARCH} /></clipPath></svg>
            <svg viewBox="0 0 1 1" preserveAspectRatio="none" fill="none" aria-hidden className="absolute inset-0 h-full w-full text-saffron"><path d={ARCH} stroke="currentColor" vectorEffect="non-scaling-stroke" /></svg>
            <UploadImage src={r.heroImageUrl} width={1200} height={1500} sizes="(min-width: 1024px) 34rem, (min-width: 480px) 27rem, 100vw" priority alt="" className="aspect-[4/5] h-auto w-full object-cover [clip-path:url(#hero-arch)]" />
          </div>
        )}
      </div>
    </section>
  );
}

/** The first dishes with a photo from the live menu, one per category, all cut to the same shape. */
function SignatureDishes() {
  const { t, locale } = useI18n();
  const { data: menu, isLoading } = usePublicMenu();
  const dishes = pickDishes(menu?.categories ?? [], 6);
  if (!isLoading && dishes.length === 0) return null;
  const note = guestPriceNote(t, menu);
  return (
    <section aria-labelledby="home-dishes" className="border-t border-border">
      <div className={cn(BAND, "py-20 md:py-28")}>
        <div className="mb-10 flex flex-wrap items-end justify-between gap-x-6 gap-y-3 md:mb-14">
          <SectionTitle><span id="home-dishes">{t("From the menu")}</span></SectionTitle>
          <MoreLink href="/our-menu">{t("See the full menu")}</MoreLink>
        </div>
        {isLoading ? (
          <div className="h-96 animate-pulse rounded-md bg-muted" aria-busy="true" />
        ) : (
          <ul className="grid grid-cols-2 gap-x-4 gap-y-10 sm:gap-x-6 md:grid-cols-3 md:gap-x-8 md:gap-y-14">
            {dishes.map((d) => (
              <li key={d.id} className="group min-w-0">
                <div className="overflow-hidden rounded-md">
                  <MenuItemImage src={d.imageUrl} alt={d.name} className="aspect-square w-full transition-transform duration-700 group-hover:scale-[1.03] motion-reduce:transform-none" iconClassName="h-10 w-10" />
                </div>
                <div className="mt-4 flex items-start gap-2.5">
                  <VegMark isVeg={!!d.isVeg} label={t(d.isVeg ? "site.veg" : "site.nonVeg")} className="mt-1" />
                  <div className="min-w-0 flex-1 sm:flex sm:items-baseline sm:justify-between sm:gap-4">
                    <h3 className="font-display text-lg leading-snug [overflow-wrap:anywhere] sm:text-xl">{d.name}</h3>
                    <p className="shrink-0 tabular-nums text-muted-foreground">{formatCurrency(d.price, menu?.currency ?? "", LOCALE_TAGS[locale])}</p>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        {note && <p className="mt-10 text-sm text-muted-foreground">{note}</p>}
      </div>
    </section>
  );
}

function Story({ r }: { r: PublicRestaurant }) {
  const { t } = useI18n();
  const photo = r.gallery[0];
  const opening = r.about?.split(/\n{2,}/)[0];
  if (!opening) return null;
  return (
    <section aria-labelledby="home-story" className="bg-wine text-wine-foreground">
      <div className={cn("grid", photo && "md:grid-cols-2")}>
        {photo && (
          <UploadImage src={photo.url} width={1200} height={1200} sizes="(min-width: 768px) 50vw, 100vw" alt={photo.altText ?? photo.caption ?? ""} className="aspect-[5/4] h-full w-full object-cover md:aspect-auto md:max-h-[44rem] md:min-h-[36rem]" />
        )}
        <div className="flex flex-col justify-center px-5 py-16 sm:px-8 md:px-14 md:py-24 lg:px-20">
          <SectionTitle className="text-saffron"><span id="home-story">{t("site.about")}</span></SectionTitle>
          <p className="mt-7 max-w-[34rem] text-pretty text-lg leading-[1.75]">{opening}</p>
          <Link href="/about" className="group mt-8 inline-flex min-h-11 items-center gap-2 self-start font-medium underline decoration-saffron underline-offset-8 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-saffron">
            {t("More about us")} <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1 motion-reduce:transition-none rtl:-scale-x-100" aria-hidden />
          </Link>
        </div>
      </div>
    </section>
  );
}

/** The ways to eat here. Takeaway and booking only while the restaurant has them switched on. */
function Experience({ r }: { r: PublicRestaurant }) {
  const { t } = useI18n();
  const ways = [
    { href: "/order-online?type=dine-in", title: t("Dine-in"), text: t("At the table already? Order from your phone and pay by UPI or card.") },
    r.onlineTakeaway && { href: "/order-online?type=takeaway", title: t("Takeaway"), text: r.takeawayNote ?? t("Order ahead, pay online and collect it from us.") },
    r.onlineBooking && { href: "/book", title: t("Table booking"), text: r.reservationsNote ?? t("online, any time") },
  ].filter((w) => !!w);
  return (
    <section aria-labelledby="home-ways" className={cn(BAND, "grid gap-10 py-20 md:grid-cols-[1fr_1.7fr] md:gap-16 md:py-28")}>
      <SectionTitle><span id="home-ways">{t("How would you like to eat?")}</span></SectionTitle>
      <ul className="border-t border-border">
        {ways.map((w) => (
          <li key={w.href} className="border-b border-border">
            <Link href={w.href} className="group flex items-center gap-6 py-7 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring">
              <span className="min-w-0 flex-1">
                <span className="block font-display text-2xl text-primary sm:text-3xl">{w.title}</span>
                <span className="mt-1.5 block max-w-lg text-pretty text-muted-foreground">{w.text}</span>
              </span>
              <ArrowRight className="h-5 w-5 shrink-0 text-primary transition-transform group-hover:translate-x-1 motion-reduce:transition-none rtl:-scale-x-100" strokeWidth={1.5} aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Visit({ r }: { r: PublicRestaurant }) {
  const { t } = useI18n();
  const reachable = addressLines(r).length > 0 || !!r.phone || !!r.email;
  if (!hasHours(r) && !reachable) return null;
  return (
    <section aria-label={t("site.visit")} className="bg-secondary">
      <div className={cn(BAND, "grid gap-14 py-20 md:py-24", reachable && "md:grid-cols-2")}>
        {hasHours(r) && (
          <div className={reachable ? undefined : "grid gap-6 md:grid-cols-[1fr_1.7fr] md:gap-16"}>
            <SectionTitle className="mb-6"><HoursHeading /></SectionTitle>
            <Hours r={r} />
          </div>
        )}
        {reachable && (
          <div>
            <SectionTitle className="mb-6">{t("site.visit")}</SectionTitle>
            <ContactDetails r={r} />
          </div>
        )}
      </div>
    </section>
  );
}
