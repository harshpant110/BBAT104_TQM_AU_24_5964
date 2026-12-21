"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

// RestroFlow cashier shift closing. Every figure is worked out by the server;
// the client only sends the opening float, the counted cash and the reasons.

export type ShiftStatus = "OPEN" | "SUBMITTED" | "REJECTED" | "APPROVED";

export interface SettlementSummary {
  payments: { method: string; amount: number; count: number }[];
  refunds: { method: string; amount: number; count: number }[];
  discounts: { count: number; amount: number };
  cancelled: { count: number; amount: number };
}

export interface ShiftFigures {
  openingFloat: number;
  cashSales: number;
  cashRefunds: number;
  cashExpenses: number;
  pendingExpenses: number;
  expectedCash: number;
  summary?: SettlementSummary | null;
}

export interface ShiftSubmission {
  id: string;
  attempt: number;
  cashSales: number;
  cashRefunds: number;
  cashExpenses: number;
  pendingExpenses: number;
  summary?: SettlementSummary | null;
  expectedCash: number;
  countedCash: number;
  variance: number;
  note: string | null;
  correctionReason: string | null;
  submittedAt: string;
  submittedByName: string | null;
  status: ShiftStatus;
  decidedAt: string | null;
  decidedByName: string | null;
  decisionReason: string | null;
  investigationNote: string | null;
}

export interface CashierShift {
  id: string;
  branchId: string;
  cashierId: string;
  status: ShiftStatus;
  openingFloat: number;
  openedAt: string;
  closedAt: string | null;
  live?: ShiftFigures;
  submissions: ShiftSubmission[];
  cashier?: { id: string; name: string } | null;
}

export interface ShiftListRow {
  id: string;
  cashierId: string;
  status: ShiftStatus;
  openingFloat: number;
  openedAt: string;
  closedAt: string | null;
  attempts: number;
  cashier: { id: string; name: string };
  latest: {
    expectedCash: number;
    pendingExpenses: number;
    countedCash: number;
    variance: number;
    submittedAt: string;
    status: ShiftStatus;
    decisionReason: string | null;
  } | null;
}

const KEY = ["cashier-shifts"];
// Till figures must be current: always refetch on mount, even over a copy restored from the offline cache.
const LIVE = { staleTime: 0, refetchOnMount: "always" } as const;

/** My open shift, or my latest one waiting for a decision or a recount (payments.collect). */
export function useCurrentShift(branchId: string | null, enabled = true) {
  return useQuery({
    queryKey: [...KEY, "current", branchId],
    queryFn: () => api.get<{ shift: CashierShift | null }>(`/cashier-shifts/current?branchId=${branchId}`),
    enabled: !!branchId && enabled,
    refetchInterval: 30_000,
    ...LIVE,
  });
}

/** Shifts in the branch, for Managers and the Owner. */
export function useShiftList(branchId: string | null, params: { status?: ShiftStatus; from?: string; to?: string }) {
  const qs = new URLSearchParams({ branchId: branchId ?? "" });
  for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
  return useQuery({
    queryKey: [...KEY, "list", branchId, params],
    queryFn: () => api.get<ShiftListRow[]>(`/cashier-shifts?${qs.toString()}`),
    enabled: !!branchId,
    refetchInterval: 30_000,
    ...LIVE,
  });
}

export function useShiftDetail(id: string | null) {
  return useQuery({
    queryKey: [...KEY, "detail", id],
    queryFn: () => api.get<CashierShift>(`/cashier-shifts/${id}`),
    enabled: !!id,
    ...LIVE,
  });
}

function useShiftMutation<V>(fn: (v: V) => Promise<CashierShift>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function useOpenShift(branchId: string | null) {
  return useShiftMutation((openingFloat: number) =>
    api.post<CashierShift>(`/cashier-shifts/open?branchId=${branchId}`, { openingFloat }),
  );
}

export function useSubmitShift() {
  return useShiftMutation((v: { id: string; countedCash: number; note?: string; correctionReason?: string }) =>
    api.post<CashierShift>(`/cashier-shifts/${v.id}/submit`, {
      countedCash: v.countedCash,
      note: v.note || undefined,
      correctionReason: v.correctionReason || undefined,
    }),
  );
}

export function useDecideShift() {
  return useShiftMutation((v: { id: string; approve: boolean; reason?: string; investigationNote?: string }) =>
    api.post<CashierShift>(`/cashier-shifts/${v.id}/${v.approve ? "approve" : "reject"}`, {
      reason: v.reason || undefined,
      investigationNote: v.investigationNote || undefined,
    }),
  );
}
