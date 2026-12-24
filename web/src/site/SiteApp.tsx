import { useEffect, useState } from "react";
import { Link, NavLink, Route, Routes, useLocation } from "react-router";
import { dayName, Loading } from "../ui";
import { said, setZone, t } from "../words";
import { AccountPage, ForgotPage, NoMorePage, ResetPage } from "./Account";
import { BillPage } from "./BillPage";
import { BookingPage, BookPage } from "./Book";
import { BuzzerPage } from "./Buzzer";
import { CustomerScreenPage } from "./CustomerScreen";
import { type Site, useSite, useTableOrder } from "./data";
import { AboutPage, ContactPage, HomePage, hoursText, TermsPage } from "./Home";
import { IssuePage } from "./Issue";
import { KioskPage } from "./Kiosk";
import { useLanguage } from "./language";
import { LanguageChoice } from "./device";
import { MenuPage } from "./Menu";
import { OrderPage, OrdersPage } from "./Order";
import { PracticePage } from "./Practice";
import { ScanPage } from "./Scan";
import { JoinPage, TagPage } from "./Table";
import { TakeawayPage } from "./Takeaway";

export function SiteApp() {
  const site = useSite();
  useLanguage();
  if (!site.data) {
    return (
      <main className="p-6">
        <Loading error={site.error} />
      </main>
    );
  }
  if (!site.data.name) {
    return (
      <main className="mx-auto max-w-xl p-6 pt-20">
        <h1 className="mb-3">This website is not set up yet</h1>
        <p className="mb-6 text-quiet">The Owner sets up the restaurant first.</p>
        <a href="/staff" className="text-accent underline">
          Set up the restaurant
        </a>
      </main>
    );
  }
  setZone(site.data.zone);
  return (
    <Routes>
      <Route path="screen/:code" element={<CustomerScreenPage />} />
      <Route path="buzzer/:code" element={<BuzzerPage />} />
      <Route path="kiosk/:code" element={<KioskPage site={site.data} />} />
      <Route path="*" element={<Rooms site={site.data} name={site.data.name} />} />
    </Routes>
  );
}

function Rooms({ site, name }: { site: Site; name: string }) {
  const { pathname } = useLocation();
  const table = useTableOrder();
  const shut = site.closures.find((closure) => closure.first <= site.today.day && site.today.day <= closure.last);
  useEffect(() => {
    scrollTo(0, 0); // newer browsers return a promise here, which must not become the clean-up
  }, [pathname]);
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="absolute -top-20 start-2 z-30 rounded-md bg-accent px-4 py-2 text-on-accent focus:top-2">
        {t("Skip to the page")}
      </a>
      {shut && (
        <p role="status" className="bg-accent px-4 py-2.5 text-center font-medium text-on-accent">
          {t("We are closed until {day}.", { day: dayName(shut.last) })} {shut.note && <bdi>{shut.note}</bdi>}
        </p>
      )}
      <Head site={site} name={name} />
      {table && !pathname.startsWith(`/orders/${table.id}`) && (
        <Link to={`/orders/${table.id}`} className="block border-b border-line bg-raised px-4 py-2.5 text-center font-medium hover:text-accent">
          {t("{place}: your order and bill", { place: said(table.place) })}
        </Link>
      )}
      <main id="main" className="flex-1">
        <Routes>
          <Route index element={<HomePage site={site} name={name} />} />
          <Route path="menu" element={<MenuPage site={site} />} />
          <Route path="book" element={<BookPage site={site} />} />
          <Route path="booking/:code" element={<BookingPage site={site} />} />
          <Route path="takeaway" element={<TakeawayPage site={site} />} />
          <Route path="table" element={<ScanPage site={site} />} />
          <Route path="t/:code" element={<JoinPage />} />
          <Route path="tag/:code" element={<TagPage />} />
          <Route path="orders" element={<OrdersPage />} />
          <Route path="orders/:id" element={<OrderPage site={site} />} />
          <Route path="bill/:token" element={<BillPage />} />
          <Route path="pay/:key" element={<PracticePage />} />
          <Route path="no-more/:token" element={<NoMorePage />} />
          <Route path="about" element={<AboutPage site={site} name={name} />} />
          <Route path="contact" element={<ContactPage site={site} />} />
          <Route path="issue" element={<IssuePage />} />
          <Route path="account" element={<AccountPage site={site} />} />
          <Route path="account/forgot" element={<ForgotPage />} />
          <Route path="account/reset/:token" element={<ResetPage />} />
          <Route path="terms" element={<TermsPage name={name} site={site} />} />
          <Route path="privacy" element={<TermsPage name={name} site={site} />} />
          <Route path="*" element={<NotHere />} />
        </Routes>
      </main>
      <Foot site={site} name={name} />
    </div>
  );
}

