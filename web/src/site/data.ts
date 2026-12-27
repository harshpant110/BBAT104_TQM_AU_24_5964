import { QueryClient, useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, type Category, call, type Dish, type FoodType, type LineStatus, type Method, newKey, type Upi } from "../api";
import { type Chosen, put } from "../dishes";

export type Hours = [opens: string, closes: string][];
export type Site = {
  allergen_names: Record<string, string>;
  name: string | null;
  tagline: string;
  story: string;
  address: string;
  address_lines: string[];
  directions: string;
  map_link: string;
  phone: string;
  email: string;
  links: { name: string; url: string }[];
  booking_note: string;
  takeaway_note: string;
  logo: string | null;
  opening: string | null;
  photos: { id: number; place: "food" | "place"; url: string; caption: string; description: string }[];
  open_until: string | null;
  /** Monday first. */
  week: Hours[];
  today: { day: string; hours: Hours; note: string };
  special_days: { day: string; hours: Hours; note: string }[];
  closures: { first: string; last: string; note: string }[];
  has_hours: boolean;
  bookings: boolean;
  table_ordering: boolean;
  largest_party: number;
  days_ahead: number;
  takeaway: "off" | "paused" | "open";
  smallest_takeaway: number;
  other_prices: boolean;
  pay_online: boolean;
  /** Pages of the payment provider take no real money yet. */
  test_payments: boolean;
  tax: { gst: boolean; inside: boolean; rate: string; composition: boolean; service_charge: string; service_amount: number };
  zone: string;
  email_works: boolean;
  friends_on: boolean;
  signed_in: boolean;
};
export type GuestMenu = { categories: Category[] };
export type Sums = {
  dishes: number;
  discount: number;
  /** Only when the prices have GST inside: what the dishes are without it. */
  taxable: number | null;
  service_charge: number;
  rounding: number;
  total: number;
  taxes: { rate: string; cgst: number; sgst: number; igst: number }[];
};
export type Stage =
  "nothing" | "waiting" | "to_pay" | "received" | "accepted" | "cooking" | "ready" | "served" | "finished" | "collected" | "declined" | "unpaid" | "cancelled";
export type GuestLine = {
  id: number;
  dish_id: number | null;
  name: string;
  food_type: FoodType;
  options: { name: string }[];
  quantity: number;
  amount: number;
  note: string;
  status: LineStatus;
  waits_for: string;
};
export type GuestOrder = {
  id: number;
  number: string;
  kind: "dine_in" | "takeaway";
  in_account: boolean;
  place: string;
  table_code: string | null;
  stage: Stage;
  opened_at: string;
  note: string;
  reason: string;
  lines: GuestLine[];
  sums: Sums | null;
  paid: number;
  due: number;
  is_paid: boolean;
  bill: string;
  paid_by: Method[];
  paid_at: string | null;
  name: string;
  phone: string;
  bill_asked: boolean;
  waiter_called: boolean;
  payment_problem: boolean;
  pay_until: string | null;
  last_payment: "open" | "paid" | "closed" | "odd" | "returned" | null;
  refunds: { id: number; amount: number; status: "asked" | "accepted" | "done" | "failed"; at: string }[];
  can: Record<"order" | "call" | "ask_bill" | "pay" | "cancel" | "rate" | "receipt", boolean>;
  rating: { stars: number; text: string } | null;
  phones: string[];
  join_code: string;
};
export type ShortOrder = {
  id: number;
  number: string;
  kind: GuestOrder["kind"];
  place: string;
  stage: Stage;
  opened_at: string;
  dishes: string;
  total: number;
  is_paid: boolean;
  bill: string;
  count: number;
  table_code: string | null;
};
export type GuestBooking = {
  code: string;
  status: "asked" | "confirmed" | "seated" | "completed" | "no_show" | "cancelled" | "declined";
  starts_at: string;
  guests: number;
  name: string;
  note: string;
  reason: string;
  can_cancel: boolean;
  is_past: boolean;
  deposit: { asked: number; received: number; held: number; due: number; upi: Upi | null } | null;
};
export type Account = {
  name: string;
  phone: string;
  email: string;
  no_adverts: boolean;
  points: number;
  points_worth: number;
  credit: number;
  friend_code: string;
  friend_rules: { for_you: number; for_them: number; from: number } | null;
  orders: ShortOrder[];
  bookings: GuestBooking[];
};

