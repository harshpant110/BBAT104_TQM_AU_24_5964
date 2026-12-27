import { ArrowLeft, ClipboardPaste, MoreHorizontal, Plus, Trash2, TriangleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useAct, useLive } from "../live";
import { amount, type Bought, code, dayBefore, type Named, newBought, num, query, Slot, StockPage, unitName, useStock } from "../stock";
import { say, sayWhy } from "../toast";
import { Button, Card, Dialog, dayName, Foot, Form, inRupees, Mark, Menu, MenuItem, Problem, paise, post, Rows, rupees, Skeleton, type Tone } from "../ui";
import { dateOf, t } from "../words";
import { PayButtons } from "./OrderDialog";
import { Nothing, Waiting } from "./StockLists";

/* From the kitchen's wish to the paid invoice: orders, goods in, requests, offers, invoices, goods sent back, and prices compared. */

type Goods = {
  id: number;
  item_id: number;
  item: string;
  stock_unit: string;
  amount: string;
  unit: string;
  in_stock_unit: string;
  price: number | null;
  value: number | null;
};
type Purchase = {
  id: number;
  supplier_id: number;
  supplier: string;
  status: "draft" | "sent" | "partly" | "received" | "cancelled";
  made_by: Named;
  made_at: string;
  items: number;
  value: number | null;
};
type PurchaseFull = Purchase & {
  lines: (Goods & { received: string; place_id: number | null })[];
  deliveries: { id: number; day: string; by: Named; items: number }[];
};

const STATES: Record<Purchase["status"], [string, Tone]> = {
  draft: [t("Draft"), "plain"],
  sent: [t("Sent"), "quiet"],
  partly: [t("Partially received"), "quiet"],
  received: [t("Received"), "accent"],
  cancelled: [t("Cancelled"), "bad"],
};
const State = ({ status }: { status: Purchase["status"] }) => <Mark tone={STATES[status][1]}>{STATES[status][0]}</Mark>;

/** A list on one card with a head and a button, the way all three lists of the procurement page stand. */
const Block = ({ title, about, side, children }: { title: string; about: string; side: ReactNode; children: ReactNode }) => (
  <Card className="gap-4! overflow-hidden px-0!">
    <div className="flex items-center justify-between border-b border-border p-4">
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="text-xs text-muted-foreground">{about}</p>
      </div>
      {side}
    </div>
    {children}
  </Card>
);
const Steps = ({ steps, busy }: { steps: [string, () => void][]; busy: boolean }) => (
  <Menu
    label={t("More options")}
    disabled={busy}
    button={<MoreHorizontal className="size-4" />}
    look="inline-flex size-8 items-center justify-center rounded-lg hover:bg-muted"
  >
    {(close) =>
      steps.map(([name, act]) => (
        <MenuItem key={name} onClick={() => (close(), act())}>
          {name}
        </MenuItem>
      ))
    }
  </Menu>
);

export function PurchasesScreen() {
  const go = useNavigate();
  const { data, error } = useLive<{ rows: Purchase[] }>("stock/purchases");
  const [adding, setAdding] = useState(false);
  return (
    <StockPage
      oneLine
      side={
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => go("/inventory/journal?view=new&type=PRODUCTION")}>{t("Manufacturing")}</Button>
          <Button kind="main" size="small" onClick={() => setAdding(true)}>
            {t("New purchase order")}
          </Button>
        </div>
      }
    >
      <Card className="gap-4! overflow-hidden px-0!">
        {!data ? (
          <Waiting error={error} />
        ) : !data.rows.length ? (
          <Nothing title={t("No purchase orders yet")}>{t("Create one to start tracking what you've ordered from suppliers.")}</Nothing>
        ) : (
          <Rows
            bare
            right={[3, 4]}
            head={[t("PO #"), t("Supplier"), t("Status"), t("Items"), t("Total"), t("Created")]}
            rows={data.rows.map((one) => [
              <Link className="font-medium hover:underline" to={`/inventory/purchase-orders/${one.id}`}>
                {code("PO", one.id)}
              </Link>,
              <span className="text-muted-foreground">{one.supplier}</span>,
              <State status={one.status} />,
              one.items,
              one.value == null ? "–" : rupees(one.value),
              <span className="text-muted-foreground">{dayName(dateOf(one.made_at))}</span>,
            ])}
            onRow={(i) => go(`/inventory/purchase-orders/${data.rows[i]!.id}`)}
          />
        )}
      </Card>
      {adding && <BuyDialog what="order" onClose={() => setAdding(false)} />}
    </StockPage>
  );
}

const WRITES = {
  order: {
    title: t("New purchase order"),
    items: t("Items"),
    price: t("Cost/unit"),
    save: t("Create purchase order"),
    busy: t("Creating…"),
    done: (id: number) => t("{code} created", { code: code("PO", id) }),
    path: "stock/purchases",
  },
  request: {
    title: t("New purchase request"),
    items: t("Items"),
    price: "",
    save: t("Create request"),
    busy: t("Creating…"),
    done: (id: number) => t("{code} created", { code: code("PR", id) }),
    path: "stock/wanted",
  },
  offer: {
    title: t("Record a supplier quotation"),
    items: t("Items quoted"),
    price: t("Price/unit"),
    save: t("Save quotation"),
    busy: t("Saving…"),
    done: (id: number) => t("{code} recorded", { code: code("Q", id) }),
    path: "stock/offers",
  },
};
const SupplierPick = ({ value, onChange }: { value: string; onChange: (id: string) => void }) => {
  const { data: stock } = useStock();
  return (
    <Slot label={t("Supplier")}>
      <select className={`control w-fit! ${value ? "" : "text-muted-foreground"}`} required value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{t("Select a supplier")}</option>
        {stock?.suppliers.map((one) => (
          <option key={one.id} value={one.id}>
            {one.name}
          </option>
        ))}
      </select>
    </Slot>
  );
};

