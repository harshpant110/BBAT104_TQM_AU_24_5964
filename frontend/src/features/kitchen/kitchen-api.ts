import { api } from '../../lib/api'
import type {
  KitchenQueueItem,
  KitchenStatusPayload,
} from './types'

export const kitchenApi = {
  async getQueue(): Promise<KitchenQueueItem[]> {
    const { data } = await api.get<KitchenQueueItem[]>('/kitchen/queue', {
      params: { skip: 0, limit: 200 },
    })
    return data
  },

  async updateItemStatus(
    itemId: string,
    payload: KitchenStatusPayload,
  ): Promise<KitchenQueueItem> {
    const { data } = await api.patch<KitchenQueueItem>(
      `/kitchen/items/${itemId}/status`,
      payload,
    )
    return data
  },
}
