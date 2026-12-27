import { Copy, ExternalLink, KeyRound } from "lucide-react";
import { useState } from "react";
import { amend, call } from "../api";
import { useAct, useLive } from "../live";
import { say, sayWhy } from "../toast";
import { Button, Choice, Field, Form, inRupees, Labelled, Loading, paise, post, rupees, Skeleton, Switch } from "../ui";
import { t } from "../words";
import { NoBookings } from "./Bookings";
import { Box, SwitchRow, useSettings } from "./Settings";

type Points = {
  points_per: number | null;
  point_worth: number;
  friends_on: boolean;
  friend_points: number;
  new_friend_points: number;
  friend_smallest_bill: number;
};
type Guests = Record<
  | "online_bookings"
  | "bookings_wait"
  | "booking_emails"
  | "booking_reminders"
  | "table_ordering"
  | "first_table_order_waits"
  | "online_takeaway"
  | "takeaway_waits",
  boolean
> & { reminder_hours: number; smallest_takeaway: number };
type Prices = { online_price_percent: string; online_price_amount: number };
type Kiosk = { kiosk_ways: "" | "dine_in" | "takeaway" | "both"; link: string | null; qr: string | null };

const whole = (value = "") => Math.max(0, Math.floor(Number(value) || 0));

/** What guests get for coming back, and what they can do by themselves. */
export function CustomerExperienceScreen() {
  const points = useLive<Points>("points-rules");
  const guests = useLive<Guests>("guest-rules");
  const money = useLive<{ rules: Prices }>("money-rules");
  const error = points.error ?? guests.error ?? money.error;
  if (error) return <Loading error={error} />;
  if (!points.data || !guests.data || !money.data) return <Skeleton className="h-72" />;
  return (
    <>
      <Loyalty points={points.data} guests={guests.data} prices={money.data.rules} />
      <Online />
      <KioskBox />
      <Emails />
    </>
  );
}

const Amount = ({ label, name, value }: { label: string; name: string; value: string }) => (
  <Labelled label={label} name={name}>
    {(ids) => (
      <span className="flex items-center gap-2">
        <span className="text-muted-foreground">INR</span>
        <input {...ids} name={name} className="control" inputMode="decimal" autoComplete="off" defaultValue={value} />
      </span>
    )}
  </Labelled>
);

function Loyalty({ points, guests, prices }: { points: Points; guests: Guests; prices: Prices }) {
  const [friends, setFriends] = useState(points.friends_on);
  const now = Number(prices.online_price_percent) || prices.online_price_amount / 100;
  const [way, setWay] = useState(now < 0 ? "-" : "+");
  const [by, setBy] = useState(prices.online_price_amount ? "amount" : "percent");
  const [size, setSize] = useState(String(Math.abs(now)));
  const change = (way === "-" ? -1 : 1) * Math.abs(Number(size) || 0);
  const example = Math.max(0, by === "percent" ? 10_000 * (1 + change / 100) : 10_000 + change * 100);
  const save = useAct(
    async (values: Record<string, string>) => {
      await call("PUT", "points-rules", {
        points_per: values.points_per ? paise(values.points_per) : null,
        point_worth: paise(values.point_worth ?? ""),
        friends_on: friends,
        ...(friends
          ? {
              friend_points: whole(values.friend_points),
              new_friend_points: whole(values.new_friend_points),
              friend_smallest_bill: paise(values.friend_smallest_bill || "0"),
            }
          : { friend_points: points.friend_points, new_friend_points: points.new_friend_points, friend_smallest_bill: points.friend_smallest_bill }),
      });
      await amend("money-rules", { online_price_percent: by === "percent" ? change : 0, online_price_amount: by === "amount" ? Math.round(change * 100) : 0 });
      await amend("guest-rules", { smallest_takeaway: paise(values.smallest_takeaway || "0") });
    },
    () => say(t("Saved")),
  );
  const { error } = save;
  const box = "flex flex-col gap-3 rounded-lg border border-border p-4";
  const list = "control h-10! bg-background! px-3!";
  return (
    <Box title={t("Loyalty and website ordering")}>
      <Form className="flex flex-col gap-4" onSubmit={(values) => save.mutate(values, { onError: sayWhy })}>
        <div className="flex flex-col gap-2">
          <h3 className="font-medium">{t("Loyalty program")}</h3>
          <p className="text-xs text-muted-foreground">{t("How customers earn and redeem points at checkout.")}</p>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Amount label={t("Earn 1 point per")} name="points_per" value={inRupees(points.points_per)} />
          <Amount label={t("1 point redeems for")} name="point_worth" value={inRupees(points.point_worth)} />
        </div>

        <div className={box}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-medium">{t("Referral rewards")}</h3>
              <p className="text-xs text-muted-foreground">
                {t(
                  "Customers share a dish or their personal link. Points are paid only after the new customer’s first purchase is paid. Points are worth the “1 point redeems for” amount above (for 100 points = INR 10, enter 0.10).",
                )}
              </p>
            </div>
            <Switch label={t("Enable referral rewards")} on={friends} onChange={setFriends} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <Field
              label={t("Points for the customer who shares")}
              name="friend_points"
              type="number"
              min={0}
              disabled={!friends}
              defaultValue={points.friend_points}
              error={error}
            />
            <Field
              label={t("Points for the new customer")}
              name="new_friend_points"
              type="number"
              min={0}
              disabled={!friends}
              defaultValue={points.new_friend_points}
              error={error}
            />
          </div>
          <Field
            label={t("Minimum food value of the first order for rewards (INR)")}
            name="friend_smallest_bill"
            inputMode="decimal"
            disabled={!friends}
            defaultValue={inRupees(points.friend_smallest_bill)}
            error={error}
          />
        </div>

        <div className={box}>
          <div>
            <h3 className="font-medium">{t("Website food prices")}</h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "Make every dish cheaper or costlier for customers ordering on your website, by a percentage or a fixed amount. In-restaurant, POS and marketplace prices do not change. Leave at 0 for no change.",
              )}
            </p>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Choice label={t("Make prices")} name="way" className={list} value={way} onChange={(event) => setWay(event.target.value)}>
              <option value="-">{t("Cheaper")}</option>
              <option value="+">{t("Costlier")}</option>
            </Choice>
            <Choice label={t("By")} name="by" className={list} value={by} onChange={(event) => setBy(event.target.value)}>
              <option value="percent">{t("Percentage (%)")}</option>
              <option value="amount">{t("Amount (INR per dish)")}</option>
            </Choice>
            <Field
              label={by === "percent" ? t("Percent") : t("Amount (INR)")}
              name="size"
              type="number"
              min={0}
              step={0.01}
              value={size}
              onChange={(event) => setSize(event.target.value)}
            />
          </div>
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {change
              ? t("A {price} dish will cost {new_price} on the website.", { price: rupees(10_000), new_price: rupees(Math.round(example)) })
              : t("No change to website prices.")}
          </p>
        </div>

        <Field
          label={t("Smallest online order accepted (INR, 0 = no minimum)")}
          name="smallest_takeaway"
          inputMode="decimal"
          defaultValue={guests.smallest_takeaway / 100}
          error={error}
          hint={t(
            "Orders from your website or the API below this amount are refused. Marketplace orders (Zomato, Swiggy) and table QR orders are not affected.",
          )}
        />
        <Button type="submit" kind="main" className="self-start" disabled={save.isPending}>
          {save.isPending ? t("Saving…") : t("Save")}
        </Button>
      </Form>
    </Box>
  );
}

