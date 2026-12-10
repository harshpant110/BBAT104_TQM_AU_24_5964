import {
  ArrowUpRight,
  Armchair,
  Boxes,
  CalendarDays,
  ClipboardList,
  CookingPot,
  CreditCard,
  Utensils,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../features/auth/useAuth'
import { useOrders } from '../features/orders/useOrders'
import { useKitchenQueue } from '../features/kitchen/useKitchen'
import { useReservations } from '../features/reservations/useReservations'

type Module = {
  title: string
  description: string
  path: string
  icon: LucideIcon
  permission: string
}

const modules: Module[] = [
  {
    title: 'Order management',
    description: 'Create, review and track restaurant orders.',
    path: '/orders',
    icon: ClipboardList,
    permission: 'orders.read',
  },
  {
    title: 'Kitchen operations',
    description: 'Review kitchen tickets and preparation status.',
    path: '/kitchen',
    icon: CookingPot,
    permission: 'kitchen.read',
  },
  {
    title: 'Menu management',
    description: 'Review and manage menu categories and items.',
    path: '/menu',
    icon: Utensils,
    permission: 'menu.read',
  },
  {
    title: 'Table management',
    description: 'View dining tables and active table sessions.',
    path: '/tables',
    icon: Armchair,
    permission: 'tables.read',
  },
  {
    title: 'Reservations',
    description: 'Review and manage restaurant reservations.',
    path: '/reservations',
    icon: CalendarDays,
    permission: 'reservations.read',
  },
  {
    title: 'Inventory control',
    description: 'Review stock levels and inventory records.',
    path: '/inventory',
    icon: Boxes,
    permission: 'inventory.read',
  },
  {
    title: 'POS & billing',
    description: 'Review bills and manage customer payments.',
    path: '/billing',
    icon: CreditCard,
    permission: 'bills.read',
  },
  {
    title: 'Team & access',
    description: 'Manage staff accounts, roles and access.',
    path: '/team',
    icon: Users,
    permission: 'users.read',
  },
]

const rolePresentation: Record<
  string,
  { heading: string; description: string; priority: string[] }
> = {
  Owner: {
    heading: 'Owner Dashboard',
    description:
      'Your central workspace for restaurant operations and business oversight.',
    priority: [
      '/orders',
      '/billing',
      '/inventory',
      '/team',
      '/menu',
      '/tables',
      '/reservations',
      '/kitchen',
    ],
  },
  Admin: {
    heading: 'Administration Dashboard',
    description: 'Manage staff access and coordinate the restaurant workspace.',
    priority: [
      '/team',
      '/orders',
      '/menu',
      '/inventory',
      '/billing',
      '/tables',
      '/reservations',
      '/kitchen',
    ],
  },
  Manager: {
    heading: 'Manager Dashboard',
    description: 'Coordinate daily service, restaurant operations and team activity.',
    priority: [
      '/orders',
      '/reservations',
      '/tables',
      '/kitchen',
      '/inventory',
      '/menu',
      '/billing',
      '/team',
    ],
  },
  Waiter: {
    heading: 'Service Dashboard',
    description: 'Access the tools used for table service and waiter-assisted orders.',
    priority: [
      '/tables',
      '/reservations',
      '/orders',
      '/menu',
      '/kitchen',
      '/billing',
    ],
  },
  Chef: {
    heading: 'Kitchen Dashboard',
    description: 'Focus on kitchen tickets, menu information and stock availability.',
    priority: ['/kitchen', '/menu', '/inventory', '/orders'],
  },
  Cashier: {
    heading: 'Cashier Dashboard',
    description: 'Access billing and the operational information needed at the register.',
    priority: ['/billing', '/orders', '/tables', '/menu'],
  },
}

function MetricCard({
  label,
  value,
  description,
  loading,
  error,
}: {
  label: string
  value: number | string
  description: string
  loading: boolean
  error: boolean
}) {
  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
      <p className="text-sm text-slate-400">{label}</p>
      <p className="mt-3 text-3xl font-semibold text-white">
        {loading ? '...' : error ? '—' : value}
      </p>
      <p className="mt-2 text-xs text-slate-500">
        {error ? 'Unable to load this information' : description}
      </p>
    </section>
  )
}