/** An order, a request or an offer: items with amounts, and prices where they belong. */
function BuyDialog({ what, onClose }: { what: keyof typeof WRITES; onClose: () => void }) {
  const { data: stock } = useStock();
  const words = WRITES[what];
  const [key] = useState(() => crypto.randomUUID());
  const [supplier, setSupplier] = useState("");
  const [rows, setRows] = useState([newBought()]);
  const save = useAct(
    ({ note }: Record<string, string>) =>
      post<{ id: number }>(words.path, {
        ...(what === "request" ? { key } : { supplier_id: Number(supplier) }),
        note: note ?? "",
        lines: rows.map((row) => ({ item_id: Number(row.item), amount: row.amount, price: words.price ? paise(row.price) : null })),
      }),
    ({ id }) => (say(words.done(id)), onClose()),
  );
  const change = (row: Bought, more: Partial<Bought>) => setRows(rows.map((one) => (one === row ? { ...row, ...more } : one)));
  const isWhole =
    (what === "request" || supplier) &&
    rows.length > 0 &&
    rows.every((row) => row.item && Number(row.amount) > 0 && (!words.price || paise(row.price) != null));
  const number = (row: Bought, name: "amount" | "price", hint: string, width: string) => (
    <input
      className={`control shrink-0 ${width}`}
      inputMode="decimal"
      aria-label={hint}
      placeholder={hint}
      value={row[name]}
      onChange={(event) => change(row, { [name]: event.target.value })}
    />
  );
  return (
    <Dialog size="large" title={words.title} onClose={onClose}>
      <Form onSubmit={(data) => save.mutate(data)}>
        <div className="mb-4 flex flex-col gap-4">
          {what !== "request" && <SupplierPick value={supplier} onChange={setSupplier} />}
          <div role="group" aria-label={words.items} className="flex flex-col gap-2">
            <span className="leading-none font-medium">{words.items}</span>
            {rows.map((row) => (
              <div key={row.key} className={`flex items-center gap-2 ${words.price ? "max-sm:flex-wrap" : ""}`}>
                <select
                  className={`control min-w-0 flex-1 ${words.price ? "max-sm:basis-full" : ""} ${row.item ? "" : "text-muted-foreground"}`}
                  aria-label={t("Ingredient")}
                  value={row.item}
                  onChange={(event) => change(row, { item: event.target.value })}
                >
                  <option value="">{t("Ingredient")}</option>
                  {stock?.items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({unitName(item.unit)})
                    </option>
                  ))}
                </select>
                {number(row, "amount", t("Qty"), words.price ? "w-20!" : "w-24!")}
                {words.price && number(row, "price", words.price, "w-24!")}
                <Button
                  kind="ghost"
                  size="icon"
                  aria-label={t("Remove row")}
                  disabled={rows.length < 2}
                  onClick={() => setRows(rows.filter((one) => one !== row))}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))}
            <Button size="small" className="w-fit gap-1" onClick={() => setRows([...rows, newBought()])}>
              <Plus className="size-4" /> {t("Add item")}
            </Button>
          </div>
          {what === "request" && (
            <Slot label={t("Notes")}>
              <input name="note" className="control" placeholder={t("Optional")} />
            </Slot>
          )}
          {what === "order" && (
            <div className="flex items-center justify-between border-t border-border pt-3">
              <span className="text-muted-foreground">{t("Total")}</span>
              <b className="font-semibold">{rupees(rows.reduce((all, row) => all + Math.round((Number(row.amount) || 0) * (paise(row.price) ?? 0)), 0))}</b>
            </div>
          )}
          <Problem error={save.error} />
        </div>
        <Foot>
          <Button type="submit" kind="main" disabled={!isWhole || save.isPending}>
            {save.isPending ? words.busy : words.save}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

