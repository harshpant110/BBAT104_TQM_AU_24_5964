import { said } from "./words";

export type Me = {
  id: number;
  username: string;
  full_name: string;
  phone: string;
  email: string;
  /** Empty until they choose one: then the device decides. */
  language: string;
  theme: string;
  /** Light or dark; empty: as the theme is by itself. */
  theme_mode: string;
  /** When the permissions that the Owner borrowed end. */
  emergency: string | null;
  role: string;
  role_name: string;
  must_change_password: boolean;
  has_pin: boolean;
  /** Signs in with a code from an app as well. */
  two_step: boolean;
  /** Codes on paper that still work. */
  recovery_left: number;
  permissions: string[];
};

export type Session = {
  csrf: string;
  set_up: boolean;
  restaurant: string | null;
  logo: string | null;
  email_reset: boolean;
  idle_seconds: number;
  /** The restaurant's time zone. Every time on the screens is shown in it. */
  zone: string;
  allergen_names: Record<string, string>;
  /** The hour a working day starts at. */
  day_starts_at: number;
  me: Me | null;
  /** A Manager blocked this phone. */
  blocked: boolean;
  /** Set on the sign-in page of a device that several people use: who can come in with a PIN. */
  shared_device: { name: string; people: { id: number; name: string; role_name: string }[] } | null;
};

export type Member = {
  id: number;
  username: string | null;
  full_name: string;
  role: string;
  role_name: string;
  department: number | null;
  is_active: boolean;
  last_sign_in: string | null;
  waiting_for_password: boolean;
  two_step: boolean | null;
  phone: string | null;
  email: string | null;
  can_edit: boolean;
  /** Empty: the limit of the restaurant. */
  discount_percent_limit: string | null;
  discount_amount_limit: number | null;
  /** How many of their rights differ from their role. */
  exceptions: number;
};

export type Team = { members: Member[]; roles: { code: string; name: string }[]; departments: Named[] };
export type NewPassword = { member: Member; temporary_password: string };

export type RoleSettings = {
  permissions: { code: string; group: string; label: string; help: string; allowed: string[]; locked: string[] }[];
  roles: { code: string; name: string; summary: string; permissions: string[]; people: number }[];
};

export type Restaurant = {
  name: string;
  legal_name: string;
  trade_name: string;
  branch_name: string;
  address: string;
  phone: string;
  email: string;
  invoice_footer: string;
  gstin: string;
  gst_status: "none" | "regular" | "composition";
  gst_since: string | null;
  supply_state: string;
  hsn: string;
  states: Record<string, string>;
  gst_rate: string;
  no_kitchen: boolean;
  fast_kitchen: boolean;
  invoice_prefix: string;
};

export type AuditPage = {
  entries: {
    id: number;
    at: string;
    who: string;
    role: string;
    action: string;
    entity: string;
    subject: string;
    reason: string;
    details: Record<string, unknown>;
    address: string | null;
  }[];
  total: number;
  page_size: number;
  entities: string[];
};

