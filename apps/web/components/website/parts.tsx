"use client";

import Link from "next/link";
import { ArrowRight, Clock, Mail, MapPin, Navigation, Phone } from "lucide-react";
import type { PublicPhoto, PublicRestaurant } from "@nodedr-restaurant/types";
import { UploadImage } from "@/components/ui/upload-image";
import { useI18n } from "@/lib/i18n/context";
import { LOCALE_TAGS } from "@/lib/i18n/locales";
import { addressLines, currentClosure, directionsUrl, hasHours, telHref, todayIn, upcomingClosures, weeklyRows } from "@/lib/restaurant-website";
import { cn } from "@/lib/utils";

const FOCUS = "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-offset-2";
export const CTA = `inline-flex min-h-12 items-center justify-center gap-2 rounded-md px-6 text-base font-medium transition-colors ${FOCUS}`;
export const CTA_SAFFRON = `${CTA} bg-saffron text-wine hover:bg-[#F0B645]`;
export const CTA_WINE = `${CTA} bg-primary text-primary-foreground hover:bg-primary-hover`;
export const CTA_LINE = `${CTA} border border-current bg-transparent hover:bg-foreground/5`;
export const TEXT_LINK = `group inline-flex min-h-11 items-center gap-2 font-medium text-primary underline decoration-saffron decoration-2 underline-offset-[6px] hover:decoration-primary ${FOCUS}`;

/** Three saffron threads: the house mark, used once per page under its title. */
export function Threads({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 26" fill="none" aria-hidden className={cn("h-6 w-28 text-saffron", className)} strokeLinecap="round">
      <path d="M2 20C26 20 44 5 74 6c14 .5 24 3 34 1" stroke="currentColor" strokeWidth="2.6" />
      <path d="M2 20c28 2 50-6 78-4 12 1 22 3 32 2" stroke="currentColor" strokeWidth="2" opacity=".75" />
      <path d="M2 20c24 5 46 4 70 4 10 0 18-1 26 0" stroke="currentColor" strokeWidth="1.5" opacity=".5" />
    </svg>
  );
}

export function PageTitle({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-6xl px-5 pb-10 pt-12 sm:px-8 sm:pt-20">
      <h1 className="font-display text-[clamp(2.5rem,6vw,4.25rem)] leading-[1.05] text-primary">{title}</h1>
      <Threads className="mt-4" />
      {children && <div className="mt-5 max-w-2xl text-lg leading-relaxed text-muted-foreground">{children}</div>}
    </div>
  );
}

export function SectionTitle({ children, className }: { children: React.ReactNode; className?: string }) {
  return <h2 className={cn("font-display text-[clamp(1.9rem,3.6vw,2.75rem)] leading-tight text-primary", className)}>{children}</h2>;
}

/** Stands where the restaurant has not published something yet; the Owner and Manager fill it in the app. */
export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-md border border-dashed border-input px-5 py-6 text-muted-foreground">{children}</p>;
}

export function MoreLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className={TEXT_LINK}>
      {children}
      <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1 motion-reduce:transition-none rtl:-scale-x-100" aria-hidden />
    </Link>
  );
}

export function OpenBadge({ open }: { open: boolean | null }) {
  const { t } = useI18n();
  if (open === null) return null;
  return (
    <span className="inline-flex items-center gap-2 text-sm font-medium">
      <span className={cn("h-2.5 w-2.5 rounded-full", open ? "bg-[#4CC38A]" : "bg-[#D9A3A8]")} aria-hidden />
      {open ? t("site.openNow") : t("site.closedNow")}
    </span>
  );
}

export function Photos({ photos, label }: { photos: PublicPhoto[]; label: string }) {
  return (
    <ul aria-label={label} className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-6">
      {photos.map((p, n) => {
        // Threes: one large picture with two beside it. What is left over fills its own row.
        const rest = photos.length % 3;
        const left = n >= photos.length - rest;
        const wide = left ? rest === 1 : n % 3 === 0;
        const span = left ? (rest === 1 ? "col-span-2 md:col-span-6" : "md:col-span-3") : wide ? "col-span-2 md:col-span-4 md:row-span-2" : "md:col-span-2";
        return (
          <li key={p.id} className={span}>
            <figure className="flex h-full flex-col">
              <div className="relative min-h-0 flex-1 overflow-hidden rounded-md bg-muted">
                <UploadImage
                  src={wide ? p.url : (p.thumbnailUrl ?? p.url)}
                  width={wide ? 1200 : 600}
                  height={wide ? 900 : 450}
                  sizes={wide ? "(min-width: 768px) 66vw, 100vw" : "(min-width: 768px) 33vw, 50vw"}
                  alt={p.altText ?? p.caption ?? ""}
                  className={cn("h-auto w-full object-cover", left && wide ? "aspect-[4/3] md:aspect-[21/9]" : "aspect-[4/3]", !left && wide && "md:absolute md:inset-0 md:h-full")}
                />
              </div>
              {p.caption && <figcaption className="pt-2 text-sm text-muted-foreground">{p.caption}</figcaption>}
            </figure>
          </li>
        );
      })}
    </ul>
  );
}

