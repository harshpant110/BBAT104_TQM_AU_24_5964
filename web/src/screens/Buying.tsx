import { type ReactNode, useState } from "react";
import { Link, NavLink, useLocation, useNavigate, useParams } from "react-router";
import { call, newKey, type Person } from "../api";
import { useAct, useLive } from "../live";
import { iso, type Period, PeriodPicker, thisMonth } from "../period";
import { SheetLinks } from "../sheet";
import { amount, cost, type Line, Lines, type Named, newLine, num, PlacePick, sent, Small, type Stock, type StockItem, useStock } from "../stock";
import { Actions, Button, Check, Choice, dayName, Dialog, Field, Form, inRupees, Loading, Mark, MoneyField, PageHead, paise, post, Problem, Rows, rupees, Section, Segments, type Tone, when } from "../ui";
import { Pages } from "./Stock";
import type { Wanted } from "./Wanted";

const underlined = "underline decoration-line underline-offset-4";
const TABS = [
  ["/buying", "What to buy"],
  ["/buying/orders", "Orders"],
  ["/buying/deliveries", "Goods in"],
  ["/buying/invoices", "Invoices"],
  ["/buying/offers", "Offers"],
  ["/buying/suppliers", "Suppliers"],
  ["/buying/prices", "Price check"],
];

