import { useMemo, useState } from 'react'
import axios from 'axios'
import { Plus, RefreshCw, ShoppingBag, X } from 'lucide-react'
import { useAuth } from '../auth/useAuth'
import { getApiErrorMessage } from '../../lib/api-error'
import {
  ErrorState,
  LoadingState,
  PageHeader,
  StatusBadge,
} from '../../components/ui'
import {
  useCreateOrder,
  useOrderMenuItems,
  useOrders,
} from './useOrders'
import type {
  OrderCreatePayload,
  OrderType,
} from './types'

interface DraftItem {
  menu_item_id: string
  quantity: number
  special_instructions: string
}

const money = (value: string | number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
  }).format(Number(value))


interface InsufficientStockError {
  ingredient: string
  required: string | number
  available: string | number
}

function getInsufficientStockError(
  error: unknown,
): InsufficientStockError | null {
  if (!axios.isAxiosError(error) || error.response?.status !== 409) {
    return null
  }

  const detail: unknown = error.response.data?.detail

  if (typeof detail !== 'object' || detail === null || Array.isArray(detail)) {
    return null
  }

  const data = detail as Record<string, unknown>

  if (
    data.message !== 'Insufficient available inventory' ||
    typeof data.ingredient !== 'string' ||
    (typeof data.required !== 'string' && typeof data.required !== 'number') ||
    (typeof data.available !== 'string' && typeof data.available !== 'number')
  ) {
    return null
  }

  return {
    ingredient: data.ingredient,
    required: data.required,
    available: data.available,
  }
}

const LARGE_ORDER_CONFIRMATION_THRESHOLD = 20

