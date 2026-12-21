"use client";

import type {
  AddOrderItemsDto,
  ApprovalDto,
  CheckoutDto,
  CreateOrderDto,
  KotStatusDto,
  RefundDto,
  UpdateOrderDto,
} from "@nodedr-restaurant/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Customer } from "@/hooks/use-customers";
import { api } from "@/lib/api";

export interface CreatedOrder {
  id: string;
  orderNumber: string;
  customerId?: string | null;
  subtotal: string;
  taxAmount: string;
  discountAmount: string;
  tipAmount: string;
  loyaltyPointsRedeemed: number;
  loyaltyDiscountAmount: string;
  totalAmount: string;
  deliveryFee?: string;
  status: string;
  payments?: { method: string; amount: string; tendered?: string | null; changeGiven?: string | null }[];
}

/** What a checkout call answers with: the order plus where its settlement stands. */
export interface CheckoutResult extends CreatedOrder {
  settlement: {
    amountDue: number;
    amountPaid: number;
    balanceDue: number;
    changeDue: number;
    fullyPaid: boolean;
  };
}

export function useCreateOrder(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (dto: CreateOrderDto) => api.post<CreatedOrder>(`/orders?branchId=${branchId}`, dto),
    onSuccess: () => {
      // Without refreshing the per-table open-bill cache, going Table 1 -> 2 ->
      // 1 showed Table 1 as having no order and the next send opened a duplicate.
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["floors", branchId] });
      queryClient.invalidateQueries({ queryKey: ["dashboard", "summary", branchId] });
    },
  });
}

/** The bill as the server prices it right now; never saves anything. */
export interface BillPreview {
  locked: boolean;
  status: string;
  subtotal: number;
  discountAmount: number;
  discountPercent: number;
  discountType: "PERCENT" | "FIXED" | null;
  discountValue: number | null;
  couponCode: string | null;
  promotionName: string | null;
  taxAmount: number;
  loyaltyPointsRedeemed: number;
  loyaltyDiscountAmount: number;
  tipAmount: number;
  deliveryFee: number;
  serviceChargeAmount: number;
  totalDue: number;
  amountPaid: number;
  balanceDue: number;
  taxMode?: "INCLUSIVE" | "EXCLUSIVE";
  gstRegistrationStatus?: "REGISTERED" | "UNREGISTERED" | null;
  supplyType?: "INTRA_STATE" | "INTER_STATE";
  preTaxSubtotal?: number;
  preTaxDiscountAmount?: number;
  taxableAmount?: number;
  cgstAmount?: number;
  sgstAmount?: number;
  igstAmount?: number;
}

export type BillAdjustments = Pick<
  CheckoutDto,
  "discountPercent" | "discountFlat" | "tipAmount" | "loyaltyPointsToRedeem" | "couponCode" | "customerId" | "itemDiscounts"
>;

export function useBillPreview(branchId: string | null, orderId: string, adj: BillAdjustments, enabled = true) {
  // `customerId` only matters at checkout; the server prices from the order.
  const { customerId: _customerId, ...priced } = adj;
  void _customerId;
  return useQuery({
    queryKey: ["orders", "bill", branchId, orderId, priced],
    queryFn: () => api.post<BillPreview>(`/orders/${orderId}/bill-preview?branchId=${branchId}`, priced),
    enabled: !!branchId && enabled,
    retry: false,
    // Keep the last figures on screen while a changed discount is repriced.
    placeholderData: (previous) => previous,
  });
}

export interface BillShareLink {
  token: string;
  expiresInSeconds: number;
}

export type BillShareAdjustments = Omit<BillAdjustments, "customerId">;

/** Mints a fresh, time-limited QR/link for one bill; see bill-share-dialog.tsx. */
export function useCreateBillShare(branchId: string | null) {
  return useMutation({
    mutationFn: ({ orderId, adjustments }: { orderId: string; adjustments: BillShareAdjustments }) =>
      api.post<BillShareLink>(`/orders/${orderId}/bill-share?branchId=${branchId}`, adjustments),
  });
}

