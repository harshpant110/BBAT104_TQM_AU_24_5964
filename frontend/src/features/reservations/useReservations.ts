import {
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import {
  reservationsApi,
  type ReservationFilters,
} from './reservations-api'
import type {
  CustomerReservationCreatePayload,
  ReservationCreatePayload,
  ReservationUpdatePayload,
} from './types'

export const reservationKeys = {
  all: ['reservations'] as const,
  list: (filters: ReservationFilters) =>
    ['reservations', 'list', filters] as const,
  mine: () => ['reservations', 'mine'] as const,
}

export function useReservations(
  filters: ReservationFilters = {},
  enabled = true,
) {
  return useQuery({
    queryKey: reservationKeys.list(filters),
    queryFn: () => reservationsApi.getReservations(filters),
    enabled,
  })
}

export function useCreateReservation() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (payload: ReservationCreatePayload) =>
      reservationsApi.createReservation(payload),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: reservationKeys.all })
    },
  })
}

export function useUpdateReservation() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: ({
      reservationId,
      payload,
    }: {
      reservationId: string
      payload: ReservationUpdatePayload
    }) =>
      reservationsApi.updateReservation(reservationId, payload),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: reservationKeys.all })
    },
  })
}


export function useMyReservations() {
  return useQuery({
    queryKey: reservationKeys.mine(),
    queryFn: reservationsApi.getMyReservations,
  })
}

export function useCreateMyReservation() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (payload: CustomerReservationCreatePayload) =>
      reservationsApi.createMyReservation(payload),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: reservationKeys.mine() })
      void client.invalidateQueries({ queryKey: reservationKeys.all })
    },
  })
}
