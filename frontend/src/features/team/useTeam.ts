import {
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { teamApi } from './team-api'
import type {
  UpdateRolePermissionsPayload,
  UpdateUserOverridesPayload,
  CreateManagedUserPayload,
} from './types'

export const teamKeys = {
  all: ['team'] as const,
  roles: ['team', 'roles'] as const,
  permissions: ['team', 'permissions'] as const,
  users: ['team', 'users'] as const,
  rolePermissions: (roleId: string) =>
    ['team', 'roles', roleId, 'permissions'] as const,
  userPermissions: (userId: string) =>
    ['team', 'users', userId, 'permissions'] as const,
}

export function useRoles() {
  return useQuery({ queryKey: teamKeys.roles, queryFn: teamApi.getRoles })
}

export function usePermissions() {
  return useQuery({
    queryKey: teamKeys.permissions,
    queryFn: teamApi.getPermissions,
  })
}

export function useUsers() {
  return useQuery({ queryKey: teamKeys.users, queryFn: teamApi.getUsers })
}

export function useRolePermissions(roleId: string) {
  return useQuery({
    queryKey: teamKeys.rolePermissions(roleId),
    queryFn: () => teamApi.getRolePermissions(roleId),
    enabled: Boolean(roleId),
  })
}

export function useUserPermissions(userId: string) {
  return useQuery({
    queryKey: teamKeys.userPermissions(userId),
    queryFn: () => teamApi.getUserPermissions(userId),
    enabled: Boolean(userId),
  })
}

export function useCreateUser() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (payload: CreateManagedUserPayload) =>
      teamApi.createUser(payload),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: teamKeys.users })
    },
  })
}

export function useAssignUserRole() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ userId, roleId }: { userId: string; roleId: string }) =>
      teamApi.assignUserRole(userId, roleId),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: teamKeys.users })
      void client.invalidateQueries({ queryKey: teamKeys.all })
    },
  })
}

export function useSetUserStatus() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ userId, isActive }: { userId: string; isActive: boolean }) =>
      teamApi.setUserStatus(userId, isActive),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: teamKeys.users })
      void client.invalidateQueries({ queryKey: teamKeys.all })
    },
  })
}

export function useUpdateRolePermissions() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({
      roleId,
      payload,
    }: {
      roleId: string
      payload: UpdateRolePermissionsPayload
    }) => teamApi.updateRolePermissions(roleId, payload),
    onSuccess: (_, variables) => {
      void client.invalidateQueries({
        queryKey: teamKeys.rolePermissions(variables.roleId),
      })
      void client.invalidateQueries({ queryKey: teamKeys.all })
    },
  })
}

export function useUpdateUserOverrides() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({
      userId,
      payload,
    }: {
      userId: string
      payload: UpdateUserOverridesPayload
    }) => teamApi.updateUserOverrides(userId, payload),
    onSuccess: (_, variables) => {
      void client.invalidateQueries({
        queryKey: teamKeys.userPermissions(variables.userId),
      })
      void client.invalidateQueries({ queryKey: teamKeys.all })
    },
  })
}
