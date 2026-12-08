export interface Ingredient {
  id: string
  name: string
  category: string | null
  base_unit: 'G' | 'ML' | 'PIECE'
  reorder_level: string
  is_active: boolean
  on_hand_quantity: string
  reserved_quantity: string
  available_quantity: string
}

export interface IngredientCreatePayload {
  name: string
  category: string | null
  base_unit: 'G' | 'ML' | 'PIECE'
  reorder_level: string
}

export interface IngredientUpdatePayload {
  name?: string
  category?: string | null
  base_unit?: 'G' | 'ML' | 'PIECE'
  reorder_level?: string
  is_active?: boolean
}

export interface StockMovement {
  id: string
  ingredient_id: string
  ingredient_name: string
  base_unit: string
  movement_type: string
  quantity: string
  reference_type: string | null
  reference_id: string | null
  notes: string | null
  created_by: string | null
  created_at: string
}

export interface StockMovementPayload {
  ingredient_id: string
  movement_type: 'PURCHASE_RECEIPT' | 'WASTAGE' | 'ADJUSTMENT'
  quantity: string
  reference_type: string | null
  reference_id: string | null
  notes: string | null
}

export interface RecipeIngredient {
  id: string
  ingredient_id: string
  ingredient_name: string
  base_unit: string
  quantity: string
}

export interface Recipe {
  id: string
  menu_item_id: string
  menu_item_name: string
  instructions: string | null
  is_active: boolean
  ingredients: RecipeIngredient[]
}

export interface RecipeCreatePayload {
  menu_item_id: string
  instructions: string | null
  ingredients: {
    ingredient_id: string
    quantity: string
  }[]
}

export interface MenuItemOption {
  id: string
  name: string
  price: string
  is_available: boolean
  is_active: boolean
}
