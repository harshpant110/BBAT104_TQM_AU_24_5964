"use client";

import type {
  ApplyDepositDto,
  CreateReservationDto,
  DepositPaymentMethodDto,
  RecordDepositPaymentDto,
  RefundDepositDto,
  ReservationStatusDto,
} from "@nodedr-restaurant/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type DepositStatus =
  | "NONE"
  | "REQUESTED"
  | "PARTIALLY_PAID"
  | "PAID"
  | "APPLIED"
  | "REFUNDED"
  | "CANCELLED";

export interface ReservationDepositPayment {
  id: string;
  kind: "PAYMENT" | "REFUND";
  amount: string;
  method: DepositPaymentMethodDto;
  reference: string | null;
  reason: string | null;
  createdAt: string;
}

export interface Reservation {
  id: string;
  customerName: string;
  phone: string | null;
  email: string | null;
  guestCount: number;
  reservedAt: string;
  durationMinutes: number;
  tableId: string | null;
  table: { id: string; number: string; name: string | null } | null;
  specialRequests: string | null;
  deposit: string | null;
  depositStatus: DepositStatus;
  depositAppliedOrderId: string | null;
  depositPayments: ReservationDepositPayment[];
  status: ReservationStatusDto;
  channel: "STAFF" | "ONLINE";
}

export function useReservations(branchId: string | null, date?: string) {
  return useQuery({
    queryKey: ["reservations", branchId, date],
    queryFn: () =>
      api.get<Reservation[]>(
        `/reservations?branchId=${branchId}${date ? `&date=${date}` : ""}`,
      ),
    enabled: !!branchId,
    refetchInterval: 30_000,
  });
}

/** Tables a booking at this local date-time would be accepted for; the server runs the same check again on save. */
export function useFreeTables(branchId: string | null, localTime: string, minutes: number) {
  const at = new Date(localTime);
  const valid = !Number.isNaN(at.getTime());
  return useQuery({
    queryKey: ["reservations", branchId, "free-tables", localTime, minutes],
    queryFn: () =>
      api.get<{ tableIds: string[] }>(
        `/reservations/availability?branchId=${branchId}&at=${encodeURIComponent(at.toISOString())}&minutes=${minutes}`,
      ),
    enabled: !!branchId && valid,
    staleTime: 0,
  });
}

export function useCreateReservation(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (dto: CreateReservationDto) =>
      api.post(`/reservations?branchId=${branchId}`, dto),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["reservations", branchId] });
      queryClient.invalidateQueries({ queryKey: ["floors", branchId] });
    },
  });
}

function useDepositMutation<T>(
  branchId: string | null,
  path: (id: string) => string,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & T) =>
      api.post(path(id) + `?branchId=${branchId}`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["reservations", branchId] });
    },
  });
}

export function useSetDeposit(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, amount }: { id: string; amount: number }) =>
      api.patch(`/reservations/${id}/deposit?branchId=${branchId}`, { amount }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["reservations", branchId] });
    },
  });
}

export function useRecordDepositPayment(branchId: string | null) {
  return useDepositMutation<RecordDepositPaymentDto>(branchId, (id) =>
    `/reservations/${id}/deposit/payments`,
  );
}

export function useRefundDeposit(branchId: string | null) {
  return useDepositMutation<RefundDepositDto>(branchId, (id) =>
    `/reservations/${id}/deposit/refunds`,
  );
}

export function useApplyDeposit(branchId: string | null) {
  return useDepositMutation<ApplyDepositDto>(branchId, (id) =>
    `/reservations/${id}/deposit/apply`,
  );
}

export function useUpdateReservationStatus(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: ReservationStatusDto }) =>
      api.patch(`/reservations/${id}/status?branchId=${branchId}`, { status }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["reservations", branchId] });
      queryClient.invalidateQueries({ queryKey: ["floors", branchId] });
    },
  });
}

export type ReservationCalendarAccess = "full" | "operational" | "summary";

export interface ReservationCalendarDay {
  date: string;
  count: number;
  activeCount: number;
  guests: number;
}

export interface ReservationCalendarItem {
  id: string;
  customerName: string;
  guestCount: number;
  reservedAt: string;
  localDate: string;
  durationMinutes: number;
  status: ReservationStatusDto;
  channel: "STAFF" | "ONLINE";
  tableId: string | null;
  table: { id: string; number: string; name: string | null } | null;
  specialRequests: string | null;
  phone?: string | null;
  email?: string | null;
  deposit?: string | null;
  depositStatus?: DepositStatus;
  depositAppliedOrderId?: string | null;
  depositPayments?: ReservationDepositPayment[];
}

export interface ReservationCalendarResponse {
  month: string;
  today: string;
  timezone: string;
  access: ReservationCalendarAccess;
  days: ReservationCalendarDay[];
  reservations: ReservationCalendarItem[];
}

/** Read-only monthly reservation calendar (role/permission-scoped on the server). */
export function useReservationCalendar(branchId: string | null, month?: string) {
  return useQuery({
    queryKey: ["reservations", branchId, "calendar", month ?? "current"],
    queryFn: () =>
      api.get<ReservationCalendarResponse>(
        `/reservations/calendar?branchId=${encodeURIComponent(branchId!)}${month ? `&month=${encodeURIComponent(month)}` : ""}`,
      ),
    enabled: !!branchId,
    staleTime: 0,
    refetchInterval: 30_000,
  });
}
