export type TableStatus = 'AVAILABLE' | 'OCCUPIED'

export interface RestaurantTable {
  id: string
  table_number: string
  capacity: number
  location: string | null
  status: TableStatus
  is_active: boolean
}

export interface TableCreatePayload {
  table_number: string
  capacity: number
  location?: string | null
}

export interface TableUpdatePayload {
  table_number?: string
  capacity?: number
  location?: string | null
  is_active?: boolean
}

export interface TableSession {
  id: string
  table_id: string
  opened_by: string | null
  opened_at: string
  closed_at: string | null
  status: string
}
