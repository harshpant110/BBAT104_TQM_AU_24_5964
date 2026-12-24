import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { type AuditPage, call } from "../api";
import { LANGUAGES } from "../language";
import { useMe } from "../session";
import { SheetLinks } from "../sheet";
import { Button, Choice, Field, Loading, PageHead, Problem, rupees, when } from "../ui";
import { said, t } from "../words";

export function AuditLog() {
  // Filters live in the address, so Back works and a view can be bookmarked.
  const [filters, setFilters] = useSearchParams();
  const log = useQuery({
    queryKey: ["audit", filters.toString()],
    queryFn: () => call<AuditPage>("GET", `audit?${filters}`),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
  const page = Number(filters.get("page") ?? 1);

  function change(name: string, value: string) {
    setFilters((current) => {
      const next = new URLSearchParams(current);
      if (name !== "page") next.delete("page");
      if (value) next.set(name, value);
      else next.delete(name);
      return next;
    });
  }

  const takes = useMe().permissions.includes("export_reports");
  const wanted = new URLSearchParams([...filters].filter(([name]) => name !== "page")).toString();
  if (!log.data) return <Loading error={log.error} />;
  const { entries, more, actions, people } = log.data;
  return (
    <>
      <PageHead title={t("Audit log")}>{takes && <SheetLinks all="audit/file" query={wanted} />}</PageHead>
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Choice label={t("Action")} name="action" value={filters.get("action") ?? ""} onChange={(e) => change("action", e.target.value)}>
          <option value="">{t("Everything")}</option>
          {actions.map((action) => (
            <option key={action.code} value={action.code}>
              {said(action.name)}
            </option>
          ))}
        </Choice>
        <Choice label={t("Person")} name="person" value={filters.get("person") ?? ""} onChange={(e) => change("person", e.target.value)}>
          <option value="">{t("Everyone")}</option>
          {people.map((person) => (
            <option key={person.id} value={person.id}>
              {person.name}
            </option>
          ))}
        </Choice>
        <Field label={t("From")} name="since" type="date" value={filters.get("since") ?? ""} onChange={(e) => change("since", e.target.value)} />
        <Field label={t("To")} name="until" type="date" value={filters.get("until") ?? ""} onChange={(e) => change("until", e.target.value)} />
      </div>
      <Problem error={log.error} />
      {entries.length === 0 && <p className="text-quiet">{t("Nothing matches these filters.")}</p>}
      <ol className="divide-y divide-line rounded-lg border border-line bg-panel empty:hidden">
        {entries.map((entry) => (
          <li key={entry.id} className="grid gap-x-6 px-4 py-3 md:grid-cols-[11rem_1fr]">
            <time dateTime={entry.at} className="text-base text-quiet">
              {when(entry.at)}
            </time>
            <div className="min-w-0">
              <p>
                <span className="font-semibold">{said(entry.action)}</span>
                {entry.subject && <>: {said(entry.subject)}</>}
              </p>
              {entry.reason && <p>{t("Reason: {reason}", { reason: entry.reason })}</p>}
              <p className="text-base text-quiet wrap-anywhere">
                {[entry.who && [said(entry.who), entry.role && said(entry.role)].filter(Boolean).join(", "), describe(entry.details), entry.address && t("from {address}", { address: entry.address })].filter(Boolean).join(" · ")}
              </p>
            </div>
          </li>
        ))}
      </ol>
      {(page > 1 || more) && (
        <div className="mt-4 flex items-center gap-3">
          <Button disabled={page <= 1} onClick={() => change("page", String(page - 1))}>
            {t("Newer")}
          </Button>
          <Button disabled={!more} onClick={() => change("page", String(page + 1))}>
            {t("Older")}
          </Button>
          <p className="text-quiet">{t("Page {page}", { page })}</p>
        </div>
      )}
    </>
  );
}

/** Names of details. One that is not here is shown as the server writes it. */
const DETAILS: Record<string, string> = {
  added: t("added"), address: t("address"), addresses: t("addresses"), allowed: t("allowed"), amount: t("amount"), answer: t("answer"), approved: t("approved"),
  asked_by: t("asked by"), at: t("at"), backup_every: t("days between copies"), backup_hour: t("hour of the copy"), backup_keep: t("copies kept"), bills: t("bills"),
  cash_needs_till: t("cash needs a till"), cashier: t("cashier"), category: t("category"), changed: t("changed"), closed: t("closed"), code: t("code"),
  contains: t("contains"), cost: t("cost"), counted: t("counted"), course: t("course"), day: t("day"), days: t("days"), deleted: t("deleted"),
  department: t("department"), device: t("device"), difference: t("difference"), discount_amount_limit: t("discount limit in ₹"),
  discount_percent_limit: t("discount limit in %"), dishes: t("dishes"), email: t("email"), ended: t("ended"), events: t("events"), every: t("how often"),
  expected: t("expected"), expense_limit: t("expense limit"), fields: t("fields"), file: t("file"), file_added: t("file added"), file_deleted: t("file deleted"),
  files: t("files"), full_name: t("name"), given_back: t("given back"), gst_rate: t("GST rate"), gst_since: t("GST since"), gstin: "GSTIN", guests: t("guests"),
  hours: t("hours"), is_active: t("switched on"), is_on: t("switched on"), items: t("items"), kind: t("kind"), kiosk_ways: t("ways on the kiosk"),
  kitchen_target_minutes: t("kitchen target in minutes"), last_service: t("last service"), lines: t("lines"), links: t("links"), look_again: t("look again"),
  allergen_source: t("where the allergen list comes from"), barcode: t("barcode"), batch_costs: t("costs of a batch"), booking_emails: t("emails about bookings"),
  booking_note: t("line on the booking page"), booking_reminders: t("reminders of bookings"), bookings_wait: t("bookings wait for an answer"), calories: t("calories"),
  cancel_limit: t("a waiter may cancel up to"), contact: t("contact"), cost_price: t("cost price"), description: t("description"), directions: t("how to find you"),
  discount_needs_reason: t("a discount needs a reason"), fill_to: t("fill up to"), first_table_order_waits: t("first order at a table waits"), food_type: t("food type"),
  for_guests: t("shown to guests"), friend_points: t("points for a friend"), friend_smallest_bill: t("smallest bill for a friend’s points"), friends_on: t("codes for friends"),
  group: t("group"), gst_status: t("GST registration"), half_price: t("half price"), hsn: "HSN", invoice_footer: t("text under the invoice"), invoice_prefix: t("start of bill numbers"),
  is_gluten_free: t("gluten-free"), is_halal: t("halal"), is_made: t("made here"), is_meal: t("set meal"), is_paused: t("paused"), is_vegan: t("vegan"), keeps_days: t("days it keeps"),
  legal_name: t("legal name"), look_above: t("a purchase above this needs a look"), lowest: t("lowest amount"), map_link: t("link to the map"), most_discount_percent: t("highest discount in %"),
  new_friend_points: t("points for a new guest"), no_kitchen: t("no kitchen screen"), online_bookings: t("online bookings"), online_takeaway: t("online takeaway"),
  owner_approves_refund: t("refund the Owner approves"), packs: t("packs"), per_kilo: t("sold by weight"), picks_max: t("picks at most"), picks_min: t("picks at least"),
  point_worth: t("worth of a point"), prep_minutes: t("minutes to make"), price_rise_percent: t("tell from a price rise in %"), refund_limit: t("refund limit"),
  reminder_hours: t("hours before the booking"), round_to_rupee: t("round to whole rupees"), screen_thanks_seconds: t("seconds for the thank-you"), season_from: t("season from"),
  season_until: t("season until"), served_from: t("served from"), served_until: t("served until"), smallest_takeaway: t("smallest takeaway order"), spice: t("how hot"),
  story: t("your story"), supply: t("kind of supply"), table_ordering: t("ordering at the table"), takeaway_note: t("line on the takeaway page"),
  takeaway_waits: t("takeaway waits for an answer"), upi_name: t("name on the UPI code"),
  language: t("language"), matched: t("matched"), may: t("may contain"), method: t("way to pay"), minutes: t("minutes"), name: t("name"), names: t("names"), new: t("new"),
  new_address: t("new address"), new_code: t("new code"), new_program: t("new program"), new_secret: t("new secret"), next_cashier: t("next cashier"),
  no: t("does not contain"), note: t("note"), notes: t("notes"), off: t("discount"), on: t("on"), online_price_amount: t("online price, more or less in ₹"),
  online_price_percent: t("online price, more or less in %"), opening_cash: t("opening cash"), opening_hours: t("opening hours"), options: t("options"),
  order: t("order"), owner_approves_discount_percent: t("discount the Owner approves, in %"), owner_approves_expense: t("expense the Owner approves"),
  owner_approves_prices: t("Owner approves prices"), paid_by: t("paid by"), paid_from: t("paid from"), pause: t("break in minutes"), pay: t("pay"),
  pays_gst: t("pays GST"), people: t("people"), phone: t("phone"), place: t("place"), points: t("points"), points_per: t("spent for a point"), price: t("price"),
  provider: t("provider"), real_money: t("real money"), recipe: t("recipe"), removed: t("removed"), replaced: t("replaced"), result: t("result"),
  rights: t("rights"), role: t("role"), sales_target: t("sales target"), screen_idle_seconds: t("seconds until the adverts"), seats: t("seats"),
  section: t("section"), service_charge_amount: t("service charge in ₹"), service_charge_percent: t("service charge in %"),
  service_days: t("days between services"), set_aside: t("set aside"), skipped: t("skipped"), source: t("source"), state: t("state"),
  supply_state: t("state for GST"), table: t("table"), tables: t("tables"), tag_ordering: t("ordering after a tap"), tagline: t("line about you"),
  tags_open_tables: t("a tap opens the table"), taken_out: t("taken out"), taken_over: t("taken over"), time: t("time"), tips: t("tips"), to: t("to"),
  total: t("total"), unit: t("unit"), until: t("until"), upi_address: t("UPI address"), use_soon_days: t("days for “use soon”"), username: t("username"),
  made_at: t("made without a connection"), refused: t("refused because"), value: t("value"), voucher: t("voucher"), wages: t("wages"), waiter: t("waiter"), watch_cancels: t("tell from so many cancellations"),
  watch_discount_percent: t("tell from a discount in %"), watch_expense_rise: t("tell from a rise of expenses in %"), watch_refund: t("tell from a refund of"),
  watch_till_difference: t("tell from a till difference of"), test: t("only a test"), new_keys: t("new keys"), left: t("codes left"),
  prices_with_gst: t("menu prices with GST inside"), backup_weekday: t("day of the week for the copy, 1 is Monday"), backup_monthday: t("day of the month for the copy"), way: t("way"), with_pin: t("with a PIN"), without_payment: t("without payment"),
};
const IN_PAISE = ["cancel_limit", "discount_amount_limit", "friend_smallest_bill", "online_price_amount", "owner_approves_expense", "owner_approves_refund", "point_worth", "points_per", "refund_limit", "sales_target", "service_charge_amount", "smallest_takeaway", "watch_refund", "watch_till_difference"];

const LISTS = ["added", "removed", "allowed"];

/** {"name": ["Old", "New"], "added": ["x"]} becomes "name: Old → New · added: x" */
function describe(details: Record<string, unknown>) {
  return Object.entries(details)
    .filter(([, value]) => !(Array.isArray(value) && value.length === 0))
    .map(([key, value]) => {
      const show = (one: unknown) => {
        if (one === true || one === "True") return t("yes");
        if (one === false || one === "False") return t("no");
        if (key === "made_at") return when(String(one));
        if (key === "language" && one) return LANGUAGES[String(one)] ?? String(one);
        if (typeof one === "number" && IN_PAISE.includes(key)) return rupees(one);
        if (one && typeof one === "object") return JSON.stringify(one);
        if (key === "rights" || key === "events") return String(one).split(", ").map(said).join(", ") || t("empty");
        return one || one === 0 ? said(String(one)) : t("empty");
      };
      const name = key === "on" && typeof value === "string" ? t("given on") : (DETAILS[key] ?? key.replaceAll("_", " "));
      if (!Array.isArray(value)) return `${name}: ${show(value)}`;
      if (LISTS.includes(key)) return `${name}: ${value.map((one) => said(String(one).replaceAll("_", " "))).join(", ")}`;
      return `${name}: ${show(value[0])} → ${show(value[1])}`;
    })
    .join(" · ");
}

