export interface MenuCategory {
  id: string
  name: string
  description: string | null
  display_order: number
  is_active: boolean
}

export interface MenuItem {
  id: string
  category_id: string
  name: string
  description: string | null
  price: string
  is_available: boolean
  is_active: boolean
}

export interface CategoryPayload {
  name: string
  description: string | null
  display_order: number
}

export interface CategoryUpdatePayload {
  name?: string
  description?: string | null
  display_order?: number
  is_active?: boolean
}

export interface MenuItemPayload {
  category_id: string
  name: string
  description: string | null
  price: string
  is_available: boolean
}

export interface MenuItemUpdatePayload {
  category_id?: string
  name?: string
  description?: string | null
  price?: string
  is_available?: boolean
  is_active?: boolean
}

export interface AvailabilityPayload {
  is_available: boolean
}
