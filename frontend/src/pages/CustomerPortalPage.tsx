import { useMemo, useState } from 'react'
import { getApiErrorMessage } from '../lib/api-error'
import { useAuth } from '../features/auth/useAuth'
import {
  useCreateOrder,
  useOrderMenuItems,
  useOrders,
} from '../features/orders/useOrders'

const money = (value: string | number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
  }).format(Number(value))

export default function CustomerPortalPage() {
  const { user } = useAuth()
  const menuQuery = useOrderMenuItems()
  const ordersQuery = useOrders()
  const createOrder = useCreateOrder()

  const [cart, setCart] = useState<Record<string, number>>({})
  const [notice, setNotice] = useState('')

  const menuItems = useMemo(() => menuQuery.data ?? [], [menuQuery.data])
  const orders = ordersQuery.data ?? []

  const cartItems = useMemo(
    () => menuItems.filter((item) => (cart[item.id] ?? 0) > 0),
    [menuItems, cart],
  )

  const total = cartItems.reduce(
    (sum, item) => sum + Number(item.price) * cart[item.id],
    0,
  )

  function changeQuantity(id: string, delta: number) {
    setCart((current) => {
      const next = { ...current }
      const quantity = (next[id] ?? 0) + delta

      if (quantity <= 0) delete next[id]
      else next[id] = quantity

      return next
    })
  }

  async function submitOrder() {
    setNotice('')

    if (cartItems.length === 0) {
      setNotice('Add at least one item before placing your order.')
      return
    }

    try {
      const order = await createOrder.mutateAsync({
        order_type: 'TAKEAWAY',
        items: cartItems.map((item) => ({
          menu_item_id: item.id,
          quantity: cart[item.id],
          addon_ids: [],
        })),
      })

      setCart({})
      setNotice(`Order ${order.order_number} was placed successfully.`)
    } catch (error) {
      setNotice(getApiErrorMessage(error))
    }
  }

  return (
    <div className="space-y-8">
      <header>
        <p className="text-sm font-medium text-orange-400">CUSTOMER PORTAL</p>
        <h1 className="mt-2 text-3xl font-semibold text-white">
          Welcome, {user?.full_name?.split(' ')[0] || 'there'}
        </h1>
        <p className="mt-2 text-slate-400">
          Browse the menu, place a takeaway order and follow your orders.
        </p>
      </header>

      {notice && (
        <div
          role="status"
          className="rounded-xl border border-slate-700 bg-slate-900 p-4 text-sm text-slate-200"
        >
          {notice}
        </div>
      )}

      <section>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-semibold text-white">Available menu</h2>
          <span className="text-sm text-slate-500">
            {menuItems.length} items
          </span>
        </div>

        {menuQuery.isLoading ? (
          <p className="text-slate-400">Loading menu...</p>
        ) : menuQuery.isError ? (
          <p className="text-sm text-red-400">
            {getApiErrorMessage(menuQuery.error)}
          </p>
        ) : menuItems.length === 0 ? (
          <p className="rounded-xl border border-slate-800 bg-slate-900 p-6 text-slate-400">
            No menu items are currently available.
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {menuItems.map((item) => (
              <article
                key={item.id}
                className="rounded-2xl border border-slate-800 bg-slate-900 p-5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-semibold text-white">{item.name}</h3>
                    <p className="mt-2 text-sm text-slate-400">
                      {item.description || 'Freshly prepared for you.'}
                    </p>
                  </div>
                  <span className="whitespace-nowrap text-sm font-semibold text-orange-400">
                    {money(item.price)}
                  </span>
                </div>

                <div className="mt-5 flex items-center justify-between">
                  <span className="text-sm text-slate-400">
                    Quantity: {cart[item.id] ?? 0}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => changeQuantity(item.id, -1)}
                      className="rounded-lg border border-slate-700 px-3 py-1.5 text-white hover:bg-slate-800"
                      aria-label={`Remove one ${item.name}`}
                    >
                      −
                    </button>
                    <button
                      type="button"
                      onClick={() => changeQuantity(item.id, 1)}
                      className="rounded-lg bg-orange-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-orange-600"
                    >
                      Add
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
        <h2 className="text-xl font-semibold text-white">Your takeaway cart</h2>

        {cartItems.length === 0 ? (
          <p className="mt-3 text-sm text-slate-400">
            Your cart is empty. Add items from the menu above.
          </p>
        ) : (
          <div className="mt-4 space-y-3">
            {cartItems.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-4 text-sm"
              >
                <span className="text-slate-200">
                  {item.name} × {cart[item.id]}
                </span>
                <span className="text-slate-300">
                  {money(Number(item.price) * cart[item.id])}
                </span>
              </div>
            ))}
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-slate-800 pt-4">
          <div>
            <p className="text-sm text-slate-400">Estimated subtotal</p>
            <p className="text-xl font-semibold text-white">{money(total)}</p>
          </div>
          <button
            type="button"
            disabled={cartItems.length === 0 || createOrder.isPending}
            onClick={() => void submitOrder()}
            className="rounded-xl bg-orange-500 px-5 py-3 text-sm font-semibold text-white hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {createOrder.isPending ? 'Placing order...' : 'Place takeaway order'}
          </button>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Final taxes, discounts and payment are calculated by the billing
          workflow.
        </p>
      </section>

      <section>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-semibold text-white">Your order history</h2>
          <button
            type="button"
            onClick={() => void ordersQuery.refetch()}
            className="text-sm text-orange-400 hover:text-orange-300"
          >
            Refresh
          </button>
        </div>

        {ordersQuery.isLoading ? (
          <p className="text-slate-400">Loading your orders...</p>
        ) : ordersQuery.isError ? (
          <p className="text-sm text-red-400">
            {getApiErrorMessage(ordersQuery.error)}
          </p>
        ) : orders.length === 0 ? (
          <p className="rounded-xl border border-slate-800 bg-slate-900 p-6 text-slate-400">
            You have not placed any orders yet.
          </p>
        ) : (
          <div className="space-y-3">
            {orders.map((order) => (
              <article
                key={order.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900 p-4"
              >
                <div>
                  <p className="font-medium text-white">
                    Order {order.order_number}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    {order.items.length} line items · {order.order_type}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-medium text-white">
                    {money(order.subtotal)}
                  </p>
                  <p className="mt-1 text-xs text-orange-400">
                    {order.status}
                  </p>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
