import {
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { queryKeys } from '../../lib/query-keys'
import { ordersApi } from './orders-api'
import type { OrderCreatePayload } from './types'

export function useOrders(enabled = true) {
  return useQuery({
    queryKey: queryKeys.orders.list(),
    queryFn: ordersApi.getOrders,
    refetchInterval: 15000,
    enabled,
  })
}

export function useOrder(id: string) {
  return useQuery({
    queryKey: queryKeys.orders.detail(id),
    queryFn: () => ordersApi.getOrder(id),
    enabled: Boolean(id),
  })
}

export function useOrderMenuCategories() {
  return useQuery({
    queryKey: ['orders', 'menu-categories'],
    queryFn: ordersApi.getMenuCategories,
  })
}

export function useOrderMenuItems() {
  return useQuery({
    queryKey: ['orders', 'menu-items'],
    queryFn: ordersApi.getMenuItems,
  })
}

export function useOpenTableSessions() {
  return useQuery({
    queryKey: ['orders', 'open-table-sessions'],
    queryFn: ordersApi.getOpenSessions,
  })
}

export function useCreateOrder() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (payload: OrderCreatePayload) =>
      ordersApi.createOrder(payload),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.orders.all })
      void client.invalidateQueries({ queryKey: queryKeys.kitchen.queue })
      void client.invalidateQueries({ queryKey: queryKeys.inventory.all })
    },
  })
}
