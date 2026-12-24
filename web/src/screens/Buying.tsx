import { type ReactNode, useState } from "react";
import { Link, NavLink, useLocation, useNavigate, useParams } from "react-router";
import { call, newKey, type Person } from "../api";
import { useAct, useLive } from "../live";
import { type Period, PeriodPicker, thisMonth } from "../period";
import { SheetLinks } from "../sheet";
import { amount, cost, type Line, Lines, type Named, newLine, num, PlacePick, sent, Small, type Stock, type StockItem, useStock } from "../stock";
import { Actions, Button, Check, Choice, dayName, Dialog, Field, Form, inRupees, Loading, Mark, MoneyField, PageHead, paise, post, Problem, Rows, rupees, Section, Segments, type Tone, when } from "../ui";
import { said, t, workingDay } from "../words";
import { Expiring, Pages } from "./Stock";
import type { Wanted } from "./Wanted";

const underlined = "underline decoration-line underline-offset-4";
const TABS = [
  ["/buying", t("What to buy")],
  ["/buying/orders", t("Orders")],
  ["/buying/deliveries", t("Goods in")],
  ["/buying/invoices", t("Invoices")],
  ["/buying/offers", t("Offers")],
  ["/buying/suppliers", t("Suppliers")],
  ["/buying/prices", t("Price check")],
];

function Tabs({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <>
      <PageHead title={title}>
        <div className="flex flex-wrap gap-2 print:hidden">{children}</div>
      </PageHead>
      <nav aria-label={t("Buying")} className="mb-6 flex max-w-full gap-1 overflow-x-auto rounded-md border border-line bg-panel p-1 print:hidden">
        {TABS.map(([to, name]) => (
          <NavLink key={to} to={to!} end className="grid min-h-10 flex-1 place-items-center rounded px-3 font-medium whitespace-nowrap text-quiet hover:text-ink aria-[current=page]:bg-raised aria-[current=page]:text-ink">
            {name}
          </NavLink>
        ))}
      </nav>
    </>
  );
}

function Go({ to, state, children }: { to: string; state?: object; children: ReactNode }) {
  return (
    <Link to={to} state={state} className="inline-flex min-h-11 items-center rounded-md border border-accent bg-accent px-4 font-medium text-on-accent hover:brightness-110">
      {children}
    </Link>
  );
}

/* ---------------------------------------------------------------- what to buy */

type ToBuy = { item_id: number; item: string; unit: string; on_hand: string; on_order: string; lowest: string | null; days_left: string | null; buy: string; supplier_id: number | null; supplier: string; why: "low" | "runs_out"; last_price: number | null; last_unit: string | null };

export function ShoppingScreen() {
  const { data, error } = useLive<{ rows: ToBuy[] }>("stock/shopping-list");
  const suppliers = [...new Set(data?.rows.map((row) => row.supplier_id))];
  const about = data?.rows.reduce((sum, row) => sum + (row.last_price !== null && row.last_unit === row.unit ? Math.round(Number(row.buy) * row.last_price) : 0), 0) ?? 0;
  return (
    <>
      <Tabs title={t("What to buy")}>
        <Button onClick={() => print()}>{t("Print")}</Button>
        <SheetLinks all="stock/files/shopping" />
      </Tabs>
      <p className="mb-6 max-w-3xl text-quiet">{t("What is at its lowest amount, and what will be gone within 3 days at the pace of the last 30. What is already on order counts as there.")}</p>
      {!data ? (
        <Loading error={error} />
      ) : !data.rows.length ? (
        <p>{t("Nothing has to be bought now.")}</p>
      ) : (
        suppliers.map((id) => {
          const rows = data.rows.filter((row) => row.supplier_id === id);
          return (
            <Section
              key={id}
              title={rows[0]!.supplier || t("Without a usual supplier")}
              side={
                <span className="print:hidden">
                  <Go to="/buying/orders/new" state={{ supplier_id: id, buy: rows }}>
                    {t("Order these")}
                  </Go>
                </span>
              }
            >
              <Rows
                head={[t("Item"), t("Buy"), t("In stock"), t("On order"), t("Lasts"), t("Last price")]}
                right={[1, 2, 3, 4, 5]}
                rows={rows.map((row) => [
                  <Link key="item" to={`/stock/${row.item_id}`} className={`font-medium ${underlined}`}>
                    {row.item}
                  </Link>,
                  <strong key="buy">{amount(row.buy, row.unit)}</strong>,
                  amount(row.on_hand, row.unit),
                  Number(row.on_order) ? amount(row.on_order, row.unit) : "",
                  row.days_left === null ? "" : t("{days_left} days", { days_left: num(row.days_left) }),
                  row.last_price === null ? "" : t("{last_price} a {last_unit}", { last_price: rupees(row.last_price), last_unit: row.last_unit }),
                ])}
              />
            </Section>
          );
        })
      )}
      {about > 0 && <p className="mb-8 text-lg">{t("All of it costs about {about} at the last prices.", { about: rupees(about) })}</p>}
      <div className="mt-8">
        <Section title={t("Use soon")}>
          <Expiring />
        </Section>
      </div>
    </>
  );
}

/* ---------------------------------------------------------------- orders */

type BoughtLine = { id: number; item_id: number; item: string; stock_unit: string; amount: string; unit: string; in_stock_unit: string; price: number | null; value: number | null };
type PurchaseStatus = "draft" | "sent" | "partly" | "received" | "cancelled";
type PurchaseRow = { id: number; supplier_id: number; supplier: string; status: PurchaseStatus; status_name: string; expected: string | null; note: string; made_by: Person; made_at: string; sent_at: string | null; items: number; value: number | null; is_late: boolean };
type Purchase = PurchaseRow & {
  contact: { contact: string; phone: string; email: string; address: string; gstin: string };
  lines: (BoughtLine & { received: string; place_id: number | null })[];
  deliveries: { id: number; day: string; by: Person; note: string; invoice_id: number | null }[];
};
const TONE: Record<PurchaseStatus, Tone> = { draft: "accent", sent: "accent", partly: "accent", received: "good", cancelled: "quiet" };

