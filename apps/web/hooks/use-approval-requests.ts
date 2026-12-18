"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type ApprovalRequestKind = "DISCOUNT" | "CANCEL";
export type ApprovalRequestStatus = "PENDING" | "APPROVED" | "REJECTED" | "USED" | "WITHDRAWN";

export interface ItemDiscountInput {
  orderItemId: string;
  amount: number;
}

export interface ApprovalRequest {
  id: string;
  orderId: string;
  kind: ApprovalRequestKind;
  status: ApprovalRequestStatus;
  reason: string;
  amount: number;
  details: { discountPercent?: number; discountFlat?: number; itemDiscounts?: ItemDiscountInput[] } | null;
  requestedById: string;
  requestedByName: string | null;
  decidedByName: string | null;
  decisionReason: string | null;
  createdAt: string;
  decidedAt: string | null;
  order: { orderNumber: string; totalAmount: string; type: string; table: { number: string; name: string | null } | null };
}

export type CreateApprovalRequest =
  | {
      kind: "DISCOUNT";
      orderId: string;
      reason: string;
      discountPercent?: number;
      discountFlat?: number;
      itemDiscounts?: ItemDiscountInput[];
    }
  | { kind: "CANCEL"; orderId: string; reason: string };

/** RestroFlow MGR-006: requests waiting for someone who may decide them. */
export function useApprovalQueue(branchId: string | null, enabled = true) {
  return useQuery({
    queryKey: ["approval-requests", "queue", branchId],
    queryFn: () => api.get<ApprovalRequest[]>(`/approval-requests?branchId=${branchId}`),
    enabled: !!branchId && enabled,
    refetchInterval: 15_000,
    staleTime: 0,
    refetchOnMount: "always",
  });
}

/** My own requests on one bill, so the till and the order screen show their status. */
export function useMyApprovalRequests(branchId: string | null, orderId: string | null) {
  return useQuery({
    queryKey: ["approval-requests", "mine", branchId, orderId],
    queryFn: () => api.get<ApprovalRequest[]>(`/approval-requests/mine?branchId=${branchId}&orderId=${orderId}`),
    enabled: !!branchId && !!orderId,
    refetchInterval: 10_000,
    staleTime: 0,
    refetchOnMount: "always",
  });
}

function useRequestMutation<V>(fn: (v: V) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["approval-requests"] });
      queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });
}

export function useCreateApprovalRequest(branchId: string | null) {
  return useRequestMutation((dto: CreateApprovalRequest) =>
    api.post<ApprovalRequest>(`/approval-requests?branchId=${branchId}`, dto),
  );
}

export function useDecideApprovalRequest(branchId: string | null) {
  return useRequestMutation(({ id, approve, reason }: { id: string; approve: boolean; reason?: string }) =>
    api.post<ApprovalRequest>(`/approval-requests/${id}/${approve ? "approve" : "reject"}?branchId=${branchId}`, {
      reason: reason || undefined,
    }),
  );
}

export function useWithdrawApprovalRequest(branchId: string | null) {
  return useRequestMutation((id: string) => api.post(`/approval-requests/${id}/withdraw?branchId=${branchId}`));
}

export function useReassignOrderWaiter(branchId: string | null) {
  return useRequestMutation(({ orderId, waiterId, reason }: { orderId: string; waiterId: string; reason: string }) =>
    api.patch(`/orders/${orderId}/waiter?branchId=${branchId}`, { waiterId, reason }),
  );
}
