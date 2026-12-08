export type KitchenStatus =
  | 'QUEUED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'READY'
  | 'SERVED'
  | 'CANCELLED'

export interface KitchenQueueItem {
  order_id: string
  order_number: string
  order_type: string
  table_session_id: string | null
  order_created_at: string
  order_notes: string | null
  item_id: string
  menu_item_id: string
  item_name: string
  quantity: number
  special_instructions: string | null
  configuration: Record<string, unknown> | null
  kitchen_status: KitchenStatus
}

export interface KitchenStatusPayload {
  status: Exclude<KitchenStatus, 'QUEUED'>
}