export function PurchasesScreen() {
  const [status, setStatus] = useState<"open" | "draft" | "received" | "">("open");
  const [page, setPage] = useState(1);
  const { data, error } = useLive<{ rows: PurchaseRow[]; more: boolean }>(`stock/purchases?status=${status}&page=${page}`, { keep: true });
  return (
    <>
      <Tabs title={t("Orders to suppliers")}>
        <Go to="/buying/orders/new">{t("Write an order")}</Go>
      </Tabs>
      <div className="mb-5">
        <Segments
          label={t("Which orders")}
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
          options={[
            { value: "open", name: t("On the way") },
            { value: "draft", name: t("Drafts") },
            { value: "received", name: t("Received") },
            { value: "", name: t("All") },
          ]}
        />
      </div>
      {!data ? (
        <Loading error={error} />
      ) : (
        <Rows
          head={[t("Order"), t("Supplier"), t("Written"), t("Expected"), t("Value"), ""]}
          right={[4]}
          empty={t("No orders here.")}
          rows={data.rows.map((row) => [
            <Link key="id" to={`/buying/orders/${row.id}`} className={`font-medium ${underlined}`}>
              {row.id}
            </Link>,
            row.supplier,
            when(row.made_at),
            <span key="expected" className={row.is_late ? "text-bad" : ""}>
              {row.expected ? dayName(row.expected) : ""} {row.is_late && t("late")}
            </span>,
            row.value === null ? "" : rupees(row.value),
            <Mark key="status" tone={TONE[row.status]}>
              {said(row.status_name)}
            </Mark>,
          ])}
        />
      )}
      <Pages page={page} more={data?.more} onChange={setPage} />
    </>
  );
}

const priceField = (line: Line, change: (part: Partial<Line>) => void, label = t("Price of 1 {unit}", { unit: line.unit })) => (
  <Small label={label}>
    <input className="control !w-28" inputMode="decimal" autoComplete="off" placeholder="₹" value={String(line.price ?? "")} onChange={(event) => change({ price: event.target.value })} />
  </Small>
);
const priced = (line: Line) => ({ ...sent(line), price: String(line.price || "") ? paise(String(line.price)) : null });
const lineValue = (line: Line) => {
  const price = paise(String(line.price ?? ""));
  return price === null || !Number(line.amount) ? null : Math.round(price * Number(line.amount));
};
const totalOf = (lines: Line[]) => lines.reduce((sum, line) => sum + (lineValue(line) ?? 0), 0);
const worth = (line: Line) => lineValue(line) !== null && <p className="mt-1 text-right text-base text-quiet">{rupees(lineValue(line)!)}</p>;
const boughtLine = (items: StockItem[], line: { item_id: number; amount: string; unit: string; price?: number | null }, more = {}): Line[] => {
  const item = items.find((one) => one.id === line.item_id);
  return item ? [{ ...newLine(item, more), amount: String(Number(line.amount)), unit: line.unit, price: inRupees(line.price) }] : [];
};

export function NewPurchaseScreen() {
  const stock = useStock();
  return stock.data ? <PurchaseForm stock={stock.data} /> : <Loading error={stock.error} />;
}

function PurchaseForm({ stock, old, onDone }: { stock: Stock; old?: Purchase; onDone?: () => void }) {
  const go = useNavigate();
  const from = useLocation().state as { supplier_id?: number | null; buy?: ToBuy[]; wanted?: Wanted } | null;
  const asked = from?.wanted?.lines.filter((line) => line.purchase_id === null) ?? [];
  const [lines, setLines] = useState<Line[]>(() => {
    if (old) return old.lines.flatMap((line) => boughtLine(stock.items, line));
    if (asked.length) return asked.flatMap((line) => boughtLine(stock.items, line, { wanted: line.id }));
    return from?.buy?.flatMap((row) => boughtLine(stock.items, { item_id: row.item_id, amount: row.buy, unit: row.unit, price: row.last_unit === row.unit ? row.last_price : null })) ?? [];
  });
  const save = useAct((values: Record<string, string>) => {
    const body = { supplier_id: Number(values.supplier_id) || 0, expected: values.expected || null, note: values.note, lines: lines.map(priced), wanted_line_ids: lines.flatMap((line) => (line.wanted ? [line.wanted] : [])) };
    return old ? call<Purchase>("PUT", `stock/purchases/${old.id}`, body) : post<Purchase>("stock/purchases", body);
  }, (made) => (onDone ? onDone() : go(`/buying/orders/${made.id}`, { replace: true })));
  const usual = old?.supplier_id ?? from?.supplier_id ?? asked.find((line) => line.supplier_id)?.supplier_id ?? "";
  return (
    <>
      <PageHead title={old ? t("Order {id}", { id: old.id }) : t("Write an order")} />
      <Form className="grid max-w-3xl gap-5" onSubmit={(values) => save.mutate(values)}>
        <SupplierPick suppliers={stock.suppliers} value={usual} error={save.error} />
        <Lines lines={lines} items={stock.items.filter((item) => !item.is_made && !lines.some((line) => line.item.id === item.id))} onChange={setLines} more={priceField} note={worth} />
        {save.error?.fields.lines && <p className="text-bad">{save.error.fields.lines}</p>}
        {totalOf(lines) > 0 && <p className="text-right text-lg font-semibold">{rupees(totalOf(lines))}</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("Expected on (optional)")} name="expected" type="date" defaultValue={old?.expected ?? ""} error={save.error} />
          <Field label={t("Note for the supplier (optional)")} name="note" maxLength={500} defaultValue={old?.note} autoComplete="off" error={save.error} />
        </div>
        <Problem error={save.error} />
        <div className="flex gap-2">
          <Button type="submit" kind="main" disabled={save.isPending || !lines.length}>
            {t("Save as a draft")}
          </Button>
          <Button onClick={() => (onDone ? onDone() : go(-1))}>{t("Back")}</Button>
        </div>
      </Form>
    </>
  );
}

function SupplierPick({ suppliers, value, error, none = t("Choose"), onChange }: { suppliers: Named[]; value: number | string | null; error?: Parameters<typeof Choice>[0]["error"]; none?: string; onChange?: (id: number | null) => void }) {
  return (
    <Choice
      label={t("Supplier")}
      name="supplier_id"
      {...(onChange ? { value: value ?? "", onChange: (event) => onChange(Number(event.target.value) || null) } : { defaultValue: value ?? "" })}
      error={error}
      hint={
        !suppliers.length && (
          <Link to="/buying/suppliers" className="text-accent underline">
            {t("Add a supplier first")}
          </Link>
        )
      }
    >
      <option value="">{none}</option>
      {suppliers.map((supplier) => (
        <option key={supplier.id} value={supplier.id}>
          {supplier.name}
        </option>
      ))}
    </Choice>
  );
}

