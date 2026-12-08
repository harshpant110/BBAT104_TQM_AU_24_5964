import { useState } from 'react'
import { Plus, RefreshCw, X } from 'lucide-react'
import { useAuth } from '../auth/useAuth'
import { getApiErrorMessage } from '../../lib/api-error'
import {
  ErrorState,
  LoadingState,
  PageHeader,
  StatusBadge,
} from '../../components/ui'
import {
  useCreateTable,
  useOpenTableSession,
  useTables,
  useUpdateTable,
} from './useTables'
import { useTableSessions, useCloseTableSession } from './useTables'

export default function TablesPage() {
  const { user } = useAuth()
  const permissions = user?.permissions ?? []
  const canManage = permissions.includes('tables.manage')
  const canManageSessions = permissions.includes('tables.manage_sessions')

  const tablesQuery = useTables(true)
  const createTable = useCreateTable()
  const updateTable = useUpdateTable()
  const openSession = useOpenTableSession()
  const closeSession = useCloseTableSession()

  const [showForm, setShowForm] = useState(false)
  const [tableNumber, setTableNumber] = useState('')
  const [capacity, setCapacity] = useState('2')
  const [location, setLocation] = useState('')
  const [selectedTableId, setSelectedTableId] = useState('')

  const sessionsQuery = useTableSessions(selectedTableId)
  const tables = tablesQuery.data ?? []
  const selectedTable = tables.find((table) => table.id === selectedTableId)

  const submitTable = async () => {
    if (!tableNumber.trim() || Number(capacity) < 1) return

    await createTable.mutateAsync({
      table_number: tableNumber.trim(),
      capacity: Number(capacity),
      location: location.trim() || null,
    })

    setTableNumber('')
    setCapacity('2')
    setLocation('')
    setShowForm(false)
  }

  const toggleActive = async (
    tableId: string,
    isActive: boolean,
  ) => {
    await updateTable.mutateAsync({
      tableId,
      payload: { is_active: !isActive },
    })
  }

  if (tablesQuery.isLoading) return <LoadingState />
  if (tablesQuery.isError) {
    return (
      <ErrorState
        message={getApiErrorMessage(tablesQuery.error)}
        onRetry={() => void tablesQuery.refetch()}
      />
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tables"
        description="Manage dining tables and their active service sessions."
        actions={
          <div className="flex gap-2">
            <button
              onClick={() => void tablesQuery.refetch()}
              className="rounded-lg border border-slate-700 p-2 text-slate-300 hover:bg-slate-800"
              aria-label="Refresh tables"
            >
              <RefreshCw size={17} />
            </button>
            {canManage && (
              <button
                onClick={() => setShowForm((value) => !value)}
                className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-400"
              >
                <Plus size={17} />
                Add table
              </button>
            )}
          </div>
        }
      />

      {showForm && (
        <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold text-white">Add dining table</h2>
            <button onClick={() => setShowForm(false)} aria-label="Close form">
              <X size={18} className="text-slate-400" />
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <label className="space-y-2 text-sm text-slate-300">
              Table number
              <input
                value={tableNumber}
                onChange={(event) => setTableNumber(event.target.value)}
                maxLength={20}
                className="form-input w-full"
                placeholder="e.g. T-01"
              />
            </label>
            <label className="space-y-2 text-sm text-slate-300">
              Seating capacity
              <input
                type="number"
                min={1}
                max={100}
                value={capacity}
                onChange={(event) => setCapacity(event.target.value)}
                className="form-input w-full"
              />
            </label>
            <label className="space-y-2 text-sm text-slate-300">
              Location
              <input
                value={location}
                onChange={(event) => setLocation(event.target.value)}
                maxLength={100}
                className="form-input w-full"
                placeholder="e.g. Indoor"
              />
            </label>
          </div>

          {createTable.isError && (
            <p className="mt-3 text-sm text-red-400">
              {getApiErrorMessage(createTable.error)}
            </p>
          )}

          <div className="mt-4 flex justify-end">
            <button
              onClick={() => void submitTable()}
              disabled={createTable.isPending || !tableNumber.trim()}
              className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
            >
              {createTable.isPending ? 'Saving…' : 'Save table'}
            </button>
          </div>
        </section>
      )}

      {(updateTable.isError || openSession.isError || closeSession.isError) && (
        <div className="rounded-lg border border-red-900 bg-red-950/40 p-3 text-sm text-red-300">
          {getApiErrorMessage(
            updateTable.error ?? openSession.error ?? closeSession.error,
          )}
        </div>
      )}

      {tables.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-10 text-center text-slate-400">
          No tables have been configured.
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {tables.map((table) => (
            <article
              key={table.id}
              className={`rounded-xl border bg-slate-900 p-5 ${
                table.is_active
                  ? 'border-slate-800'
                  : 'border-slate-800 opacity-60'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-white">
                    Table {table.table_number}
                  </h2>
                  <p className="mt-1 text-sm text-slate-400">
                    Capacity: {table.capacity}
                  </p>
                  {table.location && (
                    <p className="text-xs text-slate-500">{table.location}</p>
                  )}
                </div>
                <StatusBadge
                  status={table.is_active ? table.status : 'INACTIVE'}
                />
              </div>

              <div className="mt-5 flex flex-wrap gap-2">
                <button
                  onClick={() => setSelectedTableId(table.id)}
                  className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
                >
                  Session history
                </button>

                {canManageSessions && table.is_active && (
                  table.status === 'AVAILABLE' ? (
                    <button
                      onClick={() => void openSession.mutateAsync(table.id)}
                      disabled={openSession.isPending}
                      className="rounded-lg bg-orange-500 px-3 py-2 text-xs font-semibold text-white hover:bg-orange-400 disabled:opacity-40"
                    >
                      Open session
                    </button>
                  ) : (
                    <button
                      onClick={() => setSelectedTableId(table.id)}
                      className="rounded-lg bg-orange-500 px-3 py-2 text-xs font-semibold text-white hover:bg-orange-400"
                    >
                      Manage session
                    </button>
                  )
                )}

                {canManage && (
                  <button
                    onClick={() => void toggleActive(table.id, table.is_active)}
                    disabled={updateTable.isPending}
                    className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                  >
                    {table.is_active ? 'Deactivate' : 'Activate'}
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {selectedTable && (
        <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold text-white">
                Table {selectedTable.table_number} — Sessions
              </h2>
              <p className="text-xs text-slate-400">
                Session history returned by the server
              </p>
            </div>
            <button
              onClick={() => setSelectedTableId('')}
              className="rounded-lg p-2 text-slate-400 hover:bg-slate-800"
              aria-label="Close session history"
            >
              <X size={18} />
            </button>
          </div>

          {sessionsQuery.isLoading ? (
            <LoadingState />
          ) : sessionsQuery.isError ? (
            <p className="mt-4 text-sm text-red-400">
              {getApiErrorMessage(sessionsQuery.error)}
            </p>
          ) : (sessionsQuery.data ?? []).length === 0 ? (
            <p className="mt-4 text-sm text-slate-400">
              No sessions recorded for this table.
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              {sessionsQuery.data?.map((session) => (
                <div
                  key={session.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 p-3"
                >
                  <div>
                    <p className="text-sm text-white">
                      {new Date(session.opened_at).toLocaleString()}
                    </p>
                    <p className="text-xs text-slate-400">
                      {session.closed_at
                        ? `Closed ${new Date(session.closed_at).toLocaleString()}`
                        : 'Currently open'}
                    </p>
                    <p className="mt-1 font-mono text-xs text-slate-500">
                      {session.id}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <StatusBadge status={session.status} />
                    {session.status === 'OPEN' && canManageSessions && (
                      <button
                        onClick={() =>
                          void closeSession.mutateAsync(session.id)
                        }
                        disabled={closeSession.isPending}
                        className="rounded-lg border border-red-900 px-3 py-2 text-xs text-red-300 hover:bg-red-950 disabled:opacity-40"
                      >
                        Close session
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  )
}
