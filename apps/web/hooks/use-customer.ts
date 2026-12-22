"use client";

import type {
  CustomerChangePasswordDto,
  CustomerLoginDto,
  CustomerMe,
  CustomerProfileDto,
  CustomerRegisterDto,
  CustomerTakeawayOrderDto,
  OnlinePaymentMethod,
} from "@nodedr-restaurant/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";

// The website customer's own session. It is a different cookie from the staff one and never mixes with it.
const ME = ["website-customer", "me"] as const;
const ORDERS = ["website-customer", "orders"] as const;

export type OrderStage =
  | "AWAITING_CONFIRMATION"
  | "AWAITING_PAYMENT"
  | "DECLINED"
  | "CANCELLED"
  | "RECEIVED"
  | "PREPARING"
  | "READY"
  | "COLLECTED";

export interface CustomerOrderSummary {
  id: string;
  orderNumber: string;
  type: "TAKEAWAY" | "DINE_IN";
  placedAt: string;
  total: number;
  itemCount: number;
  paid: boolean;
  stage: OrderStage;
}

export interface CustomerOrder extends CustomerOrderSummary {
  name: string | null;
  phone: string | null;
  notes: string | null;
  table: string | null;
  currency: string;
  branch: string;
  restaurantPhone: string | null;
  items: { name: string; quantity: number; lineTotal: number }[];
  subtotal: number;
  discount: number;
  tax: number;
  taxIncluded: boolean;
  serviceCharge: number;
  payment: {
    state: "PAID" | "REVIEW" | "UNPAID";
    methods: string[];
    refunded: number;
    lastAttempt: "CREATED" | "SUCCEEDED" | "FAILED" | "EXPIRED" | "NEEDS_REVIEW" | null;
    test: boolean;
    options: OnlinePaymentMethod[];
  };
  canCancel: boolean;
}

export const FINAL_STAGES: ReadonlySet<OrderStage> = new Set(["COLLECTED", "DECLINED", "CANCELLED"]);

/** Who is signed in on the website; null when nobody is. */
export function useCustomer() {
  return useQuery({
    queryKey: ME,
    queryFn: async () => (await api.get<{ customer: CustomerMe | null }>("/customer/session")).customer,
    staleTime: 60_000,
    // Signing out in one tab shows in the others as soon as they are looked at.
    refetchOnWindowFocus: "always",
  });
}

function useSignIn<T>(path: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: T) => api.post<CustomerMe>(path, dto),
    onSuccess: (me) => {
      // Nothing of a previous person on this browser may stay on screen.
      qc.removeQueries({ queryKey: ORDERS });
      qc.setQueryData(ME, me);
    },
  });
}
export const useCustomerLogin = () => useSignIn<CustomerLoginDto>("/customer/login");
export const useCustomerRegister = () => useSignIn<CustomerRegisterDto>("/customer/register");
export const useCustomerChangePassword = () => useSignIn<CustomerChangePasswordDto>("/customer/change-password");

export function useCustomerLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post("/customer/logout"),
    onSuccess: () => {
      qc.removeQueries({ queryKey: ORDERS });
      qc.setQueryData(ME, null);
    },
  });
}

export function useUpdateCustomer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: CustomerProfileDto) => api.patch<CustomerMe>("/customer/me", dto),
    onSuccess: (me) => qc.setQueryData(ME, me),
  });
}

export function useCustomerOrders(enabled: boolean) {
  return useQuery({
    queryKey: ORDERS,
    queryFn: () => api.get<CustomerOrderSummary[]>("/customer/orders"),
    enabled,
    refetchInterval: (q) => (q.state.data?.some((o) => !FINAL_STAGES.has(o.stage)) ? 20_000 : false),
  });
}

export function useCustomerOrder(id: string) {
  return useQuery({
    queryKey: [...ORDERS, id],
    queryFn: () => api.get<CustomerOrder>(`/customer/orders/${encodeURIComponent(id)}`),
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
    // A payment page is open somewhere: look often. Otherwise only follow the kitchen.
    refetchInterval: (q) => {
      const o = q.state.data;
      if (!o || (FINAL_STAGES.has(o.stage) && o.payment.lastAttempt !== "CREATED")) return false;
      return o.payment.state === "UNPAID" && o.payment.lastAttempt === "CREATED" ? 4_000 : 12_000;
    },
  });
}

export const placeCustomerTakeaway = (dto: CustomerTakeawayOrderDto) => api.post<CustomerOrder>("/customer/orders/takeaway", dto);

/** Asks the server for the provider's page. The amount is the server's; nothing here says that anything is paid. */
export const openCustomerPayment = (orderId: string, method: OnlinePaymentMethod) =>
  api.post<{ checkoutUrl: string | null; test: boolean }>(`/customer/orders/${encodeURIComponent(orderId)}/pay`, { method });

export function useCancelCustomerOrder(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<CustomerOrder>(`/customer/orders/${encodeURIComponent(id)}/cancel`, {}),
    onSuccess: (order) => qc.setQueryData([...ORDERS, id], order),
    onSettled: () => void qc.invalidateQueries({ queryKey: ORDERS }),
  });
}
