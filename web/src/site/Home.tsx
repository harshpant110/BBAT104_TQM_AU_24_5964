import { Link } from "react-router";
import { DishPhoto, priceTag } from "../dishes";
import { clock, dayName, FoodMark } from "../ui";
import { locale, t } from "../words";
import { type GuestMenu, type Hours, type Site, useGet } from "./data";
import { Page } from "./SiteApp";

const main = "inline-flex min-h-12 items-center rounded-md px-5 text-lg font-medium";
export const mainLink = `${main} bg-accent text-on-accent hover:brightness-110`;
export const plainLink = `${main} border border-line hover:bg-raised`;

/** 18:30 as people say it. */
export const spoken = (time: string) => new Date(`2000-01-01T${time}`).toLocaleTimeString(locale, { timeStyle: "short" });
export const hoursText = (hours: Hours) => (hours.length ? hours.map(([from, to]) => t("{from} to {to}", { from: spoken(from), to: spoken(to) })).join(", ") : t("Closed"));

/** One line that answers "can I come now?" */
export function OpenNow({ site }: { site: Site }) {
  if (!site.has_hours) return null;
  const later = site.today.hours.find(([opens]) => opens > nowAt(site.zone));
  return (
    <p className="text-lg">
      {site.open_until ? (
        <>
          <span className="font-semibold text-good">{t("Open now")}</span> {t("until {time}", { time: clock(site.open_until) })}
        </>
      ) : (
        <>
          <span className="font-semibold">{t("Closed now")}</span>
          {later && <> {t("opens at {time}", { time: spoken(later[0]) })}</>}
        </>
      )}
      {site.today.note && <span className="text-quiet"> <bdi>{site.today.note}</bdi></span>}
    </p>
  );
}
const nowAt = (zone: string) => new Date().toLocaleTimeString("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" });

export function HomePage({ site, name }: { site: Site; name: string }) {
  document.title = name;
  const food = site.photos.filter((photo) => photo.place === "food").slice(0, 6);
  const place = site.photos.filter((photo) => photo.place === "place").slice(0, 4);
  return (
    <>
      <section className="mx-auto grid max-w-6xl gap-8 px-4 pt-10 md:pt-16 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-end">
        <div className="grid justify-items-start gap-5 lg:pb-6">
          <h1 className="text-6xl leading-[0.95] font-bold tracking-tight md:text-8xl">{name}</h1>
          {site.tagline && <p className="max-w-[32ch] text-2xl leading-snug text-quiet"><bdi>{site.tagline}</bdi></p>}
          <OpenNow site={site} />
          <div className="flex flex-wrap gap-3">
            <Link to="/menu" className={mainLink}>
              {t("See the menu")}
            </Link>
            {site.bookings && (
              <Link to="/book" className={plainLink}>
                {t("Book a table")}
              </Link>
            )}
            {site.takeaway === "open" && (
              <Link to="/menu" className={plainLink}>
                {t("Order takeaway")}
              </Link>
            )}
          </div>
        </div>
        {site.opening && <img src={site.opening} alt="" className="aspect-[4/3] w-full rounded-lg object-cover" />}
      </section>

      <Ways site={site} />
      <Favourites />
      {food.length > 0 && <Photos title={t("From our kitchen")} photos={food} />}
      {site.story && (
        <section className="mx-auto mt-16 max-w-6xl px-4 [&>*]:max-w-2xl">
          <h2 className="mb-3 text-3xl">{t("About us")}</h2>
          <p className="line-clamp-6 whitespace-pre-line"><bdi>{site.story}</bdi></p>
          <Link to="/about" className="mt-3 inline-block text-accent underline">
            {t("Read more")}
          </Link>
        </section>
      )}
      {place.length > 0 && <Photos title={t("The restaurant")} photos={place} />}
      <section className="mx-auto mt-16 grid max-w-6xl gap-10 px-4 md:grid-cols-2">
        <Where site={site} />
        <Week site={site} />
      </section>
    </>
  );
}

