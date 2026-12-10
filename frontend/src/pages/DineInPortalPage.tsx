import { getApiErrorMessage } from '../lib/api-error'
import { useAuth } from '../features/auth/useAuth'
import {
  useOrderMenuItems,
  useOrders,
} from '../features/orders/useOrders'

export default function DineInPortalPage() {
  const { user } = useAuth()
  const menuQuery = useOrderMenuItems()
  const ordersQuery = useOrders()

  const menuItems = menuQuery.data ?? []
  const orders = ordersQuery.data ?? []

  return (
    <div className="space-y-8">
      <header>
        <p className="text-sm font-medium text-orange-400">DINE IN PORTAL</p>
        <h1 className="mt-2 text-3xl font-semibold text-white">
          Welcome, {user?.full_name?.split(' ')[0] || 'there'}
        </h1>
        <p className="mt-2 text-slate-400">
          Browse the menu and follow orders associated with your account.
        </p>
      </header>

      <section className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-5">
        <h2 className="font-semibold text-amber-300">
          Table ordering is being secured
        </h2>
        <p className="mt-2 text-sm leading-6 text-slate-300">
          Dine-in ordering will be enabled after the backend verifies that
          the selected table session belongs to the current diner or is
          authorized by a valid table QR flow. This prevents orders from
          being attached to another customer's table.
        </p>
      </section>

      <section>
        <h2 className="mb-4 text-xl font-semibold text-white">Available menu</h2>
        {menuQuery.isLoading ? (
          <p className="text-slate-400">Loading menu...</p>
        ) : menuQuery.isError ? (
          <p className="text-sm text-red-400">
            {getApiErrorMessage(menuQuery.error)}
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {menuItems.map((item) => (
              <article
                key={item.id}
                className="rounded-xl border border-slate-800 bg-slate-900 p-4"
              >
                <div className="flex justify-between gap-3">
                  <h3 className="font-medium text-white">{item.name}</h3>
                  <span className="text-sm text-orange-400">
                    {new Intl.NumberFormat('en-IN', {
                      style: 'currency',
                      currency: 'INR',
                    }).format(Number(item.price))}
                  </span>
                </div>
                {item.description && (
                  <p className="mt-2 text-sm text-slate-400">
                    {item.description}
                  </p>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-4 text-xl font-semibold text-white">
          Your dine-in orders
        </h2>
        {ordersQuery.isLoading ? (
          <p className="text-slate-400">Loading your orders...</p>
        ) : ordersQuery.isError ? (
          <p className="text-sm text-red-400">
            {getApiErrorMessage(ordersQuery.error)}
          </p>
        ) : orders.length === 0 ? (
          <p className="rounded-xl border border-slate-800 bg-slate-900 p-6 text-slate-400">
            No orders are associated with your account yet.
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
                    {order.order_type} · {order.items.length} line items
                  </p>
                </div>
                <span className="text-sm text-orange-400">{order.status}</span>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
