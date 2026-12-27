import { Globe, IdCard, Menu, UserRound, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Link, Navigate, NavLink, Outlet, Route, Routes, useLocation, useParams, useSearchParams } from "react-router";
import { BrandMark, hasMark } from "../brand";
import { ownAllergens } from "../dishes";
import { dayName } from "../ui";
import { setZone, t } from "../words";
import { AccountPage, ForgotPage, NoMorePage, ResetPage, SignInPage, SignUpPage } from "./Account";
import { BillPage } from "./BillPage";
import { BookingPage, BookPage } from "./Book";
import { BuzzerPage } from "./Buzzer";
import { CustomerScreenPage } from "./CustomerScreen";
import { type GuestOrder, type Site, useGet, useSite, useTableOrder } from "./data";
import { AboutPage, ContactPage, HomePage, TermsPage } from "./Home";
import { IssuePage } from "./Issue";
import { KioskPage } from "./Kiosk";
import { useLanguage } from "./language";
import { MenuPage } from "./Menu";
import { AccountOrderPage } from "./Order";
import { OrderOnlinePage } from "./OrderOnline";
import { PracticePage } from "./Practice";
import { ColourButton, closedNow, Grey, glow, LanguageChoice, mainLink, PageHead, phoneLink, todaysHours, WIDE } from "./parts";
import { TablePage, TagPage } from "./Table";
import { TakeawayPage, TakeawayStatusPage } from "./Takeaway";

export function SiteApp() {
  const { data: site, isPending, refetch } = useSite();
  useLanguage();
  if (!site) return isPending ? null : <Unreachable again={() => void refetch()} />;
  if (!site.name) return <NotSetUp />;
  setZone(site.zone);
  ownAllergens(site.allergen_names);
  return (
    <Routes>
      <Route path="screen/:code" element={<CustomerScreenPage />} />
      <Route path="buzzer/:code" element={<BuzzerPage />} />
      <Route path="kiosk/:code" element={<KioskPage site={site} />} />
      <Route path="book" element={<BookPage site={site} />} />
      <Route path="booking/:code" element={<BookingPage site={site} />} />
      <Route path="takeaway" element={<TakeawayPage site={site} />} />
      <Route path="takeaway/status/:id" element={<TakeawayStatusPage site={site} />} />
      <Route path="order/:code" element={<TablePage site={site} />} />
      <Route path="tag/:code" element={<TagPage />} />
      <Route path="bill/:token" element={<BillPage site={site} />} />
      <Route path="pay/:key" element={<PracticePage />} />
      {/* Addresses that are on printed cards and in letters already. */}
      <Route path="t/:code" element={<ToTable />} />
      <Route path="orders/:id" element={<ToOrder />} />
      <Route element={<Frame site={site} name={site.name} />}>
        <Route index element={<HomePage site={site} name={site.name} />} />
        <Route path="our-menu" element={<MenuPage site={site} />} />
        <Route path="about" element={<AboutPage site={site} />} />
        <Route path="contact" element={<ContactPage site={site} />} />
        <Route path="order-online" element={<OrderOnlinePage site={site} />} />
        <Route path="account" element={<AccountPage site={site} />} />
        <Route path="account/login" element={<SignInPage site={site} />} />
        <Route path="account/register" element={<SignUpPage site={site} />} />
        <Route path="account/forgot" element={<ForgotPage />} />
        <Route path="account/reset/:token" element={<ResetPage />} />
        <Route path="account/orders/:id" element={<AccountOrderPage site={site} />} />
        <Route path="no-more/:token" element={<NoMorePage />} />
        <Route path="issue" element={<IssuePage />} />
        <Route path="terms" element={<TermsPage name={site.name} site={site} />} />
        <Route path="privacy" element={<Navigate to="/terms" replace />} />
        <Route path="menu" element={<Navigate to="/our-menu" replace />} />
        <Route path="table" element={<Navigate to="/order-online?type=dine-in" replace />} />
        <Route path="orders" element={<Navigate to="/account" replace />} />
        <Route path="*" element={<NotHere />} />
      </Route>
    </Routes>
  );
}