export function PurchaseScreen() {
  const { purchaseId } = useParams();
  const go = useNavigate();
  const { data, error } = useLive<PurchaseFull>(`stock/purchases/${purchaseId}`);
  const [receiving, setReceiving] = useState(false);
  const move = useAct(
    (to: "sent" | "cancelled") => post<PurchaseFull>(`stock/purchases/${purchaseId}/move`, { to }),
    ({ status }) => say(status === "sent" ? t("Marked as sent to supplier") : t("Purchase order cancelled")),
  );
  if (!data) return error ? <Problem error={error} /> : <Skeleton className="h-96 rounded-2xl!" />;
  const step = (to: "sent" | "cancelled") => move.mutate(to, { onError: sayWhy });
  return (
    <div className="flex flex-col gap-6 text-sm">
      <div>
        <Link to="/inventory/purchase-orders" className="flex w-fit items-center gap-1 text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-3.5" /> {t("Purchase orders")}
        </Link>
        <div className="mt-2 flex items-center gap-3">
          <h1 className="text-[32px] leading-tight font-semibold tracking-tight">{code("PO", data.id)}</h1>
          <State status={data.status} />
        </div>
        <p className="text-muted-foreground">
          {t("{supplier} · created by {name} on {day}", { supplier: data.supplier, name: data.made_by.name, day: dayName(dateOf(data.made_at)) })}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {data.status === "draft" && (
          <Button kind="main" size="small" disabled={move.isPending} onClick={() => step("sent")}>
            {t("Mark as sent")}
          </Button>
        )}
        {["sent", "partly"].includes(data.status) && (
          <Button kind="main" size="small" onClick={() => setReceiving(true)}>
            {t("Receive items")}
          </Button>
        )}
        {data.status !== "cancelled" && (
          <Button size="small" onClick={() => go(`/inventory/journal?view=new&type=PRODUCTION&order=${data.id}`)}>
            {t("Manufacturing")}
          </Button>
        )}
        {["draft", "sent"].includes(data.status) && (
          <Button size="small" disabled={move.isPending} onClick={() => step("cancelled")}>
            {t("Cancel order")}
          </Button>
        )}
      </div>
      <Card className="gap-4! overflow-hidden px-0!">
        <Rows
          bare
          right={[1, 2, 3, 4]}
          head={[t("Ingredient"), t("Ordered"), t("Received"), t("Cost / unit"), t("Line total")]}
          rows={data.lines.map((line) => [
            <b className="font-medium">{line.item}</b>,
            amount(line.in_stock_unit, line.stock_unit),
            amount(line.received, line.stock_unit),
            line.price == null ? "–" : line.unit === line.stock_unit ? rupees(line.price) : `${rupees(line.price)} / ${unitName(line.unit)}`,
            line.value == null ? "–" : rupees(line.value),
          ])}
        />
        <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-3">
          <span className="text-muted-foreground">{t("Total")}</span>
          <b className="font-semibold">{data.value == null ? "–" : rupees(data.value)}</b>
        </div>
      </Card>
      {data.deliveries.length > 0 && (
        <Card className="gap-3! px-5!">
          <h2 className="text-lg font-medium">{t("Goods receipts")}</h2>
          <div className="flex flex-col divide-y divide-border">
            {data.deliveries.map((one) => (
              <div key={one.id} className="flex items-center justify-between py-2.5">
                <div className="flex flex-col">
                  <b className="font-medium">{code("GRN", one.id)}</b>
                  <span className="text-xs text-muted-foreground">{t("Received by {name} on {day}", { name: one.by.name, day: dayName(one.day) })}</span>
                </div>
                <span className="text-muted-foreground">{t("{count} line item(s)", { count: one.items })}</span>
              </div>
            ))}
          </div>
        </Card>
      )}
      {receiving && <ReceiveDialog order={data} onClose={() => setReceiving(false)} />}
    </div>
  );
}

