export interface Role {
  id: string
  name: string
  description: string | null
  is_system: boolean
}

export interface Permission {
  key: string
  category: string
  description: string | null
}

export interface RolePermission {
  key: string
  category: string
  description: string | null
}

export interface UserPermission {
  key: string
  category: string
  description: string | null
  role_granted: boolean
  override: 'GRANT' | 'DENY' | null
  effective: boolean
}

export interface UserPermissionsResponse {
  user_id: string
  username: string
  role_id: string
  is_active: boolean
  is_owner: boolean
  permissions: UserPermission[]
}

export interface RolePermissionsResponse {
  role_id: string
  role_name: string
  permissions: RolePermission[]
}

export interface UpdateRolePermissionsPayload {
  permission_keys: string[]
}

export interface PermissionOverrideChange {
  permission_key: string
  effect: 'GRANT' | 'DENY' | 'INHERIT'
}

export interface UpdateUserOverridesPayload {
  changes: PermissionOverrideChange[]
}

export interface ManagedUser {
  id: string
  username: string
  email: string
  full_name: string
  role_id: string
  role_name: string
  is_active: boolean
  is_owner: boolean
  created_at: string | null
}

export interface CreateManagedUserPayload {
  username: string
  email: string
  full_name: string
  password: string
  role_id: string
}
