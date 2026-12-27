/* What the pages of the website are made of. */
import { ArrowRight, ChevronDown, Clock, Languages, Mail, MapPin, Moon, Navigation, Phone, Sun } from "lucide-react";
import { type ReactNode, useSyncExternalStore } from "react";
import { Link } from "react-router";
import type { Dish } from "../api";
import { ALLERGENS, allergenName } from "../dishes";
import { dayName } from "../ui";
import { language, locale, t } from "../words";
import type { Hours, Site } from "./data";
import { choose, LANGUAGES, useLanguage } from "./language";

export const WIDE = "mx-auto max-w-6xl px-5 sm:px-8";
export const glow = "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring";
const tall = `inline-flex min-h-12 items-center justify-center gap-2 rounded-md px-6 text-base font-medium transition-colors focus-visible:ring-offset-2 disabled:cursor-default ${glow}`;
export const mainLink = `${tall} bg-primary text-primary-foreground hover:bg-primary-hover`;
export const plainLink = `${tall} border border-current hover:bg-foreground/5`;
export const wordLink = `group inline-flex min-h-11 items-center gap-2 font-medium text-primary underline decoration-saffron decoration-2 underline-offset-[6px] hover:decoration-primary focus-visible:ring-offset-2 ${glow}`;
export const Onward = ({ className = "size-4" }: { className?: string }) => (
  <ArrowRight className={`${className} transition-transform group-hover:translate-x-1 motion-reduce:transition-none rtl:-scale-x-100`} aria-hidden />
);

export const More = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={to} className={wordLink}>
    {children} <Onward />
  </Link>
);

const STRANDS = [
  ["M3 21c23 0 37-14 65-15 17-.5 27 3 41 .6", 2.6, 1],
  ["M3 20.5c25 3 45-5 72-5 14 0 24 3.5 37 2.5", 2, 0.75],
  ["M3 20c21 5.5 43 5 66 4.5 12-.2 19-1.8 29-1", 1.5, 0.5],
] as const;
/** A pinch of saffron under the title of a page. */
export const Saffron = ({ className = "mt-4" }: { className?: string }) => (
  <svg viewBox="0 0 120 26" fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden className={`h-6 w-28 text-saffron ${className}`}>
    {STRANDS.map(([d, strokeWidth, opacity]) => (
      <path key={d} {...{ d, strokeWidth, opacity }} />
    ))}
  </svg>
);

export function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className={`${WIDE} pt-12 pb-10 sm:pt-20`}>
      <h1 className="font-display text-[clamp(2.5rem,6vw,4.25rem)] leading-[1.05] font-normal text-primary">{title}</h1>
      <Saffron />
      {children && <div className="mt-5 max-w-2xl text-lg leading-relaxed text-muted-foreground">{children}</div>}
    </div>
  );
}
export const Heading = ({ id, className = "text-primary", children }: { id?: string; className?: string; children: ReactNode }) => (
  <h2 id={id} className={`font-display text-[clamp(1.9rem,3.6vw,2.75rem)] leading-tight font-normal ${className}`}>
    {children}
  </h2>
);
export const NotYet = ({ children }: { children: ReactNode }) => (
  <p className="rounded-md border border-dashed border-input px-5 py-6 text-muted-foreground">{children}</p>
);
export const Grey = ({ className }: { className: string }) => <div aria-busy="true" className={`animate-pulse rounded-md bg-muted ${className}`} />;

// ---------------------------------------------------------------- opening hours and where we are

export const hoursText = (hours: Hours) => (hours.length ? hours.map((period) => period.join("–")).join(", ") : t("Closed"));
export const phoneLink = (phone: string) => `tel:${phone.replace(/[^+\d]/g, "")}`;
export const closedNow = (site: Site) => site.closures.find((one) => one.first <= site.today.day && site.today.day <= one.last);
/** "12:00–15:30, 19:00–23:00", or nothing while we are closed. */
export const todaysHours = (site: Site) => (site.today.hours.length && !closedNow(site) ? t("Today {hours}", { hours: hoursText(site.today.hours) }) : "");

export function OpenNow({ site }: { site: Site }) {
  if (!site.has_hours) return null;
  return (
    <span className="inline-flex items-center gap-2 text-sm font-medium">
      <span className={`size-2.5 rounded-full ${site.open_until ? "bg-success" : "bg-muted-foreground/60"}`} aria-hidden />
      {site.open_until ? t("Open now") : t("Closed now")}
    </span>
  );
}

export const HoursTitle = () => (
  <span className="inline-flex items-center gap-3">
    <Clock className="size-6 text-saffron" aria-hidden /> {t("Opening hours")}
  </span>
);