function ToTable() {
  const { search } = useLocation();
  return <Navigate to={`/order/${useParams().code}${search}`} replace />;
}

/** The page of an order depends on what kind it is: at the table, in an account, or takeaway without one. */
function ToOrder() {
  const { id } = useParams();
  const [search] = useSearchParams();
  const { data: order, error } = useGet<GuestOrder>(`/orders/${id}`);
  if (error) return <Navigate to="/account" replace />;
  if (!order) return <Grey className="m-6 h-40" />;
  const back = search.has("paid") ? "?back=1" : "";
  if (order.table_code) return <Navigate to={`/order/${order.table_code}${back}`} replace />;
  return <Navigate to={(order.in_account || order.kind === "dine_in" ? `/account/orders/${id}` : `/takeaway/status/${id}`) + back} replace />;
}

const Middle = ({ children }: { children: ReactNode }) => (
  <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">{children}</main>
);

function Unreachable({ again }: { again: () => void }) {
  return (
    <Middle>
      <p>{t("We could not load the restaurant's details. Please try again.")}</p>
      <button type="button" className={mainLink} onClick={again}>
        {t("Try again")}
      </button>
      <a href="/staff" className="text-sm underline">
        {t("Staff login")}
      </a>
    </Middle>
  );
}
const NotSetUp = () => (
  <Middle>
    <img src="/icon.svg" alt="" className="size-12" />
    <h1 className="text-2xl font-semibold tracking-tight">{t("RestroFlow is not set up yet")}</h1>
    <p className="max-w-sm text-sm text-muted-foreground">{t("The restaurant owner needs to complete the first-time setup.")}</p>
    <a href="/staff" className={mainLink}>
      {t("Set up the restaurant")}
    </a>
  </Middle>
);

const pages = () =>
  [
    ["/", t("Home")],
    ["/our-menu", t("Menu")],
    ["/about", t("About")],
    ["/contact", t("Contact")],
  ] as const;

/** Header, notice and footer around every page that is there to read. */
function Frame({ site, name }: { site: Site; name: string }) {
  const { pathname } = useLocation();
  const shut = closedNow(site);
  useEffect(() => {
    scrollTo(0, 0); // newer browsers return a promise here, which must not become the clean-up
  }, [pathname]);
  return (
    <div className="flex min-h-dvh flex-col text-base">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-card focus:px-4 focus:py-3"
      >
        {t("Skip to content")}
      </a>
      <Head site={site} name={name} />
      {shut && (
        <p role="status" className="bg-saffron px-6 py-3 text-center text-sm font-medium text-[#2a1206]">
          {t("We are temporarily closed until {date}.", { date: dayName(shut.last, { day: "numeric", month: "long" }) })}
          {shut.note && (
            <>
              {" "}
              · <bdi>{shut.note}</bdi>
            </>
          )}
        </p>
      )}
      <main id="main" className="flex-1">
        <Outlet />
      </main>
      <Foot site={site} name={name} />
    </div>
  );
}