export function useCheckoutOrder(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, dto }: { orderId: string; dto: CheckoutDto }) =>
      api.post<CheckoutResult>(`/orders/${orderId}/checkout?branchId=${branchId}`, dto),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["dues"] });
      queryClient.invalidateQueries({ queryKey: ["floors", branchId] });
      queryClient.invalidateQueries({ queryKey: ["dashboard", "summary", branchId] });
    },
  });
}

export interface OpenOrder {
  id: string;
  orderNumber: string;
  type: string;
  channel: OrderChannel;
  tableId: string | null;
  subtotal: string;
  taxAmount: string;
  discountAmount: string;
  tipAmount: string;
  loyaltyPointsRedeemed: number;
  loyaltyDiscountAmount: string;
  totalAmount: string;
  status: string;
  customer: Customer | null;
  createdAt?: string;
  guestName?: string | null;
  table?: { id: string; number: string; name: string | null } | null;
  /** RestroFlow: money received so far, and refunds given while the bill was open. */
  payments?: { method: string; amount: string }[];
  refunds?: { amount: string }[];
  /** RestroFlow bill handoff: when a waiter asked the cashier to settle it. */
  billRequestedAt?: string | null;
  billTakenAt?: string | null;
  billRequestedBy?: { id: string; name: string } | null;
  billTakenBy?: { id: string; name: string } | null;
}

export type OrderChannel = "STAFF" | "ONLINE";
export type AcceptanceStatus = "NOT_REQUIRED" | "PENDING" | "ACCEPTED" | "REJECTED";

// Shape of GET /orders/:id (the order row with its relations).
export interface OrderDetail {
  id: string;
  orderNumber: string;
  type: string;
  /** RestroFlow void: set when the bill was voided; the record stays. */
  voidedAt?: string | null;
  voidReason?: string | null;
  status: string;
  /** RestroFlow: who took the order, and the waiter it now belongs to (when reassigned). */
  createdById?: string | null;
  waiterId?: string | null;
  channel: OrderChannel;
  acceptance: AcceptanceStatus;
  payIntent?: "CASH" | "ONLINE" | null;
  heldForPayment?: boolean;
  tableId: string | null;
  guestName: string | null;
  guestPhone?: string | null;
  guestCount: number | null;
  deliveryAddress?: string | null;
  deliveryPincode?: string | null;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
  deliveryPlace?: string | null;
  deliveryStatus?: "UNASSIGNED" | "ASSIGNED" | "PICKED_UP" | "DELIVERED" | "FAILED" | null;
  driverId?: string | null;
  notes: string | null;
  cancelReason: string | null;
  subtotal: string;
  taxAmount: string;
  discountAmount: string;
  tipAmount: string;
  totalAmount: string;
  createdAt: string;
  billedAt: string | null;
  billRequestedAt?: string | null;
  billTakenAt?: string | null;
  billRequestedBy?: { id: string; name: string } | null;
  billTakenBy?: { id: string; name: string } | null;
  table: { id: string; name: string | null; number: string } | null;
  customer: Customer | null;
  /** Money taken on the bill, and refunds of it (RestroFlow: part-paid bills too). */
  refunds?: { id: string; amount: string; method: string; reason: string | null; beforeSettlement: boolean; createdAt: string }[];
  items: {
    id: string;
    menuItemId: string;
    nameSnapshot: string;
    quantity: number;
    unitPriceSnapshot: string;
    lineTotal: string;
    kitchenNote: string | null;
    modifiers: { id: string; nameSnapshot: string; priceAdjSnapshot: string }[];
    comboComponents?: { nameSnapshot: string; quantity: number }[];
  }[];
  kots: {
    id: string;
    status: KotStatusDto;
    printedCount: number;
    rejectReason: string | null;
    items: { orderItemId: string; status: string }[];
  }[];
  cancelSource: "STAFF" | "CUSTOMER" | "KITCHEN_REJECTED" | "ONLINE_DECLINED" | null;
  discountType: "PERCENT" | "FIXED" | null;
  discountValue: string | null;
  loyaltyPointsRedeemed: number;
  loyaltyDiscountAmount: string;
  deliveryFee?: string;
  payments: {
    id: string;
    method: string;
    amount: string;
    tendered: string | null;
    changeGiven: string | null;
    createdAt: string;
  }[];
}

