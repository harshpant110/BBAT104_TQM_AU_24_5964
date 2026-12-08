import { api } from '../../lib/api'
import type {
  RestaurantTable,
  TableCreatePayload,
  TableSession,
  TableUpdatePayload,
} from './types'

export const tablesApi = {
  async getTables(includeInactive = false): Promise<RestaurantTable[]> {
    const { data } = await api.get<RestaurantTable[]>('/tables', {
      params: { include_inactive: includeInactive, skip: 0, limit: 200 },
    })
    return data
  },

  async createTable(payload: TableCreatePayload): Promise<RestaurantTable> {
    const { data } = await api.post<RestaurantTable>('/tables', payload)
    return data
  },

  async updateTable(
    tableId: string,
    payload: TableUpdatePayload,
  ): Promise<RestaurantTable> {
    const { data } = await api.patch<RestaurantTable>(
      `/tables/${tableId}`,
      payload,
    )
    return data
  },

  async getSessions(tableId: string): Promise<TableSession[]> {
    const { data } = await api.get<TableSession[]>(
      `/tables/${tableId}/sessions`,
      { params: { skip: 0, limit: 100 } },
    )
    return data
  },

  async openSession(tableId: string): Promise<TableSession> {
    const { data } = await api.post<TableSession>(
      `/tables/${tableId}/sessions`,
    )
    return data
  },

  async closeSession(sessionId: string): Promise<TableSession> {
    const { data } = await api.post<TableSession>(
      `/tables/sessions/${sessionId}/close`,
    )
    return data
  },
}