/** The ways to eat here, each with its first step. */
function Ways({ site }: { site: Site }) {
  const ways = [
    site.table_ordering && { name: t("At your table"), text: t("Scan the code on your table, order from your phone, and everything comes to you."), to: "/table", go: t("Scan the code") },
    site.takeaway !== "off" && { name: t("Takeaway"), text: t("Choose from the menu, and collect it when it is ready."), to: "/menu", go: t("Order takeaway") },
    site.bookings && { name: t("Book a table"), text: t("Choose the day, the time and how many you are."), to: "/book", go: t("Book a table") },
  ].filter((way) => way !== false);
  if (ways.length < 2) return null;
  return (
    <section aria-label={t("Eat with us")} className="mx-auto mt-16 max-w-6xl px-4">
      <h2 className="mb-4 text-3xl">{t("Eat with us")}</h2>
      <ul className="grid gap-4 md:grid-cols-3">
        {ways.map((way) => (
          <li key={way.to} className="flex flex-col items-start gap-2 rounded-lg border border-line bg-panel p-5">
            <h3 className="text-xl font-semibold">{way.name}</h3>
            <p className="flex-1 text-quiet">{way.text}</p>
            <Link to={way.to} className="mt-2 inline-flex min-h-11 items-center font-medium text-accent underline">
              {way.go}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Six dishes from the menu: those with a photo first, and not all from one category. */
function Favourites() {
  const { data } = useGet<GuestMenu>("/menu");
  const all = (data?.categories ?? []).flatMap((category) => category.dishes.filter((dish) => dish.is_available).map((dish, place) => ({ dish, place })));
  const six = all.toSorted((a, b) => Number(!a.dish.photo) - Number(!b.dish.photo) || a.place - b.place).slice(0, 6);
  if (six.length < 3) return null;
  return (
    <section className="mx-auto mt-16 max-w-6xl px-4">
      <h2 className="mb-4 text-3xl">{t("From the menu")}</h2>
      <ul className="grid gap-x-10 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
        {six.map(({ dish }) => (
          <li key={dish.id} className="flex gap-4 border-t border-line pt-4">
            <DishPhoto dish={dish} className="size-24" />
            <span className="min-w-0">
              <span className="flex items-center gap-2 font-semibold">
                <FoodMark type={dish.food_type} />
                <bdi>{dish.name}</bdi>
              </span>
              {dish.description && <span className="line-clamp-2 text-quiet"><bdi>{dish.description}</bdi></span>}
              <span className="tabular-nums">{priceTag(dish)}</span>
            </span>
          </li>
        ))}
      </ul>
      <Link to="/menu" className="mt-5 inline-block text-accent underline">
        {t("See the whole menu")}
      </Link>
    </section>
  );
}

function Photos({ title, photos }: { title: string; photos: Site["photos"] }) {
  return (
    <section className="mx-auto mt-16 max-w-6xl px-4">
      <h2 className="mb-4 text-3xl">{title}</h2>
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {photos.map((photo) => (
          <li key={photo.id}>
            <figure>
              <img src={photo.url} alt={photo.description || photo.caption} loading="lazy" className="aspect-[4/3] w-full rounded-md object-cover" />
              {photo.caption && <figcaption className="mt-1 text-quiet"><bdi>{photo.caption}</bdi></figcaption>}
            </figure>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Where({ site }: { site: Site }) {
  return (
    <div className="grid content-start gap-3">
      <h2 className="text-3xl">{t("Find us")}</h2>
      <p>{site.address ? <bdi>{site.address}</bdi> : t("The address will follow.")}</p>
      {site.directions && <p className="whitespace-pre-line text-quiet"><bdi>{site.directions}</bdi></p>}
      <p className="flex flex-wrap gap-x-5 gap-y-2">
        {site.map_link && (
          <a href={site.map_link} rel="noreferrer" className="text-accent underline">
            {t("Open the map")}
          </a>
        )}
        {site.phone && (
          <a href={`tel:${site.phone.replace(/[^+\d]/g, "")}`} className="text-accent underline">
            {t("Call {phone}", { phone: site.phone })}
          </a>
        )}
        {site.email && (
          <a href={`mailto:${site.email}`} className="text-accent underline">
            {site.email}
          </a>
        )}
      </p>
    </div>
  );
}

const DAYS = ["2024-01-01", "2024-01-02", "2024-01-03", "2024-01-04", "2024-01-05", "2024-01-06", "2024-01-07"]; // a Monday to a Sunday
function Week({ site }: { site: Site }) {
  const today = (new Date(`${site.today.day}T12:00:00`).getDay() + 6) % 7;
  return (
    <div className="grid content-start gap-3">
      <h2 className="text-3xl">{t("Opening hours")}</h2>
      {site.has_hours ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5">
          {site.week.map((hours, i) => (
            <div key={i} className={`contents ${i === today ? "font-semibold" : ""}`}>
              <dt>{dayName(DAYS[i]!, { weekday: "long" })}</dt>
              <dd className={i === today ? "" : "text-quiet"}>{hoursText(hours)}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-quiet">{t("The opening hours will follow.")}</p>
      )}
      {(site.special_days.length > 0 || site.closures.length > 0) && (
        <ul className="mt-2 grid gap-1.5 border-s-2 border-accent ps-3">
          {site.closures.map((closure) => (
            <li key={closure.first}>
              <strong>{closure.first === closure.last ? dayName(closure.first) : t("{from} to {to}", { from: dayName(closure.first), to: dayName(closure.last) })}</strong>: {t("Closed")}
              {closure.note && <span className="text-quiet"> <bdi>{closure.note}</bdi></span>}
            </li>
          ))}
          {site.special_days.map((day) => (
            <li key={day.day}>
              <strong>{dayName(day.day)}</strong>: {hoursText(day.hours)}
              {day.note && <span className="text-quiet"> <bdi>{day.note}</bdi></span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function AboutPage({ site, name }: { site: Site; name: string }) {
  const photos = site.photos;
  return (
    <Page title={t("About us")} wide>
      <div className="max-w-2xl">
        <p className="whitespace-pre-line text-lg">{site.story || t("{name} has not written its story yet.", { name })}</p>
      </div>
      <div className="-mx-4 -mt-6">{photos.length > 0 && <Photos title={t("Photos")} photos={photos} />}</div>
    </Page>
  );
}

export function ContactPage({ site }: { site: Site }) {
  return (
    <Page title={t("Contact")} wide>
      <div className="mb-8">
        <OpenNow site={site} />
      </div>
      <div className="grid gap-10 md:grid-cols-2">
        <Where site={site} />
        <Week site={site} />
      </div>
      <p className="mt-10">
        <Link to="/issue" className="text-accent underline">
          {t("Something went wrong? Tell us")}
        </Link>
      </p>
    </Page>
  );
}

export function TermsPage({ site, name }: { site: Site; name: string }) {
  const part = "mt-8 mb-2";
  return (
    <Page title={t("Terms and privacy")}>
      <div className="[&_li]:mb-1.5 [&_ul]:list-disc [&_ul]:ps-5">
        <h2 className={part}>{t("Bookings and orders")}</h2>
        <ul>
          <li>{t("You can cancel a booking on this website until you arrive.")}</li>
          <li>{t("You can cancel a takeaway order until the kitchen starts or it is paid. After that, please call us.")}</li>
          <li>{site.tax.inside ? t("Prices include GST.") : t("Prices are shown before GST. The total with GST is shown before you order.")}</li>
          {site.pay_online && <li>{t("Online payments are handled by our payment provider. We never see or keep your card number or UPI PIN.")}</li>}
        </ul>
        <h2 className={part}>{t("What we keep about you")}</h2>
        <ul>
          <li>{t("For a booking or a takeaway order: your name, your phone number, and your email address if you give one. {name} uses them for that visit only.", { name })}</li>
          <li>{t("One cookie on your phone, so you can find your orders again. No advertising, and nobody follows you to other websites.")}</li>
          <li>{t("If you make an account: the same details, your orders and your bookings. Your password is stored in a form nobody can read.")}</li>
          <li>{t("You can delete your account at any time. That also removes your name and number from your orders and bookings. Issued bills stay, because the tax law asks for them.")}</li>
        </ul>
      </div>
    </Page>
  );
}
