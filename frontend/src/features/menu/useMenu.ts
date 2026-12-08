import {
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { queryKeys } from '../../lib/query-keys'
import { menuApi } from './menu-api'
import type {
  CategoryPayload,
  CategoryUpdatePayload,
  MenuItemPayload,
  MenuItemUpdatePayload,
} from './types'

export function useMenuCategories() {
  return useQuery({
    queryKey: queryKeys.menu.categories(),
    queryFn: menuApi.getCategories,
  })
}

export function useMenuItems(categoryId?: string) {
  return useQuery({
    queryKey: queryKeys.menu.items({ categoryId: categoryId ?? 'all' }),
    queryFn: () => menuApi.getItems(categoryId),
  })
}

export function useCreateCategory() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (payload: CategoryPayload) =>
      menuApi.createCategory(payload),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.menu.all })
    },
  })
}

export function useUpdateCategory() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string
      payload: CategoryUpdatePayload
    }) => menuApi.updateCategory(id, payload),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.menu.all })
    },
  })
}

export function useDeleteCategory() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (id: string) => menuApi.deleteCategory(id),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.menu.all })
    },
  })
}

export function useCreateMenuItem() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (payload: MenuItemPayload) =>
      menuApi.createItem(payload),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.menu.all })
    },
  })
}

export function useUpdateMenuItem() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string
      payload: MenuItemUpdatePayload
    }) => menuApi.updateItem(id, payload),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.menu.all })
    },
  })
}

export function useUpdateMenuAvailability() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: ({
      id,
      is_available,
    }: {
      id: string
      is_available: boolean
    }) => menuApi.updateAvailability(id, { is_available }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.menu.all })
    },
  })
}
