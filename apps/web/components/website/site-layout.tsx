"use client";

import { SOCIAL_NETWORKS, type PublicRestaurant } from "@nodedr-restaurant/types";
import { Globe, IdCard, Menu, UserRound, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { Logo } from "@/components/layout/logo";
import { BrandIcon, isBrand } from "@/components/ui/brand-icon";
import { RestroFlowCredit } from "@/components/layout/restroflow-credit";
import { UploadImage } from "@/components/ui/upload-image";
import { useCustomer } from "@/hooks/use-customer";
import { useSetupStatus } from "@/hooks/use-setup-status";
import { ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";
import { LOCALE_TAGS } from "@/lib/i18n/locales";
import { addressLines, currentClosure, hoursToday, telHref, todayIn } from "@/lib/restaurant-website";
import { formatTabTitle } from "@/lib/tab-title";
import { cn } from "@/lib/utils";
import { CTA_WINE } from "./parts";
import { SiteTheme, SiteThemeToggle } from "./site-theme";
import { usePublicRestaurant } from "./use-public-restaurant";

const SiteContext = createContext<PublicRestaurant | null>(null);
/** The restaurant as it published itself. Every website page is inside SiteLayout, which only renders with it. */
export function useSite(): PublicRestaurant {
  const r = useContext(SiteContext);
  if (!r) throw new Error("useSite needs SiteLayout");
  return r;
}

const NAV = [
  { href: "/", label: "Home" },
  { href: "/our-menu", label: "Menu" },
  { href: "/about", label: "About" },
  { href: "/contact", label: "Contact" },
] as const;

const SOCIAL_NAMES: Record<(typeof SOCIAL_NETWORKS)[number], string> = {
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
 * The frame of the restaurant's public website: header, closure notice and footer around every page. Everything
 * shown comes from the Restaurant Profile the Owner and Manager keep in the app; nothing is invented here.
 */
export function SiteLayout({ initial, children }: { initial: PublicRestaurant | null; children: React.ReactNode }) {
  const { t } = useI18n();
  const path = usePathname();
  const restaurant = usePublicRestaurant(initial);
  useEffect(() => {
    document.title = formatTabTitle(path);
  }, [path]);

  if (!restaurant.data) {
    if (restaurant.isPending) return <SiteTheme><div aria-busy="true" /></SiteTheme>;
    return <SiteTheme><Unavailable error={restaurant.error} onRetry={() => void restaurant.refetch()} /></SiteTheme>;
  }
  const r = restaurant.data;
  return (
    <SiteContext value={r}>
      <SiteTheme className="flex flex-col">
        <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-card focus:px-4 focus:py-3">
          {t("Skip to content")}
        </a>
        <SiteHeader r={r} path={path} />
        <ClosureBanner r={r} />
        <main id="main-content" className="flex-1">{children}</main>
        <SiteFooter r={r} />
      </SiteTheme>
    </SiteContext>
  );
}

function Unavailable({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useI18n();
  const { data: setup } = useSetupStatus();
  // Before the first-time setup there is no restaurant to show yet.
  const fresh = setup ? !setup.isSetup : false;
  if (!setup && error instanceof ApiError && error.status === 404) return null;
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      {fresh ? (
        <>
          <Logo size={48} />
          <h1 className="text-2xl font-semibold tracking-tight">{t("site.setup.title")}</h1>
          <p className="max-w-sm text-sm text-muted-foreground">{t("site.setup.text")}</p>
          {setup?.signupOpen && <Link href="/signup" className={CTA_WINE}>{t("site.setup.cta")}</Link>}
        </>
      ) : (
        <>
          <p>{t("site.loadError")}</p>
          <button type="button" className={CTA_WINE} onClick={onRetry}>{t("site.retry")}</button>
          <Link href="/login" className="text-sm underline">{t("site.staffLogin")}</Link>
        </>
      )}
    </main>
  );
}

function SiteHeader({ r, path }: { r: PublicRestaurant; path: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const { data: customer } = useCustomer();
  const current = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  // Never the person's name: this header is public, and the next visitor on a shared browser would read it as theirs.
  const accountLabel = customer ? t("Your account") : t("Sign in");
  const link = "inline-flex min-h-11 items-center underline-offset-8 hover:underline aria-[current=page]:underline decoration-saffron decoration-2 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring rounded-sm";
  return (
    // The menu page keeps its own search and category bar on top, so only there the header scrolls away.
    <header
      className={cn("z-30 border-b border-border bg-background", path === "/our-menu" ? "relative" : "sticky top-0")}
      onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
    >
      <div className="mx-auto flex max-w-6xl items-center gap-4 px-5 py-2.5 sm:px-8">
        <Link href="/" className="me-auto flex min-w-0 items-center gap-3 rounded-sm focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring">
          {r.logoUrl && <UploadImage src={r.logoUrl} width={44} height={44} alt="" className="h-11 w-11 rounded-md object-contain" />}
          <span className="truncate font-display text-xl text-primary sm:text-2xl lg:text-xl xl:text-2xl">{r.name}</span>
        </Link>
        <nav aria-label={t("site.nav.label")} className="hidden items-center gap-5 text-[0.95rem] font-medium lg:flex xl:gap-7">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} aria-current={current(n.href) ? "page" : undefined} className={cn(link, n.href === "/" && "max-xl:hidden")}>{t(n.label)}</Link>
          ))}
        </nav>
        <div className="hidden items-center gap-2 lg:flex xl:gap-3">
          <SiteThemeToggle className="-me-2" />
          <LanguageSwitcher compact />
          <Link href={customer ? "/account" : "/account/login"} className={`${link} gap-2 whitespace-nowrap px-1 text-[0.95rem] font-medium`} data-testid="site-account">
            <UserRound className="h-4 w-4 max-xl:hidden" aria-hidden /> {accountLabel}
          </Link>
          <Link href="/login" className={`${link} gap-2 whitespace-nowrap px-1 text-[0.95rem] font-medium`} data-testid="site-staff-login">
            <IdCard className="h-4 w-4 max-xl:hidden" aria-hidden /> {t("site.staffLogin")}
          </Link>
        </div>
        <Link href="/order-online" className={`${CTA_WINE} min-h-11 shrink-0 whitespace-nowrap px-5 text-[0.95rem] max-sm:hidden`}>{t("Order online")}</Link>
        <SiteThemeToggle className="-mx-2 lg:hidden" />
        <button
          type="button"
          aria-expanded={open}
          aria-controls="site-menu"
          aria-label={open ? t("Close menu") : t("Open menu")}
          onClick={() => setOpen(!open)}
          className="-me-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring lg:hidden"
        >
          {open ? <X className="h-6 w-6" aria-hidden /> : <Menu className="h-6 w-6" aria-hidden />}
        </button>
      </div>
      {open && (
        <div id="site-menu" className="absolute inset-x-0 top-full border-b border-border bg-background px-5 pb-5 pt-2 shadow-lg lg:hidden" onClick={(e) => { if ((e.target as HTMLElement).closest("a")) setOpen(false); }}>
          <nav aria-label={t("site.nav.label")} className="flex flex-col divide-y divide-border text-lg">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} aria-current={current(n.href) ? "page" : undefined} className="flex min-h-13 items-center aria-[current=page]:font-semibold aria-[current=page]:text-primary">{t(n.label)}</Link>
            ))}
            <Link href={customer ? "/account" : "/account/login"} className="flex min-h-13 items-center gap-2">
              <UserRound className="h-5 w-5" aria-hidden /> {accountLabel}
            </Link>
            <Link href="/login" className="flex min-h-13 items-center gap-2">
              <IdCard className="h-5 w-5" aria-hidden /> {t("site.staffLogin")}
            </Link>
          </nav>
          <div className="flex items-center justify-between gap-4 pt-4">
            <LanguageSwitcher />
            <Link href="/order-online" className={`${CTA_WINE} sm:hidden`}>{t("Order online")}</Link>
          </div>
        </div>
      )}
    </header>
  );
}

