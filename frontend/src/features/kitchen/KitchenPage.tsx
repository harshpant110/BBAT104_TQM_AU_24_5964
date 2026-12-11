import { useState } from 'react'
import { ChefHat, RefreshCw } from 'lucide-react'
import { useAuth } from '../auth/useAuth'
import { getApiErrorMessage } from '../../lib/api-error'
import {
  ErrorState,
  LoadingState,
  PageHeader,
  StatusBadge,
} from '../../components/ui'
import { useKitchenQueue, useUpdateKitchenStatus } from './useKitchen'
import type { KitchenQueueItem, KitchenStatus } from './types'

const transitions: Partial<Record<KitchenStatus, KitchenStatus[]>> = {
  QUEUED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['SERVED', 'CANCELLED'],
}

const permissionForStatus = (status: KitchenStatus) => {
  if (status === 'SERVED') return 'kitchen.serve'
  if (status === 'CANCELLED') return 'orders.cancel'
  return 'kitchen.update'
}

export default function KitchenPage() {
  const { user } = useAuth()
  const permissions = user?.permissions ?? []
  const queueQuery = useKitchenQueue()
  const updateStatus = useUpdateKitchenStatus()
  const [queueSearch, setQueueSearch] = useState('')
  const [queueStatusFilter, setQueueStatusFilter] = useState('')

  if (queueQuery.isLoading) return <LoadingState />
  if (queueQuery.isError) {
    return (
      <ErrorState
        message={getApiErrorMessage(queueQuery.error)}
        onRetry={() => void queueQuery.refetch()}
      />
    )
  }

  const queue = queueQuery.data ?? []
  const availableQueueStatuses = [...new Set(queue.map((item) => item.kitchen_status))].sort()
  const term = queueSearch.trim().toLowerCase()
  const filteredQueue = queue.filter((item) => {
    const matchesSearch =
      !term ||
      item.order_number.toLowerCase().includes(term) ||
      item.item_name.toLowerCase().includes(term) ||
      (item.special_instructions ?? '').toLowerCase().includes(term)
    const matchesStatus = !queueStatusFilter || item.kitchen_status === queueStatusFilter
    return matchesSearch && matchesStatus
  })

  const changeStatus = async (
    item: KitchenQueueItem,
    status: KitchenStatus,
  ) => {
    await updateStatus.mutateAsync({
      itemId: item.item_id,
      payload: { status: status as Exclude<KitchenStatus, 'QUEUED'> },
    })
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Kitchen display"
        description="Live preparation queue and item-level status control."
        actions={
          <button
            onClick={() => void queueQuery.refetch()}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800"
          >
            <RefreshCw size={16} />
            Refresh
          </button>
        }
      />

      {updateStatus.isError && (
        <div className="rounded-lg border border-red-900 bg-red-950/40 p-3 text-sm text-red-300">
          {getApiErrorMessage(updateStatus.error)}
        </div>
      )}

      <section className="grid gap-3 rounded-xl border border-slate-800 bg-slate-900 p-4 md:grid-cols-[1fr_220px]">
        <input
          value={queueSearch}
          onChange={(event) => setQueueSearch(event.target.value)}
          placeholder="Search order number, item or instructions"
          aria-label="Search kitchen queue"
          className="form-input w-full"
        />
        <select
          value={queueStatusFilter}
          onChange={(event) => setQueueStatusFilter(event.target.value)}
          aria-label="Filter kitchen queue by status"
          className="form-input w-full"
        >
          <option value="">All kitchen statuses</option>
          {availableQueueStatuses.map((status) => (
            <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>
          ))}
        </select>
      </section>

      {filteredQueue.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-12 text-center">
          <ChefHat className="mx-auto mb-3 text-slate-500" size={32} />
          <h2 className="font-semibold text-white">
            {queue.length === 0 ? 'Kitchen queue is clear' : 'No matching kitchen items'}
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            {queue.length === 0
              ? 'New order items will appear here when submitted.'
              : 'Change the search term or status filter to see more items.'}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {filteredQueue.map((item) => {
            const nextStatuses = transitions[item.kitchen_status] ?? []

            return (
              <article
                key={item.item_id}
                className="rounded-xl border border-slate-800 bg-slate-900 p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-orange-400">
                      {item.order_number} · {item.order_type}
                    </p>
                    <h2 className="mt-1 text-lg font-semibold text-white">
                      {item.item_name}
                    </h2>
                    <p className="text-sm text-slate-400">
                      Quantity: {item.quantity}
                    </p>
                  </div>
                  <StatusBadge status={item.kitchen_status} />
                </div>

                {item.special_instructions && (
                  <div className="mt-4 rounded-lg bg-slate-950 p-3">
                    <p className="text-xs font-semibold uppercase text-slate-500">
                      Special instructions
                    </p>
                    <p className="mt-1 text-sm text-slate-300">
                      {item.special_instructions}
                    </p>
                  </div>
                )}

                {item.order_notes && (
                  <p className="mt-3 text-sm text-slate-400">
                    Order note: {item.order_notes}
                  </p>
                )}

                {nextStatuses.length > 0 && (
                  <div className="mt-5 flex flex-wrap gap-2">
                    {nextStatuses.map((status) => {
                      const allowed = permissions.includes(
                        permissionForStatus(status),
                      )
                      const isCancel = status === 'CANCELLED'

                      if (!allowed) return null

                      return (
                        <button
                          key={status}
                          onClick={() => void changeStatus(item, status)}
                          disabled={updateStatus.isPending}
                          className={`rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-40 ${
                            isCancel
                              ? 'border border-red-900 text-red-300 hover:bg-red-950'
                              : 'bg-orange-500 text-white hover:bg-orange-400'
                          }`}
                        >
                          {status.replace('_', ' ')}
                        </button>
                      )
                    })}
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}
