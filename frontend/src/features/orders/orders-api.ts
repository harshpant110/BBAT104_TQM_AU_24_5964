import { api } from '../../lib/api'
import type { MenuCategory } from '../menu/types'
import type {
  MenuItemOption,
  Order,
  OrderCreatePayload,
  TableSessionOption,
} from './types'

export const ordersApi = {
  async getOrders(): Promise<Order[]> {
    const { data } = await api.get<Order[]>('/orders', {
      params: { skip: 0, limit: 200 },
    })
    return data
  },

  async getOrder(id: string): Promise<Order> {
    const { data } = await api.get<Order>(`/orders/${id}`)
    return data
  },

  async createOrder(payload: OrderCreatePayload): Promise<Order> {
    const { data } = await api.post<Order>('/orders', payload)
    return data
  },

  async getMenuCategories(): Promise<MenuCategory[]> {
    const { data } = await api.get<MenuCategory[]>('/menu/categories', {
      params: { skip: 0, limit: 200 },
    })
    return data
  },

  async getMenuItems(): Promise<MenuItemOption[]> {
    const { data } = await api.get<MenuItemOption[]>('/menu/items', {
      params: { skip: 0, limit: 200 },
    })
    return data
  },

  async getOpenSessions(): Promise<TableSessionOption[]> {
    const { data } = await api.get<TableSessionOption[]>('/tables/sessions', {
      params: { skip: 0, limit: 200, status: 'OPEN' },
    })
    return data
  },
}
