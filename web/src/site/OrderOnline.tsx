/* "Order online": at the table or takeaway, and the first step of each. */
import { ShoppingBag, UtensilsCrossed } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { t } from "../words";
import type { Site } from "./data";
import { More, mainLink, PageHead, phoneLink, plainLink, WIDE } from "./parts";
import { canScan, Scanner } from "./Scan";

export function OrderOnlinePage({ site }: { site: Site }) {
  document.title = t("Order online");
  const [search, setSearch] = useSearchParams();
  const way = search.get("type");
  const ways = [
    ["dine-in", UtensilsCrossed, t("Dine-in"), t("Order from your table and pay from your phone.")],
    ["takeaway", ShoppingBag, t("Takeaway"), site.pay_online ? t("Order ahead, pay online and collect it from us.") : t("Order ahead and collect it from us.")],
  ] as const;
  return (
    <>
      <PageHead title={t("Order online")}>{t("Choose how you would like to eat.")}</PageHead>
      <div className={`${WIDE} pb-24`}>
        <div role="radiogroup" aria-label={t("How would you like to eat?")} className="grid gap-4 sm:grid-cols-2">
          {ways.map(([value, Icon, title, text]) => (
            <label
              key={value}
              className={`flex cursor-pointer items-center gap-5 rounded-md border-2 p-6 transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring ${value === way ? "border-primary bg-card" : "border-border hover:border-input hover:bg-card"}`}
            >
              <input
                type="radio"
                name="way"
                className="sr-only"
                checked={value === way}
                onChange={() => setSearch({ type: value }, { replace: true, preventScrollReset: true })}
              />
              <Icon className="size-9 shrink-0 text-primary" strokeWidth={1.5} aria-hidden />
              <span>
                <span className="block font-display text-2xl text-primary">{title}</span>
                <span className="mt-1 block text-muted-foreground">{text}</span>
              </span>
            </label>
          ))}
        </div>
        <section aria-live="polite" className="mt-10 max-w-2xl empty:hidden">
          {way === "dine-in" ? <AtTable site={site} /> : way === "takeaway" ? <Takeaway site={site} /> : null}
        </section>
      </div>
    </>
  );
}

const Title = ({ children }: { children: ReactNode }) => <h2 className="mb-2 font-display text-2xl font-normal text-primary">{children}</h2>;
const Text = ({ children }: { children: ReactNode }) => <p className="text-muted-foreground">{children}</p>;

function SignInFirst({ next }: { next: string }) {
  const query = `?next=${encodeURIComponent(next)}`;
  return (
    <>
      <Title>{t("Sign in to order")}</Title>
      <Text>{t("With an account you can follow your order, pay safely and find your earlier orders again.")}</Text>
      <div className="mt-5 flex flex-wrap gap-3">
        <Link to={`/account/login${query}`} className={mainLink}>
          {t("Sign in")}
        </Link>
        <Link to={`/account/register${query}`} className={plainLink}>
          {t("Create an account")}
        </Link>
      </div>
    </>
  );
}

function AtTable({ site }: { site: Site }) {
  const [scanning, setScanning] = useState(false);
  if (!site.table_ordering) return <p className="text-lg">{t("Please order with your waiter.")}</p>;
  if (!site.signed_in) return <SignInFirst next="/order-online?type=dine-in" />;
  return (
    <>
      <Title>{t("Scan the code on your table")}</Title>
      <Text>
        {t("Every table has its own QR code. It tells us where you are sitting, so your food comes to the right place. The menu of your table opens next.")}
      </Text>
      {canScan ? (
        <button type="button" className={`${mainLink} mt-5`} onClick={() => setScanning(true)}>
          {t("Scan table code")}
        </button>
      ) : (
        <p className="mt-4 font-medium">{t("Open your phone's camera, point it at the code and tap the link that appears.")}</p>
      )}
      <div className="mt-5">
        <Text>{t("No table yet, or no code on it? Please ask our staff.")}</Text>
      </div>
      {site.bookings && <More to="/book">{t("Book a table online")}</More>}
      {scanning && <Scanner onClose={() => setScanning(false)} />}
    </>
  );
}

/** Why nobody can order takeaway on the website now. */
export const whyNoTakeaway = (site: Site) =>
  site.takeaway === "paused"
    ? t("Online ordering is paused right now. Please try again later or call us.")
    : t("Online takeaway ordering is not available. Please call us to order.");

function Takeaway({ site }: { site: Site }) {
  if (site.takeaway !== "open") {
    return (
      <>
        <p role="status">{whyNoTakeaway(site)}</p>
        {site.phone && (
          <a href={phoneLink(site.phone)} className={`${plainLink} mt-4`}>
            {t("Call {phone}", { phone: site.phone })}
          </a>
        )}
      </>
    );
  }
  if (!site.pay_online) {
    return (
      <>
        {!site.signed_in && <SignInFirst next="/takeaway" />}
        <div className={site.signed_in ? "" : "mt-6"}>
          <Text>{t("Online payment is not set up yet. You can order now and pay when you collect.")}</Text>
          <More to="/takeaway">{t("Order and pay at pickup")}</More>
        </div>
      </>
    );
  }
  if (!site.signed_in) return <SignInFirst next="/takeaway" />;
  return (
    <>
      <Title>{t("Takeaway")}</Title>
      <Text>{t("Choose your dishes, check your order and pay by UPI or card. The kitchen starts once the payment has arrived.")}</Text>
      <Link to="/takeaway" className={`${mainLink} mt-5`}>
        {t("Choose your dishes")}
      </Link>
    </>
  );
}