const A_MONDAY = Date.UTC(2024, 0, 1);
export function OpeningHours({ site }: { site: Site }) {
  if (!site.has_hours) return <p className="opacity-75">{t("Opening hours will be published soon.")}</p>;
  const today = (new Date(`${site.today.day}T12:00:00Z`).getUTCDay() + 6) % 7;
  const weekday = (n: number) => new Date(A_MONDAY + n * 86_400_000).toLocaleDateString(locale, { weekday: "long", timeZone: "UTC" });
  const date = (day: string) => dayName(day, { weekday: "short", day: "numeric", month: "long" });
  const others: [string, { key: string; text: string; note: string }[]][] = [
    [
      t("Temporary closures"),
      site.closures.map((one) => ({
        key: one.first,
        note: one.note,
        text: one.first === one.last ? date(one.first) : t("{from} to {to}", { from: date(one.first), to: date(one.last) }),
      })),
    ],
    [t("Special dates"), site.special_days.map((one) => ({ key: one.day, note: one.note, text: `${date(one.day)}: ${hoursText(one.hours)}` }))],
  ];
  return (
    <div className="flex flex-col gap-6">
      <dl className="divide-y divide-current/15">
        {site.week.map((hours, n) => (
          <div key={n} className={`flex justify-between gap-4 py-2.5 ${n === today ? "font-semibold" : ""}`}>
            <dt>{weekday(n)}</dt>
            <dd className="text-end tabular-nums">{hoursText(hours)}</dd>
          </div>
        ))}
      </dl>
      {others.map(
        ([title, rows]) =>
          rows.length > 0 && (
            <div key={title}>
              <h3 className="font-semibold">{title}</h3>
              <ul className="mt-1 space-y-1 text-sm">
                {rows.map(({ key, text, note }) => (
                  <li key={key}>
                    {text}
                    {note && (
                      <>
                        {" "}
                        · <bdi>{note}</bdi>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ),
      )}
    </div>
  );
}

export function FindUs({ site }: { site: Site }) {
  const line = "flex items-start gap-3";
  const sign = "mt-1 size-5 shrink-0 text-saffron";
  const reach = `${line} min-h-11 w-fit break-words hover:underline`;
  return (
    <div className="flex flex-col gap-5 text-lg">
      <div className={line}>
        <MapPin className={sign} aria-hidden />
        <div>
          {site.address_lines.length > 0 ? (
            <address className="leading-relaxed not-italic">
              {site.address_lines.map((one) => (
                <div key={one}>
                  <bdi>{one}</bdi>
                </div>
              ))}
            </address>
          ) : (
            <p className="opacity-75">{t("Our address will be published soon.")}</p>
          )}
          {site.directions && (
            <p className="mt-2 text-base whitespace-pre-line opacity-80">
              <bdi>{site.directions}</bdi>
            </p>
          )}
        </div>
      </div>
      {site.phone && (
        <a href={phoneLink(site.phone)} className={reach}>
          <Phone className={sign} aria-hidden /> <bdi dir="ltr">{site.phone}</bdi>
        </a>
      )}
      {site.email && (
        <a href={`mailto:${site.email}`} className={reach}>
          <Mail className={sign} aria-hidden /> {site.email}
        </a>
      )}
      {!site.phone && !site.email && (
        <p className={line}>
          <Phone className={sign} aria-hidden /> <span className="opacity-75">{t("Contact details will be published soon.")}</span>
        </p>
      )}
      {site.map_link && (
        <a href={site.map_link} target="_blank" rel="noopener noreferrer" className={`${plainLink} w-fit`}>
          <Navigation className="size-4" aria-hidden /> {t("Get directions")}
        </a>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- photos

/** By threes: a large one with two beside it. One or two left over fill a row of their own. */
export function Photos({ label, photos }: { label: string; photos: Site["photos"] }) {
  const whole = photos.length - (photos.length % 3);
  const place = (n: number) => (n < whole ? (n % 3 ? "small" : "large") : photos.length - whole === 1 ? "alone" : "half");
  const spans = { large: "col-span-2 md:col-span-4 md:row-span-2", small: "md:col-span-2", alone: "col-span-2 md:col-span-6", half: "md:col-span-3" };
  const shapes = {
    large: "aspect-[4/3] md:absolute md:inset-0 md:h-full",
    small: "aspect-[4/3]",
    alone: "aspect-[4/3] md:aspect-[21/9]",
    half: "aspect-[4/3]",
  };
  return (
    <ul aria-label={label} className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-6">
      {photos.map((photo, n) => (
        <li key={photo.id} className={spans[place(n)]}>
          <figure className="flex h-full flex-col">
            <div className="relative min-h-0 flex-1 overflow-hidden rounded-md bg-muted">
              <img src={photo.url} alt={photo.description || photo.caption} loading="lazy" className={`w-full object-cover ${shapes[place(n)]}`} />
            </div>
            {photo.caption && (
              <figcaption className="pt-2 text-sm text-muted-foreground">
                <bdi>{photo.caption}</bdi>
              </figcaption>
            )}
          </figure>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- what a dish has in it

type Said = Pick<Dish, "allergens" | "may_contain">;
/** Only what was declared. It never says that something is not in a dish. */
export function Allergens({ of, className = "text-sm" }: { of: (Said | undefined)[]; className?: string }) {
  const all = (what: keyof Said) => [...new Set(of.flatMap((one) => one?.[what] ?? []))];
  const contains = all("allergens");
  const may = all("may_contain").filter((code) => !contains.includes(code));
  const codes = [...contains, ...may];
  if (!codes.length) return null;
  const list = (parts: string[], type: "conjunction" | "disjunction") => new Intl.ListFormat(locale, { type }).format(parts);
  const known: Record<string, string[]> = { milk: [t("milk allergies"), t("lactose intolerance")], gluten: [t("gluten intolerance"), t("coeliac disease")] };
  const others = codes
    .filter((code) => !(code in known))
    .map((code) => (code in ALLERGENS ? allergenName(code).toLocaleLowerCase(locale) : allergenName(code)));
  const who = [
    ...codes.flatMap((code) => known[code] ?? []),
    ...(others.length ? [t("allergies to {allergens}", { allergens: list(others, "conjunction") })] : []),
  ];
  return (
    <span className={`block text-start leading-snug ${className}`}>
      {(
        [
          [t("Contains"), contains],
          [t("May contain"), may],
        ] as const
      ).map(
        ([title, some]) =>
          some.length > 0 && (
            <span key={title} className="block">
              <span className="font-medium">{title}:</span> {some.map(allergenName).join(", ")}
            </span>
          ),
      )}
      <span className="mt-0.5 block text-[0.6875rem] text-muted-foreground">
        {t("May affect customers with {conditions}.", { conditions: list(who, "disjunction") })}
      </span>
    </span>
  );
}

/** Whether tax is in the prices, or still to come. Nothing where there is none. */
export const priceNote = ({ tax }: Site) =>
  !tax.gst ? "" : tax.inside ? t("Prices include {tax}", { tax: "GST" }) : t("Prices exclude {tax}; it is added to the total", { tax: "GST" });

// ---------------------------------------------------------------- colours and language

const root = document.documentElement;
const watching = new Set<() => void>();
function useDark() {
  return useSyncExternalStore(
    (tell) => (watching.add(tell), () => void watching.delete(tell)),
    () => root.dataset.mode !== "light",
  );
}
export function ColourButton({ className = "" }: { className?: string }) {
  const dark = useDark();
  const change = () => {
    Object.assign(root.dataset, dark ? { theme: "light", mode: "light" } : { theme: "midnight-dark", mode: "dark" });
    localStorage.setItem("guest-theme", dark ? "light" : "dark");
    for (const tell of watching) tell();
  };
  const Sign = dark ? Sun : Moon;
  return (
    <button
      type="button"
      aria-pressed={dark}
      aria-label={t("Dark theme")}
      title={dark ? t("Use the light theme") : t("Use the dark theme")}
      onClick={change}
      className={`inline-flex size-11 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-muted print:hidden ${glow} ${className}`}
    >
      <Sign className="size-5" strokeWidth={1.75} aria-hidden />
    </button>
  );
}

/** The list of languages. `short`: only the letters of the chosen one. `keep` remembers the choice on this device. */
export function LanguageChoice({ short, keep = true }: { short?: boolean; keep?: boolean }) {
  const now = useLanguage();
  return (
    <span
      className={`relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-input dark:bg-input/30 has-focus-visible:border-ring has-focus-visible:ring-3 has-focus-visible:ring-ring/50 ${short ? "px-2 text-xs" : "px-2.5 text-sm"}`}
    >
      {short && <Languages className="size-3.5" aria-hidden />}
      <span aria-hidden>{short ? language.toUpperCase() : LANGUAGES[now]}</span>
      <ChevronDown className="size-4 text-muted-foreground" aria-hidden />
      <select
        aria-label={now === "en" ? "Language" : `${t("Language")}, Language`}
        value={now}
        onChange={(event) => void choose(event.target.value, keep)}
        className="absolute inset-0 size-full cursor-pointer opacity-0"
      >
        {Object.entries(LANGUAGES).map(([code, name]) => (
          <option key={code} value={code} lang={code}>
            {name}
          </option>
        ))}
      </select>
    </span>
  );
}
