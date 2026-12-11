import { api } from '../../lib/api'
import type {
  Reservation,
  ReservationCreatePayload,
  ReservationUpdatePayload,
} from './types'

export interface ReservationFilters {
  status?: string
  from_time?: string
  to_time?: string
}

export const reservationsApi = {
  async getReservations(
    filters: ReservationFilters = {},
  ): Promise<Reservation[]> {
    const { data } = await api.get<Reservation[]>('/reservations', {
      params: { skip: 0, limit: 200, ...filters },
    })
    return data
  },

  async createReservation(
    payload: ReservationCreatePayload,
  ): Promise<Reservation> {
    const { data } = await api.post<Reservation>(
      '/reservations',
      payload,
    )
    return data
  },

  async getMyReservations(): Promise<Reservation[]> {
    const { data } = await api.get<Reservation[]>('/reservations/mine', {
      params: { skip: 0, limit: 100 },
    })
    return data
  },

  async createMyReservation(
    payload: import('./types').CustomerReservationCreatePayload,
  ): Promise<Reservation> {
    const { data } = await api.post<Reservation>(
      '/reservations/mine',
      payload,
    )
    return data
  },

  async updateReservation(
    reservationId: string,
    payload: ReservationUpdatePayload,
  ): Promise<Reservation> {
    const { data } = await api.patch<Reservation>(
      `/reservations/${reservationId}`,
      payload,
    )
    return data
  },
}