/** What came in. A line left at nothing did not come yet. */
function ReceiveDialog({ order, onClose }: { order: PurchaseFull; onClose: () => void }) {
  const { data: stock } = useStock();
  const [key] = useState(() => crypto.randomUUID());
  const [rows, setRows] = useState(() =>
    order.lines
      .filter((line) => Number(line.received) < Number(line.in_stock_unit))
      .map((line) => {
        const left = (Number(line.in_stock_unit) - Number(line.received)) * (Number(line.amount) / Number(line.in_stock_unit)); // in the unit it was ordered in
        return { line, left, amount: String(Math.round(left * 1000) / 1000), price: inRupees(line.price), use_by: "" };
      }),
  );
  const here = rows.filter((row) => Number(row.amount) > 0);
  const save = useAct(
    () =>
      post("stock/deliveries", {
        key,
        purchase_id: order.id,
        lines: here.map(({ line, ...row }) => ({
          item_id: line.item_id,
          order_line_id: line.id,
          unit: line.unit,
          amount: row.amount,
          price: paise(row.price),
          use_by: row.use_by || null,
          place_id: stock?.items.find((item) => item.id === line.item_id)?.place_id ?? null,
        })),
      }),
    () => (say(t("Goods receipt recorded, stock updated")), onClose()),
  );
  return (
    <Dialog size="large" title={t("Receive against {code}", { code: code("PO", order.id) })} onClose={onClose}>
      <Form onSubmit={() => save.mutate()}>
        <div className="mb-4 flex flex-col gap-4">
          <p className="text-muted-foreground">
            {t("Enter what actually arrived: quantity and cost can differ from what was ordered. Give an expiry date to have the batch watched.")}
          </p>
          {rows.map((row) => {
            const field = (name: "amount" | "price" | "use_by", label: string, more: object) => (
              <label className="flex flex-col gap-1 text-xs font-medium">
                {label}
                <input
                  className="control text-sm font-normal"
                  value={row[name]}
                  onChange={(event) => setRows(rows.map((one) => (one === row ? { ...row, [name]: event.target.value } : one)))}
                  {...more}
                />
              </label>
            );
            return (
              <div key={row.line.id} role="group" aria-label={row.line.item} className="rounded-lg border border-border p-3">
                <div className="mb-2 flex items-center justify-between font-medium">
                  <span>{row.line.item}</span>
                  <span className="text-xs text-muted-foreground">{t("{amount} outstanding", { amount: amount(row.left, row.line.unit) })}</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {field("amount", t("Qty received"), { inputMode: "decimal" })}
                  {field("price", t("Cost / unit"), { inputMode: "decimal" })}
                  {field("use_by", t("Expiry (optional)"), { type: "date" })}
                </div>
              </div>
            );
          })}
          <Problem error={save.error} />
        </div>
        <Foot>
          <Button type="submit" kind="main" disabled={!here.length || here.some((row) => paise(row.price) == null) || save.isPending}>
            {save.isPending ? t("Recording…") : t("Record goods receipt")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- requests, offers and invoices

type Request = { id: number; status: "waiting" | "approved" | "refused" | "ordered"; asked_by: Named; lines: unknown[] };
type Offer = { id: number; supplier: string; is_active: boolean; purchase_id: number | null; lines: unknown[] };
type Invoice = {
  id: number;
  supplier_id: number;
  supplier: string;
  number: string;
  day: string;
  total: number;
  paid: number;
  went_back: number;
  left: number;
  is_cancelled: boolean;
};
type InvoiceFull = Invoice & {
  credit: number;
  payments: { id: number; amount: number; way_name: string; day: string; reference: string; is_undone: boolean }[];
};
const ASKED = { waiting: t("Pending approval"), approved: t("Approved"), refused: t("Rejected"), ordered: t("Converted") };

export function ProcurementScreen() {
  const [adding, setAdding] = useState<"request" | "offer" | "invoice" | null>(null);
  const [paying, setPaying] = useState<Invoice | null>(null);
  const [seen, setSeen] = useState<number | null>(null);
  const requests = useLive<{ rows: Request[] }>("stock/wanted");
  const offers = useLive<Offer[]>("stock/offers");
  const invoices = useLive<{ rows: Invoice[] }>("stock/invoices");
  const decide = useAct(({ id, approve }: { id: number; approve: boolean }) => post(`stock/wanted/${id}/decide`, { approve }));
  const settle = useAct(
    ({ id, how }: { id: number; how: "accept" | "close" }) => post<{ id?: number }>(`stock/offers/${id}/${how}`, {}),
    ({ id }) => id && say(t("{code} was made from this quotation", { code: code("PO", id) })),
  );
  const why = { onError: sayWhy };
  const add = (what: typeof adding, name: string) => (
    <Button kind="main" size="small" onClick={() => setAdding(what)}>
      {name}
    </Button>
  );
  const grey = (text: ReactNode) => <span className="text-muted-foreground">{text}</span>;
  return (
    <StockPage>
      <Block title={t("Purchase requests")} about={t("Staff-raised requests, awaiting approval before a PO is cut")} side={add("request", t("New request"))}>
        {!requests.data ? (
          <Waiting rows={3} className="h-10" error={requests.error} />
        ) : !requests.data.rows.length ? (
          <Nothing title={t("No purchase requests yet")}>{t("Staff can raise a request here before a purchase order is cut.")}</Nothing>
        ) : (
          <Rows
            bare
            right={[3, 4]}
            head={[t("Request #"), t("Requested by"), t("Status"), t("Items"), ""]}
            rows={requests.data.rows.map((one) => [
              <b className="font-medium">{code("PR", one.id)}</b>,
              grey(one.asked_by.name),
              <Mark>{ASKED[one.status]}</Mark>,
              one.lines.length,
              one.status === "waiting" && (
                <Steps
                  busy={decide.isPending}
                  steps={[
                    [t("Move to {code}", { code: ASKED.approved }), () => decide.mutate({ id: one.id, approve: true }, why)],
                    [t("Move to {code}", { code: ASKED.refused }), () => decide.mutate({ id: one.id, approve: false }, why)],
                  ]}
                />
              ),
            ])}
          />
        )}
      </Block>
      <Block title={t("Supplier quotations")} about={t("Compare prices across suppliers before ordering")} side={add("offer", t("New quotation"))}>
        {!offers.data ? (
          <Waiting rows={3} className="h-10" error={offers.error} />
        ) : !offers.data.length ? (
          <Nothing title={t("No quotations recorded yet")}>{t("Log a supplier's quoted price to compare it against others for the same ingredient.")}</Nothing>
        ) : (
          <Rows
            bare
            right={[3, 4]}
            head={[t("Quote #"), t("Supplier"), t("Status"), t("Items"), ""]}
            rows={offers.data.map((one) => [
              <b className="font-medium">{code("Q", one.id)}</b>,
              grey(one.supplier),
              <Mark>{one.is_active ? t("Received") : one.purchase_id ? t("Accepted") : t("Rejected")}</Mark>,
              one.lines.length,
              one.is_active && (
                <Steps
                  busy={settle.isPending}
                  steps={[
                    [t("Mark {code}", { code: t("Accepted") }), () => settle.mutate({ id: one.id, how: "accept" }, why)],
                    [t("Mark {code}", { code: t("Rejected") }), () => settle.mutate({ id: one.id, how: "close" }, why)],
                  ]}
                />
              ),
            ])}
          />
        )}
      </Block>
      <Block title={t("Vendor invoices")} about={t("Track what suppliers have billed and what's been paid")} side={add("invoice", t("New invoice"))}>
        {!invoices.data ? (
          <Waiting rows={3} className="h-10" error={invoices.error} />
        ) : !invoices.data.rows.length ? (
          <Nothing title={t("No vendor invoices yet")}>{t("Add an invoice a supplier has billed you to start tracking payments against it.")}</Nothing>
        ) : (
          <Rows
            bare
            right={[3, 4, 5]}
            head={[t("Invoice #"), t("Supplier"), t("Status"), t("Total"), t("Paid"), ""]}
            rows={invoices.data.rows.map((one) => [
              <button type="button" className="font-medium" title={t("Payments")} onClick={() => setSeen(one.id)}>
                {one.number}
              </button>,
              grey(one.supplier),
              <Paid invoice={one} />,
              rupees(one.total),
              rupees(one.paid + one.went_back),
              one.left > 0 && (
                <Button size="small" onClick={() => setPaying(one)}>
                  {t("Record payment")}
                </Button>
              ),
            ])}
          />
        )}
      </Block>
      {adding === "invoice" ? <InvoiceDialog onClose={() => setAdding(null)} /> : adding && <BuyDialog what={adding} onClose={() => setAdding(null)} />}
      {paying && <PayDialog invoice={paying} onClose={() => setPaying(null)} />}
      {seen && <PaymentsDialog id={seen} onClose={() => setSeen(null)} />}
    </StockPage>
  );
}

const Paid = ({ invoice: { is_cancelled, left, total } }: { invoice: Invoice }) =>
  is_cancelled ? (
    <Mark tone="bad">{t("Cancelled")}</Mark>
  ) : left <= 0 ? (
    <Mark tone="accent">{t("Paid")}</Mark>
  ) : left < total ? (
    <Mark>{t("Partially paid")}</Mark>
  ) : (
    <Mark tone="quiet">{t("Unpaid")}</Mark>
  );

type Read = { supplier_id: number | null; number: string; day: string | null; due: string | null; total: number | null; gst: number | null };
type Received = { id: number; supplier_id: number | null; invoice_id: number | null; day: string; value: number };
function InvoiceDialog({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState("");
  const [about, setAbout] = useState({ supplier: "", number: "", day: dayBefore(0), due: "", total: "", gst: "" });
  const [goods, setGoods] = useState<number[]>([]);
  const set = (more: Partial<typeof about>) => setAbout({ ...about, ...more });
  const { data: came } = useLive<{ rows: Received[] }>(`stock/deliveries?supplier_id=${about.supplier}`, { on: Boolean(about.supplier) });
  const open = came?.rows.filter((one) => !one.invoice_id) ?? [];
  const read = useAct(
    () => post<Read>("stock/invoices/read", { text }),
    (found) =>
      set({
        supplier: found.supplier_id ? String(found.supplier_id) : about.supplier,
        number: found.number || about.number,
        day: found.day ?? about.day,
        due: found.due ?? about.due,
        total: inRupees(found.total) || about.total,
        gst: inRupees(found.gst) || about.gst,
      }),
  );
  const save = useAct(
    () =>
      post("stock/invoices", {
        supplier_id: Number(about.supplier),
        number: about.number.trim(),
        day: about.day,
        due: about.due || null,
        total: paise(about.total),
        gst: paise(about.gst) ?? 0,
        delivery_ids: goods,
      }),
    () => (say(t("{number} added", { number: about.number })), onClose()),
  );
  const missing =
    read.data &&
    [
      !read.data.supplier_id && t("The supplier was not recognised."),
      !read.data.number && t("No invoice number was found."),
      !read.data.day && t("No invoice date was found."),
      !read.data.total && t("No total was found."),
    ].filter(Boolean);
  const field = (name: keyof typeof about, label: string, more: object = {}) => (
    <Slot label={label}>
      <input className="control" value={about[name]} onChange={(event) => set({ [name]: event.target.value })} {...more} />
    </Slot>
  );
  return (
    <Dialog title={t("Add a vendor invoice")} onClose={onClose}>
      <Form onSubmit={() => save.mutate()}>
        <div className="mb-4 flex flex-col gap-4">
          <div className="flex flex-col gap-2 rounded-lg border border-dashed border-border p-3">
            <label htmlFor="pasted" className="flex items-center gap-1.5 leading-none font-medium">
              <ClipboardPaste aria-hidden className="size-3.5" /> {t("Paste invoice text to fill this in (optional)")}
            </label>
            <textarea
              id="pasted"
              autoFocus
              rows={3}
              className="control h-auto! py-2"
              placeholder={t("Invoice No: FF/2026/0457\nDate: 03/11/2026\nGrand Total: ₹ 4,500.00")}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">{t("Copy the text from the PDF or email. Nothing is saved until you add the invoice.")}</p>
              <Button kind="soft" size="small" disabled={!text.trim() || read.isPending} onClick={() => read.mutate(undefined, { onError: sayWhy })}>
                {read.isPending ? t("Reading…") : t("Read invoice")}
              </Button>
            </div>
            {missing && (
              <div role="status" className={`flex gap-2 rounded-md p-2 text-xs ${missing.length ? "bg-warning/15" : "bg-success/10"}`}>
                {missing.length > 0 && <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-warning" />}
                <div>
                  <p className="font-medium">{missing.length ? t("Please check these fields before saving") : t("Filled in. Please confirm the details.")}</p>
                  {missing.map((one) => (
                    <p key={String(one)}>{one}</p>
                  ))}
                </div>
              </div>
            )}
          </div>
          <SupplierPick value={about.supplier} onChange={(supplier) => (set({ supplier }), setGoods([]))} />
          {field("number", t("Invoice number"), { maxLength: 60 })}
          <div className="grid grid-cols-2 gap-3">
            {field("day", t("Invoice date"), { type: "date" })}
            {field("due", t("Due date"), { type: "date" })}
          </div>
          {field("total", t("Total amount"), { inputMode: "decimal" })}
          <details>
            <summary className="cursor-pointer text-xs text-muted-foreground">{t("More details")}</summary>
            <div className="mt-3 flex flex-col gap-3">
              {field("gst", t("GST in it"), { inputMode: "decimal" })}
              {open.length > 0 && (
                <fieldset className="flex flex-col gap-1.5">
                  <legend className="mb-1.5 font-medium">{t("Goods receipts on this invoice")}</legend>
                  {open.map((one) => (
                    <label key={one.id} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        className="accent-primary"
                        checked={goods.includes(one.id)}
                        onChange={(event) => setGoods(event.target.checked ? [...goods, one.id] : goods.filter((id) => id !== one.id))}
                      />{" "}
                      {code("GRN", one.id)} · {dayName(one.day)} · {rupees(one.value)}
                    </label>
                  ))}
                </fieldset>
              )}
            </div>
          </details>
          <Problem error={save.error} />
        </div>
        <Foot>
          <Button type="submit" kind="main" disabled={!about.supplier || !about.number.trim() || !about.day || !paise(about.total) || save.isPending}>
            {save.isPending ? t("Saving…") : t("Add invoice")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

const PAY_BY = ["cash", "card", "upi", "bank", "wallet", "other"] as const;
function PayDialog({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const { data } = useLive<InvoiceFull>(`stock/invoices/${invoice.id}`);
  const [key] = useState(() => crypto.randomUUID());
  const [way, setWay] = useState<(typeof PAY_BY)[number] | "credit">("cash");
  const [typed, setTyped] = useState(inRupees(invoice.left));
  const pay = useAct(
    ({ reference }: Record<string, string>) => post(`stock/invoices/${invoice.id}/pay`, { key, amount: paise(typed), way, reference }),
    () => (say(t("Payment recorded")), onClose()),
  );
  const sum = paise(typed) ?? 0;
  return (
    <Dialog size="small" title={t("Record a payment")} onClose={onClose}>
      <Form onSubmit={(data) => pay.mutate(data)}>
        <div className="mb-4 flex flex-col gap-4">
          <p className="text-muted-foreground">
            {t("{number}: {left} remaining of {total}", { number: invoice.number, left: rupees(invoice.left), total: rupees(invoice.total) })}
          </p>
          <Slot label={t("Amount")}>
            <input className="control" inputMode="decimal" value={typed} onChange={(event) => setTyped(event.target.value)} />
          </Slot>
          <div className="flex flex-col gap-2">
            <span className="leading-none font-medium">{t("Method")}</span>
            <PayButtons methods={[...PAY_BY, ...(data?.credit ? (["credit"] as const) : [])]} value={way} onChange={(next) => setWay(next as typeof way)} />
          </div>
          {data && data.credit > 0 && (
            <p className="text-xs text-muted-foreground">
              {t("{name} owes you {amount} for goods that went back.", { name: invoice.supplier, amount: rupees(data.credit) })}
            </p>
          )}
          <Slot label={t("Reference")}>
            <input name="reference" className="control" maxLength={120} placeholder={t("UTR / cheque no. (optional)")} />
          </Slot>
          <Problem error={pay.error} />
        </div>
        <Foot>
          <Button type="submit" kind="main" disabled={!(sum > 0) || sum > invoice.left || pay.isPending}>
            {pay.isPending ? t("Recording…") : t("Record payment")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

/** What was paid on an invoice, and the way back from a mistake: the wrong payment stays, with one below zero beside it. */
function PaymentsDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const { data, error } = useLive<InvoiceFull>(`stock/invoices/${id}`);
  const [reason, setReason] = useState("");
  const undo = useAct((payment: number) => post(`stock/invoice-payments/${payment}/take-back`, { key: crypto.randomUUID(), reason }));
  const cancel = useAct(() => post(`stock/invoices/${id}/cancel`, { reason }), onClose);
  const off = reason.trim().length < 3 || undo.isPending || cancel.isPending;
  const canCancel = data && !data.is_cancelled && !data.paid && !data.went_back;
  return (
    <Dialog title={data ? `${data.number} · ${data.supplier}` : t("Payments")} onClose={onClose}>
      {!data ? (
        <Waiting rows={2} error={error} />
      ) : (
        <div className="flex flex-col gap-3">
          {!data.payments.length && <p className="text-muted-foreground">{t("Nothing was paid yet.")}</p>}
          <ul className="divide-y divide-border">
            {data.payments.map((one) => (
              <li key={one.id} className="flex items-center justify-between gap-2 py-2">
                <span>
                  {t(one.way_name)} · {dayName(one.day)}
                  {one.reference && <span className="text-muted-foreground"> · {one.reference}</span>}
                </span>
                <span className="flex items-center gap-2 tabular-nums">
                  {rupees(one.amount)}
                  {!one.is_undone && !data.is_cancelled && (
                    <Button size="small" disabled={off} onClick={() => undo.mutate(one.id)}>
                      {t("Undo")}
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {!data.is_cancelled && (
            <Slot label={t("Reason, to undo a payment or cancel the invoice")}>
              <input className="control" value={reason} onChange={(event) => setReason(event.target.value)} />
            </Slot>
          )}
          <Problem error={undo.error ?? cancel.error} />
          {canCancel && (
            <Foot>
              <Button kind="danger" disabled={off} onClick={() => cancel.mutate()}>
                {t("Cancel invoice")}
              </Button>
            </Foot>
          )}
        </div>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------- goods that go back, and prices

export function ReturnsScreen() {
  const [part, setPart] = useState<"returns" | "prices">("returns");
  return (
    <StockPage>
      <div className="flex gap-2">
        {(
          [
            ["returns", t("Return goods")],
            ["prices", t("Price check")],
          ] as const
        ).map(([value, name]) => (
          <button
            key={value}
            type="button"
            aria-pressed={part === value}
            onClick={() => setPart(value)}
            className={`rounded-full border px-3.5 py-1.5 text-sm transition-colors ${part === value ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:bg-secondary"}`}
          >
            {name}
          </button>
        ))}
      </div>
      {part === "returns" ? <SendBack /> : <Prices />}
    </StockPage>
  );
}

type Receipt = {
  id: number;
  supplier: string;
  day: string;
  lines: (Goods & { went_back: string })[];
  returns: { id: number; value: number; off_invoice: number }[];
};
type GoneBack = {
  id: number;
  day: string;
  supplier: string;
  delivery_id: number;
  reason: string;
  value: number;
  credit: number;
  lines: { item: string; unit: string; amount: string }[];
};
function SendBack() {
  const { data: came } = useLive<{ rows: (Received & { supplier: string })[] }>("stock/deliveries");
  const { data: gone, error } = useLive<GoneBack[]>("stock/returns");
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [id, setId] = useState("");
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState<Record<number, string>>({});
  const [told, setTold] = useState<{ text: string; bad?: boolean } | null>(null);
  const { data: receipt } = useLive<Receipt>(`stock/deliveries/${id}`, { on: Boolean(id) });
  const send = useAct(
    (lines: { line_id: number; amount: string }[]) => post<Receipt>(`stock/deliveries/${id}/send-back`, { key, reason, lines }),
    ({ returns }) => {
      const last = returns.reduce((a, b) => (a.id > b.id ? a : b));
      const credit = last.value - last.off_invoice;
      setTold({
        text: `${t("{code}: {amount} credited", { code: code("RET", last.id), amount: rupees(last.value) }) + (credit > 0 ? t("; {amount} stays as credit with the supplier", { amount: rupees(credit) }) : "")}.`,
      });
      setTyped({});
      setReason("");
      setId("");
      setKey(crypto.randomUUID());
    },
  );
  function submit() {
    const lines = Object.entries(typed)
      .filter(([, value]) => Number(value) > 0)
      .map(([line_id, amount]) => ({ line_id: Number(line_id), amount }));
    if (!receipt || !lines.length || reason.trim().length < 3)
      return setTold({ text: t("Choose a receipt, enter a quantity to return and a reason"), bad: true });
    setTold(null);
    send.mutate(lines, { onError: (error) => setTold({ text: error.message, bad: true }) });
  }
  return (
    <div className="flex flex-col gap-4">
      <Form onSubmit={submit} className="flex flex-col gap-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10">
        <div className="grid gap-3 sm:grid-cols-2">
          <select
            aria-label={t("Goods receipt")}
            className="control h-9! bg-background!"
            value={id}
            onChange={(event) => (setId(event.target.value), setTyped({}))}
          >
            <option value="">{t("Choose the receipt the goods came on…")}</option>
            {came?.rows.map((one) => (
              <option key={one.id} value={one.id}>
                {[code("GRN", one.id), one.supplier, dayName(one.day)].filter(Boolean).join(" · ")}
              </option>
            ))}
          </select>
          <input
            aria-label={t("Reason for the return")}
            className="control"
            placeholder={t("Reason (spoiled, wrong item…)")}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        {receipt && id && (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {receipt.lines.map((line) => (
              <li key={line.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span>
                  <b className="font-medium">{line.item}</b>{" "}
                  <span className="text-muted-foreground">
                    {t("· received {quantity} at {price}", {
                      quantity: amount(line.in_stock_unit, line.stock_unit),
                      price: line.price == null ? "–" : rupees((line.price * Number(line.amount)) / Number(line.in_stock_unit)),
                    })}
                    {Number(line.went_back) > 0 && ` · ${t("{amount} went back", { amount: amount(line.went_back, line.stock_unit) })}`}
                  </span>
                </span>
                <input
                  aria-label={t("Quantity to return of {item}", { item: line.item })}
                  inputMode="decimal"
                  placeholder={t("Return qty")}
                  className="control w-28!"
                  value={typed[line.id] ?? ""}
                  onChange={(event) => setTyped({ ...typed, [line.id]: event.target.value })}
                />
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" kind="main" disabled={send.isPending}>
            {t("Return to supplier")}
          </Button>
          {told && (
            <p role={told.bad ? "alert" : "status"} className={told.bad ? "text-destructive" : "text-success"}>
              {told.text}
            </p>
          )}
        </div>
      </Form>
      <Card className="gap-4! divide-y divide-border px-2!">
        {!gone ? (
          <Waiting rows={1} error={error} />
        ) : (
          !gone.length && <p className="p-6 text-center text-muted-foreground">{t("No goods have been returned to a supplier.")}</p>
        )}
        {gone?.map((one) => (
          <div key={one.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
            <span className="min-w-0">
              <b className="font-medium">{code("RET", one.id)}</b>
              <span className="text-muted-foreground">
                {" "}
                · {[one.supplier, code("GRN", one.delivery_id), dayName(one.day), one.reason].filter(Boolean).join(" · ")}
              </span>
              <span className="block text-xs text-muted-foreground">
                {one.lines.map((line) => `${amount(line.amount, line.unit)} ${line.item}`).join(", ")}
              </span>
            </span>
            <span className="text-end tabular-nums">
              <b className="block font-medium">{rupees(one.value)}</b>
              {one.credit > 0 && <Mark tone="edge">{t("{amount} open credit", { amount: rupees(one.credit) })}</Mark>}
            </span>
          </div>
        ))}
      </Card>
    </div>
  );
}

type Prices = {
  rows: {
    id: number;
    delivery_id: number;
    supplier: string;
    item: string;
    unit: string;
    amount: string;
    ordered: string | null;
    paid: string;
    before: string | null;
  }[];
  invoices: { id: number; number: string; supplier: string; goods: number; total: number; difference: number; deliveries: number[] }[];
};
const rise = (now: number, before: number | null) => (before ? Math.round((1000 * (now - before)) / before) / 10 : null);
const percent = (value: number | null) => (value == null ? "—" : `${value > 0 ? "+" : ""}${value}%`);
const sum = (paise: string | number | null) => (paise == null ? "—" : (Number(paise) / 100).toFixed(2));

function Prices() {
  const [ask, setAsk] = useState({ since: dayBefore(29), until: dayBefore(0) });
  const [limit, setLimit] = useState("5");
  const { data, error } = useLive<Prices>(`stock/price-check?${query(ask)}`, { keep: true });
  const isMuch = (...found: (number | null)[]) => found.some((one) => one != null && one !== 0 && Math.abs(one) >= (Number(limit) || 0));
  const rows =
    data?.rows.map((row) => ({
      ...row,
      toOrder: rise(Number(row.paid), Number(row.ordered) || null),
      toLast: rise(Number(row.paid), Number(row.before) || null),
    })) ?? [];
  const papers = data?.invoices.map((one) => ({ ...one, off: rise(one.total, one.goods) })) ?? [];
  const over = rows.reduce((all, row) => all + (row.ordered ? (Number(row.paid) - Number(row.ordered)) * Number(row.amount) : 0), 0);
  const day = (name: keyof typeof ask, label: string) => (
    <input type="date" className="control w-40!" aria-label={label} value={ask[name]} onChange={(event) => setAsk({ ...ask, [name]: event.target.value })} />
  );
  const table = (heads: string[], lines: { key: number; marked: boolean; cells: ReactNode[] }[]) => (
    <table className="w-full">
      <thead className="text-xs text-muted-foreground">
        <tr>
          {heads.map((head) => (
            <th key={head} className="px-3 py-1.5 text-start font-medium">
              {head}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {lines.map((line) => (
          <tr key={line.key} className={`border-t border-border ${line.marked ? "bg-warning/10" : ""}`}>
            {line.cells.map((cell, i) => (
              <td key={i} className="px-3 py-1.5 tabular-nums">
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {day("since", t("From date"))}
        {day("until", t("To date"))}
        <label className="flex items-center gap-2 text-muted-foreground">
          {t("Flag moves of")}{" "}
          <input
            aria-label={t("Flag threshold percent")}
            inputMode="decimal"
            className="control w-20!"
            value={limit}
            onChange={(event) => setLimit(event.target.value)}
          />{" "}
          {t("% or more")}
        </label>
      </div>
      {!data ? (
        error ? (
          <Problem error={error} />
        ) : (
          <Skeleton className="h-40" />
        )
      ) : (
        <>
          <p className="text-muted-foreground">
            {t("{lines} price moves and {invoices} invoices to look at. Paid {amount}", {
              lines: rows.filter((row) => isMuch(row.toOrder, row.toLast)).length,
              invoices: papers.filter((one) => isMuch(one.off)).length,
              amount: rupees(Math.abs(over)),
            })}{" "}
            {over < 0 ? t("below the order prices.") : t("above the order prices.")}
          </p>
          <Card className="overflow-x-auto px-2!">
            {rows.length ? (
              table(
                [t("Receipt"), t("Supplier"), t("Item"), t("Qty"), t("Order price"), t("Paid"), t("Last price"), t("vs order"), t("vs last")],
                rows.map((row) => ({
                  key: row.id,
                  marked: isMuch(row.toOrder, row.toLast),
                  cells: [
                    code("GRN", row.delivery_id),
                    row.supplier,
                    row.item,
                    amount(row.amount, row.unit),
                    sum(row.ordered),
                    sum(row.paid),
                    sum(row.before),
                    percent(row.toOrder),
                    percent(row.toLast),
                  ],
                })),
              )
            ) : (
              <p className="p-6 text-center text-muted-foreground">{t("No goods were received in this period.")}</p>
            )}
          </Card>
          {papers.length > 0 && (
            <Card className="gap-4! overflow-x-auto px-2!">
              <h3 className="px-3 py-2 text-sm font-medium">{t("Invoice against receipt")}</h3>
              {table(
                [t("Receipt"), t("Invoice"), t("Supplier"), t("Received worth"), t("Invoiced"), t("Difference")],
                papers.map((one) => ({
                  key: one.id,
                  marked: isMuch(one.off),
                  cells: [
                    one.deliveries.map((id) => code("GRN", id)).join(", "),
                    one.number,
                    one.supplier,
                    sum(one.goods),
                    sum(one.total),
                    `${num(one.difference / 100)} (${percent(one.off)})`,
                  ],
                })),
              )}
            </Card>
          )}
        </>
      )}
    </div>
  );
}
