/* The pages of the website that are there to read. A part the restaurant has not filled in is left out. */
import { type ReactNode, useId } from "react";
import { Link } from "react-router";
import type { Category, Dish } from "../api";
import { DishPicture } from "../catalogue";
import { priceTag } from "../dishes";
import { FoodMark } from "../ui";
import { t } from "../words";
import { type GuestMenu, type Site, useGet } from "./data";
import {
  FindUs,
  Grey,
  glow,
  Heading,
  HoursTitle,
  More,
  mainLink,
  NotYet,
  Onward,
  OpeningHours,
  OpenNow,
  PageHead,
  Photos,
  plainLink,
  priceNote,
  todaysHours,
  WIDE,
} from "./parts";
import { Page } from "./SiteApp";

const paragraphs = (text: string) =>
  text
    .split(/\n\s*\n/)
    .map((one) => one.trim())
    .filter(Boolean);
const photosOf = (site: Site, place: "food" | "place") => site.photos.filter((photo) => photo.place === place);

export function HomePage({ site, name }: { site: Site; name: string }) {
  document.title = name;
  const food = photosOf(site, "food");
  return (
    <>
      <Welcome site={site} name={name} />
      <FromTheMenu site={site} />
      <OurStory site={site} />
      <WaysToEat site={site} />
      {food.length > 0 && (
        <Part title={t("From our kitchen")} className={`${WIDE} pb-20 md:pb-28`}>
          <Photos label={t("From our kitchen")} photos={food.slice(0, 3)} />
        </Part>
      )}
      <Visit site={site} />
    </>
  );
}

function Part({ title, className, children }: { title: string; className: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={className}>
      <Heading id={id} className="mb-8 text-primary md:mb-12">
        {title}
      </Heading>
      {children}
    </section>
  );
}

/** The doorway with its cusps around the first photo, drawn in a square of one by one. */
const DOORWAY = "M0 1V.37Q0 .2 .23 .13Q.44 .08 .5 0Q.56 .08 .77 .13Q1 .2 1 .37V1Z";
function Welcome({ site, name }: { site: Site; name: string }) {
  const today = todaysHours(site);
  return (
    <section className="overflow-hidden">
      <div
        className={`${WIDE} grid items-center gap-x-14 gap-y-12 py-12 sm:py-16 lg:min-h-[min(46rem,calc(100svh-4.5rem))] ${site.opening ? "lg:grid-cols-[1.15fr_1fr]" : ""}`}
      >
        <div className="motion-safe:animate-[fade-in_0.7s]">
          <h1 className="max-w-2xl font-display text-[clamp(3.25rem,8.5vw,6.5rem)] leading-[0.95] tracking-[-0.02em] text-balance text-primary">{name}</h1>
          <hr className="mt-8 w-24 border-saffron" />
          {site.tagline && (
            <p className="mt-8 max-w-md text-xl leading-relaxed text-pretty text-muted-foreground">
              <bdi>{site.tagline}</bdi>
            </p>
          )}
          <div className="mt-10 flex flex-wrap gap-3">
            <Link to="/order-online" className={mainLink}>
              {t("Order online")}
            </Link>
            <Link to="/our-menu" className={plainLink}>
              {t("View menu")}
            </Link>
          </div>
          {site.has_hours && (
            <div className="mt-8 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground tabular-nums">
              <OpenNow site={site} /> {today}
            </div>
          )}
        </div>
        {site.opening && (
          <div className="relative mx-auto w-full max-w-[27rem] p-3 lg:max-w-none">
            <svg viewBox="0 0 1 1" preserveAspectRatio="none" className="absolute inset-0 size-full text-saffron" aria-hidden>
              <clipPath id="doorway" clipPathUnits="objectBoundingBox">
                <path d={DOORWAY} />
              </clipPath>
              <path d={DOORWAY} fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" />
            </svg>
            <img src={site.opening} alt="" fetchPriority="high" className="aspect-[4/5] w-full object-cover [clip-path:url(#doorway)]" />
          </div>
        )}
      </div>
    </section>
  );
}

/** Dishes with a photo: the first of every category, then the second of every one, until there are enough. */
function some(categories: Category[], most: number): Dish[] {
  const pictured = categories.flatMap(({ dishes }) => dishes.filter((dish) => dish.photo).map((dish, round) => ({ dish, round })));
  return pictured
    .toSorted((a, b) => a.round - b.round)
    .slice(0, most)
    .map(({ dish }) => dish);
}