function ClosureBanner({ r }: { r: PublicRestaurant }) {
  const { t, locale } = useI18n();
  const closure = currentClosure(r.closures, todayIn(r.timezone));
  if (!closure) return null;
  const fmt = new Intl.DateTimeFormat(LOCALE_TAGS[locale], { day: "numeric", month: "long", timeZone: "UTC" });
  return (
    <div role="status" className="bg-saffron px-6 py-3 text-center text-sm font-medium text-[#2A1206]">
      {t("site.closedBanner", { date: fmt.format(new Date(`${closure.endsOn}T00:00:00Z`)) })}
      {closure.note ? ` · ${closure.note}` : ""}
    </div>
  );
}

function SiteFooter({ r }: { r: PublicRestaurant }) {
  const { t } = useI18n();
  const socials = SOCIAL_NETWORKS.filter((n) => r.socialLinks[n]);
  const lines = addressLines(r);
  const link = "inline-flex min-h-9 items-center underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-saffron rounded-sm";
  const today = hoursToday(r, todayIn(r.timezone));
  return (
    <footer className="bg-wine text-wine-foreground">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-14 sm:grid-cols-2 sm:px-8 lg:grid-cols-[1.6fr_1fr_1fr]">
        <div>
          {r.logoUrl ? <UploadImage src={r.logoUrl} width={160} height={80} alt={r.name} className="h-20 w-auto max-w-48 rounded-md object-contain" /> : <p className="font-display text-3xl text-saffron">{r.name}</p>}
          {lines.length > 0 && <address className="mt-4 max-w-xs not-italic leading-relaxed opacity-85">{lines.join(", ")}</address>}
          {r.phone && <p className="mt-2"><a href={telHref(r.phone) ?? undefined} className={link}>{r.phone}</a></p>}
          {r.email && <p><a href={`mailto:${r.email}`} className={`${link} [overflow-wrap:anywhere]`}>{r.email}</a></p>}
          {today && <p className="mt-4 tabular-nums opacity-85">{t("Today {hours}", { hours: today })}</p>}
        </div>
        <nav aria-label={t("More pages")} className="flex flex-col">
          {NAV.slice(1).map((n) => <Link key={n.href} href={n.href} className={link}>{t(n.label)}</Link>)}
          <Link href="/order-online" className={link}>{t("Order online")}</Link>
          {r.onlineBooking && <Link href="/book" className={link}>{t("site.bookTable")}</Link>}
          <Link href="/account" className={link}>{t("Your account")}</Link>
          <Link href="/login" className={link}>{t("site.staffLogin")}</Link>
        </nav>
        {socials.length > 0 && (
          <div className="flex flex-col">
            <p className="flex min-h-9 items-center font-semibold">{t("site.follow")}</p>
            <div className="mt-2 flex flex-wrap gap-2.5">
              {socials.map((network) => (
                <a key={network} href={r.socialLinks[network]} target="_blank" rel="noopener noreferrer" aria-label={SOCIAL_NAMES[network]} title={SOCIAL_NAMES[network]} className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-current/25 transition-colors hover:border-saffron hover:text-saffron focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-saffron">
                  {isBrand(network) ? <BrandIcon brand={network} /> : <Globe className="h-5 w-5" strokeWidth={1.75} aria-hidden />}
                </a>
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="border-t border-white/15">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-5 py-5 text-sm sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <span className="opacity-80">© {new Date().getFullYear()} {r.name}</span>
          <RestroFlowCredit className="text-xs opacity-75" />
        </div>
      </div>
    </footer>
  );
}
