"use client";

import Link from "next/link";
import { Clock, Mail, MapPin, Navigation, Phone, ShoppingBag, CalendarDays, UtensilsCrossed, Leaf } from "lucide-react";
import type { PublicMenuCategory, PublicPhoto, PublicRestaurant } from "@nodedr-restaurant/types";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { useEffect } from "react";
import { RestroFlowCredit } from "@/components/layout/restroflow-credit";
import { UploadImage } from "@/components/ui/upload-image";
import { MenuItemImage } from "@/components/menu/menu-item-image";
import { formatCurrency } from "@/lib/format";
import { useI18n } from "@/lib/i18n/context";
import { formatTabTitle } from "@/lib/tab-title";
import { LOCALE_TAGS } from "@/lib/i18n/locales";
import { addressLines, currentClosure, directionsUrl as buildDirectionsUrl, gridSrc, hasHours, telHref, todayIn, upcomingClosures, weeklyRows } from "@/lib/restaurant-website";
import { usePublicMenu, usePublicRestaurant } from "./use-public-restaurant";

const SOCIAL_NAMES: Record<string, string> = {
  website: "Website",
  instagram: "Instagram",
  facebook: "Facebook",
  x: "X",
  youtube: "YouTube",
  tiktok: "TikTok",
  tripadvisor: "Tripadvisor",
  google: "Google",
};

/**
 * The restaurant's public website at "/". Everything shown comes from the
 * Restaurant Profile the Owner and Manager keep in the app; a section with
 * nothing configured shows a short empty state instead of invented content.
 */
export function RestaurantWebsite() {
  const { t } = useI18n();
  const restaurant = usePublicRestaurant();
  const menu = usePublicMenu();

  if (restaurant.isLoading) return <div className="min-h-screen bg-[#faf6ef]" aria-busy="true" />;
  if (restaurant.isError || !restaurant.data) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#faf6ef] px-6 text-center">
        <p className="text-stone-700">{t("site.loadError")}</p>
        <button type="button" className="rounded-full bg-[#5b1a2b] px-5 py-2 text-sm font-medium text-white" onClick={() => void restaurant.refetch()}>
          {t("site.retry")}
        </button>
        <Link href="/login" className="text-sm text-stone-600 underline">{t("site.staffLogin")}</Link>
      </div>
    );
  }
  return <RestaurantWebsiteView r={restaurant.data} menu={menu.data} menuLoading={menu.isLoading} />;
}

/** The website for given data: no fetching, so it renders the same in the app and in tests. */
export function RestaurantWebsiteView({ r, menu, menuLoading = false }: { r: PublicRestaurant; menu?: { currency: string; categories: PublicMenuCategory[] }; menuLoading?: boolean }) {
  const { t } = useI18n();
  useEffect(() => {
    document.title = formatTabTitle("/");
  }, []);
  return (
    <div className="min-h-screen bg-[#faf6ef] text-[#2b1418]">
      <SiteHeader r={r} />
      <ClosureBanner r={r} />
      <main id="main-content">
        <Hero r={r} />
        <About r={r} />
        <MenuSection data={menu} loading={menuLoading} />
        <Photos title={t("site.food")} photos={r.foodPhotos} id="food" />
        <Photos title={t("site.gallery")} photos={r.gallery} id="gallery" />
        <HoursAndVisit r={r} />
        <ReserveAndTakeaway r={r} />
        <Contact r={r} />
      </main>
      <footer className="border-t border-[#e8dccb] bg-white">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-6 py-6 text-sm text-stone-500 sm:flex-row">
          <span>© {new Date().getFullYear()} {r.name}</span>
          <div className="flex items-center gap-4">
            <Link href="/login" className="font-medium text-stone-700 underline-offset-4 hover:underline">{t("site.staffLogin")}</Link>
            <RestroFlowCredit />
          </div>
        </div>
      </footer>
    </div>
  );
}