function FromTheMenu({ site }: { site: Site }) {
  const { data } = useGet<GuestMenu>("/menu?at_table=true&later=true");
  const dishes = some(data?.categories ?? [], 6);
  const note = priceNote(site);
  if (data && !dishes.length) return null;
  return (
    <section aria-labelledby="from-the-menu" className="border-t border-border">
      <div className={`${WIDE} py-20 md:py-28`}>
        <div className="mb-10 flex flex-wrap items-end justify-between gap-x-6 gap-y-3 md:mb-14">
          <Heading id="from-the-menu">{t("From the menu")}</Heading>
          <More to="/our-menu">{t("See the full menu")}</More>
        </div>
        {!data && <Grey className="h-96" />}
        <ul className="grid grid-cols-2 gap-x-4 gap-y-10 sm:gap-x-6 md:grid-cols-3 md:gap-x-8 md:gap-y-14">
          {dishes.map((dish) => (
            <li key={dish.id} className="group min-w-0">
              <div className="overflow-hidden rounded-md">
                <DishPicture
                  src={dish.photo}
                  thumb={dish.photo_thumb}
                  sizes="(max-width: 768px) 46vw, 360px"
                  icon="size-10"
                  className="aspect-square w-full transition-transform duration-700 group-hover:scale-[1.03] motion-reduce:transform-none"
                />
              </div>
              <div className="mt-4 flex items-start gap-2.5">
                <FoodMark type={dish.food_type} className="mt-1" />
                <div className="min-w-0 flex-1 gap-4 sm:flex sm:items-baseline sm:justify-between">
                  <h3 className="font-display text-lg leading-snug font-normal wrap-anywhere sm:text-xl">
                    <bdi>{dish.name}</bdi>
                  </h3>
                  <p className="shrink-0 text-muted-foreground tabular-nums">{priceTag(dish)}</p>
                </div>
              </div>
            </li>
          ))}
        </ul>
        {note && <p className="mt-10 text-sm text-muted-foreground">{note}</p>}
      </div>
    </section>
  );
}

function OurStory({ site }: { site: Site }) {
  const [start] = paragraphs(site.story);
  const [photo] = photosOf(site, "place");
  if (!start) return null;
  return (
    <section aria-labelledby="our-story" className={`grid bg-wine text-wine-foreground ${photo ? "md:grid-cols-2" : ""}`}>
      {photo && (
        <img
          src={photo.url}
          alt={photo.description || photo.caption}
          loading="lazy"
          className="aspect-[5/4] size-full object-cover md:aspect-auto md:max-h-[44rem] md:min-h-[36rem]"
        />
      )}
      <div className="flex flex-col items-start justify-center px-5 py-16 sm:px-8 md:px-14 md:py-24 lg:px-20">
        <Heading id="our-story" className="text-saffron">
          {t("Our story")}
        </Heading>
        <p className="mt-7 max-w-[34rem] text-lg leading-[1.75] text-pretty">
          <bdi>{start}</bdi>
        </p>
        <Link
          to="/about"
          className="group mt-8 inline-flex min-h-11 items-center gap-2 font-medium underline decoration-saffron underline-offset-8 focus-visible:ring-3 focus-visible:ring-saffron focus-visible:outline-none"
        >
          {t("More about us")} <Onward />
        </Link>
      </div>
    </section>
  );
}