function Tabs({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <>
      <PageHead title={title}>
        <div className="flex flex-wrap gap-2 print:hidden">{children}</div>
      </PageHead>
      <nav aria-label="Buying" className="mb-6 flex max-w-full gap-1 overflow-x-auto rounded-md border border-line bg-panel p-1 print:hidden">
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
  return (
    <>
      <Tabs title="What to buy">
        <Button onClick={() => print()}>Print</Button>
        <SheetLinks all="stock/files/shopping" />
      </Tabs>
      <p className="mb-6 max-w-3xl text-quiet">What is at its lowest amount, and what will be gone within 3 days at the pace of the last 30. What is already on order counts as there.</p>
      {!data ? (
        <Loading error={error} />
      ) : !data.rows.length ? (
        <p>Nothing has to be bought now.</p>
      ) : (
        suppliers.map((id) => {
          const rows = data.rows.filter((row) => row.supplier_id === id);
          return (
            <Section
              key={id}
              title={rows[0]!.supplier || "Without a usual supplier"}
              side={
                <span className="print:hidden">
                  <Go to="/buying/orders/new" state={{ supplier_id: id, buy: rows }}>
                    Order these
                  </Go>
                </span>
              }
            >
              <Rows
                head={["Item", "Buy", "In stock", "On order", "Lasts", "Last price"]}
                right={[1, 2, 3, 4, 5]}
                rows={rows.map((row) => [
                  <Link key="item" to={`/stock/${row.item_id}`} className={`font-medium ${underlined}`}>
                    {row.item}
                  </Link>,
                  <strong key="buy">{amount(row.buy, row.unit)}</strong>,
                  amount(row.on_hand, row.unit),
                  Number(row.on_order) ? amount(row.on_order, row.unit) : "",
                  row.days_left === null ? "" : `${num(row.days_left)} days`,
                  row.last_price === null ? "" : `${rupees(row.last_price)} a ${row.last_unit}`,
                ])}
              />
            </Section>
          );
        })
      )}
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
      <Tabs title="Orders to suppliers">
        <Go to="/buying/orders/new">Write an order</Go>
      </Tabs>
      <div className="mb-5">
        <Segments
          label="Which orders"
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
          options={[
            { value: "open", name: "On the way" },
            { value: "draft", name: "Drafts" },
            { value: "received", name: "Received" },
            { value: "", name: "All" },
          ]}
        />
      </div>
      {!data ? (
        <Loading error={error} />
      ) : (
        <Rows
          head={["Order", "Supplier", "Written", "Expected", "Value", ""]}
          right={[4]}
          empty="No orders here."
          rows={data.rows.map((row) => [
            <Link key="id" to={`/buying/orders/${row.id}`} className={`font-medium ${underlined}`}>
              {row.id}
            </Link>,
            row.supplier,
            when(row.made_at),
            <span key="expected" className={row.is_late ? "text-bad" : ""}>
              {row.expected ? dayName(row.expected) : ""} {row.is_late && "late"}
            </span>,
            row.value === null ? "" : rupees(row.value),
            <Mark key="status" tone={TONE[row.status]}>
              {row.status_name}
            </Mark>,
          ])}
        />
      )}
      <Pages page={page} more={data?.more} onChange={setPage} />
    </>
  );
}

const priceField = (line: Line, change: (part: Partial<Line>) => void, label = `Price of 1 ${line.unit}`) => (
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
      <PageHead title={old ? `Order ${old.id}` : "Write an order"} />
      <Form className="grid max-w-3xl gap-5" onSubmit={(values) => save.mutate(values)}>
        <SupplierPick suppliers={stock.suppliers} value={usual} error={save.error} />
        <Lines lines={lines} items={stock.items.filter((item) => !item.is_made && !lines.some((line) => line.item.id === item.id))} onChange={setLines} more={priceField} note={worth} />
        {save.error?.fields.lines && <p className="text-bad">{save.error.fields.lines}</p>}
        {totalOf(lines) > 0 && <p className="text-right text-lg font-semibold">{rupees(totalOf(lines))}</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Expected on (optional)" name="expected" type="date" defaultValue={old?.expected ?? ""} error={save.error} />
          <Field label="Note for the supplier (optional)" name="note" maxLength={500} defaultValue={old?.note} autoComplete="off" error={save.error} />
        </div>
        <Problem error={save.error} />
        <div className="flex gap-2">
          <Button type="submit" kind="main" disabled={save.isPending || !lines.length}>
            Save as a draft
          </Button>
          <Button onClick={() => (onDone ? onDone() : go(-1))}>Back</Button>
        </div>
      </Form>
    </>
  );
}

function SupplierPick({ suppliers, value, error, none = "Choose", onChange }: { suppliers: Named[]; value: number | string | null; error?: Parameters<typeof Choice>[0]["error"]; none?: string; onChange?: (id: number | null) => void }) {
  return (
    <Choice
      label="Supplier"
      name="supplier_id"
      {...(onChange ? { value: value ?? "", onChange: (event) => onChange(Number(event.target.value) || null) } : { defaultValue: value ?? "" })}
      error={error}
      hint={
        !suppliers.length && (
          <Link to="/buying/suppliers" className="text-accent underline">
            Add a supplier first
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
      <PageHead title={`Order ${order.id} to ${order.supplier}`}>
        <Mark tone={TONE[order.status]}>{order.status_name}</Mark>
      </PageHead>
      <div className="mb-6 grid gap-1">
        <p className="text-quiet">
          Written by {order.made_by.name}, {when(order.made_at)}
          {order.sent_at && `. Sent ${when(order.sent_at)}`}
        </p>
        {order.expected && (
          <p className={order.is_late ? "text-bad" : ""}>
            Expected on {dayName(order.expected)}
            {order.is_late && ", so it is late"}
          </p>
        )}
        <p>{[contact.contact, contact.phone, contact.email, contact.address].filter(Boolean).join(", ")}</p>
        {order.note && <p>“{order.note}”</p>}
      </div>
      <Rows
        head={["Item", "Ordered", "Price", "Came in", "Value"]}
        right={[1, 2, 3, 4]}
        rows={order.lines.map((line) => [line.item, amount(line.amount, line.unit), line.price === null ? "" : rupees(line.price), Number(line.received) ? amount(line.received, line.stock_unit) : "", line.value === null ? "" : rupees(line.value)])}
        foot={order.value === null ? undefined : ["Total", "", "", "", rupees(order.value)]}
      />
      {order.deliveries.length > 0 && (
        <p className="mt-4">
          Came in with{" "}
          {order.deliveries.map((delivery, i) => (
            <span key={delivery.id}>
              {i > 0 && ", "}
              <Link to={`/buying/deliveries/${delivery.id}`} className={underlined}>
                delivery {delivery.id} on {dayName(delivery.day)}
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
              Mark as sent
            </Button>
            <Button onClick={() => setOpen("edit")}>Change</Button>
            <Button kind="danger" disabled={move.isPending} onClick={() => move.mutate({ to: "cancelled" })}>
              Drop it
            </Button>
          </>
        )}
        {running && <Go to="/buying/deliveries/new" state={{ order }}>Goods came in</Go>}
        <Button onClick={() => print()}>Print</Button>
        {order.status === "sent" && (
          <Button kind="danger" onClick={() => setOpen("cancelled")}>
            Cancel the order
          </Button>
        )}
        {order.status === "partly" && <Button onClick={() => setOpen("received")}>Nothing more will come</Button>}
      </div>
      {order.status === "draft" && <p className="mt-3 text-quiet print:hidden">Print it or call them, then mark it as sent. RestroFlow does not send it by itself.</p>}
      {(open === "cancelled" || open === "received") && (
        <Dialog title={open === "cancelled" ? "Cancel this order" : "End this order"} onClose={() => setOpen(null)}>
          <Form className="grid gap-4" onSubmit={({ reason }) => move.mutate({ to: open, reason })}>
            <Field label="Why" name="reason" maxLength={300} autoComplete="off" error={move.error} />
            <Actions onClose={() => setOpen(null)} busy={move.isPending} kind={open === "cancelled" ? "danger" : "main"} label={open === "cancelled" ? "Cancel the order" : "End it"} />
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
      <Tabs title="Goods in">
        <Go to="/buying/deliveries/new">Goods came in</Go>
      </Tabs>
      {!data ? (
        <Loading error={error} />
      ) : (
        <Rows
          head={["Delivery", "Day", "Supplier", "Order", "Invoice", "Value", "By"]}
          right={[5]}
          empty="Nothing came in yet."
          rows={data.rows.map((row) => [
            <Link key="id" to={`/buying/deliveries/${row.id}`} className={`font-medium ${underlined}`}>
              {row.id}
            </Link>,
            dayName(row.day),
            row.supplier || "Not said",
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
              <span className="text-quiet">None yet</span>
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
  const today = iso(new Date());
  return (
    <>
      <PageHead title={order ? `Goods for order ${order.id}` : "Goods came in"} />
      <Form className="grid max-w-3xl gap-5" onSubmit={(values) => save.mutate(values)}>
        {order ? <p>From {order.supplier}</p> : <SupplierPick suppliers={stock.suppliers} value={supplier} none="Not said" onChange={setSupplier} error={save.error} />}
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
                  <Small label="Use by">
                    <input className="control !w-auto" type="date" value={String(line.use_by ?? "")} onChange={(event) => change({ use_by: event.target.value })} />
                  </Small>
                  <Small label="Batch number">
                    <input className="control !w-32" maxLength={60} autoComplete="off" value={String(line.batch_number ?? "")} onChange={(event) => change({ batch_number: event.target.value })} />
                  </Small>
                  {stock.places.length > 0 && <PlacePick label="Goes to" places={stock.places} value={(line.place_id as number | null) ?? null} onChange={(place_id) => change({ place_id })} />}
                </div>
                {typeof line.ordered === "number" && price !== null && price > line.ordered && <p className="mt-1 text-accent">It was ordered for {rupees(line.ordered)}.</p>}
                {worth(line)}
              </>
            );
          }}
        />
        {save.error?.fields.lines && <p className="text-bad">{save.error.fields.lines}</p>}
        {total > 0 && <p className="text-right text-lg font-semibold">{rupees(total)}</p>}
        <p className="text-quiet">Type prices with GST, the way you pay them. They move the average cost of each item.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Came in on" name="day" type="date" max={today} defaultValue={today} error={save.error} />
          <Field label="Delivery note (optional)" name="delivery_note" maxLength={300} autoComplete="off" />
        </div>
        <Check label="The invoice came with it" checked={withInvoice} onChange={(event) => setWithInvoice(event.target.checked)} />
        {withInvoice && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Invoice number" name="number" maxLength={60} autoComplete="off" error={save.error} />
            <Field label="Date of the invoice" name="invoice_day" type="date" defaultValue={today} />
            <MoneyField label="Total with GST" name="total" key={total} defaultValue={inRupees(total || null)} error={save.error} />
            <MoneyField label="GST in it" name="gst" error={save.error} />
            <Field label="To pay by (optional)" name="due" type="date" error={save.error} />
          </div>
        )}
        <Problem error={save.error} />
        <div className="flex gap-2">
          <Button type="submit" kind="main" disabled={save.isPending || !lines.length}>
            Take it into stock
          </Button>
          <Button onClick={() => go(-1)}>Back</Button>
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
      <PageHead title={`Delivery ${data.id}`} />
      <div className="mb-6 grid gap-1">
        <p>
          {data.supplier || "Supplier not said"}, {dayName(data.day)}
        </p>
        <p className="text-quiet">
          Taken in by {data.by.name}, {when(data.at)}
        </p>
        {data.note && <p>“{data.note}”</p>}
        <p className="flex flex-wrap gap-4">
          {data.purchase_id && (
            <Link to={`/buying/orders/${data.purchase_id}`} className="text-accent underline">
              Order {data.purchase_id}
            </Link>
          )}
          {data.invoice_id ? (
            <Link to={`/buying/invoices/${data.invoice_id}`} className="text-accent underline">
              Invoice {data.invoice}
            </Link>
          ) : (
            data.supplier_id && (
              <Link to="/buying/invoices/new" state={{ delivery: data }} className="text-accent underline">
                Write down its invoice
              </Link>
            )
          )}
        </p>
      </div>
      <Rows
        head={["Item", "Amount", "Price", "Value", "Batch", "Use by", "Place", "Went back"]}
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
          line.place,
          Number(line.went_back) ? amount(line.went_back, line.stock_unit) : "",
        ])}
        foot={["Total", "", "", rupees(data.value), "", "", "", ""]}
      />
      {data.returns.map((gone) => (
        <p key={gone.id} className="mt-4">
          {dayName(gone.day)}: {gone.lines.map((line) => `${amount(line.amount, line.unit)} ${line.item}`).join(", ")} went back, {rupees(gone.value)}. “{gone.reason}”{" "}
          <span className="text-quiet">
            {gone.off_invoice > 0 && `${rupees(gone.off_invoice)} came off the invoice. `}
            {gone.value > gone.off_invoice && `${rupees(gone.value - gone.off_invoice)} is credit with the supplier.`}
          </span>
        </p>
      ))}
      <div className="mt-6">
        <Button onClick={() => setBack(true)}>Send something back</Button>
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
    <Dialog title="Send goods back" wide onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        {delivery.lines.map((line) => {
          const left = Number(line.in_stock_unit) - Number(line.went_back);
          return left > 0 && <Field key={line.id} label={`${line.item}, ${line.stock_unit}`} name={`line-${line.id}`} inputMode="decimal" autoComplete="off" hint={`At most ${amount(left, line.stock_unit)}`} />;
        })}
        <Field label="Why" name="reason" maxLength={300} autoComplete="off" error={save.error} />
        <p className="text-quiet">Their value lowers the open invoice. If that is paid already, it stays as credit with this supplier.</p>
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label="Send it back" />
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
  row.is_cancelled ? <Mark tone="quiet">Cancelled</Mark> : row.left <= 0 ? <Mark tone="good">Paid</Mark> : row.is_late ? <Mark tone="bad">Late</Mark> : row.paid ? <Mark tone="accent">Partly paid</Mark> : <Mark tone="accent">To pay</Mark>;

export function InvoicesScreen() {
  const [status, setStatus] = useState<"open" | "late" | "">("open");
  const [page, setPage] = useState(1);
  const { data, error } = useLive<{ rows: InvoiceRow[]; more: boolean; owed: number }>(`stock/invoices?status=${status}&page=${page}`, { keep: true });
  return (
    <>
      <Tabs title="Supplier invoices">
        <Go to="/buying/invoices/new">Write down an invoice</Go>
      </Tabs>
      <div className="mb-5 flex flex-wrap items-center gap-4">
        <Segments
          label="Which invoices"
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
          options={[
            { value: "open", name: "To pay" },
            { value: "late", name: "Late" },
            { value: "", name: "All" },
          ]}
        />
        {data && <p>You owe {rupees(data.owed)} altogether.</p>}
      </div>
      {!data ? (
        <Loading error={error} />
      ) : (
        <Rows
          head={["Invoice", "Supplier", "Date", "To pay by", "Total", "Left", ""]}
          right={[4, 5]}
          empty="No invoices here."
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
      <PageHead title="Write down an invoice" />
      <div className="grid max-w-3xl gap-6">
        <details open={Boolean(text)}>
          <summary className="min-h-11 py-2 font-medium">Paste the text of the invoice</summary>
          <label htmlFor="pasted" className="mb-1 block text-quiet">
            Copy it from the email or PDF. The fields below are filled in for you to check.
          </label>
          <textarea id="pasted" rows={6} className="control mb-2" value={text} onChange={(event) => setText(event.target.value)} />
          <Button disabled={!text.trim() || read.isPending} onClick={() => read.mutate()}>
            Fill in the fields
          </Button>
          <Problem error={read.error} />
        </details>
        <Form key={JSON.stringify(found)} className="grid gap-5" onSubmit={(values) => save.mutate(values)}>
          {found && <p className="text-accent">Check every field before you save. Empty ones were not found.</p>}
          <SupplierPick suppliers={stock.data.suppliers} value={delivery?.supplier_id ?? found?.supplier_id ?? ""} error={save.error} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Invoice number" name="number" maxLength={60} autoComplete="off" defaultValue={found?.number} error={save.error} />
            <Field label="Date of the invoice" name="day" type="date" defaultValue={found ? (found.day ?? "") : iso(new Date())} error={save.error} />
            <MoneyField label="Total with GST" name="total" defaultValue={inRupees(found?.total ?? delivery?.value)} error={save.error} />
            <MoneyField label="GST in it" name="gst" defaultValue={inRupees(found?.gst)} error={save.error} />
            <Field label="To pay by (optional)" name="due" type="date" defaultValue={found?.due ?? ""} error={save.error} />
            <Field label="Note (optional)" name="note" maxLength={300} autoComplete="off" error={save.error} />
          </div>
          {delivery && <p className="text-quiet">For delivery {delivery.id}, {rupees(delivery.value)} of goods.</p>}
          <Problem error={save.error} />
          <div className="flex gap-2">
            <Button type="submit" kind="main" disabled={save.isPending}>
              Save
            </Button>
            <Button onClick={() => go(-1)}>Back</Button>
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
      <PageHead title={`Invoice ${data.number}`}>{invoiceMark(data)}</PageHead>
      <p>{data.supplier}</p>
      <p className="text-4xl font-semibold">{rupees(data.left)} left to pay</p>
      <div className="mt-2 mb-8 grid gap-1 text-quiet">
        <p>
          {rupees(data.total)} on {dayName(data.day)}
          {data.gst > 0 && `, with ${rupees(data.gst)} GST`}
          {data.due && `. To pay by ${dayName(data.due)}`}
        </p>
        {data.went_back > 0 && <p>{rupees(data.went_back)} came off for goods that went back.</p>}
        {data.credit > 0 && <p>{data.supplier} owes you {rupees(data.credit)} for goods that went back. You can pay with it.</p>}
        {data.note && <p>“{data.note}”</p>}
        {data.is_cancelled && <p className="text-bad">Cancelled: {data.cancel_reason}</p>}
        {data.deliveries.map((delivery) => (
          <p key={delivery.id}>
            <Link to={`/buying/deliveries/${delivery.id}`} className={underlined}>
              Delivery {delivery.id}, {dayName(delivery.day)}
            </Link>
            , {rupees(delivery.value)} of goods
            {data.deliveries.length === 1 && delivery.value !== data.total && <span className="text-accent"> (the invoice says {rupees(Math.abs(data.total - delivery.value))} {data.total > delivery.value ? "more" : "less"})</span>}
          </p>
        ))}
      </div>
      <Section title="Payments">
        <Rows
          head={["Day", "How", "Amount", "Reference", "By", ""]}
          right={[2]}
          empty="Nothing is paid yet."
          rows={data.payments.map((payment) => [
            dayName(payment.day),
            payment.way_name,
            rupees(payment.amount),
            payment.reference,
            payment.by.name,
            !payment.is_undone && (
              <button type="button" className="text-accent underline" onClick={() => setOpen(payment.id)}>
                Take back
              </button>
            ),
          ])}
        />
      </Section>
      <div className="flex flex-wrap gap-2">
        {data.left > 0 && (
          <Button kind="main" onClick={() => setOpen("pay")}>
            Write down a payment
          </Button>
        )}
        {!data.is_cancelled && !data.paid && !data.went_back && (
          <Button kind="danger" onClick={() => setOpen("cancel")}>
            Cancel the invoice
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
    <Dialog title={`Pay ${invoice.supplier}`} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <MoneyField label="Amount" name="amount" defaultValue={inRupees(invoice.left)} error={save.error} hint={`${rupees(invoice.left)} is left. You can pay a part.`} />
        <Choice label="How" name="way" error={save.error}>
          {invoice.ways.toSorted((a, b) => Number(b.value === "bank") - Number(a.value === "bank")).map((way) => (
            <option key={way.value} value={way.value}>
              {way.name}
            </option>
          ))}
        </Choice>
        <Field label="Paid on" name="day" type="date" max={iso(new Date())} defaultValue={iso(new Date())} error={save.error} />
        <Field label="Reference (optional)" name="reference" maxLength={120} autoComplete="off" error={save.error} />
        <p className="text-quiet">This only writes it down. Pay them the way you always do.</p>
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label="Save the payment" />
      </Form>
    </Dialog>
  );
}

function InvoiceWhy({ invoice, payment, onClose }: { invoice: Invoice; payment: number | null; onClose: () => void }) {
  const [key] = useState(newKey);
  const save = useAct(({ reason }: Record<string, string>) => (payment ? post(`stock/invoice-payments/${payment}/take-back`, { key, reason }) : post(`stock/invoices/${invoice.id}/cancel`, { reason })), onClose);
  return (
    <Dialog title={payment ? "Take this payment back" : "Cancel this invoice"} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label="Why" name="reason" maxLength={300} autoComplete="off" error={save.error} hint={payment ? "The wrong payment stays in the list, with one below zero beside it." : undefined} />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} kind="danger" label={payment ? "Take it back" : "Cancel the invoice"} />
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
      <Tabs title="Offers">
        <Button kind="main" onClick={() => setOpen(true)}>
          Note an offer
        </Button>
      </Tabs>
      <p className="mb-6 max-w-3xl text-quiet">Note what several suppliers ask for the same things, compare, and accept one. It becomes a draft order.</p>
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          <Problem error={accept.error ?? close.error} />
          {items.length > 0 && data.length > 1 && (
            <Section title="Compared, for one unit">
              <Rows
                head={["Item", ...data.map((offer) => offer.supplier)]}
                right={data.map((_, i) => i + 1)}
                rows={items.map((item) => {
                  const prices = data.map((offer) => (offer.is_late ? undefined : offer.lines.find((line) => line.item_id === item.item_id)?.each));
                  const best = Math.min(...prices.flatMap((price) => (price === undefined ? [] : [Number(price)])));
                  return [`${item.item}, 1 ${item.stock_unit}`, ...prices.map((price, i) => (price === undefined ? "" : <span key={i} className={Number(price) === best ? "font-semibold text-good" : ""}>{cost(price)}{Number(price) === best && " lowest"}</span>))];
                })}
              />
            </Section>
          )}
          {!data.length && <p className="text-quiet">No offers are open.</p>}
          <ul className="grid gap-3 md:grid-cols-2">
            {data.map((offer) => (
              <li key={offer.id} className="rounded-lg border border-line bg-panel px-4 py-3">
                <p className="font-semibold">{offer.supplier}</p>
                <p className={offer.is_late ? "text-bad" : "text-quiet"}>{offer.holds_until ? `${offer.is_late ? "Held" : "Holds"} until ${dayName(offer.holds_until)}` : "No end date"}</p>
                <ul className="my-2 list-inside list-disc">
                  {offer.lines.map((line) => (
                    <li key={line.id}>
                      {amount(line.amount, line.unit)} {line.item} at {rupees(line.price!)} a {line.unit}
                    </li>
                  ))}
                </ul>
                {offer.note && <p>“{offer.note}”</p>}
                <div className="mt-3 flex gap-2">
                  {!offer.is_late && (
                    <Button kind="main" disabled={accept.isPending} onClick={() => accept.mutate(offer.id)}>
                      Accept
                    </Button>
                  )}
                  <Button disabled={close.isPending} onClick={() => close.mutate(offer.id)}>
                    Close it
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
    <Dialog title="Note an offer" wide onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <SupplierPick key={stock.data?.suppliers.length} suppliers={stock.data?.suppliers ?? []} value="" error={save.error} />
        <Lines lines={lines} items={(stock.data?.items ?? []).filter((item) => !item.is_made && !lines.some((line) => line.item.id === item.id))} onChange={setLines} more={priceField} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Holds until (optional)" name="holds_until" type="date" error={save.error} />
          <Field label="Note (optional)" name="note" maxLength={300} autoComplete="off" error={save.error} />
        </div>
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending || !lines.length} label="Save" />
      </Form>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- suppliers */

type Supplier = { id: number; name: string; contact: string; phone: string; email: string; address: string; gstin: string; notes: string; is_active: boolean; orders: number; spent: number; on_time: number | null; days: number | null; owed: number; credit: number };

export function SuppliersScreen() {
  const { data, error } = useLive<Supplier[]>("suppliers");
  const [open, setOpen] = useState<Supplier | "new" | null>(null);
  return (
    <>
      <Tabs title="Suppliers">
        <Button kind="main" onClick={() => setOpen("new")}>
          Add a supplier
        </Button>
      </Tabs>
      {!data ? (
        <Loading error={error} />
      ) : (
        <Rows
          head={["Supplier", "Orders", "Bought for", "On time", "Takes", "You owe", "They owe"]}
          right={[1, 2, 3, 4, 5, 6]}
          empty="No suppliers yet."
          rows={data.map((one) => [
            <span key="name">
              <button type="button" className={`font-medium ${underlined}`} onClick={() => setOpen(one)}>
                {one.name}
              </button>{" "}
              {!one.is_active && <Mark tone="quiet">Switched off</Mark>}
              <span className="block text-base text-quiet">{[one.contact, one.phone].filter(Boolean).join(", ")}</span>
            </span>,
            one.orders || "",
            one.spent ? rupees(one.spent) : "",
            one.on_time === null ? "" : `${one.on_time}%`,
            one.days === null ? "" : `${num(one.days)} days`,
            one.owed ? rupees(one.owed) : "",
            one.credit ? rupees(one.credit) : "",
          ])}
        />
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
    <Dialog title={supplier?.name ?? "Add a supplier"} wide onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <div className="grid gap-4 sm:grid-cols-2">
          {field("name", "Name", { maxLength: 120 })}
          {field("contact", "Person to talk to", { maxLength: 120 })}
          {field("phone", "Phone", { type: "tel" })}
          {field("email", "Email", { type: "email" })}
          {field("gstin", "GSTIN", { maxLength: 15 })}
          {field("address", "Address", { maxLength: 300 })}
        </div>
        {field("notes", "Notes", { maxLength: 500 })}
        {supplier && <Check name="is_active" label="In use" hint="Switch it off instead of deleting it. Its orders and invoices stay." defaultChecked={supplier.is_active} />}
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label="Save" />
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
      <Tabs title="Price check" />
      <PeriodPicker value={period} onChange={setPeriod} error={error} />
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          <Section title="What each delivery cost">
            <p className="mb-3 text-quiet">For one unit. A price stands out when it rose more than {Number(data.percent)}% against the order or the time before.</p>
            <Rows
              head={["Item", "Day", "Supplier", "Ordered", "Paid", "Time before", "Rise"]}
              right={[3, 4, 5, 6]}
              empty="Nothing came in with a price in this time."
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
          <Section title="Goods against their invoice">
            <Rows
              head={["Invoice", "Supplier", "Goods", "Invoice", "Difference"]}
              right={[2, 3, 4]}
              empty="No invoice of this time is linked to a delivery."
              rows={data.invoices.map((row) => [
                <Link key="number" to={`/buying/invoices/${row.id}`} className={`font-medium ${underlined}`}>
                  {row.number}
                </Link>,
                row.supplier,
                rupees(row.goods),
                rupees(row.total),
                row.difference ? <span key="more" className="text-bad">{row.difference > 0 ? "+" : ""}{rupees(row.difference)}</span> : "Same",
              ])}
            />
          </Section>
        </>
      )}
    </>
  );
}
