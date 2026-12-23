export type Me = {
  id: number;
  username: string;
  full_name: string;
  phone: string;
  email: string;
  role: string;
  role_name: string;
  must_change_password: boolean;
  has_pin: boolean;
  permissions: string[];
};

export type Session = {
  csrf: string;
  set_up: boolean;
  restaurant: string | null;
  email_reset: boolean;
  idle_seconds: number;
  me: Me | null;
};

export type Member = {
  id: number;
  username: string | null;
  full_name: string;
  role: string;
  role_name: string;
  is_active: boolean;
  last_sign_in: string | null;
  waiting_for_password: boolean;
  phone: string | null;
  email: string | null;
  can_edit: boolean;
};

export type Team = { members: Member[]; roles: { code: string; name: string }[] };
export type NewPassword = { member: Member; temporary_password: string };

export type RoleSettings = {
  permissions: { code: string; label: string; help: string; allowed: string[]; locked: string[] }[];
  roles: { code: string; name: string; summary: string; permissions: string[]; people: number }[];
};

export type Restaurant = {
  name: string;
  legal_name: string;
  address: string;
  phone: string;
  email: string;
  invoice_footer: string;
  /** Monday first. Each day has up to three [opens, closes] pairs. */
  opening_hours: [string, string][][];
  gstin: string;
  gst_status: "none" | "regular" | "composition";
  gst_split: "cgst_sgst" | "igst";
  gst_rate: string;
  invoice_prefix: string;
};

export type AuditPage = {
  entries: {
    id: number;
    at: string;
    who: string;
    role: string;
    action: string;
    subject: string;
    reason: string;
    details: Record<string, unknown>;
    address: string | null;
  }[];
  more: boolean;
  actions: { code: string; name: string }[];
  people: { id: number; name: string }[];
};

export type Person = { id: number; name: string };
export type FoodType = "veg" | "egg" | "non_veg";
export type Option = { id: number; name: string; price: number };
export type OptionGroup = { id: number; name: string; pick_min: number; pick_max: number; options: Option[] };
export type Dish = {
  id: number;
  category_id: number;
  name: string;
  description: string;
  price: number;
  food_type: FoodType;
  is_available: boolean;
  photo: string | null;
  option_groups: OptionGroup[];
  gst_rate?: string | null;
};
export type Category = { id: number; name: string; gst_rate?: string | null; dishes: Dish[] };
export type Menu = { categories: Category[] };

export type Progress = Record<"kitchen" | "ready" | "served", number>;
export type Table = {
  id: number;
  name: string;
  section: string;
  seats: number;
  state: "free" | "busy" | "blocked";
  blocked_reason: string;
  waiter: Person | null;
  is_mine: boolean;
  order: { id: number; guests: number | null; opened_at: string; progress: Progress; bill_asked: boolean; is_billed: boolean } | null;
};

export type LineStatus = "new" | "accepted" | "cooking" | "ready" | "served" | "cancelled";
export type OrderLine = {
  id: number;
  name: string;
  food_type: FoodType;
  options: { name: string; price: number }[];
  unit_price: number;
  quantity: number;
  amount: number;
  note: string;
  status: LineStatus;
  cancel_reason: string;
};
export type OrderRow = {
  id: number;
  kind: "dine_in" | "takeaway";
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
  is_billed: boolean;
  is_paid: boolean;
};
export type Order = OrderRow & {
  guest_phone: string;
  cancel_reason: string;
  can_change: boolean;
  tickets: { id: number; number: number; sent_at: string; is_priority: boolean; lines: OrderLine[] }[];
};

export type KitchenTicket = {
  id: number;
  number: number;
  place: string;
  sent_at: string;
  is_priority: boolean;
  lines: { id: number; name: string; food_type: FoodType; quantity: number; options: string[]; note: string; status: LineStatus }[];
};
export type Kitchen = { now: string; target_minutes: number; tickets: KitchenTicket[] };