export const OVER: Stage[] = ["finished", "collected", "declined", "unpaid", "cancelled"];

export const queries = new QueryClient({
  defaultOptions: {
    queries: { networkMode: "always", retry: (count, error) => count < 2 && error instanceof ApiError && error.code === "offline", staleTime: 5000 },
    mutations: { networkMode: "always" },
  },
});

/** Reads something and keeps it fresh: `every` is in seconds. A page nobody looks at does not ask. */
export function useGet<T>(path: string | null, every?: number) {
  return useQuery<T, ApiError>({
    queryKey: ["get", path],
    enabled: path !== null,
    queryFn: () => call<T>("GET", `site${path}`),
    refetchInterval: every ? every * 1000 : false,
  });
}
export const useSite = () => useGet<Site>("", 60);

/** Something the guest does. Whatever is on the page loads again afterwards, also when it was refused: a price or a dish may have changed. */
export function useAct<V = void, T = unknown>(run: (values: V) => Promise<T>, done?: (result: T) => void) {
  return useMutation<T, ApiError, V>({
    mutationFn: run,
    onSuccess: async (result) => {
      done?.(result);
      await queries.cancelQueries({ queryKey: ["get"] }); // a first answer still on its way was asked before this and would count as new
      return queries.invalidateQueries({ queryKey: ["get"] });
    },
    onError: () => void queries.invalidateQueries({ queryKey: ["get"] }),
  });
}
export const post = <T>(path: string, body?: unknown) => call<T>("POST", `site${path}`, body);

/** The table this phone has joined, while it is open. */
export function useTableOrder() {
  const { data } = useGet<{ orders: ShortOrder[] }>("/orders", 30);
  return data?.orders.find((order) => order.table_code && !OVER.includes(order.stage));
}

// ---------------------------------------------------------------- the basket

export type Item = Chosen & { id: string; dish_id: number };
/** `unsure`: the connection broke while sending, so it may already have arrived. Until we know, nothing may change. */
export type Basket = { key: string; items: Item[]; unsure: boolean };
const empty = (): Basket => ({ key: newKey(), items: [], unsure: false });

/** What a guest picks stays on this phone until it is sent, also when the page reloads. Every table and the takeaway have their own. */
export function useBasket(name: string, store: Storage = localStorage) {
  const [, redraw] = useState(0);
  const place = `basket:${name}`;
  let basket = empty();
  try {
    basket = { ...basket, ...JSON.parse(store.getItem(place) ?? "{}") };
  } catch {
    // Something else wrote here. Start again.
  }
  const save = (next: Basket) => {
    if (next.items.length) store.setItem(place, JSON.stringify(next));
    else store.removeItem(place);
    redraw((n) => n + 1);
  };
  return {
    basket,
    count: basket.items.reduce((sum, item) => sum + item.quantity, 0),
    save,
    clear: () => save(empty()),
    add: (dish: Dish, chosen: Chosen = { quantity: 1, options: [], note: "" }) => save({ ...basket, items: put(basket.items, dish, chosen, 20) }),
    setQuantity: (id: string, quantity: number) =>
      save({ ...basket, items: basket.items.flatMap((item) => (item.id !== id ? [item] : quantity ? [{ ...item, quantity }] : [])) }),
  };
}
export const asSent = (items: Item[]) => items.map(({ id: _, ...item }) => item);

/** What the server says a basket comes to, with GST. `here`: for whoever orders in the restaurant, by the prices of the menu less a happy hour. */
export function useQuote({ items }: Basket, here = false) {
  const sent = asSent(items);
  return useQuery<Sums, ApiError>({
    queryKey: ["get", "quote", here, sent],
    enabled: sent.length > 0,
    queryFn: () => post<Sums>("/quote", { items: sent, here }),
    retry: false,
  });
}