function Head({ site, name }: { site: Site; name: string }) {
  const { pathname } = useLocation();
  const table = useTableOrder();
  const [openOn, setOpenOn] = useState("");
  const open = openOn === pathname; // going to another page closes it
  // The name of the person never stands here: the next one at a shared computer would take it for theirs.
  const account = site.signed_in ? (["/account", t("Your account")] as const) : (["/account/login", t("Sign in")] as const);
  const word = `inline-flex min-h-11 items-center rounded-sm decoration-saffron decoration-2 underline-offset-8 hover:underline aria-[current=page]:underline ${glow}`;
  const side = `${word} gap-2 px-1 text-[0.95rem] font-medium whitespace-nowrap`;
  const row = "flex min-h-13 items-center gap-2 aria-[current=page]:font-semibold aria-[current=page]:text-primary";
  const order = table?.table_code ? `/order/${table.table_code}` : "/order-online";
  const orderWord = table?.table_code ? t("Back to your table") : t("Order online");
  return (
    // On the menu the bar with the categories stays in sight instead.
    <header
      className={`z-30 border-b border-border bg-background ${pathname === "/our-menu" ? "relative" : "sticky top-0"}`}
      onKeyDown={(event) => event.key === "Escape" && setOpenOn("")}
    >
      <div className="mx-auto flex max-w-6xl items-center gap-4 px-5 py-2.5 sm:px-8">
        <Link to="/" className={`me-auto flex min-w-0 items-center gap-3 rounded-sm ${glow}`}>
          {site.logo && <img src={site.logo} alt="" className="size-11 rounded-md object-contain" />}
          <span className="truncate font-display text-xl text-primary sm:text-2xl lg:text-xl xl:text-2xl">{name}</span>
        </Link>
        <nav aria-label={t("Website sections")} className="hidden items-center gap-5 text-[0.95rem] font-medium lg:flex xl:gap-7">
          {pages().map(([to, text]) => (
            <NavLink key={to} to={to} end={to === "/"} className={`${word} ${to === "/" ? "max-xl:hidden" : ""}`}>
              {text}
            </NavLink>
          ))}
        </nav>
        <div className="hidden items-center gap-2 lg:flex xl:gap-3">
          <ColourButton className="-me-2" />
          <LanguageChoice short />
          <Link to={account[0]} className={side}>
            <UserRound className="size-4 max-xl:hidden" aria-hidden /> {account[1]}
          </Link>
          <a href="/staff" className={side}>
            <IdCard className="size-4 max-xl:hidden" aria-hidden /> {t("Staff login")}
          </a>
        </div>
        <Link to={order} className={`${mainLink} shrink-0 text-[0.95rem]! whitespace-nowrap max-sm:hidden`}>
          {orderWord}
        </Link>
        <ColourButton className="-mx-2 lg:hidden" />
        <button
          type="button"
          aria-expanded={open}
          aria-controls="site-menu"
          aria-label={open ? t("Close menu") : t("Open menu")}
          onClick={() => setOpenOn(open ? "" : pathname)}
          className={`-me-2 inline-flex size-11 shrink-0 items-center justify-center rounded-md hover:bg-muted lg:hidden ${glow}`}
        >
          {open ? <X className="size-6" aria-hidden /> : <Menu className="size-6" aria-hidden />}
        </button>
      </div>
      {open && (
        <div id="site-menu" className="absolute inset-x-0 top-full border-b border-border bg-background px-5 pt-2 pb-5 shadow-lg lg:hidden">
          <nav aria-label={t("Website sections")} className="flex flex-col divide-y divide-border text-lg">
            {pages().map(([to, text]) => (
              <NavLink key={to} to={to} end={to === "/"} className={row} onClick={() => setOpenOn("")}>
                {text}
              </NavLink>
            ))}
            <Link to={account[0]} className={row} onClick={() => setOpenOn("")}>
              <UserRound className="size-5" aria-hidden /> {account[1]}
            </Link>
            <a href="/staff" className={row}>
              <IdCard className="size-5" aria-hidden /> {t("Staff login")}
            </a>
          </nav>
          <div className="flex items-center justify-between gap-4 pt-4">
            <LanguageChoice />
            <Link to={order} className={`${mainLink} sm:hidden`} onClick={() => setOpenOn("")}>
              {orderWord}
            </Link>
          </div>
        </div>
      )}
    </header>
  );
}