function Online() {
  const { data, save, busy } = useSettings<Guests>("guest-rules");
  const { data: bookings } = useLive<{ setup: "" | "no_hours" | "no_tables" }>("guest-setup");
  if (!data) return null;
  const row = (name: keyof Guests, label: string, hint: string, turned = false) => (
    <SwitchRow label={label} hint={hint} on={turned !== Boolean(data[name])} disabled={busy} onChange={(on) => save({ [name]: turned !== on })} />
  );
  return (
    <Box
      title={t("Online orders & table bookings")}
      about={t(
        "Choose whether orders and bookings from your website are accepted automatically or wait for you to accept them. You can always cancel an order or booking from its window.",
      )}
    >
      {row(
        "takeaway_waits",
        t("Auto-confirm online orders"),
        t("Off = each new order rings, then waits for you to Accept or Reject before it reaches the kitchen. On = sent to the kitchen straight away."),
        true,
      )}
      {row("bookings_wait", t("Auto-confirm table bookings"), t("Off = new bookings wait for you to Accept. On = confirmed automatically."), true)}
      {row(
        "first_table_order_waits",
        t("Waiter confirms table QR orders"),
        t("On = a guest’s first order from the table QR waits for a waiter to Accept it before it reaches the kitchen."),
      )}
      {row(
        "online_takeaway",
        t("Takeaway orders from the website"),
        t(
          "On = guests can order takeaway on your website without an account. Orders wait for staff to accept them unless online orders are auto-confirmed, and are paid at pickup.",
        ),
      )}
      {row(
        "online_bookings",
        t("Table booking on the website"),
        t(
          "On = guests can book a table on your website without an account, at half-hour times within your opening hours. Bookings follow the auto-confirm setting above.",
        ),
      )}
      {data.online_bookings && bookings?.setup && <NoBookings why={bookings.setup} />}
    </Box>
  );
}

