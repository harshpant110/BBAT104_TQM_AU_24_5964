export type OrderType = 'DINE_IN' | 'TAKEAWAY' | 'QR'

export interface OrderItem {
  id: string
  menu_item_id: string
  item_name: string
  quantity: number
  unit_price: string
  discount: string
  special_instructions: string | null
  configuration: Record<string, unknown> | null
  kitchen_status: string
}

export interface Order {
  id: string
  order_number: string
  table_session_id: string | null
  customer_id: string | null
  created_by: string | null
  order_type: OrderType
  status: string
  notes: string | null
  items: OrderItem[]
  subtotal: string
}

export interface OrderItemCreate {
  menu_item_id: string
  quantity: number
  variant_id?: string | null
  addon_ids: string[]
  special_instructions?: string | null
}

export interface OrderCreatePayload {
  order_type: OrderType
  table_session_id?: string | null
  customer_id?: string | null
  notes?: string | null
  items: OrderItemCreate[]
}

export interface MenuItemOption {
  id: string
  category_id: string
  name: string
  description: string | null
  price: string
  is_available: boolean
  is_active: boolean
}

export interface TableSessionOption {
  id: string
  table_id: string
  opened_by: string | null
  opened_at: string
  closed_at: string | null
  status: string
}
