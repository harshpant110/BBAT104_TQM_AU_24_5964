import { Clock, Download, HandCoins, Plus, ReceiptText, ScanLine } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { type ApiError, api, call, type OrderRow } from "../api";
import { useAct, useLive, useTick } from "../live";
import { useMe } from "../session";
import { asButton, Button, Card, dayTime, Loading, Mark, PageHead, Rows, rupees, shortAgo, Tabs } from "../ui";
import { many, said, t } from "../words";
import { PayDialog } from "./Checkout";
import { KIND_NAMES, SourceMark, useOrderWindow } from "./OrderDialog";
import { BillsFromWaiters, dueOf, type OpenBill } from "./Panels";
import { TodayAtTheTill } from "./TillPanels";

type Part = "billing" | "unpaid" | "history";
type Of = "" | "online" | "staff" | "takeaway" | "dine_in";
/* `asked` is how the address calls it. */
const OF: { value: Of; name: string; asked: string }[] = [
  { value: "", name: t("All"), asked: "all" },
  { value: "online", name: t("Online"), asked: "online" },
  { value: "staff", name: t("Offline"), asked: "offline" },
  { value: "takeaway", name: t("Takeaway"), asked: "takeaway" },
  { value: "dine_in", name: t("Dine-in"), asked: "dinein" },
];

