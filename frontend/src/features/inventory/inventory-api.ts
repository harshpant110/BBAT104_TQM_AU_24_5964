import { api } from '../../lib/api'
import type {
  Ingredient,
  IngredientCreatePayload,
  IngredientUpdatePayload,
  MenuItemOption,
  Recipe,
  RecipeCreatePayload,
  StockMovement,
  StockMovementPayload,
} from './types'

export const inventoryApi = {
  getIngredients: async (params?: {
    q?: string
    is_active?: boolean
    limit?: number
  }) => {
    const { data } = await api.get<Ingredient[]>('/inventory/ingredients', {
      params,
    })
    return data
  },

  createIngredient: async (payload: IngredientCreatePayload) => {
    const { data } = await api.post<Ingredient>(
      '/inventory/ingredients',
      payload,
    )
    return data
  },

  updateIngredient: async (
    id: string,
    payload: IngredientUpdatePayload,
  ) => {
    const { data } = await api.patch<Ingredient>(
      `/inventory/ingredients/${id}`,
      payload,
    )
    return data
  },

  getMovements: async (params?: {
    ingredient_id?: string
    movement_type?: string
    limit?: number
  }) => {
    const { data } = await api.get<StockMovement[]>(
      '/inventory/movements',
      { params },
    )
    return data
  },

  createMovement: async (payload: StockMovementPayload) => {
    const { data } = await api.post<StockMovement>(
      '/inventory/movements',
      payload,
    )
    return data
  },

  getRecipes: async () => {
    const { data } = await api.get<Recipe[]>('/inventory/recipes')
    return data
  },

  createRecipe: async (payload: RecipeCreatePayload) => {
    const { data } = await api.post<Recipe>(
      '/inventory/recipes',
      payload,
    )
    return data
  },

  updateRecipe: async (
    id: string,
    payload: { instructions?: string | null; is_active?: boolean },
  ) => {
    const { data } = await api.patch<Recipe>(
      `/inventory/recipes/${id}`,
      payload,
    )
    return data
  },

  getMenuItems: async () => {
    const { data } = await api.get<MenuItemOption[]>('/menu/items', {
      params: { limit: 200 },
    })
    return data
  },
}
