import { api } from '../../lib/api'
import type {
  AvailabilityPayload,
  CategoryPayload,
  CategoryUpdatePayload,
  MenuCategory,
  MenuItem,
  MenuItemPayload,
  MenuItemUpdatePayload,
} from './types'

export const menuApi = {
  async getCategories(): Promise<MenuCategory[]> {
    const { data } = await api.get<MenuCategory[]>(
      '/menu/management/categories',
      { params: { skip: 0, limit: 200 } },
    )
    return data
  },

  async createCategory(payload: CategoryPayload): Promise<MenuCategory> {
    const { data } = await api.post<MenuCategory>(
      '/menu/categories',
      payload,
    )
    return data
  },

  async updateCategory(
    id: string,
    payload: CategoryUpdatePayload,
  ): Promise<MenuCategory> {
    const { data } = await api.patch<MenuCategory>(
      `/menu/categories/${id}`,
      payload,
    )
    return data
  },

  async deleteCategory(id: string): Promise<void> {
    await api.delete(`/menu/categories/${id}`)
  },

  async getItems(categoryId?: string): Promise<MenuItem[]> {
    const { data } = await api.get<MenuItem[]>(
      '/menu/management/items',
      {
        params: {
          skip: 0,
          limit: 200,
          include_inactive: true,
          include_unavailable: true,
          ...(categoryId ? { category_id: categoryId } : {}),
        },
      },
    )
    return data
  },

  async createItem(payload: MenuItemPayload): Promise<MenuItem> {
    const { data } = await api.post<MenuItem>('/menu/items', payload)
    return data
  },

  async updateItem(
    id: string,
    payload: MenuItemUpdatePayload,
  ): Promise<MenuItem> {
    const { data } = await api.patch<MenuItem>(
      `/menu/items/${id}`,
      payload,
    )
    return data
  },

  async updateAvailability(
    id: string,
    payload: AvailabilityPayload,
  ): Promise<MenuItem> {
    const { data } = await api.patch<MenuItem>(
      `/menu/items/${id}/availability`,
      payload,
    )
    return data
  },
}