function SiteHeader({ r }: { r: PublicRestaurant }) {
  const { t } = useI18n();
  return (
    <header className="sticky top-0 z-20 border-b border-[#e8dccb]/70 bg-white/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-3">
        <a href="#top" className="flex min-w-0 items-center gap-3">
          {r.logoUrl && <UploadImage src={r.logoUrl} width={40} height={40} alt="" className="h-10 w-10 rounded-lg object-contain" />}
          <span className="truncate font-serif text-lg font-semibold tracking-tight text-[#5b1a2b]">{r.name}</span>
        </a>
        <nav aria-label={t("site.nav.label")} className="hidden items-center gap-6 text-sm font-medium text-stone-600 md:flex">
          <a href="#menu" className="hover:text-[#2b1418]">{t("site.nav.menu")}</a>
          <a href="#about" className="hover:text-[#2b1418]">{t("site.nav.about")}</a>
          <a href="#gallery" className="hover:text-[#2b1418]">{t("site.nav.gallery")}</a>
          <a href="#visit" className="hover:text-[#2b1418]">{t("site.nav.visit")}</a>
        </nav>
        <div className="flex items-center gap-2">
          <LanguageSwitcher compact />
          <Link href="/login" className="whitespace-nowrap rounded-full border border-[#c9a24a]/50 px-4 py-1.5 text-sm font-medium text-stone-800 hover:bg-[#f3e9d8]">
            {t("site.staffLogin")}
          </Link>
        </div>
      </div>
    </header>
  );
}

function ClosureBanner({ r }: { r: PublicRestaurant }) {
  const { t, locale } = useI18n();
  const closure = currentClosure(r.closures, todayIn(r.timezone));
  if (!closure) return null;
  const fmt = new Intl.DateTimeFormat(LOCALE_TAGS[locale], { day: "numeric", month: "long", timeZone: "UTC" });
  return (
    <div role="status" className="bg-amber-100 px-6 py-3 text-center text-sm font-medium text-amber-950">
      {t("site.closedBanner", { date: fmt.format(new Date(`${closure.endsOn}T00:00:00Z`)) })}
      {closure.note ? ` · ${closure.note}` : ""}
    </div>
  );
}

function OpenBadge({ open }: { open: boolean | null }) {
  const { t } = useI18n();
  if (open === null) return null;
  return (
    <span className={`inline-flex w-fit self-start items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium ${open ? "bg-emerald-500/90 text-white" : "bg-stone-900/70 text-white"}`}>
      <span className={`h-2 w-2 rounded-full ${open ? "bg-white" : "bg-stone-300"}`} aria-hidden />
      {open ? t("site.openNow") : t("site.closedNow")}
    </span>
  );
}

function Hero({ r }: { r: PublicRestaurant }) {
  const { t } = useI18n();
  return (
    <section id="top" className="relative isolate overflow-hidden bg-[#3d0f1c]">
      {r.heroImageUrl ? (
        <UploadImage src={r.heroImageUrl} width={1920} height={900} sizes="100vw" priority alt="" className="absolute inset-0 -z-20 h-full w-full object-cover" />
      ) : (
        <div className="absolute inset-0 -z-10 bg-gradient-to-br from-[#5b1a2b] via-[#3d0f1c] to-[#21070f]" aria-hidden />
      )}
      <div className="absolute inset-0 -z-10 bg-gradient-to-t from-[#3d0f1c] via-[#3d0f1c]/60 to-[#3d0f1c]/20" aria-hidden />
      <div className="mx-auto flex min-h-[70vh] max-w-6xl flex-col justify-end gap-5 px-6 pb-16 pt-32 text-white">
        <OpenBadge open={r.openNow} />
        <h1 className="max-w-3xl font-serif text-4xl font-semibold tracking-tight text-[#f7ecd6] sm:text-6xl">{r.name}</h1>
        {r.tagline && <p className="max-w-2xl text-lg text-[#e0b862] sm:text-xl">{r.tagline}</p>}
        <div className="flex flex-wrap gap-3 pt-2">
          <a href="#menu" className="inline-flex items-center gap-2 rounded-full bg-[#c9a24a] px-6 py-3 font-medium text-[#2b1418] hover:bg-[#e0b862]">
            <UtensilsCrossed className="h-4 w-4" aria-hidden /> {t("site.viewMenu")}
          </a>
          <a href="#reserve" className="inline-flex items-center gap-2 rounded-full border border-white/60 px-6 py-3 font-medium text-white hover:bg-white/10">
            <CalendarDays className="h-4 w-4" aria-hidden /> {t("site.reservations")}
          </a>
        </div>
      </div>
    </section>
  );
}

