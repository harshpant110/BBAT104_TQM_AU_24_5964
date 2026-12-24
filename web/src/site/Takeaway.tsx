import { Link, useNavigate } from "react-router";
import { Button, Field, Form, Loading, Problem, rupees } from "../ui";
import { t } from "../words";
import { type Account, asSent, type GuestMenu, type GuestOrder, post, type Site, useAct, useBasket, useGet } from "./data";
import { OpenNow, plainLink } from "./Home";
import { BasketList, Unsure, useQuote } from "./Menu";
import { Page } from "./SiteApp";
import { SumsTable } from "./Sums";

/** The last step of a takeaway order: check it, say who you are, send it. */
export function TakeawayPage({ site }: { site: Site }) {
  const { basket, count, setQuantity, save, clear } = useBasket("takeaway");
  const menu = useGet<GuestMenu>("/menu", 20);
  const account = useGet<Account>(site.signed_in ? "/account" : null);
  const quote = useQuote(basket);
  const go = useNavigate();
  const order = useAct<Record<string, string>, GuestOrder>(
    (values) => post("/takeaway", { key: basket.key, items: asSent(basket.items), total: quote.data?.total ?? 0, ...values }),
    (made) => {
      clear();
      go(`/orders/${made.id}`, { replace: true });
    },
  );
  const title = t("Takeaway");
  if (site.takeaway === "off") {
    return (
      <Page title={title}>
        <p>{site.phone ? t("We do not take orders online at the moment. Please call us: {phone}.", { phone: site.phone }) : t("We do not take orders online at the moment.")}</p>
      </Page>
    );
  }
  if (site.takeaway !== "open") {
    return (
      <Page title={title}>
        <p className="mb-4 text-lg">{site.takeaway === "paused" ? t("The kitchen is very busy, so we take no takeaway orders at the moment.") : t("You can order takeaway here while we are open.")}</p>
        <OpenNow site={site} />
      </Page>
    );
  }
  if (!count) {
    return (
      <Page title={title}>
        <p className="mb-5 text-lg">{t("Choose your dishes on the menu first. Then you see the total with GST here.")}</p>
        {site.takeaway_note && <p className="mb-5 text-quiet"><bdi>{site.takeaway_note}</bdi></p>}
        <Link to="/menu" className={plainLink}>
          {t("See the menu")}
        </Link>
      </Page>
    );
  }
  if (!menu.data) return <Page title={title}><Loading error={menu.error} /></Page>;
  const dishes = new Map(menu.data.categories.flatMap((category) => category.dishes).map((dish) => [dish.id, dish]));
  const missing = quote.data ? site.smallest_takeaway - quote.data.dishes : 0;
  return (
    <Page title={title} wide>
      <div className="grid gap-10 lg:grid-cols-2">
        <section aria-label={t("Your order")}>
          <BasketList basket={basket} dishes={dishes} setQuantity={setQuantity} />
          <div className="mt-4 border-t border-line pt-4">{quote.data ? <SumsTable sums={quote.data} /> : <Loading error={quote.error} />}</div>
          <Link to="/menu" className="mt-4 inline-block text-accent underline">
            {t("Add more dishes")}
          </Link>
        </section>
        <Form
          key={account.data?.phone}
          className="grid content-start gap-4"
          onSubmit={(values) =>
            order.mutate(values, { onError: (error) => save({ ...basket, unsure: ["offline", "server"].includes(error.code) }) })
          }
        >
          <Field label={t("Your name")} name="name" autoComplete="name" defaultValue={account.data?.name} error={order.error} />
          <Field label={t("Phone number")} name="phone" type="tel" autoComplete="tel" defaultValue={account.data?.phone} error={order.error} hint={t("Only in case we need to reach you about this order.")} />
          <Field label={t("A note for us (optional)")} name="note" maxLength={200} error={order.error} />
          <p className="text-quiet">
            {site.takeaway_note || t("You collect your order at the restaurant.")} {site.pay_online ? t("You pay by UPI or card on the next page.") : t("You pay when you collect it.")}
          </p>
          {missing > 0 && <p className="text-bad">{t(site.tax.inside ? "Takeaway starts at {amount}. Add {missing} more." : "Takeaway starts at {amount} before GST. Add {missing} more.", { amount: rupees(site.smallest_takeaway), missing: rupees(missing) })}</p>}
          {basket.unsure ? <Unsure /> : <Problem error={order.error} />}
          <Button type="submit" kind="main" className="justify-self-start text-lg" disabled={order.isPending || !quote.data || missing > 0}>
            {order.isPending ? t("Sending…") : quote.data ? t("Order for {total}", { total: rupees(quote.data.total) }) : t("Order")}
          </Button>
        </Form>
      </div>
    </Page>
  );
}