function weekdayNames(tag: string): string[] {
  const fmt = new Intl.DateTimeFormat(tag, { weekday: "long", timeZone: "UTC" });
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(Date.UTC(2023, 0, 1 + i))));
}

export function Hours({ r }: { r: PublicRestaurant }) {
  const { t, locale } = useI18n();
  const tag = LOCALE_TAGS[locale];
  const days = weekdayNames(tag);
  const today = todayIn(r.timezone);
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const closures = [currentClosure(r.closures, today), ...upcomingClosures(r.closures, today)].filter((c) => c !== null);
  const dateFmt = new Intl.DateTimeFormat(tag, { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" });
  const day = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`));
  if (!hasHours(r)) return <p className="opacity-75">{t("site.hoursEmpty")}</p>;
  return (
    <div className="flex flex-col gap-6">
      <dl className="divide-y divide-current/15">
        {weeklyRows(r.openingHours).map((row) => (
          <div key={row.dayOfWeek} className={cn("flex justify-between gap-4 py-2.5", row.dayOfWeek === weekday && "font-semibold")}>
            <dt>{days[row.dayOfWeek]}</dt>
            <dd className="text-right tabular-nums">{row.periods.length ? row.periods.join(", ") : t("site.closed")}</dd>
          </div>
        ))}
      </dl>
      {closures.length > 0 && (
        <div>
          <h3 className="font-semibold">{t("site.closures")}</h3>
          <ul className="mt-1 space-y-1 text-sm">
            {closures.map((c) => (
              <li key={c.startsOn}>
                {c.startsOn === c.endsOn ? day(c.startsOn) : t("site.closedFromTo", { from: day(c.startsOn), to: day(c.endsOn) })}
                {c.note ? ` · ${c.note}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
      {r.specialHours.length > 0 && (
        <div>
          <h3 className="font-semibold">{t("site.specialHours")}</h3>
          <ul className="mt-1 space-y-1 text-sm">
            {r.specialHours.map((s) => (
              <li key={s.date}>
                {day(s.date)}: {s.closed ? t("site.closed") : `${s.opensAt}–${s.closesAt}`}
                {s.note ? ` · ${s.note}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Address, phone, email and the map link: only what is configured. */
export function ContactDetails({ r }: { r: PublicRestaurant }) {
  const { t } = useI18n();
  const lines = addressLines(r);
  const map = directionsUrl(r);
  const row = "flex items-start gap-3";
  const icon = "mt-1 h-5 w-5 shrink-0 text-saffron";
  return (
    <div className="flex flex-col gap-5 text-lg">
      <div className={row}>
        <MapPin className={icon} aria-hidden />
        <div>
          {lines.length === 0 ? <p className="opacity-75">{t("site.addressEmpty")}</p> : <address className="not-italic leading-relaxed">{lines.map((l, i) => <div key={i}>{l}</div>)}</address>}
          {r.directions && <p className="mt-2 whitespace-pre-line text-base opacity-80">{r.directions}</p>}
        </div>
      </div>
      {!r.phone && !r.email && (
        <p className={row}>
          <Phone className={icon} aria-hidden />
          <span className="opacity-75">{t("site.contactSoon")}</span>
        </p>
      )}
      {r.phone && (
        <a href={telHref(r.phone) ?? undefined} className={`${row} min-h-11 w-fit hover:underline`}>
          <Phone className={icon} aria-hidden /> {r.phone}
        </a>
      )}
      {r.email && (
        <a href={`mailto:${r.email}`} className={`${row} min-h-11 w-fit [overflow-wrap:anywhere] hover:underline`}>
          <Mail className={icon} aria-hidden /> {r.email}
        </a>
      )}
      {map && (
        <a href={map} target="_blank" rel="noopener noreferrer" className={`${CTA_LINE} w-fit`}>
          <Navigation className="h-4 w-4" aria-hidden /> {t("site.directions")}
        </a>
      )}
    </div>
  );
}

export function HoursHeading() {
  const { t } = useI18n();
  return (
    <span className="inline-flex items-center gap-3">
      <Clock className="h-6 w-6 text-saffron" aria-hidden /> {t("site.hours")}
    </span>
  );
}