export type Person = { id: number; name: string };
export type FoodType = "veg" | "egg" | "non_veg";
export type Option = { id: number; name: string; price: number; is_usual: boolean; allergens: string[]; may_contain: string[] };
export type OptionGroup = { id: number; name: string; pick_min: number; pick_max: number; is_shared: boolean; options: Option[] };
export type Dish = {
  id: number;
  category_id: number;
  name: string;
  description: string;
  /** For a whole portion, or for a kilogram when it is sold by weight. */
  price: number;
  half_price: number | null;
  per_kilo: boolean;
  food_type: FoodType;
  is_available: boolean;
  /** Only to guests: the hours of a dish that is not served all day. */
  served?: [string, string];
  /** When a dish that is sold out comes back by itself. */
  returns_at: string | null;
  photo: string | null;
  photo_thumb?: string | null;
  is_vegan: boolean;
  is_halal: boolean;
  is_gluten_free: boolean;
  calories: number | null;
  /** A set meal comes with everything in `parts`, or the guest picks from them. */
  is_meal: boolean;
  picks_min: number | null;
  picks_max: number | null;
  parts: { dish_id: number; name: string; food_type: FoodType; quantity: number; is_available: boolean; allergens: string[]; may_contain: string[] }[];
  /** 0 says nothing, 3 is very hot. */
  spice: number;
  allergens: string[];
  may_contain: string[];
  option_groups: OptionGroup[];
  gst_rate?: string | null;
  served_from?: string | null;
  served_until?: string | null;
  season_from?: string | null;
  season_until?: string | null;
  course_id?: number | null;
  station_id?: number | null;
  code?: string;
  barcode?: string;
  hsn?: string;
  supply?: "taxable" | "nil" | "exempt" | "outside";
  prep_minutes?: number | null;
  cost_price?: number | null;
};
export type Category = {
  id: number;
  name: string;
  gst_rate?: string | null;
  for_guests?: boolean;
  served_from?: string | null;
  served_until?: string | null;
  dishes: Dish[];
};
export type Named = { id: number; name: string };
/** `no_kitchen`: nothing goes to a kitchen here, orders are only written down. */
export type Menu = { categories: Category[]; courses: Named[]; no_kitchen?: boolean };
export type MenuToEdit = Menu & {
  stations: (Named & { target_minutes: number | null })[];
  /** Questions that many dishes share. */
  groups: (OptionGroup & { dish_ids: number[] })[];
  prices_need_owner: boolean;
  prices_with_gst: boolean;
  prices_waiting: number;
  /** Of the restaurant: for categories and dishes that say nothing else. */
  gst_rate: string;
  hsn: string;
  all_courses: (Named & { position: number; is_active: boolean })[];
};

export type Progress = Record<"waiting" | "later" | "kitchen" | "ready" | "served", number>;
export type TableOrder = {
  id: number;
  number: string;
  guests: number | null;
  opened_at: string;
  opened_by: string;
  /** When something was last ordered, served or asked for. */
  last_at: string;
  progress: Progress;
  total: number;
  bill_asked: boolean;
  is_billed: boolean;
  is_paid: boolean;
  called_at: string | null;
  /** Money from a phone: it needs a person, somebody is at the payment page, or the kitchen gets the order once it is paid. */
  paying: "" | "odd" | "now" | "first";
  /** Phones that joined. */
  phones: number;
};
export const SHAPES = ["square", "round", "long", "booth", "counter", "other"] as const;
export type Shape = (typeof SHAPES)[number];
export type Floor = { name: string; layouts: { id: number; name: string; is_current: boolean }[] };
export type Tables = { now: string; tables: Table[]; floors: Floor[]; waiting: number };
export type Table = {
  id: number;
  name: string;
  /** Shown on the floor plan instead of the number. */
  label: string;
  section: string;
  seats: number;
  notes: string;
  place: { x: number; y: number; width: number; height: number; shape: Shape };
  is_hidden: boolean;
  state: "free" | "busy" | "blocked" | "booked" | "cleaning" | "reserved";
  /** Since when it is in this state, as far as we know. */
  since: string | null;
  hold_note: string;
  waiter: Person | null;
  is_mine: boolean;
  order: TableOrder | null;
  /** Other bills at the same table, after a split. */
  more_orders: TableOrder[];
  /** Until when its guests may order from their phones. */
  guests: { open_until: string; locked: boolean } | null;
  just_paid: boolean;
  /** A phone was held to its tag, and has not ordered yet. */
  tapped: boolean;
  booking: { id: number; starts_at: string; guests: number; status: "asked" | "confirmed" } | null;
};

