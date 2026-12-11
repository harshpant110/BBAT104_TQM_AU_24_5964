import { useMemo, useState } from 'react'
import { getApiErrorMessage } from '../lib/api-error'
import { useAuth } from '../features/auth/useAuth'
import {
  useCreateMyReservation,
  useMyReservations,
} from '../features/reservations/useReservations'
import {
  useCreateOrder,
  useOrderMenuCategories,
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
  const categoriesQuery = useOrderMenuCategories()
  const ordersQuery = useOrders()
  const createOrder = useCreateOrder()
  const reservationsQuery = useMyReservations()
  const createReservation = useCreateMyReservation()

  const [reservationForm, setReservationForm] = useState({
    start_time: '',
    party_size: '2',
    duration_minutes: '90',
    notes: '',
  })
  const [reservationNotice, setReservationNotice] = useState('')

  const [cart, setCart] = useState<Record<string, number>>({})
  const [selectedCategory, setSelectedCategory] = useState('all')
  const [menuSearch, setMenuSearch] = useState('')
  const [notice, setNotice] = useState('')

  const menuItems = useMemo(() => menuQuery.data ?? [], [menuQuery.data])
  const categories = categoriesQuery.data ?? []
  const orders = ordersQuery.data ?? []

  const filteredMenuItems = useMemo(() => {
    const search = menuSearch.trim().toLowerCase()

    return menuItems.filter((item) => {
      const matchesCategory =
        selectedCategory === 'all' || item.category_id === selectedCategory

      const matchesSearch =
        !search ||
        item.name.toLowerCase().includes(search) ||
        (item.description ?? '').toLowerCase().includes(search)

      return matchesCategory && matchesSearch
    })
  }, [menuItems, selectedCategory, menuSearch])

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

  async function submitReservation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setReservationNotice('')

    const selectedDate = new Date(reservationForm.start_time)
    if (Number.isNaN(selectedDate.getTime()) || selectedDate <= new Date()) {
      setReservationNotice('Choose a valid future date and time.')
      return
    }

    try {
      await createReservation.mutateAsync({
        start_time: selectedDate.toISOString(),
        party_size: Number(reservationForm.party_size),
        duration_minutes: Number(reservationForm.duration_minutes),
        notes: reservationForm.notes.trim() || null,
      })
      setReservationForm((current) => ({ ...current, notes: '' }))
      setReservationNotice('Reservation request submitted successfully.')
    } catch (error) {
      setReservationNotice(getApiErrorMessage(error))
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
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold text-white">Explore the menu</h2>
            <p className="mt-1 text-sm text-slate-400">
              Browse by category or search for your favourite items.
            </p>
          </div>
          <span className="text-sm text-slate-500">
            {filteredMenuItems.length} of {menuItems.length} items
          </span>
        </div>

        <input
          type="search"
          value={menuSearch}
          onChange={(event) => setMenuSearch(event.target.value)}
          placeholder="Search dishes..."
          aria-label="Search menu items"
          className="mb-4 w-full rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-orange-500 focus:outline-none sm:max-w-md"
        />

        {categories.length > 0 && (
          <div className="mb-5 flex gap-2 overflow-x-auto pb-2">
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              aria-pressed={selectedCategory === 'all'}
              className={`shrink-0 rounded-full px-4 py-2 text-sm font-medium transition ${
                selectedCategory === 'all'
                  ? 'bg-orange-500 text-white'
                  : 'border border-slate-700 bg-slate-900 text-slate-300 hover:border-orange-500'
              }`}
            >
              All items
            </button>

            {categories.map((category) => (
              <button
                key={category.id}
                type="button"
                onClick={() => setSelectedCategory(category.id)}
                aria-pressed={selectedCategory === category.id}
                className={`shrink-0 rounded-full px-4 py-2 text-sm font-medium transition ${
                  selectedCategory === category.id
                    ? 'bg-orange-500 text-white'
                    : 'border border-slate-700 bg-slate-900 text-slate-300 hover:border-orange-500'
                }`}
              >
                {category.name}
              </button>
            ))}
          </div>
        )}

        {categoriesQuery.isError && (
          <p className="mb-4 text-sm text-amber-400">
            Categories could not be loaded. You can still browse all available items.
          </p>
        )}

        {menuQuery.isLoading ? (
          <p className="text-slate-400">Loading menu...</p>
        ) : menuQuery.isError ? (
          <p className="text-sm text-red-400">
            {getApiErrorMessage(menuQuery.error)}
          </p>
        ) : filteredMenuItems.length === 0 ? (
          <p className="rounded-xl border border-slate-800 bg-slate-900 p-6 text-slate-400">
            {menuItems.length === 0
              ? 'No menu items are currently available.'
              : 'No items match your search or selected category.'}
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {filteredMenuItems.map((item) => (
              <article
                key={item.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900 p-5 transition hover:border-slate-600"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="font-semibold text-white">{item.name}</h3>
                    <span className="whitespace-nowrap text-sm font-semibold text-orange-400">
                      {money(item.price)}
                    </span>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-slate-400">
                    {item.description || 'Freshly prepared for you.'}
                  </p>
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-slate-800 pt-4">
                  <span className="text-sm text-slate-400">
                    Quantity: {cart[item.id] ?? 0}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => changeQuantity(item.id, -1)}
                      disabled={!cart[item.id]}
                      className="rounded-lg border border-slate-700 px-3 py-1.5 text-white hover:bg-slate-800 disabled:opacity-40"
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

      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
        <h2 className="text-xl font-semibold text-white">Book a table</h2>
        <p className="mt-1 text-sm text-slate-400">
          Submit a reservation request. The restaurant will confirm it.
        </p>

        {reservationNotice && (
          <p role="status" className="mt-3 text-sm text-orange-300">
            {reservationNotice}
          </p>
        )}

        <form onSubmit={(event) => void submitReservation(event)} className="mt-5 grid gap-4 sm:grid-cols-2">
          <label className="reservation-field sm:col-span-2">
            <span className="reservation-field-label">Date and time</span>
            <input
              required
              type="datetime-local"
              value={reservationForm.start_time}
              onChange={(event) => setReservationForm((current) => ({
                ...current,
                start_time: event.target.value,
              }))}
              className="reservation-datetime"
            />
          </label>

          <label className="text-sm text-slate-300">
            Party size
            <input
              required
              type="number"
              min="1"
              max="20"
              value={reservationForm.party_size}
              onChange={(event) => setReservationForm((current) => ({
                ...current, party_size: event.target.value,
              }))}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
            />
          </label>

          <label className="text-sm text-slate-300">
            Duration
            <select
              value={reservationForm.duration_minutes}
              onChange={(event) => setReservationForm((current) => ({
                ...current, duration_minutes: event.target.value,
              }))}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
            >
              <option value="60">1 hour</option>
              <option value="90">1 hour 30 minutes</option>
              <option value="120">2 hours</option>
              <option value="180">3 hours</option>
              <option value="240">4 hours</option>
            </select>
          </label>

          <label className="text-sm text-slate-300 sm:col-span-2">
            Notes (optional)
            <textarea
              rows={2}
              maxLength={1000}
              value={reservationForm.notes}
              onChange={(event) => setReservationForm((current) => ({
                ...current, notes: event.target.value,
              }))}
              placeholder="Any special requests?"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
            />
          </label>

          <button
            type="submit"
            disabled={createReservation.isPending}
            className="rounded-xl bg-orange-500 px-5 py-3 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-50 sm:col-span-2"
          >
            {createReservation.isPending ? 'Submitting...' : 'Request reservation'}
          </button>
        </form>
      </section>

      <section>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-semibold text-white">Your reservations</h2>
          <button
            type="button"
            onClick={() => void reservationsQuery.refetch()}
            className="text-sm text-orange-400 hover:text-orange-300"
          >
            Refresh
          </button>
        </div>

        {reservationsQuery.isLoading ? (
          <p className="text-slate-400">Loading your reservations...</p>
        ) : reservationsQuery.isError ? (
          <p className="text-sm text-red-400">
            {getApiErrorMessage(reservationsQuery.error)}
          </p>
        ) : !reservationsQuery.data?.length ? (
          <p className="rounded-xl border border-slate-800 bg-slate-900 p-6 text-slate-400">
            You have no reservations yet.
          </p>
        ) : (
          <div className="space-y-3">
            {reservationsQuery.data.map((reservation) => (
              <article
                key={reservation.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900 p-4"
              >
                <div>
                  <p className="font-medium text-white">
                    {new Date(reservation.start_time).toLocaleString('en-IN')}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    {reservation.party_size} guests · {reservation.duration_minutes} minutes
                  </p>
                  {reservation.notes && (
                    <p className="mt-1 text-xs text-slate-500">{reservation.notes}</p>
                  )}
                </div>
                <span className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-orange-300">
                  {reservation.status.replace('_', ' ')}
                </span>
              </article>
            ))}
          </div>
        )}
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