export type Method = "cash" | "upi" | "card";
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
  lowers_bill: boolean;
  credit_note: string;
  reason: string;
  by: string;
  approved_by: string;
};
export type Bill = {
  id: number;
  number: string;
  status: "draft" | "issued" | "cancelled";
  day: string | null;
  issued_at: string | null;
  cashier: Person;
  is_mine: boolean;
  order: OrderRow;
  customer_name: string;
  customer_phone: string;
  customer_gstin: string;
  with_service_charge: boolean;
  service_charge_percent: string;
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
  figures: Record<"items_total" | "discount" | "taxable" | "service_charge" | "rounding" | "total", number>;
  taxes: { rate: string; taxable: number; cgst: number; sgst: number; igst: number }[];
  discounts: { id: number; line_id: number | null; on: string; percent: string | null; amount: number; reason: string; by: string; approved_by: string }[];
  approvals: Approval[];
  payments: { id: number; method: Method; amount: number; tip: number; tendered: number | null; reference: string; at: string; by: string }[];
  refunds: RefundRow[];
  received: number;
  due: number;
  cancel_reason: string;
};

export type Figures = {
  revenue: number;
  gst: number;
  sold: Record<"items_total" | "discount" | "taxable" | "cgst" | "sgst" | "igst" | "service_charge" | "rounding" | "total", number>;
  credit_notes: { amount: number; taxable: number; tax: number; count: number };
  bills: number;
  average_bill: number;
  collected: number;
  methods: { method: Method; name: string; taken: number; refunded: number; net: number; tips: number; count: number }[];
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
  expected_cash: number;
  cash_in: number;
  cash_out: number;
  by_method: Record<Method, { taken: number; tips: number; refunded: number; count: number }>;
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
  }[];
  difference: number | null;
  can_decide?: boolean;
};
export type Discounts = {
  total: number;
  by_cashier: { name: string; amount: number }[];
  by_reason: { name: string; amount: number }[];
  rows: { id: number; bill_id: number; bill: string; day: string; by: string; reason: string; amount: number; approved_by: string }[];
};
export type CancelledBill = { id: number; number: string; day: string; total: number; reason: string; by: string; at: string };
export type OrdersReport = {
  all: number;
  open: number;
  closed: number;
  cancelled: number;
  dine_in: number;
  takeaway: number;
  guests: number | null;
  kitchen_minutes: number | null;
  cancelled_dishes: number;
  waiters: { who: string; orders: number; amount: number }[];
  dishes: { name: string; sold: number; amount: number }[];
};
export type Sales = {
  since: string;
  until: string;
  figures: Figures;
  steps: { from: string; revenue: number; gst: number; collected: number; bills: number }[];
  gst: { rate: string; sale: number; cgst_sum: number; sgst_sum: number; igst_sum: number }[];
  discounts: Discounts;
  refunds: RefundRow[];
  cancelled: CancelledBill[];
};
export type DayReport = {
  day: string;
  is_closed: boolean;
  figures: Figures;
  orders: OrdersReport;
  discounts: Discounts;
  refunds: RefundRow[];
  cancelled: CancelledBill[];
  tills: Shift[];
  open: { tills: string[]; requests: number; unpaid_bills: number; open_orders: number };
  history: {
    id: number;
    day: string;
    closed_at: string;
    closed_by: string;
    note: string;
    summary: Record<string, number>;
    reopened_at: string | null;
    reopened_by: string;
    reopen_reason: string;
  }[];
  reopen_asked: boolean;
};
export type Alert = { key: string; kind: "ready" | "ticket" | "bill" | "approval" | "till" | "decided"; text: string; to: string };

/** A failure the server explained. `fields` marks the inputs to correct. */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

let csrf = "";
export let lastCall = Date.now();

export async function call<T>(method: "GET" | "POST" | "PUT", path: string, body?: unknown, background = false): Promise<T> {
  const headers: Record<string, string> = {};
  const file = body instanceof Blob;
  if (method !== "GET") Object.assign(headers, { "Content-Type": file ? "application/octet-stream" : "application/json", "X-CSRFToken": csrf });
  if (background) headers["X-Background"] = "1";
  else lastCall = Date.now();

  let response: Response;
  try {
    response = await fetch(`/api/${path}`, { method, headers, body: method === "GET" ? undefined : file ? body : JSON.stringify(body ?? {}) });
  } catch {
    throw new ApiError("offline", "Cannot reach the server. Check the connection and try again.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(data?.code ?? "server", data?.message ?? "Something went wrong on the server. Try again.", data?.fields);
  }
  if (data?.csrf) csrf = data.csrf;
  return data as T;
}