export function PurchaseScreen() {
  const { purchaseId } = useParams();
  const { data: order, error } = useLive<Purchase>(`stock/purchases/${purchaseId}`);
  const stock = useStock();
  const [open, setOpen] = useState<"edit" | "cancelled" | "received" | null>(null);
  const move = useAct((body: { to: string; reason?: string }) => post(`stock/purchases/${purchaseId}/move`, body), () => setOpen(null));
  if (!order || !stock.data) return <Loading error={error ?? stock.error} />;
  if (open === "edit") return <PurchaseForm stock={stock.data} old={order} onDone={() => setOpen(null)} />;
  const running = order.status === "sent" || order.status === "partly";
  const { contact } = order;
  return (
    <>
      <PageHead title={t("Order {id} to {supplier}", { id: order.id, supplier: order.supplier })}>
        <Mark tone={TONE[order.status]}>{said(order.status_name)}</Mark>
      </PageHead>
      <div className="mb-6 grid gap-1">
        <p className="text-quiet">
          {t("Written by {name}, {made_at}{sent_at}", { name: order.made_by.name, made_at: when(order.made_at), sent_at: order.sent_at && t(". Sent {sent_at}", { sent_at: when(order.sent_at) }) })}
        </p>
        {order.expected && (
          <p className={order.is_late ? "text-bad" : ""}>
            {t("Expected on {expected}{is_late}", { expected: dayName(order.expected), is_late: order.is_late && t(", so it is late") })}
          </p>
        )}
        <p>{[contact.contact, contact.phone, contact.email, contact.address].filter(Boolean).join(", ")}</p>
        {order.note && <p>“{order.note}”</p>}
      </div>
      <Rows
        head={[t("Item"), t("Ordered"), t("Price"), t("Came in"), t("Value")]}
        right={[1, 2, 3, 4]}
        rows={order.lines.map((line) => [line.item, amount(line.amount, line.unit), line.price === null ? "" : rupees(line.price), Number(line.received) ? amount(line.received, line.stock_unit) : "", line.value === null ? "" : rupees(line.value)])}
        foot={order.value === null ? undefined : [t("Total"), "", "", "", rupees(order.value)]}
      />
      {order.deliveries.length > 0 && (
        <p className="mt-4">
          {t("Came in with ")}
          {order.deliveries.map((delivery, i) => (
            <span key={delivery.id}>
              {i > 0 && ", "}
              <Link to={`/buying/deliveries/${delivery.id}`} className={underlined}>
                {t("delivery {id} on {day}", { id: delivery.id, day: dayName(delivery.day) })}
              </Link>
            </span>
          ))}
        </p>
      )}
      <Problem error={move.error} />
      <div className="mt-6 flex flex-wrap gap-2 print:hidden">
        {order.status === "draft" && (
          <>
            <Button kind="main" disabled={move.isPending} onClick={() => move.mutate({ to: "sent" })}>
              {t("Mark as sent")}
            </Button>
            <Button onClick={() => setOpen("edit")}>{t("Change")}</Button>
            <Button kind="danger" disabled={move.isPending} onClick={() => move.mutate({ to: "cancelled" })}>
              {t("Drop it")}
            </Button>
          </>
        )}
        {running && <Go to="/buying/deliveries/new" state={{ order }}>{t("Goods came in")}</Go>}
        <Button onClick={() => print()}>{t("Print")}</Button>
        {order.status !== "draft" && order.status !== "cancelled" && (
          <Go to="/stock-log/new/production" state={{ from: t("Order {id} to {supplier}", { id: order.id, supplier: order.supplier }), used: order.lines.map((line) => ({ item_id: line.item_id, amount: Number(line.received) ? line.received : line.in_stock_unit })) }}>
            {t("Make something of it")}
          </Go>
        )}
        {order.status === "sent" && (
          <Button kind="danger" onClick={() => setOpen("cancelled")}>
            {t("Cancel the order")}
          </Button>
        )}
        {order.status === "partly" && <Button onClick={() => setOpen("received")}>{t("Nothing more will come")}</Button>}
      </div>
      {order.status === "draft" && <p className="mt-3 text-quiet print:hidden">{t("Print it or call them, then mark it as sent. RestroFlow does not send it by itself.")}</p>}
      {(open === "cancelled" || open === "received") && (
        <Dialog title={open === "cancelled" ? t("Cancel this order") : t("End this order")} onClose={() => setOpen(null)}>
          <Form className="grid gap-4" onSubmit={({ reason }) => move.mutate({ to: open, reason })}>
            <Field label={t("Why")} name="reason" maxLength={300} autoComplete="off" error={move.error} />
            <Actions onClose={() => setOpen(null)} busy={move.isPending} kind={open === "cancelled" ? "danger" : "main"} label={open === "cancelled" ? t("Cancel the order") : t("End it")} />
          </Form>
        </Dialog>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- goods in */

type DeliveryRow = { id: number; supplier: string; supplier_id: number | null; purchase_id: number | null; invoice_id: number | null; invoice: string; day: string; note: string; by: Person; at: string; value: number; items: number };
type Delivery = DeliveryRow & {
  lines: (BoughtLine & { went_back: string; place: string; batch_number: string; use_by: string | null })[];
  returns: { id: number; day: string; by: Person; reason: string; value: number; off_invoice: number; lines: { item: string; unit: string; amount: string }[] }[];
};

export function DeliveriesScreen() {
  const [page, setPage] = useState(1);
  const { data, error } = useLive<{ rows: DeliveryRow[]; more: boolean }>(`stock/deliveries?page=${page}`, { keep: true });
  return (
    <>
      <Tabs title={t("Goods in")}>
        <Go to="/buying/deliveries/new">{t("Goods came in")}</Go>
      </Tabs>
      {!data ? (
        <Loading error={error} />
      ) : (
        <Rows
          head={[t("Delivery"), t("Day"), t("Supplier"), t("Order"), t("Invoice"), t("Value"), t("By")]}
          right={[5]}
          empty={t("Nothing came in yet.")}
          rows={data.rows.map((row) => [
            <Link key="id" to={`/buying/deliveries/${row.id}`} className={`font-medium ${underlined}`}>
              {row.id}
            </Link>,
            dayName(row.day),
            row.supplier || t("Not said"),
            row.purchase_id && (
              <Link to={`/buying/orders/${row.purchase_id}`} className={underlined}>
                {row.purchase_id}
              </Link>
            ),
            row.invoice_id ? (
              <Link to={`/buying/invoices/${row.invoice_id}`} className={underlined}>
                {row.invoice}
              </Link>
            ) : (
              <span className="text-quiet">{t("None yet")}</span>
            ),
            rupees(row.value),
            row.by.name,
          ])}
        />
      )}
      <Pages page={page} more={data?.more} onChange={setPage} />
    </>
  );
}

export function NewDeliveryScreen() {
  const stock = useStock();
  return stock.data ? <DeliveryForm stock={stock.data} /> : <Loading error={stock.error} />;
}

function DeliveryForm({ stock }: { stock: Stock }) {
  const go = useNavigate();
  const order = (useLocation().state as { order?: Purchase } | null)?.order;
  const [key] = useState(newKey);
  const [supplier, setSupplier] = useState<number | null>(order?.supplier_id ?? null);
  const [withInvoice, setWithInvoice] = useState(false);
  const [lines, setLines] = useState<Line[]>(
    () =>
      order?.lines.flatMap((line) => {
        // What is still to come, in the unit it was ordered in
        const left = Math.max(Number(line.in_stock_unit) - Number(line.received), 0) / (Number(line.in_stock_unit) / Number(line.amount));
        return left ? boughtLine(stock.items, { ...line, amount: String(Number(left.toFixed(3))) }, { order_line_id: line.id, place_id: line.place_id, ordered: line.price }) : [];
      }) ?? [],
  );
  const save = useAct((values: Record<string, string>) => {
    const money = (name: string) => paise(values[name]) ?? 0;
    return post<Delivery>("stock/deliveries", {
      key,
      purchase_id: order?.id ?? null,
      supplier_id: supplier,
      day: values.day || null,
      note: values.delivery_note,
      lines: lines.map((line) => ({ ...priced(line), order_line_id: line.order_line_id ?? null, place_id: line.place_id ?? null, batch_number: line.batch_number ?? "", use_by: line.use_by || null })),
      invoice: withInvoice ? { number: values.number, day: values.invoice_day, due: values.due || null, total: money("total"), gst: money("gst") } : null,
    });
  }, (made) => go(`/buying/deliveries/${made.id}`, { replace: true }));
  const total = totalOf(lines);
  const today = workingDay();
  return (
    <>
      <PageHead title={order ? t("Goods for order {id}", { id: order.id }) : t("Goods came in")} />
      <Form className="grid max-w-3xl gap-5" onSubmit={(values) => save.mutate(values)}>
        {order ? <p>{t("From {supplier}", { supplier: order.supplier })}</p> : <SupplierPick suppliers={stock.suppliers} value={supplier} none={t("Not said")} onChange={setSupplier} error={save.error} />}
        <Lines
          lines={lines}
          items={stock.items.filter((item) => !item.is_made)}
          start={(item) => ({ place_id: item.place_id })}
          onChange={setLines}
          more={priceField}
          note={(line) => {
            const change = (part: Record<string, unknown>) => setLines(lines.map((one) => (one.key === line.key ? ({ ...one, ...part } as Line) : one)));
            const price = paise(String(line.price ?? ""));
            return (
              <>
                <div className="mt-2 flex flex-wrap items-end gap-3">
                  <Small label={t("Use by")}>
                    <input className="control !w-auto" type="date" value={String(line.use_by ?? "")} onChange={(event) => change({ use_by: event.target.value })} />
                  </Small>
                  <Small label={t("Batch number")}>
                    <input className="control !w-32" maxLength={60} autoComplete="off" value={String(line.batch_number ?? "")} onChange={(event) => change({ batch_number: event.target.value })} />
                  </Small>
                  {stock.places.length > 0 && <PlacePick label={t("Goes to")} places={stock.places} value={(line.place_id as number | null) ?? null} onChange={(place_id) => change({ place_id })} />}
                </div>
                {typeof line.ordered === "number" && price !== null && price > line.ordered && <p className="mt-1 text-accent">{t("It was ordered for {ordered}.", { ordered: rupees(line.ordered) })}</p>}
                {worth(line)}
              </>
            );
          }}
        />
        {save.error?.fields.lines && <p className="text-bad">{save.error.fields.lines}</p>}
        {total > 0 && <p className="text-right text-lg font-semibold">{rupees(total)}</p>}
        <p className="text-quiet">{t("Type prices with GST, the way you pay them. They move the average cost of each item.")}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("Came in on")} name="day" type="date" max={today} defaultValue={today} error={save.error} />
          <Field label={t("Delivery note (optional)")} name="delivery_note" maxLength={300} autoComplete="off" />
        </div>
        <Check label={t("The invoice came with it")} checked={withInvoice} onChange={(event) => setWithInvoice(event.target.checked)} />
        {withInvoice && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("Invoice number")} name="number" maxLength={60} autoComplete="off" error={save.error} />
            <Field label={t("Date of the invoice")} name="invoice_day" type="date" defaultValue={today} />
            <MoneyField label={t("Total with GST")} name="total" key={total} defaultValue={inRupees(total || null)} error={save.error} />
            <MoneyField label={t("GST in it")} name="gst" error={save.error} />
            <Field label={t("To pay by (optional)")} name="due" type="date" error={save.error} />
          </div>
        )}
        <Problem error={save.error} />
        <div className="flex gap-2">
          <Button type="submit" kind="main" disabled={save.isPending || !lines.length}>
            {t("Take it into stock")}
          </Button>
          <Button onClick={() => go(-1)}>{t("Back")}</Button>
        </div>
      </Form>
    </>
  );
}

export function DeliveryScreen() {
  const { deliveryId } = useParams();
  const { data, error } = useLive<Delivery>(`stock/deliveries/${deliveryId}`);
  const [back, setBack] = useState(false);
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead title={t("Delivery {id}", { id: data.id })} />
      <div className="mb-6 grid gap-1">
        <p>
          {data.supplier || t("Supplier not said")}, {dayName(data.day)}
        </p>
        <p className="text-quiet">
          {t("Taken in by {name}, {at}", { name: data.by.name, at: when(data.at) })}
        </p>
        {data.note && <p>“{data.note}”</p>}
        <p className="flex flex-wrap gap-4">
          {data.purchase_id && (
            <Link to={`/buying/orders/${data.purchase_id}`} className="text-accent underline">
              {t("Order {purchase_id}", { purchase_id: data.purchase_id })}
            </Link>
          )}
          {data.invoice_id ? (
            <Link to={`/buying/invoices/${data.invoice_id}`} className="text-accent underline">
              {t("Invoice {invoice}", { invoice: data.invoice })}
            </Link>
          ) : (
            data.supplier_id && (
              <Link to="/buying/invoices/new" state={{ delivery: data }} className="text-accent underline">
                {t("Write down its invoice")}
              </Link>
            )
          )}
        </p>
      </div>
      <Rows
        head={[t("Item"), t("Amount"), t("Price"), t("Value"), t("Batch"), t("Use by"), t("Place"), t("Went back")]}
        right={[1, 2, 3, 7]}
        rows={data.lines.map((line) => [
          <Link key="item" to={`/stock/${line.item_id}`} className={underlined}>
            {line.item}
          </Link>,
          amount(line.amount, line.unit),
          line.price === null ? "" : rupees(line.price),
          line.value === null ? "" : rupees(line.value),
          line.batch_number,
          line.use_by ? dayName(line.use_by) : "",
          said(line.place),
          Number(line.went_back) ? amount(line.went_back, line.stock_unit) : "",
        ])}
        foot={[t("Total"), "", "", rupees(data.value), "", "", "", ""]}
      />
      {data.returns.map((gone) => (
        <p key={gone.id} className="mt-4">
          {t("{day}: {lines} went back, {value}. “{reason}” ", { day: dayName(gone.day), lines: gone.lines.map((line) => `${amount(line.amount, line.unit)} ${line.item}`).join(", "), value: rupees(gone.value), reason: gone.reason })}
          <span className="text-quiet">
            {gone.off_invoice > 0 && t("{off_invoice} came off the invoice. ", { off_invoice: rupees(gone.off_invoice) })}
            {gone.value > gone.off_invoice && t("{value} is credit with the supplier.", { value: rupees(gone.value - gone.off_invoice) })}
          </span>
        </p>
      ))}
      <div className="mt-6">
        <Button onClick={() => setBack(true)}>{t("Send something back")}</Button>
      </div>
      {back && <SendBack delivery={data} onClose={() => setBack(false)} />}
    </>
  );
}

