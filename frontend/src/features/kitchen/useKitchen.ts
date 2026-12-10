import {
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { queryKeys } from '../../lib/query-keys'
import { kitchenApi } from './kitchen-api'
import type { KitchenStatusPayload } from './types'

export function useKitchenQueue(enabled = true) {
  return useQuery({
    queryKey: queryKeys.kitchen.queue,
    queryFn: kitchenApi.getQueue,
    refetchInterval: 5000,
    enabled,
  })
}

export function useUpdateKitchenStatus() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: ({
      itemId,
      payload,
    }: {
      itemId: string
      payload: KitchenStatusPayload
    }) => kitchenApi.updateItemStatus(itemId, payload),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.kitchen.queue })
      void client.invalidateQueries({ queryKey: queryKeys.orders.all })
      void client.invalidateQueries({ queryKey: queryKeys.inventory.all })
    },
  })
}
