import { api } from '../../lib/api'
import type {
  Permission,
  Role,
  RolePermissionsResponse,
  UpdateRolePermissionsPayload,
  UpdateUserOverridesPayload,
  UserPermissionsResponse,
  ManagedUser,
  CreateManagedUserPayload,
} from './types'

export const teamApi = {
  async getRoles(): Promise<Role[]> {
    const { data } = await api.get<Role[]>('/roles/', {
      params: { skip: 0, limit: 200 },
    })
    return data
  },

  async getPermissions(): Promise<Permission[]> {
    const { data } = await api.get<Permission[]>('/permissions/', {
      params: { skip: 0, limit: 200 },
    })
    return data
  },

  async getUsers(): Promise<ManagedUser[]> {
    const { data } = await api.get<ManagedUser[]>('/users/', {
      params: { skip: 0, limit: 200 },
    })
    return data
  },

  async createUser(payload: CreateManagedUserPayload): Promise<ManagedUser> {
    const { data } = await api.post<ManagedUser>('/users/', payload)
    return data
  },

  async assignUserRole(userId: string, roleId: string): Promise<ManagedUser> {
    const { data } = await api.patch<ManagedUser>(`/users/${userId}/role`, {
      role_id: roleId,
    })
    return data
  },

  async setUserStatus(userId: string, isActive: boolean): Promise<ManagedUser> {
    const { data } = await api.patch<ManagedUser>(`/users/${userId}/status`, {
      is_active: isActive,
    })
    return data
  },

  async getRolePermissions(roleId: string): Promise<RolePermissionsResponse> {
    const { data } = await api.get<RolePermissionsResponse>(
      `/roles/${roleId}/permissions`,
    )
    return data
  },

  async updateRolePermissions(
    roleId: string,
    payload: UpdateRolePermissionsPayload,
  ): Promise<RolePermissionsResponse> {
    const { data } = await api.put<RolePermissionsResponse>(
      `/roles/${roleId}/permissions`,
      payload,
    )
    return data
  },

  async getUserPermissions(userId: string): Promise<UserPermissionsResponse> {
    const { data } = await api.get<UserPermissionsResponse>(
      `/users/${userId}/permissions`,
    )
    return data
  },

  async updateUserOverrides(
    userId: string,
    payload: UpdateUserOverridesPayload,
  ): Promise<UserPermissionsResponse> {
    const { data } = await api.put<UserPermissionsResponse>(
      `/users/${userId}/permission-overrides`,
      payload,
    )
    return data
  },
}
