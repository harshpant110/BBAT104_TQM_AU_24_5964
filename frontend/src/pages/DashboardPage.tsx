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
import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'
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



type FinancialReport = {
  start_date: string
  end_date: string
  summary: {
    total_billed: number
    total_collected: number
    total_refunded: number
    net_collected: number
    outstanding: number
    bills_count: number
  }
  daily_revenue: { date: string; revenue: number }[]
  order_status: { status: string; count: number }[]
  payment_methods: { method: string; amount: number }[]
  top_items: { item_name: string; quantity: number; revenue: number }[]
}

function currentMonthRange() {
  const now = new Date()
  const start = new Date(now.getFullYear(), now.getMonth(), 1)
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0)

  const format = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

  return { start: format(start), end: format(end) }
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(value)
}

function FinancialDashboardSection({
  report,
  loading,
  error,
}: {
  report?: FinancialReport
  loading: boolean
  error: boolean
}) {
  const summary = report?.summary
  const maxRevenue = Math.max(
    1,
    ...(report?.daily_revenue.map((item) => item.revenue) ?? [0]),
  )
  const totalOrders = report?.order_status.reduce(
    (sum, item) => sum + item.count,
    0,
  ) ?? 0
  const totalPayments = report?.payment_methods.reduce(
    (sum, item) => sum + item.amount,
    0,
  ) ?? 0

  const donutColors = [
    '#f97316',
    '#0ea5e9',
    '#22c55e',
    '#a78bfa',
    '#eab308',
    '#ec4899',
  ]

  const donutSegments = (report?.order_status ?? []).reduce<
    (FinancialReport['order_status'][number] & {
      percentage: number
      offset: number
      color: string
    })[]
  >((segments, item, index) => {
    const percentage = totalOrders ? (item.count / totalOrders) * 100 : 0
    const offset = segments.length
      ? segments[segments.length - 1].offset +
        segments[segments.length - 1].percentage
      : 0

    segments.push({
      ...item,
      percentage,
      offset,
      color: donutColors[index % donutColors.length],
    })
    return segments
  }, [])

  return (
    <section className="mb-9">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-[0.18em] text-orange-400">
            BUSINESS INTELLIGENCE
          </p>
          <h2 className="mt-2 text-xl font-semibold text-white">
            Financial overview
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Current month · {report?.start_date ?? '—'} to {report?.end_date ?? '—'}
          </p>
        </div>
        <Link
          to="/billing"
          className="text-sm font-medium text-orange-400 hover:text-orange-300"
        >
          Open billing <ArrowUpRight className="inline" size={16} />
        </Link>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900 p-8 text-sm text-slate-400">
          Loading financial analytics...
        </div>
      ) : error ? (
        <div role="alert" className="rounded-2xl border border-red-900/60 bg-red-950/20 p-6 text-sm text-red-300">
          Financial analytics could not be loaded. Check the reports API and your financial-report permission.
        </div>
      ) : !report ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900 p-6 text-sm text-slate-400">
          No financial report is available for this period.
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[
              {
                label: 'Total billed',
                value: summary?.total_billed ?? 0,
                note: `${summary?.bills_count ?? 0} bills issued`,
              },
              {
                label: 'Net collected',
                value: summary?.net_collected ?? 0,
                note: `Collected ${formatCurrency(summary?.total_collected ?? 0)}`,
              },
              {
                label: 'Outstanding',
                value: summary?.outstanding ?? 0,
                note: 'Remaining balance on period bills',
              },
              {
                label: 'Refunds',
                value: summary?.total_refunded ?? 0,
                note: 'Refunds processed in this period',
              },
            ].map((metric) => (
              <article
                key={metric.label}
                className="rounded-2xl border border-slate-800 bg-slate-900 p-5"
              >
                <p className="text-sm text-slate-400">{metric.label}</p>
                <p className="mt-3 text-2xl font-semibold tracking-tight text-white">
                  {formatCurrency(metric.value)}
                </p>
                <p className="mt-2 text-xs text-slate-500">{metric.note}</p>
              </article>
            ))}
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-5">
            <article className="rounded-2xl border border-slate-800 bg-slate-900 p-5 xl:col-span-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-semibold text-white">Daily billed revenue</h3>
                  <p className="mt-1 text-xs text-slate-500">
                    Revenue from bills issued each day
                  </p>
                </div>
                <span className="text-xs text-slate-400">
                  {report.daily_revenue.length} active days
                </span>
              </div>
              {report.daily_revenue.length === 0 ? (
                <p className="py-14 text-center text-sm text-slate-500">
                  No billed revenue recorded this month.
                </p>
              ) : (
                <div className="mt-7 flex h-52 items-end gap-1.5 overflow-x-auto pb-2">
                  {report.daily_revenue.map((item) => (
                    <div
                      key={item.date}
                      className="group flex h-full min-w-5 flex-1 flex-col justify-end"
                      title={`${item.date}: ${formatCurrency(item.revenue)}`}
                    >
                      <div className="mb-2 hidden rounded bg-slate-800 px-1 py-1 text-center text-[10px] text-white group-hover:block">
                        {formatCurrency(item.revenue)}
                      </div>
                      <div
                        className="min-h-1 rounded-t-md bg-gradient-to-t from-orange-600 to-orange-400 transition hover:brightness-125"
                        style={{
                          height: `${Math.max(2, (item.revenue / maxRevenue) * 100)}%`,
                        }}
                      />
                      <span className="mt-2 text-center text-[9px] text-slate-500">
                        {new Date(`${item.date}T00:00:00`).getDate()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <div className="mt-3 flex justify-between border-t border-slate-800 pt-3 text-xs text-slate-500">
                <span>Daily revenue</span>
                <span>{formatCurrency(summary?.total_billed ?? 0)} billed</span>
              </div>
            </article>

            <article className="rounded-2xl border border-slate-800 bg-slate-900 p-5 xl:col-span-2">
              <h3 className="font-semibold text-white">Order status distribution</h3>
              <p className="mt-1 text-xs text-slate-500">
                Orders created during this period
              </p>
              {totalOrders === 0 ? (
                <p className="py-14 text-center text-sm text-slate-500">
                  No orders recorded this month.
                </p>
              ) : (
                <div className="mt-5 flex flex-wrap items-center justify-center gap-6">
                  <div
                    className="relative size-40 shrink-0 rounded-full"
                    style={{
                      background: `conic-gradient(${donutSegments.map((segment) => `${segment.color} ${segment.offset}% ${segment.offset + segment.percentage}%`).join(', ')})`,
                    }}
                    role="img"
                    aria-label={`Order status distribution across ${totalOrders} orders`}
                  >
                    <div className="absolute inset-5 flex flex-col items-center justify-center rounded-full bg-slate-900">
                      <span className="text-3xl font-semibold text-white">{totalOrders}</span>
                      <span className="text-xs text-slate-500">Orders</span>
                    </div>
                  </div>
                  <div className="min-w-28 space-y-2">
                    {donutSegments.map((segment) => (
                      <div key={segment.status} className="flex items-center gap-2 text-xs">
                        <span
                          className="size-2.5 rounded-sm"
                          style={{ backgroundColor: segment.color }}
                        />
                        <span className="text-slate-400">{segment.status}</span>
                        <span className="ml-auto font-medium text-white">{segment.count}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </article>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <article className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
              <h3 className="font-semibold text-white">Payment methods</h3>
              <p className="mt-1 text-xs text-slate-500">
                Recorded payments received during this period
              </p>
              {report.payment_methods.length === 0 ? (
                <p className="py-8 text-sm text-slate-500">No payments recorded.</p>
              ) : (
                <div className="mt-5 space-y-4">
                  {report.payment_methods.map((item, index) => {
                    const percentage = totalPayments
                      ? (item.amount / totalPayments) * 100
                      : 0
                    return (
                      <div key={item.method}>
                        <div className="mb-2 flex justify-between gap-3 text-sm">
                          <span className="text-slate-300">{item.method}</span>
                          <span className="font-medium text-white">
                            {formatCurrency(item.amount)}
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-slate-800">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${percentage}%`,
                              backgroundColor: donutColors[index % donutColors.length],
                            }}
                          />
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </article>

            <article className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
              <h3 className="font-semibold text-white">Top-selling items</h3>
              <p className="mt-1 text-xs text-slate-500">
                Ranked by quantity sold on billed orders
              </p>
              {report.top_items.length === 0 ? (
                <p className="py-8 text-sm text-slate-500">No item sales recorded.</p>
              ) : (
                <div className="mt-4 space-y-3">
                  {report.top_items.slice(0, 6).map((item, index) => (
                    <div
                      key={`${item.item_name}-${index}`}
                      className="flex items-center justify-between gap-3 border-b border-slate-800 pb-3 last:border-0"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-xs text-slate-400">
                          {index + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-white">
                            {item.item_name}
                          </p>
                          <p className="text-xs text-slate-500">
                            {item.quantity} sold
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 text-sm font-medium text-slate-200">
                        {formatCurrency(item.revenue)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </article>
          </div>
        </>
      )}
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

  const canReadFinancials =
    !isPortalRole && permissions.includes('reports.financial')
  const reportRange = currentMonthRange()
  const financialQuery = useQuery({
    queryKey: ['reports', 'financial', reportRange.start, reportRange.end],
    queryFn: async () => {
      const { data } = await api.get<FinancialReport>('/reports/financial', {
        params: {
          start_date: reportRange.start,
          end_date: reportRange.end,
        },
      })
      return data
    },
    enabled: canReadFinancials,
    staleTime: 60_000,
    refetchInterval: 60_000,
  })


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

      {canReadFinancials && (
        <FinancialDashboardSection
          report={financialQuery.data}
          loading={financialQuery.isLoading}
          error={financialQuery.isError}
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
        Operational metrics reflect records returned by your authorized APIs.
        Financial analytics are displayed only to accounts with financial-report permission.
      </p>
    </div>
  )
}