function Foot({ site, name }: { site: Site; name: string }) {
  const gold = "focus-visible:ring-3 focus-visible:ring-saffron focus-visible:outline-none";
  const link = `inline-flex min-h-9 items-center rounded-sm underline-offset-4 hover:underline ${gold}`;
  const today = todaysHours(site);
  const links = [
    ...pages().slice(1),
    ["/order-online", t("Order online")],
    ...(site.bookings ? [["/book", t("Book a table online")]] : []),
    ["/account", t("Your account")],
  ] as [string, string][];
  return (
    <footer className="bg-wine text-wine-foreground">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-14 sm:grid-cols-2 sm:px-8 lg:grid-cols-[1.6fr_1fr_1fr]">
        <div>
          {site.logo ? (
            <img src={site.logo} alt={name} className="h-20 w-auto max-w-48 rounded-md object-contain" />
          ) : (
            <p className="font-display text-3xl text-saffron">{name}</p>
          )}
          {site.address && (
            <address className="mt-4 max-w-xs leading-relaxed not-italic opacity-85">
              <bdi>{site.address}</bdi>
            </address>
          )}
          {site.phone && (
            <p className="mt-2">
              <a href={phoneLink(site.phone)} className={link}>
                <bdi dir="ltr">{site.phone}</bdi>
              </a>
            </p>
          )}
          {site.email && (
            <p>
              <a href={`mailto:${site.email}`} className={`${link} break-all`}>
                {site.email}
              </a>
            </p>
          )}
          {today && <p className="mt-4 tabular-nums opacity-85">{today}</p>}
        </div>
        <nav aria-label={t("More pages")} className="flex flex-col">
          {links.map(([to, text]) => (
            <Link key={to} to={to} className={link}>
              {text}
            </Link>
          ))}
          <a href="/staff" className={link}>
            {t("Staff login")}
          </a>
        </nav>
        {site.links.length > 0 && (
          <div className="flex flex-col">
            <p className="flex min-h-9 items-center font-semibold">{t("Follow us")}</p>
            <div className="mt-2 flex flex-wrap gap-2.5">
              {site.links.map(({ name: network, url }) => {
                const mark = network.toLowerCase().split(" ")[0]!; // “Google Business” has the mark of Google
                return (
                  <a
                    key={url}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={network}
                    title={network}
                    className={`inline-flex size-11 items-center justify-center rounded-md border border-current/25 transition-colors hover:border-saffron hover:text-saffron ${gold}`}
                  >
                    {hasMark(mark) ? <BrandMark of={mark} /> : <Globe className="size-5" strokeWidth={1.75} aria-hidden />}
                  </a>
                );
              })}
            </div>
          </div>
        )}
      </div>
      <div className="border-t border-white/15">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-5 py-5 text-sm sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <span className="opacity-80">
            © {new Date().getFullYear()} {name} ·{" "}
            <Link to="/terms" className="underline-offset-4 hover:underline">
              {t("Terms and privacy")}
            </Link>
          </span>
          <span className="text-xs opacity-75">RestroFlow {t("by {name}", { name: "Harsh Pant" })}</span>
        </div>
      </div>
    </footer>
  );
}

function NotHere() {
  return (
    <PageHead title={t("This page does not exist")}>
      <Link to="/" className="text-primary underline">
        {t("Go to the first page")}
      </Link>
    </PageHead>
  );
}

/** One column of reading width with its heading. */
export function Page({ title, children }: { title: string; children: ReactNode }) {
  useEffect(() => {
    document.title = title;
  }, [title]);
  return (
    <>
      <PageHead title={title} />
      <div className={`${WIDE} pb-20`}>
        <div className="max-w-2xl">{children}</div>
      </div>
    </>
  );
}

/** The narrow bar over the pages where a guest does something: booking, takeaway, an order. */
export function Bar({ back = t("Back to the restaurant website"), icon, children }: { back?: string; icon?: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-card px-4 py-3">
      <Link to="/" className={`flex min-w-0 items-center gap-2 text-sm font-medium ${icon ? "text-muted-foreground hover:text-foreground" : ""}`}>
        {icon} <span className="truncate">{back}</span>
      </Link>
      {/* The name gives way first; only with long words in another language does this take two lines. */}
      <div className="flex max-w-[calc(100%-1.75rem)] shrink-0 flex-wrap items-center justify-end gap-1 print:hidden">
        {children}
        <ColourButton />
        <LanguageChoice short={Boolean(children)} />
      </div>
    </header>
  );
}