/** Everything around bills: starting one, those still to be paid, and what is finished. */
export function OrdersScreen() {
  useTick(30_000);
  const me = useMe();
  const [asked, setAsked] = useSearchParams(); // other pages lead to a part of this one
  const part: Part = ({ history: "history", unpaid: "unpaid", active: "unpaid" } as const)[asked.get("tab") ?? ""] ?? "billing";
  const setPart = (tab: Part) => setAsked({ tab });
  const [paying, setPaying] = useState<OrderRow | null>(null);
  const seeOrder = useOrderWindow();
  const open = useLive<{ orders: OpenBill[] }>("billing", { every: 10 });
  const orders = open.data?.orders ?? [];
  const pending = orders.filter((order) => order.is_online && order.progress.waiting > 0);
  const unpaid = orders
    .filter((order) => !order.is_paid && (order.total > 0 || order.bill) && !pending.includes(order))
    .sort((a, b) => b.opened_at.localeCompare(a.opened_at));
  const collects = me.permissions.includes("take_payments");
  const newBill = me.permissions.includes("take_orders") && (
    <Link to="/pos" className={asButton("main")}>
      <Plus aria-hidden /> {t("New Bill")}
    </Link>
  );
  const table = <Unpaid orders={unpaid} asked={open} onPay={collects ? setPaying : undefined} />;
  return (
    <>
      <PageHead title={t("Billing")} about={t("Create bills, collect unpaid payments and review completed order history.")}>
        {newBill}
      </PageHead>
      <div className="flex flex-col gap-5">
        <Tabs
          label={t("Billing sections")}
          value={part}
          onChange={setPart}
          options={[
            { value: "billing", name: t("Billing") },
            { value: "unpaid", name: t("Unpaid Bills"), count: unpaid.length },
            { value: "history", name: t("Order History") },
          ]}
        />
        {part === "billing" && (
          <>
            {collects && <TodayAtTheTill />}
            {pending.length > 0 && (
              <Card className="bg-primary/5">
                <p className="font-semibold">{many(pending.length, "{n} online order pending", "{n} online orders pending")}</p>
                <ul className="flex flex-col divide-y divide-border/60">
                  {pending.map((order) => (
                    <li key={order.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <button type="button" className="flex min-w-0 items-center gap-2 text-start hover:underline" onClick={() => seeOrder(order.id)}>
                        <span className="font-semibold">#{order.number}</span>
                        <Mark light>{KIND_NAMES[order.kind]}</Mark>
                        <span className="truncate text-muted-foreground">{order.guest_name || t("Walk-in guest")}</span>
                      </button>
                      <span className="flex items-center gap-2">
                        <span className="font-medium tabular-nums">{rupees(order.total)}</span>
                        <Button size="small" onClick={() => seeOrder(order.id)}>
                          {t("Review")}
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            <div className="grid gap-4 lg:grid-cols-2">
              <Card className="justify-between px-5!">
                <div>
                  <h2 className="flex items-center gap-2 text-base">
                    <ReceiptText className="size-4 text-primary" aria-hidden /> {t("New Bill")}
                  </h2>
                  <p className="mt-1 text-muted-foreground">{t("Start a counter, takeaway or dine-in order with live pricing and GST calculation.")}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {newBill}
                  <FindOrder onFound={seeOrder} />
                </div>
              </Card>
              <Card className="justify-between px-5!">
                <div>
                  <h2 className="flex items-center gap-2 text-base">
                    <HandCoins className="size-4 text-warning" aria-hidden /> {t("Unpaid Bills")}
                  </h2>
                  <p className="mt-1 text-muted-foreground">
                    {many(unpaid.length, "{n} unpaid bill ready for settlement.", "{n} unpaid bills ready for settlement.")}
                  </p>
                </div>
                <Button className="self-start" onClick={() => setPart("unpaid")}>
                  {t("View all unpaid bills")}
                </Button>
              </Card>
            </div>
            {collects && <BillsFromWaiters />}
            {table}
          </>
        )}
        {part === "unpaid" && (
          <>
            {collects && <BillsFromWaiters />}
            {table}
          </>
        )}
        {part === "history" && <History />}
      </div>
      {paying && <PayDialog orderId={paying.id} number={paying.number} onClose={() => setPaying(null)} />}
    </>
  );
}

/** A scanner types the code of a kitchen ticket, a person the number of an order. */
function FindOrder({ onFound }: { onFound: (id: number) => void }) {
  const [text, setText] = useState("");
  const find = useAct(
    (code: string) => call<{ order_id: number }>("GET", `orders/find?code=${encodeURIComponent(code)}`),
    ({ order_id }) => {
      setText("");
      onFound(order_id);
    },
  );
  const failed = find.error as ApiError | null;
  return (
    <form
      className="flex max-w-md flex-col gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim()) find.mutate(text.trim().replace(/^.*\/orders\//, "")); // the code on a ticket is a link
      }}
    >
      <label className="relative">
        <span className="sr-only">{t("Scan or type an order number")}</span>
        <ScanLine className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input
          type="text"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            find.reset();
          }}
          disabled={find.isPending}
          placeholder={t("Scan ticket QR or type order number, then Enter")}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          className="control ps-9"
        />
      </label>
      <p role="status" className="min-h-4 text-xs text-muted-foreground">
        {failed?.message}
      </p>
    </form>
  );
}

const Nothing = ({ title, about }: { title: string; about: string }) => (
  <Card className="items-center gap-1 py-12 text-center">
    <p className="font-medium">{title}</p>
    <p className="text-xs text-muted-foreground">{about}</p>
  </Card>
);

function Unpaid({ orders, asked, onPay }: { orders: OpenBill[]; asked: { data?: unknown; error: Error | null }; onPay?: (order: OrderRow) => void }) {
  const seeOrder = useOrderWindow();
  if (!asked.data)
    return (
      <Card>
        <Loading error={asked.error} />
      </Card>
    );
  if (!orders.length) return <Nothing title={t("No unpaid bills right now")} about={t("New bills and waiter bill requests appear here.")} />;
  return (
    <Rows
      head={[t("Order"), t("Type / Table"), t("Bill total"), t("Paid"), t("Balance due"), t("Action")]}
      right={[2, 3, 4, 5]}
      rows={orders.map((order) => [
        <>
          <button type="button" className="font-semibold hover:underline" onClick={() => seeOrder(order.id)}>
            #{order.number}
          </button>
          <span className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
            <Clock className="size-3" aria-hidden /> {shortAgo(order.opened_at)}
            {order.bill_taken ? <Mark tone="good">{t("Being processed")}</Mark> : order.bill_asked && <Mark tone="warn">{t("Sent to Cashier")}</Mark>}
          </span>
        </>,
        <>
          <span className="flex flex-wrap items-center gap-1.5">
            <Mark light>{KIND_NAMES[order.kind]}</Mark>
            {order.table_id && <span className="text-xs text-muted-foreground">{said(order.place)}</span>}
          </span>
          {order.guest_name && <span className="text-xs text-muted-foreground">{order.guest_name}</span>}
        </>,
        rupees(order.bill?.status === "issued" ? order.bill.total : order.total),
        <span className="text-muted-foreground">{rupees(order.bill?.received ?? 0)}</span>,
        <span className="font-semibold text-warning">{rupees(dueOf(order))}</span>,
        onPay ? (
          <Button size="small" kind="main" onClick={() => onPay(order)}>
            {t("Collect Payment")}
          </Button>
        ) : (
          <Button size="small" onClick={() => seeOrder(order.id)}>
            {t("View")}
          </Button>
        ),
      ])}
    />
  );
}

type Past = OrderRow & { bill: { id: number; number: string; is_void: boolean; subtotal: number; discount: number; gst: number; total: number } | null };
function History() {
  const [asked, setAsked] = useSearchParams();
  const of = OF.find((one) => one.asked === asked.get("filter"))?.value ?? "";
  const [days, setDays] = useState({ since: "", until: "", text: "" });
  const seeOrder = useOrderWindow();
  const query = new URLSearchParams(Object.entries({ of, ...days, text: days.text.trim() }).filter(([, value]) => value));
  const { data, error } = useLive<{ orders: Past[]; more: boolean }>(`orders/history?${query}`, { keep: true });
  const chosen = Boolean(days.since || days.until || days.text);
  return (
    <div className="flex flex-col gap-4">
      <Tabs
        small
        label={t("Which orders")}
        value={of}
        options={OF}
        onChange={(value) => setAsked({ tab: "history", filter: OF.find((one) => one.value === value)!.asked })}
      />
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="date"
          aria-label={t("History from date")}
          className="control w-40"
          value={days.since}
          onChange={({ target }) => setDays({ ...days, since: target.value, until: days.until || target.value })}
        />
        <input
          type="date"
          aria-label={t("History to date")}
          className="control w-40"
          value={days.until}
          onChange={({ target }) => setDays({ ...days, until: target.value, since: days.since || target.value })}
        />
        <input
          type="search"
          aria-label={t("Search bills")}
          placeholder={t("Bill number or guest")}
          className="control w-56"
          maxLength={60}
          value={days.text}
          onChange={({ target }) => setDays({ ...days, text: target.value })}
        />
        {chosen && (
          <Button kind="ghost" size="small" onClick={() => setDays({ since: "", until: "", text: "" })}>
            {t("Last 7 days")}
          </Button>
        )}
        <span className="text-xs text-muted-foreground">
          {days.since ? many(data?.orders.length ?? 0, "{n} bill", "{n} bills") : t("Showing the last 7 days")}
          {data?.more && ` · ${t("Only the newest 500 are listed. Choose fewer days.")}`}
        </span>
      </div>
      {!data ? (
        <Card>
          <Loading error={error} />
        </Card>
      ) : !data.orders.length ? (
        <Nothing title={t("No historical orders found")} about={t("Try widening your date range or clearing search.")} />
      ) : (
        <Rows
          head={[t("Order"), t("Type"), t("Customer"), t("Subtotal"), t("Discount"), t("GST"), t("Total"), t("Status"), t("Receipt")]}
          right={[3, 4, 5, 6, 8]}
          onRow={(index) => seeOrder(data.orders[index]!.id)}
          rows={data.orders.map((order) => {
            const { bill } = order;
            const quiet = (text: string) => <span className="text-muted-foreground">{text}</span>;
            return [
              <button type="button" className="text-start" onClick={() => seeOrder(order.id)}>
                <span className="block font-semibold">#{order.number}</span>
                <span className="block text-xs text-muted-foreground">{dayTime(order.opened_at)}</span>
              </button>,
              <span className="flex flex-wrap items-center gap-1.5">
                <SourceMark online={order.is_online} />
                <Mark light>{KIND_NAMES[order.kind]}</Mark>
              </span>,
              quiet(order.guest_name || t("Walk-in guest")),
              quiet(bill ? rupees(bill.subtotal) : rupees(order.total)),
              quiet(bill?.discount ? `−${rupees(bill.discount)}` : "—"),
              quiet(bill ? rupees(bill.gst) : "—"),
              <span className="font-semibold">{rupees(bill?.total ?? order.total)}</span>,
              bill?.is_void ? (
                <Mark tone="bad">{t("Voided")}</Mark>
              ) : order.status === "cancelled" ? (
                <Mark>{t("Cancelled")}</Mark>
              ) : (
                <Mark tone="good">{t("Paid")}</Mark>
              ),
              bill && order.is_paid ? (
                <a
                  href={`${api}bills/${bill.id}/invoice.pdf?download=true`}
                  aria-label={t("Download PDF for order #{number}", { number: order.number })}
                  className={asButton("plain", "small")}
                >
                  <Download aria-hidden /> PDF
                </a>
              ) : (
                quiet("—")
              ),
            ];
          })}
        />
      )}
    </div>
  );
}