export default function OrdersPage() {
  const { user } = useAuth()
  const permissions = user?.permissions ?? []
  const canCreate = permissions.includes('orders.create')

  const ordersQuery = useOrders()
  const menuQuery = useOrderMenuItems()
  const createOrder = useCreateOrder()

  const [showForm, setShowForm] = useState(false)
  const [orderType, setOrderType] = useState<OrderType>('TAKEAWAY')
  const [sessionId, setSessionId] = useState('')
  const [notes, setNotes] = useState('')
  const [draftItems, setDraftItems] = useState<DraftItem[]>([])
  const [selectedMenuItem, setSelectedMenuItem] = useState('')
  const [orderSearch, setOrderSearch] = useState('')
  const [orderStatusFilter, setOrderStatusFilter] = useState('')
  const [orderTypeFilter, setOrderTypeFilter] = useState('')

  const menuItems = useMemo(() => menuQuery.data ?? [], [menuQuery.data])
  const orders = ordersQuery.data ?? []
  const stockError = getInsufficientStockError(createOrder.error)
  const availableOrderStatuses = [...new Set(orders.map((order) => order.status))].sort()
  const filteredOrders = orders.filter((order) => {
    const term = orderSearch.trim().toLowerCase()
    const matchesSearch =
      !term ||
      order.order_number.toLowerCase().includes(term) ||
      order.order_type.toLowerCase().includes(term) ||
      order.status.toLowerCase().includes(term)
    const matchesStatus = !orderStatusFilter || order.status === orderStatusFilter
    const matchesType = !orderTypeFilter || order.order_type === orderTypeFilter
    return matchesSearch && matchesStatus && matchesType
  })

  const selectedItem = useMemo(
    () => menuItems.find((item) => item.id === selectedMenuItem),
    [menuItems, selectedMenuItem],
  )

  const addItem = () => {
    if (!selectedItem) return

    setDraftItems((current) => {
      const existing = current.find(
        (item) => item.menu_item_id === selectedItem.id,
      )

      if (existing) {
        return current.map((item) =>
          item.menu_item_id === selectedItem.id
            ? { ...item, quantity: item.quantity + 1 }
            : item,
        )
      }

      return [
        ...current,
        {
          menu_item_id: selectedItem.id,
          quantity: 1,
          special_instructions: '',
        },
      ]
    })

    setSelectedMenuItem('')
  }

  const updateQuantity = (menuItemId: string, quantity: number) => {
    setDraftItems((current) =>
      quantity < 1
        ? current.filter((item) => item.menu_item_id !== menuItemId)
        : current.map((item) =>
            item.menu_item_id === menuItemId
              ? { ...item, quantity }
              : item,
          ),
    )
  }

  const submitOrder = async () => {
    if (draftItems.length === 0) return

    if (
      (orderType === 'DINE_IN' || orderType === 'QR') &&
      !sessionId.trim()
    ) {
      return
    }

    const totalQuantity = draftItems.reduce(
      (total, item) => total + item.quantity,
      0,
    )

    if (
      totalQuantity >= LARGE_ORDER_CONFIRMATION_THRESHOLD &&
      !window.confirm(
        `You are placing an order for ${totalQuantity} items. This is a large quantity. Do you want to continue?`,
      )
    ) {
      return
    }

    const payload: OrderCreatePayload = {
      order_type: orderType,
      ...(orderType !== 'TAKEAWAY'
        ? { table_session_id: sessionId.trim() }
        : {}),
      notes: notes.trim() || null,
      items: draftItems.map((item) => ({
        menu_item_id: item.menu_item_id,
        quantity: item.quantity,
        addon_ids: [],
        special_instructions: item.special_instructions.trim() || null,
      })),
    }

    try {
      await createOrder.mutateAsync(payload)
      setDraftItems([])
      setNotes('')
      setSessionId('')
      setShowForm(false)
    } catch {
      // The mutation error is displayed below. Keep the draft intact.
    }
  }

  if (ordersQuery.isLoading) return <LoadingState />
  if (ordersQuery.isError) {
    return (
      <ErrorState
        message={getApiErrorMessage(ordersQuery.error)}
        onRetry={() => void ordersQuery.refetch()}
      />
    )
  }

  return (
    <div className="space-y-6">

      {stockError && showForm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="presentation"
        >
          <section
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="stock-error-title"
            aria-describedby="stock-error-description"
            className="w-full max-w-md rounded-xl border border-red-500/30 bg-slate-900 p-6 shadow-2xl"
          >
            <div className="mb-4 flex items-center gap-3">
              <div className="rounded-full bg-red-500/10 p-3 text-red-400">
                <ShoppingBag size={22} />
              </div>
              <div>
                <h2 id="stock-error-title" className="text-lg font-semibold text-white">
                  Insufficient stock
                </h2>
                <p className="text-sm text-slate-400">
                  This order cannot currently be fulfilled.
                </p>
              </div>
            </div>

            <div id="stock-error-description" className="space-y-3 rounded-lg bg-slate-800 p-4">
              <p className="text-sm text-slate-300">
                Ingredient: <strong className="text-white">{stockError.ingredient}</strong>
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="text-xs text-slate-400">Required</p>
                  <p className="text-lg font-semibold text-white">{stockError.required}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-400">Available</p>
                  <p className="text-lg font-semibold text-red-400">{stockError.available}</p>
                </div>
              </div>
              <p className="text-xs text-slate-400">
                Adjust the item quantities in your order and try again.
                Your current order draft has been preserved.
              </p>
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => createOrder.reset()}
                className="rounded-lg bg-orange-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-orange-400"
              >
                Review order
              </button>
            </div>
          </section>
        </div>
      )}

      <PageHeader
        title="Orders"
        description="Create and monitor restaurant orders."
        actions={
          canCreate ? (
            <button
              onClick={() => setShowForm((value) => !value)}
              className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-400"
            >
              <Plus size={17} />
              New order
            </button>
          ) : undefined
        }
      />

      {showForm && canCreate && (
        <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
          <div className="mb-5 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-white">Create order</h2>
            <button
              onClick={() => setShowForm(false)}
              className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white"
              aria-label="Close order form"
            >
              <X size={18} />
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <label className="space-y-2 text-sm text-slate-300">
              Order type
              <select
                value={orderType}
                onChange={(event) =>
                  setOrderType(event.target.value as OrderType)
                }
                className="form-input w-full"
              >
                <option value="TAKEAWAY">Takeaway</option>
                <option value="DINE_IN">Dine-in</option>
                <option value="QR">QR order</option>
              </select>
            </label>

            {orderType !== 'TAKEAWAY' && (
              <label className="space-y-2 text-sm text-slate-300">
                Open table session UUID
                <input
                  value={sessionId}
                  onChange={(event) => setSessionId(event.target.value)}
                  placeholder="Enter an existing open session UUID"
                  className="form-input w-full"
                />
              </label>
            )}
          </div>

          <div className="mt-5 grid gap-3 md:grid-cols-[1fr_auto]">
            <label className="space-y-2 text-sm text-slate-300">
              Menu item
              <select
                value={selectedMenuItem}
                onChange={(event) => setSelectedMenuItem(event.target.value)}
                className="form-input w-full"
                disabled={menuQuery.isLoading}
              >
                <option value="">Select an available item</option>
                {menuItems
                  .filter((item) => item.is_active && item.is_available)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} — {money(item.price)}
                    </option>
                  ))}
              </select>
            </label>
            <div className="flex items-end">
              <button
                onClick={addItem}
                disabled={!selectedItem}
                className="rounded-lg bg-slate-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-600 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Add item
              </button>
            </div>
          </div>

          {menuQuery.isError && (
            <p className="mt-3 text-sm text-red-400">
              Could not load menu items: {getApiErrorMessage(menuQuery.error)}
            </p>
          )}

          <div className="mt-5 space-y-3">
            {draftItems.map((item) => {
              const menuItem = menuItems.find(
                (entry) => entry.id === item.menu_item_id,
              )

              return (
                <div
                  key={item.menu_item_id}
                  className="grid gap-3 rounded-lg border border-slate-800 p-3 md:grid-cols-[1fr_100px_1fr_auto]"
                >
                  <div className="text-sm font-medium text-white">
                    {menuItem?.name ?? 'Menu item'}
                    <p className="text-xs text-slate-400">
                      {menuItem ? money(menuItem.price) : ''}
                    </p>
                  </div>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={item.quantity}
                    onChange={(event) =>
                      updateQuantity(
                        item.menu_item_id,
                        Math.min(100, Number(event.target.value)),
                      )
                    }
                    className="form-input w-full"
                    aria-label={`Quantity for ${menuItem?.name ?? 'item'}`}
                  />
                  <input
                    value={item.special_instructions}
                    onChange={(event) =>
                      setDraftItems((current) =>
                        current.map((entry) =>
                          entry.menu_item_id === item.menu_item_id
                            ? {
                                ...entry,
                                special_instructions: event.target.value,
                              }
                            : entry,
                        ),
                      )
                    }
                    maxLength={500}
                    placeholder="Special instructions"
                    className="form-input w-full"
                  />
                  <button
                    onClick={() => updateQuantity(item.menu_item_id, 0)}
                    className="rounded-lg p-2 text-red-400 hover:bg-slate-800"
                    aria-label="Remove item"
                  >
                    <X size={17} />
                  </button>
                </div>
              )
            })}
          </div>

          <label className="mt-5 block space-y-2 text-sm text-slate-300">
            Order notes
            <textarea
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              maxLength={1000}
              rows={2}
              className="form-input w-full"
              placeholder="Optional order notes"
            />
          </label>

          {createOrder.isError && !stockError && (
            <p className="mt-3 text-sm text-red-400">
              {getApiErrorMessage(createOrder.error)}
            </p>
          )}

          <div className="mt-5 flex justify-end">
            <button
              onClick={() => void submitOrder()}
              disabled={
                createOrder.isPending ||
                draftItems.length === 0 ||
                ((orderType === 'DINE_IN' || orderType === 'QR') &&
                  !sessionId.trim())
              }
              className="rounded-lg bg-orange-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {createOrder.isPending ? 'Creating…' : 'Create order'}
            </button>
          </div>
        </section>
      )}

      <section className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
        <div className="grid gap-3 border-b border-slate-800 p-4 md:grid-cols-3">
          <input
            value={orderSearch}
            onChange={(event) => setOrderSearch(event.target.value)}
            placeholder="Search order number, type or status"
            aria-label="Search orders"
            className="form-input w-full"
          />
          <select
            value={orderStatusFilter}
            onChange={(event) => setOrderStatusFilter(event.target.value)}
            aria-label="Filter orders by status"
            className="form-input w-full"
          >
            <option value="">All statuses</option>
            {availableOrderStatuses.map((status) => (
              <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>
            ))}
          </select>
          <select
            value={orderTypeFilter}
            onChange={(event) => setOrderTypeFilter(event.target.value)}
            aria-label="Filter orders by type"
            className="form-input w-full"
          >
            <option value="">All order types</option>
            <option value="DINE_IN">Dine in</option>
            <option value="TAKEAWAY">Takeaway</option>
            <option value="QR">QR</option>
          </select>
        </div>
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h2 className="font-semibold text-white">Recent orders</h2>
            <p className="text-xs text-slate-400">
              {filteredOrders.length} of {orders.length} returned orders
            </p>
          </div>
          <button
            onClick={() => void ordersQuery.refetch()}
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Refresh orders"
          >
            <RefreshCw size={17} />
          </button>
        </div>

        {filteredOrders.length === 0 ? (
          <div className="p-10 text-center">
            <ShoppingBag className="mx-auto mb-3 text-slate-500" size={28} />
            <p className="font-medium text-white">No matching orders</p>
            <p className="mt-1 text-sm text-slate-400">
              Orders will appear here when they are created.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-950/60 text-xs uppercase text-slate-400">
                <tr>
                  <th className="px-5 py-3">Order</th>
                  <th className="px-5 py-3">Type</th>
                  <th className="px-5 py-3">Items</th>
                  <th className="px-5 py-3">Subtotal</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {filteredOrders.map((order) => (
                  <tr key={order.id} className="text-slate-300">
                    <td className="px-5 py-4 font-medium text-white">
                      {order.order_number}
                    </td>
                    <td className="px-5 py-4">{order.order_type}</td>
                    <td className="px-5 py-4">
                      {order.items.reduce(
                        (total, item) => total + item.quantity,
                        0,
                      )}
                    </td>
                    <td className="px-5 py-4">{money(order.subtotal)}</td>
                    <td className="px-5 py-4">
                      <StatusBadge status={order.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