export function useOrder(branchId: string | null, orderId: string | null) {
  return useQuery({
    queryKey: ["orders", "detail", branchId, orderId],
    queryFn: () => api.get<OrderDetail>(`/orders/${orderId}?branchId=${branchId}`),
    enabled: !!branchId && !!orderId,
  });
}

export interface ManagedOrder {
  id: string;
  orderNumber: string;
  type: string;
  status: string;
  /** Set when the bill was voided (RestroFlow); the record stays. */
  voidedAt?: string | null;
  channel: OrderChannel;
  acceptance: AcceptanceStatus;
  payIntent?: "CASH" | "ONLINE" | null;
  heldForPayment?: boolean;
  guestName: string | null;
  guestPhone?: string | null;
  deliveryAddress?: string | null;
  deliveryPincode?: string | null;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
  deliveryPlace?: string | null;
  subtotal?: string;
  discountAmount?: string;
  taxAmount?: string;
  totalAmount: string;
  createdAt: string;
  table: { id: string; name: string | null; number: number } | null;
  customer: Customer | null;
  items: { id: string; nameSnapshot: string; quantity: number }[];
}

export type OrderTab = "pending" | "active" | "history";

export function useManagedOrders(
  branchId: string | null,
  tab: OrderTab,
  channel?: OrderChannel,
  type?: string,
  history?: { from: string; to: string; q: string },
) {
  return useQuery({
    queryKey: ["orders", "manage", branchId, tab, channel ?? "", type ?? "", history?.from ?? "", history?.to ?? "", history?.q ?? ""],
    queryFn: () => {
      const q = new URLSearchParams({ branchId: branchId ?? "", tab });
      if (channel) q.set("channel", channel);
      if (type) q.set("type", type);
      if (tab === "history" && history) {
        if (history.from && history.to) {
          q.set("from", history.from);
          q.set("to", history.to);
        }
        if (history.q.trim()) q.set("q", history.q.trim());
      }
      return api.get<ManagedOrder[]>(`/orders/manage?${q.toString()}`);
    },
    enabled: !!branchId,
    refetchInterval: 10_000,
  });
}

export function useAcceptOrder(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (orderId: string) => api.post(`/orders/${orderId}/accept?branchId=${branchId}`),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["kds", "tickets", branchId] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}

export function useRejectOrder(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, reason }: { orderId: string; reason: string }) =>
      api.post(`/orders/${orderId}/reject?branchId=${branchId}`, { reason }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["kds"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}

export function useOpenOrders(branchId: string | null) {
  return useQuery({
    queryKey: ["orders", "open", branchId],
    queryFn: () => api.get<OpenOrder[]>(`/orders?branchId=${branchId}`),
    enabled: !!branchId,
    refetchInterval: 15_000,
  });
}

export function useOpenOrdersForTable(branchId: string | null, tableId: string | null) {
  return useQuery({
    queryKey: ["orders", "open", branchId, "table", tableId],
    queryFn: () => api.get<OpenOrder[]>(`/orders?branchId=${branchId}&tableId=${tableId}`),
    enabled: !!branchId && !!tableId,
    // A table's bills change from other terminals; never trust a cached list.
    staleTime: 0,
    refetchOnMount: "always",
  });
}

export function useAddOrderItems(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, dto }: { orderId: string; dto: AddOrderItemsDto }) =>
      api.post<CreatedOrder>(`/orders/${orderId}/items?branchId=${branchId}`, dto),
    onSuccess: () => invalidateBillViews(queryClient, branchId),
  });
}

export function useMergeOrder(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ targetOrderId, sourceOrderId }: { targetOrderId: string; sourceOrderId: string }) =>
      api.post(`/orders/${targetOrderId}/merge?branchId=${branchId}`, { sourceOrderId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["floors", branchId] });
      queryClient.invalidateQueries({ queryKey: ["orders", "open", branchId] });
    },
  });
}