function KioskBox() {
  const { data } = useLive<Kiosk>("kiosk");
  const [asks, setAsks] = useState(false);
  const set = useAct((kiosk_ways: Kiosk["kiosk_ways"]) => call("PUT", "kiosk", { kiosk_ways }));
  const renew = useAct(
    () => post("kiosk/new-address"),
    () => setAsks(false),
  );
  if (!data) return null;
  const turn = (ways: Kiosk["kiosk_ways"], done: string) => set.mutate(ways, { onSuccess: () => say(done), onError: sayWhy });
  const has = (way: "dine_in" | "takeaway") => data.kiosk_ways === "both" || data.kiosk_ways === way;
  const offer = (way: "dine_in" | "takeaway", label: string, hint?: string) => {
    const other = way === "dine_in" ? "takeaway" : "dine_in";
    return (
      <SwitchRow label={label} hint={hint} on={has(way)} disabled={set.isPending || !has(other)} onChange={(on) => turn(on ? "both" : other, t("Saved"))} />
    );
  };
  return (
    <Box
      title={t("Customer kiosk")}
      about={t(
        "A full-screen, self-service ordering page for a customer-facing touchscreen. It shows only the menu and an order basket — no staff screens, no customer records. Orders go straight to the kitchen display; payment is taken separately at the counter.",
      )}
    >
      {!data.link ? (
        <Button kind="main" className="self-start" disabled={set.isPending} onClick={() => turn("both", t("Kiosk enabled"))}>
          {t("Enable kiosk")}
        </Button>
      ) : (
        <>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <span className="leading-none font-medium">{t("Kiosk address (open this on the kiosk)")}</span>
              <div className="flex gap-2">
                <input
                  readOnly
                  aria-label={t("Kiosk address (open this on the kiosk)")}
                  value={data.link}
                  onFocus={(event) => event.target.select()}
                  className="min-w-0 flex-1 rounded-lg border border-input bg-background px-3 py-2 font-mono text-xs"
                />
                <Button
                  size="icon"
                  aria-label={t("Copy kiosk address")}
                  onClick={() =>
                    navigator.clipboard.writeText(data.link!).then(
                      () => say(t("Copied")),
                      () => say(t("Copy failed — select the address and copy it"), true),
                    )
                  }
                >
                  <Copy aria-hidden className="size-4" />
                </Button>
                <Button size="icon" aria-label={t("Open kiosk in a new tab")} onClick={() => open(data.link!, "_blank", "noopener")}>
                  <ExternalLink aria-hidden className="size-4" />
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                {t(
                  "Anyone with this address can place orders, so only open it on the kiosk. Use the HTTPS address (not a plain-HTTP LAN one) so Android can install it and keep the screen awake.",
                )}
              </p>
            </div>
            <img src={data.qr!} alt={t("QR code of the kiosk address")} className="size-32 shrink-0 rounded-lg bg-white p-2" />
          </div>
          {offer("dine_in", t("Offer “Eat here”"), t("If only one option is on, the kiosk skips the choice screen."))}
          {offer("takeaway", t("Offer “Take away”"))}
          <div className="flex flex-wrap items-center gap-2">
            {asks ? (
              <>
                <span>{t("The current kiosk address will stop working immediately. Continue?")}</span>
                <Button
                  kind="danger"
                  size="small"
                  disabled={renew.isPending}
                  onClick={() => renew.mutate(undefined, { onSuccess: () => say(t("New kiosk address created")), onError: sayWhy })}
                >
                  {t("Yes, replace it")}
                </Button>
                <Button kind="ghost" size="small" onClick={() => setAsks(false)}>
                  {t("Cancel")}
                </Button>
              </>
            ) : (
              <>
                <Button size="small" onClick={() => setAsks(true)}>
                  <KeyRound aria-hidden className="size-4" /> {t("Create new address")}
                </Button>
                <Button kind="ghost" size="small" disabled={set.isPending} onClick={() => turn("", t("Kiosk turned off"))}>
                  {t("Turn kiosk off")}
                </Button>
              </>
            )}
          </div>
        </>
      )}
    </Box>
  );
}

function Emails() {
  const { data, save, busy } = useSettings<Guests>("guest-rules");
  const [hours, setHours] = useState<string>();
  if (!data) return null;
  const lead = hours ?? String(data.reminder_hours);
  return (
    <Box
      title={t("Reservation emails")}
      about={t(
        "Guests get a confirmation when they book and a reminder before they arrive, with a private link to cancel. Staff reminders use the same lead time.",
      )}
    >
      <SwitchRow slim label={t("Send guest emails")} on={data.booking_emails} disabled={busy} onChange={(booking_emails) => save({ booking_emails })} />
      <SwitchRow
        slim
        label={t("Reminders before arrival")}
        on={data.booking_reminders}
        disabled={busy}
        onChange={(booking_reminders) => save({ booking_reminders })}
      />
      <Form className="flex items-end gap-2" onSubmit={() => save({ reminder_hours: Number(lead) })}>
        <div className="flex-1">
          <Field
            label={t("Reminder lead time (hours)")}
            name="reminder_hours"
            type="number"
            min={1}
            max={168}
            value={lead}
            onChange={(event) => setHours(event.target.value)}
          />
        </div>
        <Button type="submit" kind="main" disabled={busy || !(Number(lead) >= 1)}>
          {t("Save")}
        </Button>
      </Form>
    </Box>
  );
}