function SendBack({ delivery, onClose }: { delivery: Delivery; onClose: () => void }) {
  const [key] = useState(newKey);
  const save = useAct(
    ({ reason, ...values }: Record<string, string>) =>
      post(`stock/deliveries/${delivery.id}/send-back`, { key, reason, lines: Object.entries(values).flatMap(([name, value]) => (value ? [{ line_id: Number(name.slice(5)), amount: value }] : [])) }),
    onClose,
  );
  return (
    <Dialog title={t("Send goods back")} wide onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        {delivery.lines.map((line) => {
          const left = Number(line.in_stock_unit) - Number(line.went_back);
          return left > 0 && <Field key={line.id} label={`${line.item}, ${line.stock_unit}`} name={`line-${line.id}`} inputMode="decimal" autoComplete="off" hint={t("At most {left}", { left: amount(left, line.stock_unit) })} />;
        })}
        <Field label={t("Why")} name="reason" maxLength={300} autoComplete="off" error={save.error} />
        <p className="text-quiet">{t("Their value lowers the open invoice. If that is paid already, it stays as credit with this supplier.")}</p>
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Send it back")} />
      </Form>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- invoices */

type InvoiceRow = { id: number; supplier_id: number; supplier: string; number: string; day: string; due: string | null; total: number; gst: number; note: string; paid: number; went_back: number; left: number; is_cancelled: boolean; cancel_reason: string; is_late: boolean };
type Invoice = InvoiceRow & {
  credit: number;
  payments: { id: number; amount: number; way: string; way_name: string; day: string; reference: string; by: Person; is_undone: boolean }[];
  deliveries: { id: number; day: string; value: number }[];
  ways: { value: string; name: string }[];
};

const invoiceMark = (row: InvoiceRow) =>
  row.is_cancelled ? <Mark tone="quiet">{t("Cancelled")}</Mark> : row.left <= 0 ? <Mark tone="good">{t("Paid")}</Mark> : row.is_late ? <Mark tone="bad">{t("Late")}</Mark> : row.paid ? <Mark tone="accent">{t("Partly paid")}</Mark> : <Mark tone="accent">{t("To pay")}</Mark>;

export function InvoicesScreen() {
  const [status, setStatus] = useState<"open" | "late" | "">("open");
  const [page, setPage] = useState(1);
  const { data, error } = useLive<{ rows: InvoiceRow[]; more: boolean; owed: number }>(`stock/invoices?status=${status}&page=${page}`, { keep: true });
  return (
    <>
      <Tabs title={t("Supplier invoices")}>
        <Go to="/buying/invoices/new">{t("Write down an invoice")}</Go>
      </Tabs>
      <div className="mb-5 flex flex-wrap items-center gap-4">
        <Segments
          label={t("Which invoices")}
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
          options={[
            { value: "open", name: t("To pay") },
            { value: "late", name: t("Late") },
            { value: "", name: t("All") },
          ]}
        />
        {data && <p>{t("You owe {owed} altogether.", { owed: rupees(data.owed) })}</p>}
      </div>
      {!data ? (
        <Loading error={error} />
      ) : (
        <Rows
          head={[t("Invoice"), t("Supplier"), t("Date"), t("To pay by"), t("Total"), t("Left"), ""]}
          right={[4, 5]}
          empty={t("No invoices here.")}
          rows={data.rows.map((row) => [
            <Link key="number" to={`/buying/invoices/${row.id}`} className={`font-medium ${underlined}`}>
              {row.number}
            </Link>,
            row.supplier,
            dayName(row.day),
            row.due ? dayName(row.due) : "",
            rupees(row.total),
            row.left ? rupees(row.left) : "",
            <span key="mark">{invoiceMark(row)}</span>,
          ])}
        />
      )}
      <Pages page={page} more={data?.more} onChange={setPage} />
    </>
  );
}

type Found = { supplier_id: number | null; number: string; day: string | null; due: string | null; total: number | null; gst: number | null };

export function NewInvoiceScreen() {
  const go = useNavigate();
  const stock = useStock();
  const delivery = (useLocation().state as { delivery?: Delivery } | null)?.delivery;
  const [found, setFound] = useState<Found | null>(null);
  const [text, setText] = useState("");
  const read = useAct(() => post<Found>("stock/invoices/read", { text }), setFound);
  const save = useAct(
    (values: Record<string, string>) =>
      post<Invoice>("stock/invoices", {
        supplier_id: Number(values.supplier_id) || 0,
        number: values.number,
        day: values.day || null,
        due: values.due || null,
        total: paise(values.total) ?? 0,
        gst: paise(values.gst) ?? 0,
        note: values.note,
        delivery_ids: delivery ? [delivery.id] : [],
      }),
    (made) => go(`/buying/invoices/${made.id}`, { replace: true }),
  );
  if (!stock.data) return <Loading error={stock.error} />;
  return (
    <>
      <PageHead title={t("Write down an invoice")} />
      <div className="grid max-w-3xl gap-6">
        <details open={Boolean(text)}>
          <summary className="min-h-11 py-2 font-medium">{t("Paste the text of the invoice")}</summary>
          <label htmlFor="pasted" className="mb-1 block text-quiet">
            {t("Copy it from the email or PDF. The fields below are filled in for you to check.")}
          </label>
          <textarea id="pasted" rows={6} className="control mb-2" value={text} onChange={(event) => setText(event.target.value)} />
          <Button disabled={!text.trim() || read.isPending} onClick={() => read.mutate()}>
            {t("Fill in the fields")}
          </Button>
          <Problem error={read.error} />
        </details>
        <Form key={JSON.stringify(found)} className="grid gap-5" onSubmit={(values) => save.mutate(values)}>
          {found && <p className="text-accent">{t("Check every field before you save. Empty ones were not found.")}</p>}
          <SupplierPick suppliers={stock.data.suppliers} value={delivery?.supplier_id ?? found?.supplier_id ?? ""} error={save.error} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("Invoice number")} name="number" maxLength={60} autoComplete="off" defaultValue={found?.number} error={save.error} />
            <Field label={t("Date of the invoice")} name="day" type="date" defaultValue={found ? (found.day ?? "") : workingDay()} error={save.error} />
            <MoneyField label={t("Total with GST")} name="total" defaultValue={inRupees(found?.total ?? delivery?.value)} error={save.error} />
            <MoneyField label={t("GST in it")} name="gst" defaultValue={inRupees(found?.gst)} error={save.error} />
            <Field label={t("To pay by (optional)")} name="due" type="date" defaultValue={found?.due ?? ""} error={save.error} />
            <Field label={t("Note (optional)")} name="note" maxLength={300} autoComplete="off" error={save.error} />
          </div>
          {delivery && <p className="text-quiet">{t("For delivery {id}, {value} of goods.", { id: delivery.id, value: rupees(delivery.value) })}</p>}
          <Problem error={save.error} />
          <div className="flex gap-2">
            <Button type="submit" kind="main" disabled={save.isPending}>
              {t("Save")}
            </Button>
            <Button onClick={() => go(-1)}>{t("Back")}</Button>
          </div>
        </Form>
      </div>
    </>
  );
}

export function InvoiceScreen() {
  const { invoiceId } = useParams();
  const { data, error } = useLive<Invoice>(`stock/invoices/${invoiceId}`);
  const [open, setOpen] = useState<"pay" | "cancel" | number | null>(null);
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead title={t("Invoice {number}", { number: data.number })}>{invoiceMark(data)}</PageHead>
      <p>{data.supplier}</p>
      <p className="text-4xl font-semibold">{t("{left} left to pay", { left: rupees(data.left) })}</p>
      <div className="mt-2 mb-8 grid gap-1 text-quiet">
        <p>
          {t("{total} on {day}{gst}{due}", { total: rupees(data.total), day: dayName(data.day), gst: data.gst > 0 && t(", with {gst} GST", { gst: rupees(data.gst) }), due: data.due && t(". To pay by {due}", { due: dayName(data.due) }) })}
        </p>
        {data.went_back > 0 && <p>{t("{went_back} came off for goods that went back.", { went_back: rupees(data.went_back) })}</p>}
        {data.credit > 0 && <p>{t("{supplier} owes you {credit} for goods that went back. You can pay with it.", { supplier: data.supplier, credit: rupees(data.credit) })}</p>}
        {data.note && <p>“{data.note}”</p>}
        {data.is_cancelled && <p className="text-bad">{t("Cancelled: {cancel_reason}", { cancel_reason: data.cancel_reason })}</p>}
        {data.deliveries.map((delivery) => (
          <p key={delivery.id}>
            <Link to={`/buying/deliveries/${delivery.id}`} className={underlined}>
              {t("Delivery {id}, {day}", { id: delivery.id, day: dayName(delivery.day) })}
            </Link>
            {t(", {value} of goods", { value: rupees(delivery.value) })}
            {data.deliveries.length === 1 && delivery.value !== data.total && <span className="text-accent"> {t("(the invoice says {total} {less})", { total: rupees(Math.abs(data.total - delivery.value)), less: data.total > delivery.value ? t("more") : t("less") })}</span>}
          </p>
        ))}
      </div>
      <Section title={t("Payments")}>
        <Rows
          head={[t("Day"), t("How"), t("Amount"), t("Reference"), t("By"), ""]}
          right={[2]}
          empty={t("Nothing is paid yet.")}
          rows={data.payments.map((payment) => [
            dayName(payment.day),
            said(payment.way_name),
            rupees(payment.amount),
            payment.reference,
            payment.by.name,
            !payment.is_undone && (
              <button type="button" className="text-accent underline" onClick={() => setOpen(payment.id)}>
                {t("Take back")}
              </button>
            ),
          ])}
        />
      </Section>
      <div className="flex flex-wrap gap-2">
        {data.left > 0 && (
          <Button kind="main" onClick={() => setOpen("pay")}>
            {t("Write down a payment")}
          </Button>
        )}
        {!data.is_cancelled && !data.paid && !data.went_back && (
          <Button kind="danger" onClick={() => setOpen("cancel")}>
            {t("Cancel the invoice")}
          </Button>
        )}
      </div>
      {open === "pay" && <PayInvoice invoice={data} onClose={() => setOpen(null)} />}
      {open !== null && open !== "pay" && <InvoiceWhy invoice={data} payment={open === "cancel" ? null : open} onClose={() => setOpen(null)} />}
    </>
  );
}