function Head({ site, name }: { site: Site; name: string }) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState("");
  const links = [
    ["/menu", t("Menu")],
    site.bookings && ["/book", t("Book a table")],
    site.takeaway !== "off" && ["/takeaway", t("Takeaway")],
    ["/about", t("About us")],
    ["/contact", t("Contact")],
  ].filter((link): link is [string, string] => Boolean(link));
  const link = "flex min-h-11 items-center rounded-md px-3 font-medium hover:bg-raised aria-[current=page]:text-accent";
  const account = site.signed_in ? t("My account") : t("Sign in");
  // The menu belongs to the page it was opened on, so going somewhere closes it.
  const isOpen = open === pathname;
  return (
    <header className="border-b border-line bg-panel">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-2 px-4 py-2">
        <Link to="/" className="me-auto flex min-h-11 items-center gap-3 text-xl font-semibold tracking-tight">
          {site.logo && <img src={site.logo} alt="" className="h-10 w-auto max-w-32 object-contain" />}
          <span className={site.logo ? "max-sm:sr-only" : ""}>{name}</span>
        </Link>
        <LanguageChoice />
        <button type="button" aria-expanded={isOpen} aria-controls="pages" onClick={() => setOpen(isOpen ? "" : pathname)} className={`${link} border border-line lg:hidden`}>
          {isOpen ? t("Close") : t("Pages")}
        </button>
        <nav id="pages" aria-label={t("Main")} className={`${isOpen ? "grid pt-2 pb-1" : "hidden"} w-full lg:flex lg:w-auto lg:items-center`}>
          {links.map(([to, text]) => (
            <NavLink key={to} to={to} className={link}>
              {text}
            </NavLink>
          ))}
          <span className="max-lg:my-1 max-lg:border-t max-lg:border-line lg:mx-1 lg:h-6 lg:border-s lg:border-line" />
          <NavLink to="/account" className={link}>
            {account}
          </NavLink>
          <a href="/staff" className={`${link} text-quiet`}>
            {t("Staff login")}
          </a>
        </nav>
      </div>
    </header>
  );
}

function Foot({ site, name }: { site: Site; name: string }) {
  const [theme, setTheme] = useState(document.documentElement.dataset.theme ?? "dark");
  const next = theme === "dark" ? "light" : "dark";
  return (
    <footer className="mt-16 border-t border-line bg-panel">
      <div className="mx-auto grid max-w-6xl gap-x-10 gap-y-6 px-4 py-8 sm:grid-cols-[1fr_auto] ">
        <address className="grid content-start gap-1 not-italic">
          <span className="font-semibold">{name}</span>
          {site.address && <span className="text-quiet"><bdi>{site.address}</bdi></span>}
          {site.phone && (
            <a href={`tel:${site.phone.replace(/[^+\d]/g, "")}`} className="text-accent underline">
              <bdi dir="ltr">{site.phone}</bdi>
            </a>
          )}
          {site.has_hours && <span className="text-quiet">{t("Today: {hours}", { hours: hoursText(site.today.hours) })}</span>}
        </address>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 [&>a]:underline [&>a]:text-quiet">
          {site.links.map((link) => (
            <a key={link.url} href={link.url} rel="noreferrer">
              {link.name}
            </a>
          ))}
          <Link to="/orders">{t("My orders")}</Link>
          <Link to="/issue">{t("Something went wrong?")}</Link>
          <Link to="/terms">{t("Terms and privacy")}</Link>
          <button
            type="button"
            className="min-h-11 rounded-md border border-line px-3 font-medium hover:bg-raised"
            onClick={() => {
              document.documentElement.dataset.theme = next;
              localStorage.setItem("guest-theme", next);
              setTheme(next);
            }}
          >
            {theme === "dark" ? t("Light colours") : t("Dark colours")}
          </button>
        </div>
      </div>
    </footer>
  );
}

function NotHere() {
  return (
    <Page title={t("This page does not exist")}>
      <Link to="/" className="text-accent underline">
        {t("Go to the first page")}
      </Link>
    </Page>
  );
}

/** One column of reading width with its heading. */
export function Page({ title, wide, children }: { title: string; wide?: boolean; children: React.ReactNode }) {
  useEffect(() => {
    document.title = title;
  }, [title]);
  return (
    <div className={`mx-auto ${wide ? "max-w-6xl" : "max-w-2xl"} px-4 pt-8 md:pt-12`}>
      <h1 className="mb-6">{title}</h1>
      {children}
    </div>
  );
}