export type LineStatus = "waiting" | "new" | "accepted" | "cooking" | "ready" | "served" | "cancelled";
export type OrderLine = {
  id: number;
  name: string;
  food_type: FoodType;
  photo?: string | null;
  options: { name: string; price: number }[];
  unit_price: number;
  quantity: number;
  amount: number;
  note: string;
  status: LineStatus;
  cancel_reason: string;
  refused: boolean;
  seat: number | null;
  allergy: string;
  grams: number | null;
  /** The set meal it belongs to. */
  part_of: number | null;
};
export type Talk = {
  id: number;
  kind: "question" | "delay" | "change";
  text: string;
  by: string;
  at: string;
  answer: string;
  answered_by: string;
  answered_at: string | null;
};
export type OrderRow = {
  id: number;
  /** What people call it: 20261224-0003. */
  number: string;
  kind: "dine_in" | "takeaway";
  way: "" | "phone" | "car";
  source: "staff" | "website" | "kiosk" | "software" | "platform";
  /** A guest ordered it on a phone, the website or the kiosk. */
  is_online: boolean;
  /** The delivery app or the software that sent it. */
  came_from: string;
  status: "open" | "closed" | "cancelled";
  place: string;
  table_id: number | null;
  waiter: Person;
  is_mine: boolean;
  opened_at: string;
  closed_at: string | null;
  guests: number | null;
  guest_name: string;
  progress: Progress;
  total: number;
  bill_asked: boolean;
  bill_asked_at: string | null;
  /** A cashier has the bill in hand. */
  bill_taken: boolean;
  /** Since when the first dish waits at the pass. */
  ready_at: string | null;
  /** When the guests called the waiter from their phone. */
  called_at: string | null;
  is_billed: boolean;
  is_paid: boolean;
  split_from: number | null;
};
export type Order = OrderRow & {
  guest_phone: string;
  /** Opens WhatsApp with a message about this order. */
  whatsapp: string;
  /** Only for people who look after customers. */
  customer: { id: number; name: string } | null;
  note: string;
  /** For everybody under "", and for seat 3 under "3". */
  allergies: Record<string, string>;
  joined_into: number | null;
  /** The other bills of the same guests. */
  related: { id: number; status: OrderRow["status"]; is_paid: boolean }[];
  cancel_reason: string;
  can_change: boolean;
  /** Guests at this table may order with their own phones. */
  guests_can_join: boolean;
  tickets: {
    id: number;
    /** The kitchen's number. A ticket that still waits for staff or for a payment has none. */
    number: number | null;
    sent_at: string;
    waits_for: "" | "staff" | "payment" | "course" | "hold" | "time";
    due_at: string | null;
    course: string;
    station: string;
    by_guest: boolean;
    is_priority: boolean;
    on_hold: boolean;
    talks: Talk[];
    lines: OrderLine[];
  }[];
};

export type KitchenTicket = {
  id: number;
  /** The number of the order it belongs to. */
  order: string;
  table_id: number | null;
  number: number;
  place: string;
  /** The table, or Takeaway. */
  where: string;
  guest: string;
  is_online: boolean;
  course: string;
  /** A later course, or held back by the waiter: the kitchen may begin it by itself. */
  waits: boolean;
  is_printed: boolean;
  sent_at: string;
  is_priority: boolean;
  /** Set aside by the kitchen for now. */
  on_hold: boolean;
  /** What the guest wrote about the whole order. */
  note: string;
  /** For everybody at the table. */
  allergy: string;
  station_id: number | null;
  station: string;
  lines: {
    id: number;
    name: string;
    food_type: FoodType;
    quantity: number;
    options: string[];
    note: string;
    status: LineStatus;
    seat: number | null;
    allergy: string;
    meal: string;
  }[];
};
type Took = { tickets: number; minutes: number; late: number };
export type Kitchen = {
  now: string;
  target_minutes: number;
  stations: (Named & { target_minutes: number | null })[];
  /** A new ticket is cooked at once, without accepting it first. */
  starts_at_once: boolean;
  tickets: KitchenTicket[];
  performance: { all: Took | null; stations: (Took & { name: string; target_minutes: number })[] };
  buzzers: { id: number; table_id: number; state: "ready" | "ringing" | "lost"; ticket_id: number | null }[];
  /** What guests ordered and nobody has accepted yet. */
  to_answer: {
    id: number;
    order: string;
    where: string;
    guest: string;
    opened_at: string;
    note: string;
    dishes: { name: string; quantity: number; options: string[]; note: string }[];
  }[];
};