function SectionTitle({ children, id }: { children: React.ReactNode; id?: string }) {
  return (
    <h2 id={id} className="font-serif text-3xl font-semibold tracking-tight text-[#5b1a2b]">
      {children}
      <span className="mt-3 block h-0.5 w-16 bg-[#c9a24a]" aria-hidden />
    </h2>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-dashed border-[#c9a24a]/50 bg-white px-5 py-6 text-stone-500">{children}</p>;
}

function About({ r }: { r: PublicRestaurant }) {
  const { t } = useI18n();
  return (
    <section id="about" className="mx-auto max-w-3xl scroll-mt-20 px-6 py-20">
      <SectionTitle>{t("site.about")}</SectionTitle>
      <div className="mt-6">
        {r.about ? (
          <div className="space-y-4 text-lg leading-relaxed text-stone-700">
            {r.about.split(/\n{2,}/).map((p, i) => <p key={i} className="whitespace-pre-line">{p}</p>)}
          </div>
        ) : (
          <Empty>{t("site.aboutEmpty")}</Empty>
        )}
      </div>
    </section>
  );
}

function MenuSection({ data, loading }: { data?: { currency: string; categories: PublicMenuCategory[] }; loading: boolean }) {
  const { t, locale } = useI18n();
  const tag = LOCALE_TAGS[locale];
  return (
    <section id="menu" className="scroll-mt-20 bg-white py-20">
      <div className="mx-auto max-w-6xl px-6">
        <SectionTitle>{t("site.menu")}</SectionTitle>
        {loading ? (
          <div className="mt-8 h-40 animate-pulse rounded-xl bg-stone-100" aria-busy="true" />
        ) : !data || data.categories.length === 0 ? (
          <div className="mt-8"><Empty>{t("site.menuEmpty")}</Empty></div>
        ) : (
          <>
            <nav aria-label={t("site.menuCategories")} className="mt-6 flex gap-2 overflow-x-auto pb-2">
              {data.categories.map((c) => (
                <a key={c.id} href={`#cat-${c.id}`} className="shrink-0 rounded-full border border-[#c9a24a]/50 px-4 py-1.5 text-sm text-stone-700 hover:bg-[#f3e9d8]">{c.name}</a>
              ))}
            </nav>
            <div className="mt-8 flex flex-col gap-14">
              {data.categories.map((c) => (
                <div key={c.id} id={`cat-${c.id}`} className="scroll-mt-24">
                  <h3 className="border-b border-[#c9a24a]/40 pb-2 font-serif text-xl font-semibold text-[#5b1a2b]">{c.name}</h3>
                  <ul className="mt-6 grid gap-6 md:grid-cols-2">
                    {c.items.map((i) => (
                      <li key={i.id} className="flex gap-4">
                        <MenuItemImage
                          src={i.thumbnailUrl ?? i.imageUrl}
                          alt={i.name}
                          className="h-28 w-28 rounded-xl ring-1 ring-[#c9a24a]/40"
                          iconClassName="h-7 w-7"
                        />
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="font-medium">
                              {i.name}
                              {i.isVeg && (
                                <span className="ml-2 inline-flex items-center gap-0.5 align-middle text-xs font-normal text-emerald-700">
                                  <Leaf className="h-3 w-3" aria-hidden /> {t("site.veg")}
                                </span>
                              )}
                            </span>
                            <span className="shrink-0 font-semibold tabular-nums text-[#5b1a2b]">{formatCurrency(i.price, data.currency, tag)}</span>
                          </div>
                          {i.description && <p className="text-sm text-stone-600">{i.description}</p>}
                          {i.availableFrom && i.availableTo && (
                            <p className="text-xs text-stone-500">{t("site.servedBetween", { from: i.availableFrom, to: i.availableTo })}</p>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <p className="mt-10 text-xs text-stone-500">{t("site.pricesInclude")}</p>
          </>
        )}
      </div>
    </section>
  );
}

function Photos({ title, photos, id }: { title: string; photos: PublicPhoto[]; id: string }) {
  const { t } = useI18n();
  return (
    <section id={id} className="mx-auto max-w-6xl scroll-mt-20 px-6 py-20">
      <SectionTitle>{title}</SectionTitle>
      {photos.length === 0 ? (
        <div className="mt-8"><Empty>{t("site.photosEmpty")}</Empty></div>
      ) : (
        <ul className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-3">
          {photos.map((p) => (
            <li key={p.id}>
              <figure className="overflow-hidden rounded-xl bg-stone-200">
                <UploadImage src={gridSrc(p)} width={600} height={450} sizes="(min-width: 768px) 33vw, 50vw" alt={p.altText ?? p.caption ?? ""} className="aspect-[4/3] h-auto w-full object-cover" />
                {p.caption && <figcaption className="bg-white px-3 py-2 text-sm text-stone-600">{p.caption}</figcaption>}
              </figure>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function weekdayNames(tag: string): string[] {
  const fmt = new Intl.DateTimeFormat(tag, { weekday: "long", timeZone: "UTC" });
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(Date.UTC(2023, 0, 1 + i))));
}

function HoursAndVisit({ r }: { r: PublicRestaurant }) {
  const { t, locale } = useI18n();
  const tag = LOCALE_TAGS[locale];
  const days = weekdayNames(tag);
  const lines = addressLines(r);
  const directionsUrl = buildDirectionsUrl(r);
  const today = todayIn(r.timezone);
  const closures = [currentClosure(r.closures, today), ...upcomingClosures(r.closures, today)].filter((c) => c !== null);
  const dateFmt = new Intl.DateTimeFormat(tag, { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" });
  return (
    <section id="visit" className="scroll-mt-20 bg-[#3d0f1c] py-20 text-[#f7ecd6]">
      <div className="mx-auto grid max-w-6xl gap-12 px-6 md:grid-cols-2">
        <div>
          <h2 className="flex items-center gap-2 font-serif text-3xl font-semibold tracking-tight text-[#e0b862]"><Clock className="h-6 w-6" aria-hidden /> {t("site.hours")}</h2>
          {!hasHours(r) ? (
            <p className="mt-6 text-stone-400">{t("site.hoursEmpty")}</p>
          ) : (
            <>
              <dl className="mt-6 divide-y divide-[#6b2a3a]">
                {weeklyRows(r.openingHours).map((row) => (
                  <div key={row.dayOfWeek} className="flex justify-between gap-4 py-2">
                    <dt className="text-stone-300">{days[row.dayOfWeek]}</dt>
                    <dd className="text-right tabular-nums">{row.periods.length ? row.periods.join(", ") : t("site.closed")}</dd>
                  </div>
                ))}
              </dl>
              {closures.length > 0 && (
                <div className="mt-6">
                  <h3 className="font-semibold text-[#e0b862]">{t("site.closures")}</h3>
                  <ul className="mt-2 space-y-1 text-sm">
                    {closures.map((c) => (
                      <li key={c.startsOn}>
                        {c.startsOn === c.endsOn
                          ? dateFmt.format(new Date(`${c.startsOn}T00:00:00Z`))
                          : t("site.closedFromTo", { from: dateFmt.format(new Date(`${c.startsOn}T00:00:00Z`)), to: dateFmt.format(new Date(`${c.endsOn}T00:00:00Z`)) })}
                        {c.note ? ` · ${c.note}` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {r.specialHours.length > 0 && (
                <div className="mt-6">
                  <h3 className="font-semibold text-[#e0b862]">{t("site.specialHours")}</h3>
                  <ul className="mt-2 space-y-1 text-sm">
                    {r.specialHours.map((s) => (
                      <li key={s.date}>
                        <span className="text-stone-300">{dateFmt.format(new Date(`${s.date}T00:00:00Z`))}:</span>{" "}
                        {s.closed ? t("site.closed") : `${s.opensAt}–${s.closesAt}`}
                        {s.note ? ` · ${s.note}` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
        <div>
          <h2 className="flex items-center gap-2 font-serif text-3xl font-semibold tracking-tight text-[#e0b862]"><MapPin className="h-6 w-6" aria-hidden /> {t("site.visit")}</h2>
          {lines.length === 0 ? (
            <p className="mt-6 text-stone-400">{t("site.addressEmpty")}</p>
          ) : (
            <address className="mt-6 not-italic leading-relaxed">{lines.map((l, i) => <div key={i}>{l}</div>)}</address>
          )}
          {r.directions && <p className="mt-4 whitespace-pre-line text-stone-300">{r.directions}</p>}
          {directionsUrl && (
            <a href={directionsUrl} target="_blank" rel="noopener noreferrer" className="mt-6 inline-flex items-center gap-2 rounded-full bg-[#c9a24a] px-5 py-2.5 font-medium text-[#2b1418] hover:bg-[#e0b862]">
              <Navigation className="h-4 w-4" aria-hidden /> {t("site.directions")}
            </a>
          )}
        </div>
      </div>
    </section>
  );
}

function ReserveAndTakeaway({ r }: { r: PublicRestaurant }) {
  const { t } = useI18n();
  const call = telHref(r.phone);
  const card = (
    icon: React.ReactNode,
    title: string,
    note: string | null,
    fallback: string,
    action?: { href: string; label: string },
  ) => (
    <div className="flex flex-col gap-3 rounded-2xl border border-[#e8dccb] border-t-4 border-t-[#5b1a2b] bg-white p-6 shadow-sm">
      <h3 className="flex items-center gap-2 font-serif text-xl font-semibold text-[#5b1a2b]">{icon} {title}</h3>
      {(note || !action) && <p className="whitespace-pre-line text-stone-600">{note || fallback}</p>}
      {action && (
        <Link href={action.href} className="mt-auto inline-flex w-fit items-center gap-2 rounded-full bg-[#c9a24a] px-5 py-2.5 text-sm font-medium text-[#2b1418] hover:bg-[#e0b862]">
          {icon} {action.label}
        </Link>
      )}
      {call && (
        <a href={call} className={action ? "inline-flex w-fit items-center gap-2 text-sm font-medium text-stone-700 underline-offset-4 hover:underline" : "mt-auto inline-flex w-fit items-center gap-2 rounded-full bg-[#5b1a2b] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#3d0f1c]"}>
          <Phone className="h-4 w-4" aria-hidden /> {t("site.call", { phone: r.phone ?? "" })}
        </a>
      )}
    </div>
  );
  return (
    <section id="reserve" className="mx-auto grid max-w-6xl scroll-mt-20 gap-6 px-6 py-20 md:grid-cols-2">
      {card(<CalendarDays className="h-5 w-5" aria-hidden />, t("site.reservations"), r.reservationsNote, r.phone ? t("site.reservationsText") : t("site.contactSoon"), r.onlineBooking ? { href: "/book", label: t("site.bookTable") } : undefined)}
      {card(<ShoppingBag className="h-5 w-5" aria-hidden />, t("site.takeaway"), r.takeawayNote, r.phone ? t("site.takeawayText") : t("site.contactSoon"), r.onlineTakeaway ? { href: "/takeaway", label: t("site.orderTakeaway") } : undefined)}
    </section>
  );
}

function Contact({ r }: { r: PublicRestaurant }) {
  const { t } = useI18n();
  const socials = Object.entries(r.socialLinks).filter(([, url]) => !!url);
  return (
    <section id="contact" className="scroll-mt-20 bg-white py-20">
      <div className="mx-auto grid max-w-6xl gap-10 px-6 md:grid-cols-2">
        <div>
          <SectionTitle>{t("site.contact")}</SectionTitle>
          {!r.phone && !r.email ? (
            <p className="mt-6 text-stone-500">{t("site.contactSoon")}</p>
          ) : (
            <ul className="mt-6 space-y-3 text-lg">
              {r.phone && (
                <li><a href={telHref(r.phone) ?? undefined} className="inline-flex items-center gap-3 hover:underline"><Phone className="h-5 w-5 text-[#c9a24a]" aria-hidden /> {r.phone}</a></li>
              )}
              {r.email && (
                <li><a href={`mailto:${r.email}`} className="inline-flex items-center gap-3 hover:underline"><Mail className="h-5 w-5 text-[#c9a24a]" aria-hidden /> {r.email}</a></li>
              )}
            </ul>
          )}
        </div>
        {socials.length > 0 && (
          <div>
            <SectionTitle>{t("site.follow")}</SectionTitle>
            <ul className="mt-6 flex flex-wrap gap-3">
              {socials.map(([network, url]) => (
                <li key={network}>
                  <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex rounded-full border border-[#c9a24a]/50 px-4 py-2 text-sm font-medium hover:bg-[#f3e9d8]">
                    {SOCIAL_NAMES[network] ?? network}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
