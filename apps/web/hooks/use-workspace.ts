"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

// RestroFlow Phase 5 role workspaces: the few reads and actions that had no
// hook yet. Everything else on the workspaces reuses the existing hooks.

export interface BillRequestRow {
  id: string;
  orderNumber: string;
  type: string;
  status: string;
  guestName: string | null;
  table: { id: string; number: string; name: string | null } | null;
  total: number;
  received: number;
  due: number;
  requestedAt: string | null;
  requestedBy: { id: string; name: string } | null;
  takenAt: string | null;
  takenBy: { id: string; name: string } | null;
}

/** Bills waiters have passed to the till (payments.collect). */
export function useBillRequests(branchId: string | null, enabled = true) {
  return useQuery({
    queryKey: ["orders", "bill-requests", branchId],
    queryFn: () => api.get<BillRequestRow[]>(`/orders/bill-requests?branchId=${branchId}`),
    enabled: !!branchId && enabled,
    refetchInterval: 20_000,
  });
}

/** A waiter asks a cashier to settle the bill. */
export function useRequestBill(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (orderId: string) =>
      api.post<BillRequestRow>(`/orders/${orderId}/bill-request?branchId=${branchId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["orders"] }),
  });
}

/** The cashier takes a requested bill so no one else works on it. */
export function useTakeBill(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (orderId: string) =>
      api.post<BillRequestRow>(`/orders/${orderId}/bill-request/take?branchId=${branchId}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["orders"] }),
  });
}

export interface MyStats {
  date: string;
  orders: number;
  open: number;
  settled: number;
  cancelled: number;
  dineIn: number;
  takeaway: number;
  items: number;
  covers: number;
  billsRequested: number;
  settledValue: number;
}

/** The signed-in person's own orders today. */
export function useMyStats(branchId: string | null) {
  return useQuery({
    queryKey: ["orders", "my-stats", branchId],
    queryFn: () => api.get<MyStats>(`/orders/my-stats?branchId=${branchId}`),
    enabled: !!branchId,
    refetchInterval: 60_000,
  });
}

export interface ApprovalLimits {
  currency: string;
  refundApprovalLimit: number;
  cancelApprovalLimit: number;
  maxManualDiscountPercent: number;
  requireDiscountReason: boolean;
}

/** Read-only approval limits (anyone who refunds, cancels, discounts or approves). */
export function useApprovalLimits(enabled = true) {
  return useQuery({
    queryKey: ["settings", "approval-limits"],
    queryFn: () => api.get<ApprovalLimits>("/settings/approval-limits"),
    enabled,
    staleTime: 60_000,
  });
}

export interface TableRequestRow {
  id: string;
  tableId: string;
  type: "WAITER" | "BILL";
  createdAt: string;
  table: { id: string; number: string; name: string | null };
}

/** Guest calls from the table QR page (a waiter gets their own and unassigned tables). */
export function useTableRequests(branchId: string | null, enabled = true) {
  return useQuery({
    queryKey: ["table-requests", branchId],
    queryFn: () => api.get<TableRequestRow[]>(`/tables/requests?branchId=${branchId}`),
    enabled: !!branchId && enabled,
    refetchInterval: 10_000,
  });
}

export function useResolveTableRequest(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.patch(`/tables/requests/${id}/resolve?branchId=${branchId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["table-requests"] }),
  });
}

export interface ReportResult {
  key: string;
  title: string;
  columns: string[];
  rows: (string | number | null)[][];
  totals?: (string | number | null)[];
}

/** One day of an existing report (reports.access; financial reports stay refused by the API). */
export function useDayReport(key: string, branchId: string | null, date: string, enabled = true) {
  return useQuery({
    queryKey: ["reports", key, branchId, date],
    queryFn: () => api.get<ReportResult>(`/reports/${key}?branchId=${branchId}&from=${date}&to=${date}`),
    enabled: !!branchId && enabled,
    refetchInterval: 60_000,
  });
}

export interface WaiterCandidate {
  id: string;
  name: string;
  role: string;
}

/** Staff on this branch who take orders and can be given a table (tables.manage). */
export function useWaiterCandidates(branchId: string | null, enabled = true) {
  return useQuery({
    queryKey: ["tables", "waiters", branchId],
    queryFn: () => api.get<WaiterCandidate[]>(`/tables/waiters?branchId=${branchId}`),
    enabled: !!branchId && enabled,
    staleTime: 60_000,
  });
}

/** Assign (or clear with null) the waiter who looks after a table. */
export function useAssignWaiter(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { tableId: string; waiterId: string | null }) =>
      api.patch(`/tables/${v.tableId}/waiter?branchId=${branchId}`, { waiterId: v.waiterId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["floors", branchId] });
      void queryClient.invalidateQueries({ queryKey: ["table-overview"] });
    },
  });
}
