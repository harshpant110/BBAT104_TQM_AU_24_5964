import { Download, Lock } from "lucide-react";
import { Fragment, useState } from "react";
import { useSearchParams } from "react-router";
import { type AuditPage, api } from "../api";
import { LANGUAGES } from "../language";
import { useLive } from "../live";
import { useMe } from "../session";
import { Button, Card, Field, Loading, Mark, rupees, Skeleton, when } from "../ui";
import { said, t } from "../words";

/** Who did what. The filters stand in the address, so Back works. */
export function AuditLog() {
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState<number[]>([]);
  const takes = useMe().permissions.includes("export_reports");
  const { data, error, isFetching } = useLive<AuditPage>(`audit?${params}`, { keep: true });
  const put = (some: Record<string, string>) => {
    const next = new URLSearchParams(params);
    next.delete("page");
    for (const [name, value] of Object.entries(some)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    setParams(next, { replace: true });
  };
  const entity = params.get("entity") ?? "";
  const since = params.get("since") ?? "";
  const until = params.get("until") ?? "";
  const page = Number(params.get("page")) || 1;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  const filters = new URLSearchParams(Object.entries({ entity, since, until }).filter(([, value]) => value));
  const look = (id: number) => setOpen(open.includes(id) ? open.filter((one) => one !== id) : [...open, id]);
  return (
    <Card className="gap-5! px-6!">
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h2 className="text-[18px] font-medium">{t("Audit log")}</h2>
          {data && <p className="text-muted-foreground">{t("{n} entries", { n: data.total })}</p>}
        </div>
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Lock className="size-3.5" aria-hidden /> {t("Entries are permanent: nobody, including admins, can edit or delete them.")}
        </p>
        {takes && (
          <div className="flex flex-wrap gap-2">
            {Object.entries({ xlsx: "Excel", pdf: "PDF", csv: "CSV" }).map(([kind, name]) => (
              <a
                key={kind}
                href={`${api}audit/file.${kind}?${filters}`}
                className="inline-flex h-8 items-center gap-2 rounded-lg border border-border px-3 hover:bg-secondary"
              >
                <Download className="size-4" aria-hidden /> {name}
              </a>
            ))}
          </div>
        )}
        <div role="group" aria-label={t("Entity")} className="flex flex-wrap items-center gap-2">
          {["", ...(data?.entities ?? [])].map((one) => (
            <button
              key={one}
              type="button"
              aria-pressed={one === entity}
              onClick={() => put({ entity: one })}
              className="inline-flex h-7 items-center rounded-full border border-border px-3 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
            >
              {one ? said(one) : t("All")}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-4 [&_input]:w-40">
          <Field label={t("From")} name="since" type="date" value={since} onChange={(event) => put({ since: event.target.value })} />
          <Field label={t("To")} name="until" type="date" value={until} onChange={(event) => put({ until: event.target.value })} />
          {(since || until) && (
            <Button size="small" kind="ghost" onClick={() => put({ since: "", until: "" })}>
              {t("Clear dates")}
            </Button>
          )}
        </div>
      </div>
      {!data ? (
        error ? (
          <Loading error={error} />
        ) : (
          <div className="flex flex-col gap-2">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <Skeleton key={n} className="h-12 rounded-lg!" />
            ))}
          </div>
        )
      ) : data.entries.length ? (
        <>
          <div className="overflow-x-auto">
            <table className="w-full [&_td]:p-2 [&_td]:whitespace-nowrap [&_th]:h-10 [&_th]:px-2 [&_th]:text-start [&_th]:font-medium [&_th]:whitespace-nowrap">
              <thead>
                <tr className="border-b border-border">
                  <th>{t("Actor")}</th>
                  <th>{t("Action")}</th>
                  <th>{t("Entity")}</th>
                  <th>{t("Timestamp")}</th>
                  <th className="text-end!">{t("Details")}</th>
                </tr>
              </thead>
              <tbody className="[&>tr:last-child]:border-0">
                {data.entries.map((entry) => {
                  const facts = [
                    entry.role && t("Role: {role}", { role: said(entry.role) }),
                    entry.subject && t("About: {subject}", { subject: said(entry.subject) }),
                    entry.reason && t("Reason: {reason}", { reason: entry.reason }),
                    ...describe(entry.details),
                    entry.address && t("from {address}", { address: entry.address }),
                  ].filter(Boolean);
                  const isOpen = open.includes(entry.id);
                  return (
                    <Fragment key={entry.id}>
                      <tr className="border-b border-border transition-colors hover:bg-muted/50">
                        <td className="font-medium">{entry.who ? said(entry.who) : t("System")}</td>
                        <td>
                          <Mark>
                            <span className="font-normal">{said(entry.action)}</span>
                          </Mark>
                        </td>
                        <td className="text-muted-foreground">
                          {!said(entry.subject ?? "").startsWith(said(entry.entity)) && said(entry.entity)}{" "}
                          {entry.subject && <span className="inline-block max-w-56 truncate align-bottom text-xs leading-5">{said(entry.subject)}</span>}
                        </td>
                        <td className="text-muted-foreground">{moment(entry.at)}</td>
                        <td className="text-end">
                          {facts.length ? (
                            <Button size="small" kind="ghost" aria-expanded={isOpen} onClick={() => look(entry.id)}>
                              {isOpen ? t("Hide") : t("View")}
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="border-b border-border">
                          <td colSpan={5} className="bg-muted/30 whitespace-normal!">
                            <ul className="max-h-64 overflow-auto rounded-lg bg-background p-3 font-mono text-xs text-muted-foreground wrap-anywhere">
                              {facts.map((fact, i) => (
                                <li key={i}>{fact}</li>
                              ))}
                            </ul>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between pt-2">
            <p className="text-muted-foreground">{t("Page {page} of {pages}", { page, pages })}</p>
            <div className="flex gap-2">
              <Button size="small" disabled={page <= 1 || isFetching} onClick={() => put({ page: String(page - 1) })}>
                {t("Previous")}
              </Button>
              <Button size="small" disabled={page >= pages || isFetching} onClick={() => put({ page: String(page + 1) })}>
                {t("Next")}
              </Button>
            </div>
          </div>
        </>
      ) : (
        <div className="flex flex-col items-center gap-2 py-16 text-center">
          <p className="font-medium">{t("No audit log entries yet")}</p>
          <p className="text-muted-foreground">{t("Actions like staff changes, refunds, and price edits will show up here.")}</p>
        </div>
      )}
    </Card>
  );
}

const moment = (at: string) => new Date(at).toLocaleString("en-GB", { timeZone: "Asia/Kolkata" });

/** Names of details. One that is not here is shown as the server writes it. */
const DETAILS: Record<string, string> = {
  added: t("added"),
  address: t("address"),
  addresses: t("addresses"),
  allowed: t("allowed"),
  amount: t("amount"),
  answer: t("answer"),
  approved: t("approved"),
  asked_by: t("asked by"),
  at: t("at"),
  backup_every: t("days between copies"),
  backup_hour: t("hour of the copy"),
  backup_keep: t("copies kept"),
  bills: t("bills"),
  cash_needs_till: t("cash needs a till"),
  cashier: t("cashier"),
  category: t("category"),
  changed: t("changed"),
  closed: t("closed"),
  code: t("code"),
  contains: t("contains"),
  cost: t("cost"),
  counted: t("counted"),
  course: t("course"),
  day: t("day"),
  days: t("days"),
  deleted: t("deleted"),
  department: t("department"),
  device: t("device"),
  difference: t("difference"),
  discount_amount_limit: t("discount limit in ₹"),
  discount_percent_limit: t("discount limit in %"),
  dishes: t("dishes"),
  email: t("email"),
  ended: t("ended"),
  events: t("events"),
  every: t("how often"),
  expected: t("expected"),
  expense_limit: t("expense limit"),
  fields: t("fields"),
  file: t("file"),
  file_added: t("file added"),
  file_deleted: t("file deleted"),
  files: t("files"),
  full_name: t("name"),
  given_back: t("given back"),
  gst_rate: t("GST rate"),
  gst_since: t("GST since"),
  gstin: "GSTIN",
  guests: t("guests"),
  hours: t("hours"),
  is_active: t("switched on"),
  is_on: t("switched on"),
  items: t("items"),
  kind: t("kind"),
  kiosk_ways: t("ways on the kiosk"),
  in_use: t("in use"),
  kitchen_target_minutes: t("kitchen target in minutes"),
  last_service: t("last service"),
  lines: t("lines"),
  links: t("links"),
  look_again: t("look again"),
  allergen_source: t("where the allergen list comes from"),
  barcode: t("barcode"),
  batch_costs: t("costs of a batch"),
  booking_emails: t("emails about bookings"),
  booking_note: t("line on the booking page"),
  booking_reminders: t("reminders of bookings"),
  bookings_wait: t("bookings wait for an answer"),
  calories: t("calories"),
  cancel_limit: t("a waiter may cancel up to"),
  contact: t("contact"),
  cost_price: t("cost price"),
  description: t("description"),
  directions: t("how to find you"),
  discount_needs_reason: t("a discount needs a reason"),
  fill_to: t("fill up to"),
  first_table_order_waits: t("first order at a table waits"),
  food_type: t("food type"),
  for_guests: t("shown to guests"),
  friend_points: t("points for a friend"),
  friend_smallest_bill: t("smallest bill for a friend’s points"),
  friends_on: t("codes for friends"),
  group: t("group"),
  gst_status: t("GST registration"),
  half_price: t("half price"),
  hsn: "HSN",
  invoice_footer: t("text under the invoice"),
  invoice_prefix: t("start of bill numbers"),
  is_gluten_free: t("gluten-free"),
  is_halal: t("halal"),
  is_made: t("made here"),
  is_meal: t("set meal"),
  is_paused: t("paused"),
  is_vegan: t("vegan"),
  keeps_days: t("days it keeps"),
  legal_name: t("legal name"),
  look_above: t("a purchase above this needs a look"),
  lowest: t("lowest amount"),
  map_link: t("link to the map"),
  most_discount_percent: t("highest discount in %"),
  new_friend_points: t("points for a new guest"),
  no_kitchen: t("no kitchen screen"),
  fast_kitchen: t("start cooking at once"),
  online_bookings: t("online bookings"),
  online_takeaway: t("online takeaway"),
  owner_approves_refund: t("refund the Owner approves"),
  packs: t("packs"),
  per_kilo: t("sold by weight"),
  picks_max: t("picks at most"),
  picks_min: t("picks at least"),
  point_worth: t("worth of a point"),
  prep_minutes: t("minutes to make"),
  price_rise_percent: t("tell from a price rise in %"),
  refund_limit: t("refund limit"),
  reminder_hours: t("hours before the booking"),
  round_to_rupee: t("round to whole rupees"),
  season_from: t("season from"),
  season_until: t("season until"),
  served_from: t("served from"),
  served_until: t("served until"),
  smallest_takeaway: t("smallest takeaway order"),
  spice: t("how hot"),
  story: t("your story"),
  supply: t("kind of supply"),
  table_ordering: t("ordering at the table"),
  takeaway_note: t("line on the takeaway page"),
  takeaway_waits: t("takeaway waits for an answer"),
  upi_name: t("name on the UPI code"),
  language: t("language"),
  matched: t("matched"),
  may: t("may contain"),
  method: t("way to pay"),
  minutes: t("minutes"),
  name: t("name"),
  names: t("names"),
  new: t("new"),
  new_address: t("new address"),
  new_code: t("new code"),
  new_program: t("new program"),
  new_secret: t("new secret"),
  next_cashier: t("next cashier"),
  no: t("does not contain"),
  note: t("note"),
  notes: t("notes"),
  off: t("discount"),
  on: t("on"),
  online_price_amount: t("online price, more or less in ₹"),
  online_price_percent: t("online price, more or less in %"),
  opening_cash: t("opening cash"),
  opening_hours: t("opening hours"),
  options: t("options"),
  order: t("order"),
  owner_approves_discount_percent: t("discount the Owner approves, in %"),
  owner_approves_expense: t("expense the Owner approves"),
  owner_approves_prices: t("Owner approves prices"),
  paid_by: t("paid by"),
  paid_from: t("paid from"),
  pause: t("break in minutes"),
  pay: t("pay"),
  pays_gst: t("pays GST"),
  people: t("people"),
  phone: t("phone"),
  place: t("place"),
  points: t("points"),
  points_per: t("spent for a point"),
  price: t("price"),
  provider: t("provider"),
  real_money: t("real money"),
  recipe: t("recipe"),
  removed: t("removed"),
  replaced: t("replaced"),
  result: t("result"),
  rights: t("rights"),
  role: t("role"),
  sales_target: t("sales target"),
  seats: t("seats"),
  section: t("section"),
  service_charge_amount: t("service charge in ₹"),
  service_charge_percent: t("service charge in %"),
  service_days: t("days between services"),
  set_aside: t("set aside"),
  skipped: t("skipped"),
  source: t("source"),
  state: t("state"),
  supply_state: t("state for GST"),
  table: t("table"),
  tables: t("tables"),
  tag_ordering: t("ordering after a tap"),
  tagline: t("line about you"),
  tags_open_tables: t("a tap opens the table"),
  taken_out: t("taken out"),
  taken_over: t("taken over"),
  time: t("time"),
  tips: t("tips"),
  to: t("to"),
  total: t("total"),
  unit: t("unit"),
  until: t("until"),
  upi_address: t("UPI address"),
  use_soon_days: t("days for “use soon”"),
  username: t("username"),
  made_at: t("made without a connection"),
  through: t("with the key"),
  site_address: t("address on the website"),
  latitude: t("latitude"),
  longitude: t("longitude"),
  refused: t("refused because"),
  value: t("value"),
  voucher: t("voucher"),
  wages: t("wages"),
  waiter: t("waiter"),
  watch_cancels: t("tell from so many cancellations"),
  watch_discount_percent: t("tell from a discount in %"),
  watch_expense_rise: t("tell from a rise of expenses in %"),
  watch_refund: t("tell from a refund of"),
  watch_till_difference: t("tell from a till difference of"),
  test: t("only a test"),
  new_keys: t("new keys"),
  left: t("codes left"),
  prices_with_gst: t("menu prices with GST inside"),
  backup_weekday: t("day of the week for the copy, 1 is Monday"),
  backup_monthday: t("day of the month for the copy"),
  way: t("way"),
  with_pin: t("with a PIN"),
  without_payment: t("without payment"),
};
const IN_PAISE = [
  "cancel_limit",
  "discount_amount_limit",
  "friend_smallest_bill",
  "online_price_amount",
  "owner_approves_expense",
  "owner_approves_refund",
  "point_worth",
  "points_per",
  "refund_limit",
  "sales_target",
  "service_charge_amount",
  "smallest_takeaway",
  "watch_refund",
  "watch_till_difference",
];

const LISTS = ["added", "removed", "allowed"];

/** {"name": ["Old", "New"], "added": ["x"]} becomes "name: Old → New" and "added: x" */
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
        if (key === "site_address")
          return (
            Object.values(one as object)
              .filter(Boolean)
              .join(", ") || t("empty")
          );
        if (one && typeof one === "object") return JSON.stringify(one);
        if (key === "rights" || key === "events") return String(one).split(", ").map(said).join(", ") || t("empty");
        return one || one === 0 ? said(String(one)) : t("empty");
      };
      const name = key === "on" && typeof value === "string" ? t("given on") : (DETAILS[key] ?? key.replaceAll("_", " "));
      if (!Array.isArray(value)) return `${name}: ${show(value)}`;
      if (LISTS.includes(key)) return `${name}: ${value.map((one) => said(String(one).replaceAll("_", " "))).join(", ")}`;
      return `${name}: ${show(value[0])} → ${show(value[1])}`;
    });
}
