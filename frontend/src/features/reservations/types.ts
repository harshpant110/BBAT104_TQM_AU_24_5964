export type ReservationStatus =
  | 'PENDING'
  | 'CONFIRMED'
  | 'CANCELLED'
  | 'COMPLETED'
  | 'NO_SHOW'

export interface Reservation {
  id: string
  customer_id: string | null
  table_id: string | null
  start_time: string
  duration_minutes: number
  party_size: number
  status: ReservationStatus
  notes: string | null
}

export interface ReservationCreatePayload {
  customer_name: string
  phone: string
  email?: string | null
  start_time: string
  party_size: number
  duration_minutes: number
  table_id?: string | null
  notes?: string | null
}

export interface ReservationUpdatePayload {
  status?: ReservationStatus
  table_id?: string | null
  start_time?: string
  party_size?: number
  duration_minutes?: number
  notes?: string | null
}


export interface CustomerReservationCreatePayload {
  start_time: string
  party_size: number
  duration_minutes: number
  notes?: string | null
}
