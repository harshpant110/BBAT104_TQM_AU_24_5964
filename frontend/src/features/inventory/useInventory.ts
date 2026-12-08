import {
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { queryKeys } from '../../lib/query-keys'
import { inventoryApi } from './inventory-api'
import type {
  IngredientCreatePayload,
  IngredientUpdatePayload,
  RecipeCreatePayload,
  StockMovementPayload,
} from './types'

export function useIngredients(filters?: {
  q?: string
  is_active?: boolean
}) {
  return useQuery({
    queryKey: queryKeys.inventory.ingredients(filters),
    queryFn: () => inventoryApi.getIngredients({ ...filters, limit: 200 }),
  })
}

export function useCreateIngredient() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (payload: IngredientCreatePayload) =>
      inventoryApi.createIngredient(payload),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.inventory.all })
    },
  })
}

export function useUpdateIngredient() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string
      payload: IngredientUpdatePayload
    }) => inventoryApi.updateIngredient(id, payload),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.inventory.all })
    },
  })
}

export function useStockMovements(filters?: {
  ingredient_id?: string
  movement_type?: string
}) {
  return useQuery({
    queryKey: ['inventory', 'movements', filters ?? {}],
    queryFn: () => inventoryApi.getMovements({ ...filters, limit: 100 }),
  })
}

export function useCreateStockMovement() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (payload: StockMovementPayload) =>
      inventoryApi.createMovement(payload),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.inventory.all })
    },
  })
}

export function useRecipes() {
  return useQuery({
    queryKey: queryKeys.inventory.recipes(),
    queryFn: inventoryApi.getRecipes,
  })
}

export function useCreateRecipe() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (payload: RecipeCreatePayload) =>
      inventoryApi.createRecipe(payload),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.inventory.all })
    },
  })
}

export function useUpdateRecipe() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string
      payload: { instructions?: string | null; is_active?: boolean }
    }) => inventoryApi.updateRecipe(id, payload),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.inventory.all })
    },
  })
}

export function useMenuItemOptions() {
  return useQuery({
    queryKey: ['menu', 'public-items', 'inventory-recipe-selector'],
    queryFn: inventoryApi.getMenuItems,
  })
}