function WaysToEat({ site }: { site: Site }) {
  const ways: [to: string, name: string, text: string][] = [
    ["/order-online?type=dine-in", t("Dine-in"), t("At the table already? Order from your phone and pay by UPI or card.")],
  ];
  if (site.takeaway !== "off") ways.push(["/order-online?type=takeaway", t("Takeaway"), site.takeaway_note || takeawayText(site)]);
  if (site.bookings) ways.push(["/book", t("Table booking"), site.booking_note || t("online, any time")]);
  return (
    <section aria-labelledby="ways-to-eat" className={`${WIDE} grid gap-10 py-20 md:grid-cols-[1fr_1.7fr] md:gap-16 md:py-28`}>
      <Heading id="ways-to-eat">{t("How would you like to eat?")}</Heading>
      <ul className="divide-y divide-border border-y border-border">
        {ways.map(([to, title, text]) => (
          <li key={to}>
            <Link to={to} className={`group flex items-center justify-between gap-6 py-7 text-primary ${glow}`}>
              <span className="min-w-0">
                <span className="block font-display text-2xl sm:text-3xl">{title}</span>
                <span className="mt-1.5 block max-w-lg text-pretty text-muted-foreground">
                  <bdi>{text}</bdi>
                </span>
              </span>
              <Onward className="size-5 shrink-0" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
const takeawayText = (site: Site) => (site.pay_online ? t("Order ahead, pay online and collect it from us.") : t("Order ahead and collect it from us."));

function Visit({ site }: { site: Site }) {
  const findable = site.address_lines.length > 0 || Boolean(site.phone || site.email);
  if (!findable && !site.has_hours) return null;
  return (
    <section aria-label={t("Find us")} className="bg-secondary">
      <div className={`${WIDE} grid gap-14 py-20 md:py-24 ${findable ? "md:grid-cols-2" : ""}`}>
        {site.has_hours && (
          <div className={findable ? "" : "grid gap-6 md:grid-cols-[1fr_1.7fr] md:gap-16"}>
            <Heading className="mb-6 text-primary">
              <HoursTitle />
            </Heading>
            <OpeningHours site={site} />
          </div>
        )}
        {findable && (
          <div>
            <Heading className="mb-6 text-primary">{t("Find us")}</Heading>
            <FindUs site={site} />
          </div>
        )}
      </div>
    </section>
  );
}

export function AboutPage({ site }: { site: Site }) {
  document.title = t("Our story");
  const photos = [
    [t("Gallery"), photosOf(site, "place")],
    [t("From our kitchen"), photosOf(site, "food")],
  ] as const;
  return (
    <>
      <PageHead title={t("Our story")}>{site.tagline && <bdi>{site.tagline}</bdi>}</PageHead>
      <div className={`${WIDE} pb-16`}>
        {site.story ? (
          <div className="max-w-[42rem] space-y-6 text-lg leading-[1.8]">
            {paragraphs(site.story).map((text, n) => (
              <p key={n} className="text-pretty whitespace-pre-line">
                <bdi>{text}</bdi>
              </p>
            ))}
          </div>
        ) : (
          <NotYet>{t("Our story will be shared here soon.")}</NotYet>
        )}
        <div className="mt-8 flex flex-wrap gap-x-8">
          <More to="/our-menu">{t("See the full menu")}</More>
          <More to="/contact">{t("Find us")}</More>
        </div>
      </div>
      {photos.map(([title, some]) => (
        <section key={title} className={`${WIDE} pb-20`}>
          <Heading className="mb-8 text-primary">{title}</Heading>
          {some.length > 0 ? <Photos label={title} photos={some} /> : <NotYet>{t("Photos will be added soon.")}</NotYet>}
        </section>
      ))}
    </>
  );
}

export function ContactPage({ site }: { site: Site }) {
  document.title = t("Contact");
  const below: [title: string, text: string, to: string | false, link: string][] = [
    [
      t("Reservations"),
      site.booking_note || (site.phone ? t("Call us to book a table.") : t("Contact details will be published soon.")),
      site.bookings && "/book",
      t("Book a table online"),
    ],
    [
      t("Takeaway"),
      site.takeaway_note || (site.takeaway === "off" && site.phone ? t("Call us to order food to take away.") : takeawayText(site)),
      site.takeaway !== "off" && "/order-online?type=takeaway",
      t("Order takeaway online"),
    ],
  ];
  return (
    <>
      <PageHead title={t("Contact")}>{site.has_hours && <OpenNow site={site} />}</PageHead>
      <div className={`${WIDE} grid gap-14 pb-20 md:grid-cols-2`}>
        <section>
          <Heading className="mb-6 text-primary">{t("Find us")}</Heading>
          <FindUs site={site} />
        </section>
        <section>
          <Heading className="mb-6 text-primary">
            <HoursTitle />
          </Heading>
          <OpeningHours site={site} />
        </section>
      </div>
      <div className="bg-secondary">
        <div className={`${WIDE} grid gap-10 py-14 md:grid-cols-2`}>
          {below.map(([title, text, to, link]) => (
            <section key={title}>
              <h2 className="font-display text-2xl font-normal text-primary">{title}</h2>
              <p className="mt-2 whitespace-pre-line text-muted-foreground">
                <bdi>{text}</bdi>
              </p>
              {to && <More to={to}>{link}</More>}
            </section>
          ))}
        </div>
      </div>
    </>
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
          <li>
            {t(
              "For a booking or a takeaway order: your name, your phone number, and your email address if you give one. {name} uses them for that visit only.",
              { name },
            )}
          </li>
          <li>{t("One cookie on your phone, so you can find your orders again. No advertising, and nobody follows you to other websites.")}</li>
          <li>{t("If you make an account: the same details, your orders and your bookings. Your password is stored in a form nobody can read.")}</li>
          <li>
            {t(
              "You can delete your account at any time. That also removes your name and number from your orders and bookings. Issued bills stay, because the tax law asks for them.",
            )}
          </li>
        </ul>
      </div>
    </Page>
  );
}