function PayInvoice({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const [key] = useState(newKey);
  const save = useAct((values: Record<string, string>) => post(`stock/invoices/${invoice.id}/pay`, { key, amount: paise(values.amount) ?? 0, way: values.way, day: values.day || null, reference: values.reference }), onClose);
  return (
    <Dialog title={t("Pay {supplier}", { supplier: invoice.supplier })} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <MoneyField label={t("Amount")} name="amount" defaultValue={inRupees(invoice.left)} error={save.error} hint={t("{left} is left. You can pay a part.", { left: rupees(invoice.left) })} />
        <Choice label={t("How")} name="way" error={save.error}>
          {invoice.ways.toSorted((a, b) => Number(b.value === "bank") - Number(a.value === "bank")).map((way) => (
            <option key={way.value} value={way.value}>
              {said(way.name)}
            </option>
          ))}
        </Choice>
        <Field label={t("Paid on")} name="day" type="date" max={workingDay()} defaultValue={workingDay()} error={save.error} />
        <Field label={t("Reference (optional)")} name="reference" maxLength={120} autoComplete="off" error={save.error} />
        <p className="text-quiet">{t("This only writes it down. Pay them the way you always do.")}</p>
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save the payment")} />
      </Form>
    </Dialog>
  );
}

function InvoiceWhy({ invoice, payment, onClose }: { invoice: Invoice; payment: number | null; onClose: () => void }) {
  const [key] = useState(newKey);
  const save = useAct(({ reason }: Record<string, string>) => (payment ? post(`stock/invoice-payments/${payment}/take-back`, { key, reason }) : post(`stock/invoices/${invoice.id}/cancel`, { reason })), onClose);
  return (
    <Dialog title={payment ? t("Take this payment back") : t("Cancel this invoice")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Why")} name="reason" maxLength={300} autoComplete="off" error={save.error} hint={payment ? t("The wrong payment stays in the list, with one below zero beside it.") : undefined} />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} kind="danger" label={payment ? t("Take it back") : t("Cancel the invoice")} />
      </Form>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- offers */

type Offer = { id: number; supplier: string; holds_until: string | null; note: string; at: string; by: Person; is_late: boolean; lines: (BoughtLine & { each: string })[] };

export function OffersScreen() {
  const go = useNavigate();
  const { data, error } = useLive<Offer[]>("stock/offers");
  const [open, setOpen] = useState(false);
  const accept = useAct((id: number) => post<Purchase>(`stock/offers/${id}/accept`, {}), (order) => go(`/buying/orders/${order.id}`));
  const close = useAct((id: number) => post(`stock/offers/${id}/close`));
  const items = [...new Map((data ?? []).flatMap((offer) => offer.lines.map((line) => [line.item_id, line] as const))).values()];
  return (
    <>
      <Tabs title={t("Offers")}>
        <Button kind="main" onClick={() => setOpen(true)}>
          {t("Note an offer")}
        </Button>
      </Tabs>
      <p className="mb-6 max-w-3xl text-quiet">{t("Note what several suppliers ask for the same things, compare, and accept one. It becomes a draft order.")}</p>
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          <Problem error={accept.error ?? close.error} />
          {items.length > 0 && data.length > 1 && (
            <Section title={t("Compared, for one unit")}>
              <Rows
                head={[t("Item"), ...data.map((offer) => offer.supplier)]}
                right={data.map((_, i) => i + 1)}
                rows={items.map((item) => {
                  const prices = data.map((offer) => (offer.is_late ? undefined : offer.lines.find((line) => line.item_id === item.item_id)?.each));
                  const best = Math.min(...prices.flatMap((price) => (price === undefined ? [] : [Number(price)])));
                  return [`${item.item}, 1 ${item.stock_unit}`, ...prices.map((price, i) => (price === undefined ? "" : <span key={i} className={Number(price) === best ? "font-semibold text-good" : ""}>{cost(price)}{Number(price) === best && t(" lowest")}</span>))];
                })}
              />
            </Section>
          )}
          {!data.length && <p className="text-quiet">{t("No offers are open.")}</p>}
          <ul className="grid gap-3 md:grid-cols-2">
            {data.map((offer) => (
              <li key={offer.id} className="rounded-lg border border-line bg-panel px-4 py-3">
                <p className="font-semibold">{offer.supplier}</p>
                <p className={offer.is_late ? "text-bad" : "text-quiet"}>{offer.holds_until ? t("{holds} until {holds_until}", { holds: offer.is_late ? t("Held") : t("Holds"), holds_until: dayName(offer.holds_until) }) : t("No end date")}</p>
                <ul className="my-2 list-inside list-disc">
                  {offer.lines.map((line) => (
                    <li key={line.id}>
                      {t("{amount} {item} at {price} a {unit}", { amount: amount(line.amount, line.unit), item: line.item, price: rupees(line.price!), unit: line.unit })}
                    </li>
                  ))}
                </ul>
                {offer.note && <p>“{offer.note}”</p>}
                <div className="mt-3 flex gap-2">
                  {!offer.is_late && (
                    <Button kind="main" disabled={accept.isPending} onClick={() => accept.mutate(offer.id)}>
                      {t("Accept")}
                    </Button>
                  )}
                  <Button disabled={close.isPending} onClick={() => close.mutate(offer.id)}>
                    {t("Close it")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {open && <OfferForm onClose={() => setOpen(false)} />}
    </>
  );
}

function OfferForm({ onClose }: { onClose: () => void }) {
  const stock = useStock();
  const [lines, setLines] = useState<Line[]>([]);
  const save = useAct((values: Record<string, string>) => post("stock/offers", { supplier_id: Number(values.supplier_id) || 0, holds_until: values.holds_until || null, note: values.note, lines: lines.map(priced) }), onClose);
  return (
    <Dialog title={t("Note an offer")} wide onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <SupplierPick key={stock.data?.suppliers.length} suppliers={stock.data?.suppliers ?? []} value="" error={save.error} />
        <Lines lines={lines} items={(stock.data?.items ?? []).filter((item) => !item.is_made && !lines.some((line) => line.item.id === item.id))} onChange={setLines} more={priceField} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("Holds until (optional)")} name="holds_until" type="date" error={save.error} />
          <Field label={t("Note (optional)")} name="note" maxLength={300} autoComplete="off" error={save.error} />
        </div>
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending || !lines.length} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- suppliers */

type Supplier = { id: number; name: string; contact: string; phone: string; email: string; address: string; gstin: string; notes: string; is_active: boolean; orders: number; spent: number; on_time: number | null; days: number | null; owed: number; credit: number };

export function SuppliersScreen() {
  const { data, error } = useLive<Supplier[]>("suppliers");
  const [open, setOpen] = useState<Supplier | "new" | null>(null);
  const [text, setText] = useState("");
  const wanted = text.trim().toLowerCase();
  return (
    <>
      <Tabs title={t("Suppliers")}>
        <Button kind="main" onClick={() => setOpen("new")}>
          {t("Add a supplier")}
        </Button>
      </Tabs>
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
        {data.length > 5 && <input type="search" aria-label={t("Find a supplier")} placeholder={t("Name, contact, phone or GSTIN")} className="control mb-4 max-w-72" value={text} onChange={(event) => setText(event.target.value)} />}
        <Rows
          head={[t("Supplier"), t("Orders"), t("Bought for"), t("On time"), t("Takes"), t("You owe"), t("They owe")]}
          right={[1, 2, 3, 4, 5, 6]}
          empty={data.length ? t("No supplier fits.") : t("No suppliers yet.")}
          rows={data.filter((one) => `${one.name} ${one.contact} ${one.phone} ${one.gstin}`.toLowerCase().includes(wanted)).map((one) => [
            <span key="name">
              <button type="button" className={`font-medium ${underlined}`} onClick={() => setOpen(one)}>
                {one.name}
              </button>{" "}
              {!one.is_active && <Mark tone="quiet">{t("Switched off")}</Mark>}
              <span className="block text-base text-quiet">{[one.contact, one.phone].filter(Boolean).join(", ")}</span>
            </span>,
            one.orders || "",
            one.spent ? rupees(one.spent) : "",
            one.on_time === null ? "" : `${one.on_time}%`,
            one.days === null ? "" : t("{days} days", { days: num(one.days) }),
            one.owed ? rupees(one.owed) : "",
            one.credit ? rupees(one.credit) : "",
          ])}
        />
        </>
      )}
      {open && <SupplierForm supplier={open === "new" ? null : open} onClose={() => setOpen(null)} />}
    </>
  );
}

function SupplierForm({ supplier, onClose }: { supplier: Supplier | null; onClose: () => void }) {
  const save = useAct((values: Record<string, string>) => {
    const body = { ...values, is_active: supplier ? "is_active" in values : true };
    return supplier ? call("PUT", `suppliers/${supplier.id}`, body) : post("suppliers", body);
  }, onClose);
  const field = (name: "name" | "contact" | "phone" | "email" | "address" | "gstin" | "notes", label: string, more = {}) => <Field label={label} name={name} defaultValue={supplier?.[name]} autoComplete="off" error={save.error} {...more} />;
  return (
    <Dialog title={supplier?.name ?? t("Add a supplier")} wide onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <div className="grid gap-4 sm:grid-cols-2">
          {field("name", t("Name"), { maxLength: 120 })}
          {field("contact", t("Person to talk to"), { maxLength: 120 })}
          {field("phone", t("Phone"), { type: "tel" })}
          {field("email", t("Email"), { type: "email" })}
          {field("gstin", "GSTIN", { maxLength: 15 })}
          {field("address", t("Address"), { maxLength: 300 })}
        </div>
        {field("notes", t("Notes"), { maxLength: 500 })}
        {supplier && <Check name="is_active" label={t("In use")} hint={t("Switch it off instead of deleting it. Its orders and invoices stay.")} defaultChecked={supplier.is_active} />}
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- price check */

type PriceCheck = {
  percent: string;
  rows: { id: number; delivery_id: number; day: string; supplier: string; item_id: number; item: string; unit: string; ordered: string | null; paid: string; before: string | null; rise: string | null; stands_out: boolean }[];
  invoices: { id: number; number: string; supplier: string; day: string; goods: number; total: number; difference: number }[];
};

export function PricesCheckScreen() {
  const [period, setPeriod] = useState<Period>(thisMonth);
  const { data, error } = useLive<PriceCheck>(`stock/price-check?since=${period.since}&until=${period.until}`, { keep: true });
  return (
    <>
      <Tabs title={t("Price check")} />
      <PeriodPicker value={period} onChange={setPeriod} error={error} />
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          <Section title={t("What each delivery cost")}>
            <p className="mb-3 text-quiet">{t("For one unit. A price stands out when it rose more than {percent}% against the order or the time before.", { percent: Number(data.percent) })}</p>
            <Rows
              head={[t("Item"), t("Day"), t("Supplier"), t("Ordered"), t("Paid"), t("Time before"), t("Rise")]}
              right={[3, 4, 5, 6]}
              empty={t("Nothing came in with a price in this time.")}
              rows={data.rows.map((row) => [
                <Link key="item" to={`/buying/deliveries/${row.delivery_id}`} className={`font-medium ${underlined}`}>
                  {row.item}, 1 {row.unit}
                </Link>,
                dayName(row.day),
                row.supplier,
                row.ordered === null ? "" : cost(row.ordered),
                cost(row.paid),
                row.before === null ? "" : cost(row.before),
                row.rise === null || Number(row.rise) <= 0 ? "" : row.stands_out ? <Mark key="rise" tone="bad">+{num(row.rise)}%</Mark> : `+${num(row.rise)}%`,
              ])}
            />
          </Section>
          <Section title={t("Goods against their invoice")}>
            <Rows
              head={[t("Invoice"), t("Supplier"), t("Goods"), t("Invoice"), t("Difference")]}
              right={[2, 3, 4]}
              empty={t("No invoice of this time is linked to a delivery.")}
              rows={data.invoices.map((row) => [
                <Link key="number" to={`/buying/invoices/${row.id}`} className={`font-medium ${underlined}`}>
                  {row.number}
                </Link>,
                row.supplier,
                rupees(row.goods),
                rupees(row.total),
                row.difference ? <span key="more" className="text-bad">{row.difference > 0 ? "+" : ""}{rupees(row.difference)}</span> : t("Same"),
              ])}
            />
          </Section>
        </>
      )}
    </>
  );
}

