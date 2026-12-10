import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ShieldCheck, Users } from 'lucide-react'
import PageHeader from '../../components/ui/PageHeader'
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../components/ui'
import { getApiErrorMessage } from '../../lib/api-error'
import { useAuth } from '../auth/useAuth'
import {
  teamKeys,
  usePermissions,
  useRolePermissions,
  useRoles,
  useUpdateRolePermissions,
  useUserPermissions,
  useUsers,
  useCreateUser,
  useAssignUserRole,
  useSetUserStatus,
} from './useTeam'

export default function TeamPage() {
  const { user } = useAuth()
  const client = useQueryClient()
  const rolesQuery = useRoles()
  const permissionsQuery = usePermissions()
  const updateRole = useUpdateRolePermissions()
  const usersQuery = useUsers()
  const createUser = useCreateUser()
  const assignUserRole = useAssignUserRole()
  const setUserStatus = useSetUserStatus()

  const [userSearch, setUserSearch] = useState('')
  const [newUsername, setNewUsername] = useState('')
  const [newEmail, setNewEmail] = useState('')
  const [newFullName, setNewFullName] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [newRoleId, setNewRoleId] = useState('')

  const [selectedRoleId, setSelectedRoleId] = useState('')
  const [userIdInput, setUserIdInput] = useState('')
  const [lookedUpUserId, setLookedUpUserId] = useState('')

  const rolePermissionsQuery = useRolePermissions(selectedRoleId)
  const userPermissionsQuery = useUserPermissions(lookedUpUserId)

  const roles = rolesQuery.data ?? []
  const permissions = permissionsQuery.data ?? []
  const selectedRole = roles.find((role) => role.id === selectedRoleId)
  const grantedKeys = new Set(
    rolePermissionsQuery.data?.permissions.map((permission) => permission.key) ?? [],
  )
  const canManageRoles = user?.permissions.includes('roles.manage_permissions') ?? false
  const canCreateUsers =
    (user?.permissions.includes('users.create') ?? false) &&
    (user?.permissions.includes('users.assign_role') ?? false)
  const canAssignRoles = user?.permissions.includes('users.assign_role') ?? false
  const canManageStatus = user?.permissions.includes('users.manage_status') ?? false
  const visibleUsers = (usersQuery.data ?? []).filter((item) => {
    const term = userSearch.trim().toLowerCase()
    return !term || [
      item.username,
      item.email,
      item.full_name,
      item.role_name,
    ].some((value) => value.toLowerCase().includes(term))
  })

  function selectRole(roleId: string) {
    setSelectedRoleId(roleId)
    updateRole.reset()
  }

  async function saveRolePermissions() {
    if (!selectedRoleId) return
    try {
      await updateRole.mutateAsync({
        roleId: selectedRoleId,
        payload: {
          permission_keys: permissions
            .filter((permission) => grantedKeys.has(permission.key))
            .map((permission) => permission.key),
        },
      })
    } catch {
      // Mutation error is rendered below.
    }
  }

  function lookupUser(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setLookedUpUserId(userIdInput.trim())
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Team & Access"
        description="Manage accounts, assign access roles and configure permissions."
      />

      {(rolesQuery.isError || permissionsQuery.isError || updateRole.isError) && (
        <ErrorState
          message={getApiErrorMessage(
            rolesQuery.error ?? permissionsQuery.error ?? updateRole.error,
          )}
          onRetry={() => {
            void rolesQuery.refetch()
            void permissionsQuery.refetch()
            updateRole.reset()
          }}
        />
      )}

      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
        <div className="mb-4 flex items-center gap-3">
          <Users className="text-orange-400" />
          <div>
            <h2 className="font-semibold text-white">User management</h2>
            <p className="text-sm text-slate-400">
              Create accounts, assign roles and manage account access.
            </p>
          </div>
        </div>

        {canCreateUsers && (
          <form
            className="mb-6 grid gap-3 rounded-xl border border-slate-800 bg-slate-950 p-4 md:grid-cols-2"
            onSubmit={async (event) => {
              event.preventDefault()
              if (!newRoleId) return
              try {
                await createUser.mutateAsync({
                  username: newUsername.trim(),
                  email: newEmail.trim(),
                  full_name: newFullName.trim(),
                  password: newPassword,
                  role_id: newRoleId,
                })
                setNewUsername('')
                setNewEmail('')
                setNewFullName('')
                setNewPassword('')
                setNewRoleId('')
              } catch {
                // Mutation error is shown below.
              }
            }}
          >
            <h3 className="font-medium text-white md:col-span-2">Create account</h3>
            <input
              value={newFullName}
              onChange={(event) => setNewFullName(event.target.value)}
              placeholder="Full name"
              required
              minLength={2}
              maxLength={150}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white"
            />
            <input
              value={newUsername}
              onChange={(event) => setNewUsername(event.target.value)}
              placeholder="Username"
              required
              minLength={3}
              maxLength={80}
              pattern="[a-zA-Z0-9_.-]+"
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white"
            />
            <input
              type="email"
              value={newEmail}
              onChange={(event) => setNewEmail(event.target.value)}
              placeholder="Email address"
              required
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white"
            />
            <input
              type="password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              placeholder="Temporary password (12+ characters)"
              required
              minLength={12}
              maxLength={128}
              autoComplete="new-password"
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white"
            />
            <select
              value={newRoleId}
              onChange={(event) => setNewRoleId(event.target.value)}
              required
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white"
            >
              <option value="">Choose account role</option>
              {roles
                .filter((role) =>
                  role.name !== 'Owner' &&
                  (role.name !== 'Admin' || user?.role === 'Owner'),
                )
                .map((role) => (
                  <option key={role.id} value={role.id}>{role.name}</option>
                ))}
            </select>
            <button
              type="submit"
              disabled={createUser.isPending || !newRoleId}
              className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-400 disabled:opacity-50"
            >
              {createUser.isPending ? 'Creating...' : 'Create account'}
            </button>
            {createUser.isError && (
              <p className="text-sm text-red-400 md:col-span-2">
                {getApiErrorMessage(createUser.error)}
              </p>
            )}
          </form>
        )}

        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-medium text-white">Accounts</h3>
          <input
            value={userSearch}
            onChange={(event) => setUserSearch(event.target.value)}
            placeholder="Search name, username, email or role"
            className="w-full max-w-sm rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>

        {usersQuery.isLoading ? (
          <LoadingState message="Loading accounts..." />
        ) : usersQuery.isError ? (
          <ErrorState
            message={getApiErrorMessage(usersQuery.error)}
            onRetry={() => void usersQuery.refetch()}
          />
        ) : visibleUsers.length === 0 ? (
          <EmptyState title="No matching accounts" />
        ) : (
          <div className="space-y-2">
            {visibleUsers.map((account) => (
              <div
                key={account.id}
                className="grid gap-3 rounded-lg border border-slate-800 bg-slate-950 p-3 md:grid-cols-[minmax(0,1fr)_180px_auto] md:items-center"
              >
                <div className="min-w-0">
                  <p className="font-medium text-white">{account.full_name}</p>
                  <p className="break-all text-xs text-slate-400">
                    {account.username} · {account.email}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {account.is_owner ? 'Protected Owner account' : account.is_active ? 'Active' : 'Inactive'}
                  </p>
                </div>

                <select
                  value={account.role_id}
                  disabled={!canAssignRoles || account.is_owner || account.id === user?.id}
                  onChange={async (event) => {
                    try {
                      await assignUserRole.mutateAsync({
                        userId: account.id,
                        roleId: event.target.value,
                      })
                    } catch {
                      // Mutation error is shown below.
                    }
                  }}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white disabled:opacity-60"
                >
                  {roles
                    .filter((role) =>
                      role.name !== 'Owner' &&
                      (role.name !== 'Admin' || user?.role === 'Owner'),
                    )
                    .map((role) => (
                      <option key={role.id} value={role.id}>{role.name}</option>
                    ))}
                </select>

                <button
                  type="button"
                  disabled={
                    !canManageStatus ||
                    account.is_owner ||
                    account.id === user?.id ||
                    setUserStatus.isPending
                  }
                  onClick={async () => {
                    try {
                      await setUserStatus.mutateAsync({
                        userId: account.id,
                        isActive: !account.is_active,
                      })
                    } catch {
                      // Mutation error is shown below.
                    }
                  }}
                  className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-white hover:bg-slate-800 disabled:opacity-40"
                >
                  {account.is_active ? 'Deactivate' : 'Activate'}
                </button>
              </div>
            ))}
          </div>
        )}

        {(assignUserRole.isError || setUserStatus.isError) && (
          <p className="mt-3 text-sm text-red-400">
            {getApiErrorMessage(assignUserRole.error ?? setUserStatus.error)}
          </p>
        )}
      </section>

      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
        <div className="mb-4 flex items-center gap-3">
          <ShieldCheck className="text-orange-400" />
          <div>
            <h2 className="font-semibold text-white">Role permissions</h2>
            <p className="text-sm text-slate-400">
              Changes affect every user assigned to the selected role.
            </p>
          </div>
        </div>

        {rolesQuery.isLoading || permissionsQuery.isLoading ? (
          <LoadingState message="Loading roles and permissions..." />
        ) : roles.length === 0 ? (
          <EmptyState title="No roles available" />
        ) : (
          <>
            <label className="mb-2 block text-sm text-slate-300">
              Select role
            </label>
            <select
              value={selectedRoleId}
              onChange={(event) => selectRole(event.target.value)}
              className="mb-5 w-full max-w-md rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
            >
              <option value="">Choose a role</option>
              {roles.map((role) => (
                <option key={role.id} value={role.id}>
                  {role.name}{role.is_system ? ' (system)' : ''}
                </option>
              ))}
            </select>

            {selectedRoleId && (
              <>
                {rolePermissionsQuery.isLoading ? (
                  <LoadingState message="Loading role permissions..." />
                ) : rolePermissionsQuery.isError ? (
                  <ErrorState
                    message={getApiErrorMessage(rolePermissionsQuery.error)}
                    onRetry={() => void rolePermissionsQuery.refetch()}
                  />
                ) : (
                  <>
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="font-medium text-white">
                          {selectedRole?.name}
                        </p>
                        <p className="text-xs text-slate-500">
                          {grantedKeys.size} permissions currently granted
                        </p>
                      </div>
                      {canManageRoles && (
                        <button
                          type="button"
                          onClick={() => void saveRolePermissions()}
                          disabled={updateRole.isPending || selectedRole?.name === 'Owner'}
                          className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-400 disabled:opacity-50"
                        >
                          {updateRole.isPending ? 'Saving...' : 'Save role permissions'}
                        </button>
                      )}
                    </div>

                    {selectedRole?.name === 'Owner' && (
                      <p className="mb-4 rounded-lg border border-amber-800 bg-amber-950/30 p-3 text-sm text-amber-200">
                        The Owner role is protected and cannot be modified.
                      </p>
                    )}

                    <div className="grid gap-3 md:grid-cols-2">
                      {permissions.map((permission) => (
                        <label
                          key={permission.key}
                          className="flex items-start gap-3 rounded-lg border border-slate-800 bg-slate-950 p-3"
                        >
                          <input
                            type="checkbox"
                            checked={grantedKeys.has(permission.key)}
                            disabled={
                              !canManageRoles ||
                              updateRole.isPending ||
                              selectedRole?.name === 'Owner'
                            }
                            onChange={(event) => {
                              const next = new Set(grantedKeys)
                              if (event.target.checked) {
                                next.add(permission.key)
                              } else {
                                next.delete(permission.key)
                              }
                              void client.setQueryData(
                                teamKeys.rolePermissions(selectedRoleId),
                                {
                                  ...rolePermissionsQuery.data,
                                  permissions: permissions.filter((item) =>
                                    next.has(item.key),
                                  ),
                                },
                              )
                            }}
                            className="mt-1 accent-orange-500"
                          />
                          <span className="min-w-0">
                            <span className="block break-all text-sm font-medium text-white">
                              {permission.key}
                            </span>
                            <span className="mt-1 block text-xs text-slate-500">
                              {permission.category}
                              {permission.description
                                ? ` · ${permission.description}`
                                : ''}
                            </span>
                          </span>
                        </label>
                      ))}
                    </div>
                  </>
                )}
              </>
            )}
          </>
        )}
      </section>

      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
        <div className="mb-4 flex items-center gap-3">
          <Users className="text-orange-400" />
          <div>
            <h2 className="font-semibold text-white">User permission lookup</h2>
            <p className="text-sm text-slate-400">
              Look up an existing user by UUID. The backend does not currently provide a staff directory.
            </p>
          </div>
        </div>

        <form onSubmit={lookupUser} className="flex flex-col gap-3 sm:flex-row">
          <input
            value={userIdInput}
            onChange={(event) => setUserIdInput(event.target.value)}
            placeholder="Enter user UUID"
            required
            className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
          />
          <button
            type="submit"
            className="rounded-lg bg-slate-700 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-600"
          >
            Look up user
          </button>
        </form>

        {userPermissionsQuery.isFetching && (
          <LoadingState message="Looking up user permissions..." />
        )}
        {userPermissionsQuery.isError && (
          <ErrorState
            message={getApiErrorMessage(userPermissionsQuery.error)}
            onRetry={() => void userPermissionsQuery.refetch()}
          />
        )}
        {userPermissionsQuery.data && (
          <div className="mt-5">
            <div className="mb-3 rounded-lg bg-slate-950 p-4">
              <p className="font-semibold text-white">
                {userPermissionsQuery.data.username}
              </p>
              <p className="mt-1 break-all text-xs text-slate-500">
                {userPermissionsQuery.data.user_id}
              </p>
              <p className="mt-2 text-sm text-slate-300">
                {userPermissionsQuery.data.is_owner
                  ? 'Owner account'
                  : userPermissionsQuery.data.is_active
                    ? 'Active account'
                    : 'Inactive account'}
              </p>
            </div>
            <div className="space-y-2">
              {userPermissionsQuery.data.permissions.map((permission) => (
                <div
                  key={permission.key}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 p-3"
                >
                  <span className="break-all text-sm text-slate-300">
                    {permission.key}
                  </span>
                  <span className="text-xs text-slate-400">
                    {permission.override ?? 'ROLE'}
                    {' · '}
                    {permission.effective ? 'Allowed' : 'Denied'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