export type Method = "cash" | "upi" | "card" | "bank" | "wallet" | "other" | "online" | "points" | "gift" | "credit" | "deposit";
/** What any UPI app understands: the restaurant and the exact amount. */
export type Upi = { link: string; qr: string; amount: number; to: string; name: string };
export type Approval = {
  id: number;
  kind: string;
  kind_name: string;
  status: "waiting" | "approved" | "rejected" | "withdrawn";
  summary: string;
  amount: number | null;
  reason: string;
  needs_owner: boolean;
  order_id: number | null;
  bill_id: number | null;
  asked_by: Person;
  asked_at: string;
  decided_by: Person | null;
  decided_at: string | null;
  note: string;
  can_decide?: boolean;
};
export type RefundRow = {
  id: number;
  bill_id: number;
  bill: string;
  day: string;
  at: string;
  amount: number;
  method: Method;
  /** How it was paid, when it became store credit. */
  instead_of: Method | "";
  lowers_bill: boolean;
  credit_note: string;
  reason: string;
  by: string;
  approved_by: string;
};
export type OnlineRefund = {
  id: number;
  amount: number;
  status: "asked" | "accepted" | "done" | "failed";
  status_name: string;
  problem: string;
  reason: string;
  at: string;
};
export type Bill = {
  id: number;
  number: string;
  status: "draft" | "issued" | "cancelled";
  /** Voided. A paid bill whose money went back keeps its status, because its invoice and credit note stay valid. */
  is_void: boolean;
  day: string | null;
  issued_at: string | null;
  /** A device took the payment then, without a connection. */
  paid_offline_at: string | null;
  /** Nobody, when guests paid online. */
  cashier: Person | null;
  is_mine: boolean;
  order: OrderRow;
  customer_name: string;
  customer_phone: string;
  customer_gstin: string;
  /** The legal name behind the GSTIN, and the state in it. */
  customer_firm: string;
  customer_state: string;
  /** The known guest, for people who look after customers. */
  customer: { id: number; name: string; points: number; worth: number; credit: number } | null;
  with_service_charge: boolean;
  service_charge_percent: string;
  service_charge_amount: number;
  /** Since when a guest the restaurant knows pays this later. */
  on_account_at: string | null;
  /** Money the guests left when they booked, still to be used. */
  deposit: number;
  has_upi: boolean;
  lines: {
    id: number;
    name: string;
    options: { name: string }[];
    quantity: number;
    unit_price: number;
    amount: number;
    discount: number;
    gst_rate: string;
    status: LineStatus | null;
  }[];
  figures: Record<"items_total" | "discount" | "gst_inside" | "taxable" | "service_charge" | "rounding" | "total", number>;
  taxes: { rate: string; taxable: number; cgst: number; sgst: number; igst: number }[];
  discounts: {
    id: number;
    line_id: number | null;
    on: string;
    percent: string | null;
    amount: number;
    reason: string;
    by: string;
    approved_by: string;
    is_offer: boolean;
  }[];
  approvals: Approval[];
  payments: { id: number; method: Method; amount: number; tip: number; tendered: number | null; reference: string; at: string; by: string }[];
  refunds: RefundRow[];
  /** Sent to the payment provider, not confirmed yet. */
  online_refunds: OnlineRefund[];
  /** A guest has a payment page open right now. */
  online_open: boolean;
  received: number;
  due: number;
  cancel_reason: string;
};