export default function DashboardPage() {
  const { user } = useAuth()
  const role = user?.role || 'Staff'
  const normalizedRole = role.trim().toLowerCase()
  const isPortalRole = ['customer', 'dine in', 'dine-in', 'dine_in'].includes(
    normalizedRole,
  )

  const permissions = user?.permissions ?? []

  // Portal accounts must never use the staff dashboard, even if
  // an unexpected permission is present in their account.
  const canReadOrders = !isPortalRole && permissions.includes('orders.read')
  const canReadKitchen = !isPortalRole && permissions.includes('kitchen.read')
  const canReadReservations =
    !isPortalRole && permissions.includes('reservations.read')

  const ordersQuery = useOrders(canReadOrders)
  const kitchenQuery = useKitchenQueue(canReadKitchen)
  const reservationsQuery = useReservations({}, canReadReservations)

  if (isPortalRole) {
    return (
      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-8">
        <h1 className="text-xl font-semibold text-white">
          Portal access required
        </h1>
        <p className="mt-2 text-sm text-slate-400">
          This account uses its dedicated customer portal and cannot access the
          staff dashboard.
        </p>
      </section>
    )
  }

  const presentation = rolePresentation[role] || {
    heading: 'Restaurant Dashboard',
    description: 'Your available restaurant workspace modules.',
    priority: [],
  }

  const visibleModules = modules
    .filter(({ permission }) => permissions.includes(permission))
    .sort((a, b) => {
      const aIndex = presentation.priority.indexOf(a.path)
      const bIndex = presentation.priority.indexOf(b.path)
      return (
        (aIndex === -1 ? Number.MAX_SAFE_INTEGER : aIndex) -
        (bIndex === -1 ? Number.MAX_SAFE_INTEGER : bIndex)
      )
    })

  const orders = ordersQuery.data ?? []
  const kitchenItems = kitchenQuery.data ?? []
  const reservations = reservationsQuery.data ?? []

  const now = new Date()
  const nextSevenDays = new Date(now)
  nextSevenDays.setDate(nextSevenDays.getDate() + 7)

  const upcomingReservations = reservations.filter((reservation) => {
    const start = new Date(reservation.start_time)
    return (
      start >= now &&
      start <= nextSevenDays &&
      reservation.status !== 'CANCELLED' &&
      reservation.status !== 'NO_SHOW'
    )
  })

  const activeKitchenItems = kitchenItems.filter(
    (item) =>
      item.kitchen_status !== 'SERVED' && item.kitchen_status !== 'CANCELLED',
  )

  return (
    <div>
      <div className="mb-8">
        <p className="text-sm font-medium text-orange-400">
          WORKSPACE OVERVIEW
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white">
          Welcome, {user?.full_name?.split(' ')[0] || 'there'}
        </h1>
        <h2 className="mt-3 text-xl font-semibold text-slate-200">
          {presentation.heading}
        </h2>
        <p className="mt-2 text-slate-400">{presentation.description}</p>
      </div>

      <section className="mb-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {canReadOrders && (
          <MetricCard
            label="Orders returned"
            value={orders.length}
            description="Records returned by the current orders API (maximum 200)"
            loading={ordersQuery.isLoading}
            error={ordersQuery.isError}
          />
        )}
        {canReadKitchen && (
          <MetricCard
            label="Active kitchen items"
            value={activeKitchenItems.length}
            description="Items not yet served or cancelled (maximum 200 returned)"
            loading={kitchenQuery.isLoading}
            error={kitchenQuery.isError}
          />
        )}
        {canReadReservations && (
          <MetricCard
            label="Upcoming reservations"
            value={upcomingReservations.length}
            description="Next seven days, from a maximum of 200 returned records"
            loading={reservationsQuery.isLoading}
            error={reservationsQuery.isError}
          />
        )}
      </section>

      {canReadKitchen && (
        <section className="mb-8 rounded-2xl border border-slate-800 bg-slate-900 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold text-white">Kitchen workload</h3>
              <p className="mt-1 text-sm text-slate-400">
                Current item preparation statuses (maximum 200 returned)
              </p>
            </div>
            <Link
              to="/kitchen"
              className="text-sm font-medium text-orange-400 hover:text-orange-300"
            >
              Open kitchen <ArrowUpRight className="inline" size={16} />
            </Link>
          </div>
          {kitchenQuery.isLoading ? (
            <p className="mt-5 text-sm text-slate-400">
              Loading kitchen data...
            </p>
          ) : kitchenQuery.isError ? (
            <p role="alert" className="mt-5 text-sm text-red-400">
              Kitchen data could not be loaded.
            </p>
          ) : kitchenItems.length === 0 ? (
            <p className="mt-5 text-sm text-slate-400">
              No kitchen items are currently available.
            </p>
          ) : (
            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {(
                [
                  'QUEUED',
                  'ACCEPTED',
                  'PREPARING',
                  'READY',
                  'SERVED',
                  'CANCELLED',
                ] as const
              ).map((status) => (
                <div
                  key={status}
                  className="rounded-xl border border-slate-800 bg-slate-950 p-4"
                >
                  <p className="text-xs text-slate-400">{status}</p>
                  <p className="mt-2 text-2xl font-semibold text-white">
                    {
                      kitchenItems.filter(
                        (item) => item.kitchen_status === status,
                      ).length
                    }
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {canReadReservations && (
        <section className="mb-8 rounded-2xl border border-slate-800 bg-slate-900 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold text-white">
                Upcoming reservations
              </h3>
              <p className="mt-1 text-sm text-slate-400">
                Scheduled within the next seven days (maximum 200 returned)
              </p>
            </div>
            <Link
              to="/reservations"
              className="text-sm font-medium text-orange-400 hover:text-orange-300"
            >
              View reservations <ArrowUpRight className="inline" size={16} />
            </Link>
          </div>
          {reservationsQuery.isLoading ? (
            <p className="mt-5 text-sm text-slate-400">
              Loading reservations...
            </p>
          ) : reservationsQuery.isError ? (
            <p role="alert" className="mt-5 text-sm text-red-400">
              Reservation data could not be loaded.
            </p>
          ) : upcomingReservations.length === 0 ? (
            <p className="mt-5 text-sm text-slate-400">
              No upcoming reservations in the next seven days.
            </p>
          ) : (
            <div className="mt-5 space-y-3">
              {upcomingReservations
                .sort(
                  (a, b) =>
                    new Date(a.start_time).getTime() -
                    new Date(b.start_time).getTime(),
                )
                .slice(0, 5)
                .map((reservation) => (
                  <div
                    key={reservation.id}
                    className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3 last:border-0"
                  >
                    <div>
                      <p className="text-sm font-medium text-white">
                        {reservation.party_size} guests
                      </p>
                      <p className="mt-1 text-xs text-slate-400">
                        {new Date(reservation.start_time).toLocaleString()}
                      </p>
                    </div>
                    <span className="rounded-full bg-slate-800 px-3 py-1 text-xs text-slate-300">
                      {reservation.status}
                    </span>
                  </div>
                ))}
            </div>
          )}
        </section>
      )}

      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-lg font-semibold text-white">Your workspace</h3>
        <span className="text-xs text-slate-500">
          {visibleModules.length} available modules
        </span>
      </div>

      {visibleModules.length > 0 ? (
        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {visibleModules.map(({ title, description, path, icon: Icon }) => (
            <Link
              key={path}
              to={path}
              className="group rounded-2xl border border-slate-800 bg-slate-900 p-5 transition hover:-translate-y-0.5 hover:border-slate-600"
            >
              <div className="mb-5 flex items-center justify-between">
                <div className="rounded-xl bg-orange-500/10 p-3 text-orange-400">
                  <Icon size={21} />
                </div>
                <ArrowUpRight
                  size={18}
                  className="text-slate-600 transition group-hover:text-orange-400"
                />
              </div>
              <h4 className="font-semibold text-white">{title}</h4>
              <p className="mt-2 text-sm leading-6 text-slate-400">
                {description}
              </p>
            </Link>
          ))}
        </section>
      ) : (
        <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6">
          <h3 className="font-semibold text-white">
            No modules currently available
          </h3>
          <p className="mt-2 text-sm text-slate-400">
            Your account does not currently have access to dashboard modules.
            Contact an administrator if you believe this is incorrect.
          </p>
        </section>
      )}

      <p className="mt-8 rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-sm leading-6 text-slate-500">
        Dashboard metrics reflect records returned by your authorized APIs.
        Financial totals are not displayed because a consolidated billing report
        endpoint is not currently available.
      </p>
    </div>
  )
}