// Everything a changed bill can touch on screen: lists, the table map, the
// kitchen screen, dashboard figures.
function invalidateBillViews(queryClient: ReturnType<typeof useQueryClient>, branchId: string | null) {
  queryClient.invalidateQueries({ queryKey: ["orders"] });
  queryClient.invalidateQueries({ queryKey: ["floors", branchId] });
  queryClient.invalidateQueries({ queryKey: ["kds"] });
  queryClient.invalidateQueries({ queryKey: ["dashboard"] });
}

export function useCancelOrder(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      orderId,
      reason,
      source,
      confirmStarted,
      approval,
    }: {
      orderId: string;
      reason: string;
      source?: "STAFF" | "CUSTOMER";
      confirmStarted?: boolean;
      approval?: ApprovalDto;
    }) => api.post<CreatedOrder>(`/orders/${orderId}/cancel?branchId=${branchId}`, { reason, source, confirmStarted, approval }),
    onSuccess: () => invalidateBillViews(queryClient, branchId),
  });
}

export function useUpdateOrder(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, dto }: { orderId: string; dto: UpdateOrderDto }) =>
      api.patch<OrderDetail>(`/orders/${orderId}?branchId=${branchId}`, dto),
    onSuccess: () => invalidateBillViews(queryClient, branchId),
  });
}

export function useUpdateOrderItem(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, itemId, quantity }: { orderId: string; itemId: string; quantity: number }) =>
      api.patch<OrderDetail>(`/orders/${orderId}/items/${itemId}?branchId=${branchId}`, { quantity }),
    onSuccess: () => invalidateBillViews(queryClient, branchId),
  });
}

export function useRemoveOrderItem(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, itemId, reason }: { orderId: string; itemId: string; reason: string }) =>
      api.post<OrderDetail>(`/orders/${orderId}/items/${itemId}/remove?branchId=${branchId}`, { reason }),
    onSuccess: () => invalidateBillViews(queryClient, branchId),
  });
}

export function useRefundOrder(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, dto }: { orderId: string; dto: RefundDto }) =>
      api.post(`/orders/${orderId}/refund?branchId=${branchId}`, dto),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["dashboard", "summary", branchId] }),
  });
}

// RestroFlow: finished bills are voided, never deleted. The record stays.
export function useVoidOrder(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, reason }: { orderId: string; reason: string }) =>
      api.post<{ id: string; voidedAt: string; voidReason: string }>(`/orders/${orderId}/void?branchId=${branchId}`, { reason }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["reports"] });
    },
  });
}

export type ApprovalPermission = "refunds.approve" | "orders.cancel.approve" | "discounts.unlimited";

/** Staff who may approve a refund, cancellation or discount above the limits (names only). */
export function useApprovers(permission: ApprovalPermission, enabled: boolean) {
  return useQuery({
    queryKey: ["orders", "approvers", permission],
    queryFn: () => api.get<{ id: string; name: string; hasPin: boolean }[]>(`/orders/approvers?permission=${permission}`),
    enabled,
    staleTime: 60_000,
  });
}

export interface TillSummary {
  date: string;
  timezone: string;
  collected: number;
  collectedByYou: number;
  byMethod: { method: string; count: number; amount: number; mine: number }[];
  billsSettled: number;
  billsVoided: number;
  salesSettled: number;
  taxCollected: number;
  refunds: { count: number; amount: number };
  netCollected: number;
  partPaid: { count: number; balanceDue: number };
}

/** The cashier's day at the till. */
export function useTillSummary(branchId: string | null, date: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["orders", "till-summary", branchId, date ?? "today"],
    queryFn: () => api.get<TillSummary>(`/orders/till-summary?branchId=${branchId}${date ? `&date=${date}` : ""}`),
    enabled: enabled && !!branchId,
    refetchInterval: 60_000,
  });
}

/** Table self-order waiting for an online payment: send it to the kitchen anyway (staff decision, audited). */
export function useReleaseOrder(branchId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (orderId: string) => api.post<{ released: boolean }>(`/orders/${orderId}/release?branchId=${branchId}`),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["orders"] }); void qc.invalidateQueries({ queryKey: ["managed-orders"] }); },
  });
}