export type Figures = {
  revenue: number;
  gst: number;
  sold: Record<"items_total" | "discount" | "gst_inside" | "taxable" | "cgst" | "sgst" | "igst" | "service_charge" | "rounding" | "total", number>;
  credit_notes: { amount: number; taxable: number; tax: number; count: number };
  bills: number;
  average_bill: number;
  collected: number;
  methods: { method: Method; name: string; taken: number; refunded: number; net: number; tips: number; count: number; is_money: boolean }[];
  tips: number;
  refunds: { count: number; amount: number };
  cancelled_bills: { count: number; amount: number };
  outstanding: number;
};
export type Shift = {
  id: number;
  day: string;
  cashier: string;
  status: "open" | "counted" | "recount" | "closed";
  opened_at: string;
  closed_at: string | null;
  opening_cash: number;
  /** The drawer came from another cashier. */
  taken_over: { from: string; amount: number } | null;
  expected_cash: number;
  cash_in: number;
  cash_out: number;
  by_method: Record<Exclude<Method, "online" | "points" | "gift" | "credit">, { taken: number; tips: number; refunded: number; count: number }>;
  moves: { id: number; is_out: boolean; amount: number; reason: string; at: string }[];
  counts: {
    id: number;
    counted: number;
    expected: number;
    difference: number;
    note: string;
    counted_at: string;
    is_approved: boolean | null;
    reviewed_by: string;
    review_note: string;
    next_cashier: string;
  }[];
  difference: number | null;
  discounts: { count: number; amount: number };
  cancelled: { count: number; amount: number };
  can_decide?: boolean;
};
export type Alert = {
  key: string;
  kind: "ready" | "ticket" | "bill" | "approval" | "till" | "decided" | "call" | "guest" | "booking" | "question" | "unusual";
  text: string;
  to: string;
};

export type Waiters = { waiters: (Person & { role: string })[] };

/** A failure the server explained. `fields` marks the inputs to correct. */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
    /** As the server wrote it, in English. */
    readonly english = message,
  ) {
    super(message);
  }
}

/** A new random key. Browsers hide their own function for this from pages that come over plain http, such as inside the restaurant. */
export const newKey = () =>
  "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (digit) =>
    (Number(digit) ^ (crypto.getRandomValues(new Uint8Array(1))[0]! & (15 >> (Number(digit) / 4)))).toString(16),
  );

let csrf = "";
/** Where this page asks the server. The website uses it as it is; every tab of the staff app has an address of its own, see tab.ts. */
export let api = "/api/";
export const setApi = (next: string) => void (api = next);
export let lastCall = Date.now();

/** From which tables of the server's database the last answer to each question was read, see server/restroflow/pulse.py. */
export const readFrom = new Map<string, string[]>();

export async function call<T>(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
  background = false,
  more: Record<string, string> = {},
): Promise<T> {
  const headers: Record<string, string> = { ...more };
  const file = body instanceof Blob;
  if (method !== "GET") Object.assign(headers, { "Content-Type": file ? "application/octet-stream" : "application/json", "X-CSRFToken": csrf });
  if (background) headers["X-Background"] = "1";
  else lastCall = Date.now();

  readFrom.delete(path); // while it is under way nobody knows what it reads
  let response: Response;
  try {
    // Out of reach of the Wi-Fi a request can hang for minutes. The one that finds out whether there is a connection must not.
    const signal = path.startsWith("pulse") ? AbortSignal.timeout(4000) : undefined;
    response = await fetch(`${api}${path}`, { method, headers, signal, body: method === "GET" ? undefined : file ? body : JSON.stringify(body ?? {}) });
  } catch {
    throw new ApiError("offline", said("Cannot reach the server. Check the connection and try again."));
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const fields = Object.fromEntries(Object.entries<string>(data?.fields ?? {}).map(([name, wrong]) => [name, said(wrong)]));
    throw new ApiError(data?.code ?? "server", said(data?.message ?? "Something went wrong on the server. Try again."), fields, data?.message);
  }
  if (data?.csrf) csrf = data.csrf;
  const tables = method === "GET" && response.headers.get("X-Reads");
  if (tables) readFrom.set(path, tables.split(","));
  return data as T;
}

/** Changes some of a group of settings. The rest is read fresh, so a page that has stood open for a while takes nothing back. */
export async function amend(path: string, some: object) {
  const now = await call<{ rules?: object }>("GET", path);
  return call("PUT", path, { ...(now.rules ?? now), ...some });
}
