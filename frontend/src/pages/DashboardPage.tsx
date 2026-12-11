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
  const revenue = report?.daily_revenue ?? []
  const totalOrders = report?.order_status.reduce(
    (sum, item) => sum + item.count, 0,
  ) ?? 0
  const totalPayments = report?.payment_methods.reduce(
    (sum, item) => sum + item.amount, 0,
  ) ?? 0

  const maxRevenue = Math.max(1, ...revenue.map((item) => item.revenue))
  const chartWidth = 760
  const chartHeight = 230
  const left = 54
  const right = 738
  const top = 18
  const bottom = 184
  const points = revenue.map((item, index) => ({
    ...item,
    x: revenue.length === 1
      ? (left + right) / 2
      : left + (index / (revenue.length - 1)) * (right - left),
    y: bottom - (item.revenue / maxRevenue) * (bottom - top),
  }))
  const linePath = points.map((point, index) =>
    `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`,
  ).join(' ')
  const areaPath = points.length > 1
    ? `${linePath} L ${points[points.length - 1].x} ${bottom} L ${points[0].x} ${bottom} Z`
    : ''

  const circumference = 2 * Math.PI * 39
  const donutColors = [
    'var(--service-accent)',
    'var(--service-accent-hover)',
    '#64748b',
    '#94a3b8',
    '#475569',
    '#cbd5e1',
  ]
  const orderStatuses = report?.order_status ?? []
  const statusSegments = orderStatuses.map((item, index) => {
    const percentage = totalOrders ? item.count / totalOrders : 0
    const offset = orderStatuses
      .slice(0, index)
      .reduce(
        (sum, previous) =>
          sum + (totalOrders ? previous.count / totalOrders : 0) * circumference,
        0,
      )

    return {
      ...item,
      percentage,
      offset,
      color: donutColors[index % donutColors.length],
    }
  })

  const money = (value: number) => formatCurrency(value)
  const periodLabel = report
    ? `${new Date(`${report.start_date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} – ${new Date(`${report.end_date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`
    : 'Current reporting period'

  const cards = [
    {
      label: 'Total billed',
      value: summary?.total_billed,
      note: `${summary?.bills_count ?? 0} bills issued`,
    },
    {
      label: 'Net collected',
      value: summary?.net_collected,
      note: `Collected ${money(summary?.total_collected ?? 0)}`,
    },
    {
      label: 'Outstanding',
      value: summary?.outstanding,
      note: 'Remaining balance on period bills',
    },
    {
      label: 'Refunds',
      value: summary?.total_refunded,
      note: 'Refunds processed in this period',
    },
  ]

  return (
    <section className="mb-10 space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-[0.2em] text-orange-400">
            BUSINESS INTELLIGENCE
          </p>
          <h2 className="mt-2 text-2xl font-semibold tracking-tight text-white">
            Financial overview
          </h2>
          <p className="mt-1 text-sm text-slate-400">{periodLabel}</p>
        </div>
        <Link
          to="/billing"
          className="inline-flex items-center gap-1 text-sm font-semibold text-orange-400 transition hover:opacity-80"
        >
          Open billing <ArrowUpRight size={16} />
        </Link>
      </div>

      {error ? (
        <div role="alert" className="rounded-2xl border border-red-500/30 bg-red-500/10 p-5 text-sm text-red-300">
          Financial information could not be loaded. Please try again later.
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {cards.map((card, index) => (
              <article
                key={card.label}
                className={`relative overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 p-5 ${index === 1 ? 'ring-1 ring-[var(--service-accent)]/30' : ''}`}
              >
                {index === 1 && (
                  <div className="absolute right-0 top-0 h-20 w-20 rounded-full bg-[var(--service-accent)]/10 blur-2xl" />
                )}
                <p className="relative text-sm text-slate-400">{card.label}</p>
                <p className="relative mt-3 text-2xl font-semibold tracking-tight text-white">
                  {loading ? '—' : money(card.value ?? 0)}
                </p>
                <p className="relative mt-2 text-xs text-slate-500">
                  {loading ? 'Loading financial data…' : card.note}
                </p>
              </article>
            ))}
          </div>

          <div className="grid gap-5 xl:grid-cols-[1.65fr_1fr]">
            <article className="min-w-0 rounded-2xl border border-slate-800 bg-slate-900 p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-white">Revenue performance</h3>
                  <p className="mt-1 text-xs text-slate-400">Daily value of bills issued</p>
                </div>
                <span className="rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 px-3 py-1 text-xs text-slate-600 dark:text-slate-300">
                  {revenue.length} active {revenue.length === 1 ? 'day' : 'days'}
                </span>
              </div>

              {loading ? (
                <div className="mt-6 h-56 animate-pulse rounded-xl bg-slate-800/60" />
              ) : revenue.length === 0 ? (
                <div className="mt-6 flex h-56 items-center justify-center rounded-xl border border-dashed border-slate-700 text-sm text-slate-500">
                  No billed revenue in this period yet.
                </div>
              ) : (
                <div className="mt-5">
                  <div className="flex items-baseline gap-2">
                    <p className="text-2xl font-semibold text-white">
                      {money(summary?.total_billed ?? 0)}
                    </p>
                    <span className="text-xs text-slate-500">billed this period</span>
                  </div>
                  <div className="mt-4 w-full">
                    <svg
                      viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                      role="img"
                      aria-label="Daily billed revenue trend chart"
                      className="h-auto w-full overflow-visible"
                    >
                      <defs>
                        <linearGradient id="revenue-area-fill" x1="0" x2="0" y1="0" y2="1">
                          <stop offset="0%" stopColor="var(--service-accent)" stopOpacity="0.28" />
                          <stop offset="100%" stopColor="var(--service-accent)" stopOpacity="0.015" />
                        </linearGradient>
                      </defs>
                      {[0, 0.33, 0.66, 1].map((fraction) => {
                        const y = bottom - fraction * (bottom - top)
                        return (
                          <g key={fraction}>
                            <line x1={left} x2={right} y1={y} y2={y} stroke="currentColor" opacity="0.12" strokeDasharray="4 6" />
                            <text x={left - 10} y={y + 4} textAnchor="end" fontSize="11" fill="currentColor" opacity="0.55">
                              {Math.round(maxRevenue * fraction).toLocaleString('en-IN')}
                            </text>
                          </g>
                        )
                      })}
                      {areaPath && <path d={areaPath} fill="url(#revenue-area-fill)" />}
                      {points.length > 1 && (
                        <path d={linePath} fill="none" stroke="var(--service-accent)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                      )}
                      {points.map((point) => (
                        <g key={point.date}>
                          <circle cx={point.x} cy={point.y} r="8" fill="var(--service-accent)" opacity="0.15" />
                          <circle cx={point.x} cy={point.y} r="4" fill="var(--service-accent)" stroke="var(--service-accent-hover)" strokeWidth="2">
                            <title>{`${point.date}: ${money(point.revenue)}`}</title>
                          </circle>
                        </g>
                      ))}
                      {points.length > 0 && (
                        <>
                          <text x={left} y="216" fontSize="11" fill="currentColor" opacity="0.6">
                            {new Date(`${points[0].date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                          </text>
                          <text x={right} y="216" textAnchor="end" fontSize="11" fill="currentColor" opacity="0.6">
                            {new Date(`${points[points.length - 1].date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                          </text>
                        </>
                      )}
                    </svg>
                  </div>
                </div>
              )}
            </article>

            <article className="rounded-2xl border border-slate-800 bg-slate-900 p-5 sm:p-6">
              <h3 className="text-base font-semibold text-white">Order distribution</h3>
              <p className="mt-1 text-xs text-slate-400">Orders created during this period</p>
              {loading ? (
                <div className="mt-6 flex h-48 items-center justify-center">
                  <div className="size-36 animate-pulse rounded-full border-[18px] border-slate-800" />
                </div>
              ) : totalOrders === 0 ? (
                <div className="mt-6 flex h-48 items-center justify-center text-sm text-slate-500">
                  No orders recorded in this period.
                </div>
              ) : (
                <>
                  <div className="relative mx-auto mt-5 flex size-44 items-center justify-center">
                    <svg viewBox="0 0 100 100" className="size-full -rotate-90">
                      <circle cx="50" cy="50" r="39" fill="none" stroke="currentColor" opacity="0.10" strokeWidth="12" />
                      {statusSegments.map((segment) => (
                        <circle
                          key={segment.status}
                          cx="50"
                          cy="50"
                          r="39"
                          fill="none"
                          stroke={segment.color}
                          strokeWidth="12"
                          strokeDasharray={`${segment.percentage * circumference} ${circumference}`}
                          strokeDashoffset={-segment.offset}
                          strokeLinecap="butt"
                        >
                          <title>{`${segment.status}: ${segment.count} orders`}</title>
                        </circle>
                      ))}
                    </svg>
                    <div className="absolute text-center">
                      <p className="text-3xl font-semibold text-white">{totalOrders}</p>
                      <p className="text-xs text-slate-500">Orders</p>
                    </div>
                  </div>
                  <div className="mt-5 space-y-2">
                    {statusSegments.map((segment) => (
                      <div key={segment.status} className="flex items-center justify-between gap-3 text-xs">
                        <span className="flex min-w-0 items-center gap-2 text-slate-400">
                          <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: segment.color }} />
                          <span className="truncate">{segment.status.replaceAll('_', ' ')}</span>
                        </span>
                        <span className="shrink-0 font-medium text-slate-200">
                          {segment.count} <span className="text-slate-500">({Math.round(segment.percentage * 100)}%)</span>
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </article>
          </div>

          <div className="grid gap-5 xl:grid-cols-2">
            <article className="rounded-2xl border border-slate-800 bg-slate-900 p-5 sm:p-6">
              <h3 className="text-base font-semibold text-white">Payment intelligence</h3>
              <p className="mt-1 text-xs text-slate-400">Recorded payments by method</p>
              {loading ? (
                <div className="mt-5 h-28 animate-pulse rounded-xl bg-slate-800/60" />
              ) : !report?.payment_methods.length ? (
                <p className="py-8 text-sm text-slate-500">No payments recorded.</p>
              ) : (
                <div className="mt-6 space-y-5">
                  {[...report.payment_methods].sort((a, b) => b.amount - a.amount).map((item) => {
                    const percentage = totalPayments ? item.amount / totalPayments * 100 : 0
                    return (
                      <div key={item.method}>
                        <div className="mb-2 flex items-center justify-between gap-3 text-sm">
                          <span className="font-medium text-slate-300">{item.method.replaceAll('_', ' ')}</span>
                          <span className="font-semibold text-white">{money(item.amount)}</span>
                        </div>
                        <div className="h-2.5 overflow-hidden rounded-full bg-slate-800">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${percentage}%`,
                              background: `linear-gradient(90deg, var(--service-accent), var(--service-accent-hover))`,
                            }}
                          />
                        </div>
                        <p className="mt-1 text-right text-[11px] text-slate-500">{percentage.toFixed(1)}% of collected payments</p>
                      </div>
                    )
                  })}
                </div>
              )}
            </article>

            <article className="rounded-2xl border border-slate-800 bg-slate-900 p-5 sm:p-6">
              <h3 className="text-base font-semibold text-white">Top-performing items</h3>
              <p className="mt-1 text-xs text-slate-400">Ranked by quantity sold on billed orders</p>
              {loading ? (
                <div className="mt-5 h-28 animate-pulse rounded-xl bg-slate-800/60" />
              ) : !report?.top_items.length ? (
                <p className="py-8 text-sm text-slate-500">No item sales recorded.</p>
              ) : (
                <div className="mt-5 space-y-4">
                  {report.top_items.slice(0, 6).map((item, index) => {
                    const maximum = Math.max(1, ...report.top_items.slice(0, 6).map((entry) => entry.quantity))
                    const share = item.quantity / maximum * 100
                    return (
                      <div key={`${item.item_name}-${index}`} className="flex items-center gap-3">
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-[var(--service-accent-soft)] text-xs font-semibold text-[var(--service-accent-hover)]">
                          {String(index + 1).padStart(2, '0')}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-3">
                            <p className="truncate text-sm font-medium text-slate-200">{item.item_name}</p>
                            <p className="shrink-0 text-sm font-semibold text-white">{money(item.revenue)}</p>
                          </div>
                          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800">
                            <div className="h-full rounded-full" style={{
                              width: `${share}%`,
                              background: `linear-gradient(90deg, var(--service-accent), var(--service-accent-hover))`,
                            }} />
                          </div>
                          <p className="mt-1 text-[11px] text-slate-500">{item.quantity} sold</p>
                        </div>
                      </div>
                    )
                  })}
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

      {normalizedRole !== 'owner' && (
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
      )}

      {canReadFinancials && (
        <div className="mb-10 w-full">
          <FinancialDashboardSection
            report={financialQuery.data}
            loading={financialQuery.isLoading}
            error={financialQuery.isError}
          />
        </div>
      )}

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


      {(canReadOrders || canReadKitchen) && (
        <section className="mb-10 grid gap-5 xl:grid-cols-2">
          {canReadOrders && (
            <article className="min-w-0 overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 p-5 shadow-lg shadow-slate-950/10">
              <div className="mb-5 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold tracking-[0.16em] text-orange-400">
                    SERVICE ACTIVITY
                  </p>
                  <h3 className="mt-1 text-lg font-semibold text-white">
                    Recent orders
                  </h3>
                  <p className="mt-1 text-xs text-slate-400">
                    Latest orders returned by the orders API
                  </p>
                </div>
                <Link
                  to="/orders"
                  className="shrink-0 text-sm font-medium text-orange-400 hover:text-orange-300"
                >
                  View all <ArrowUpRight className="inline" size={15} />
                </Link>
              </div>

              {ordersQuery.isLoading ? (
                <p className="py-8 text-sm text-slate-400">Loading orders...</p>
              ) : ordersQuery.isError ? (
                <p role="alert" className="py-8 text-sm text-red-400">
                  Recent orders could not be loaded.
                </p>
              ) : orders.length === 0 ? (
                <p className="py-8 text-sm text-slate-400">
                  No orders are available yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[420px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-700 text-xs uppercase tracking-wide text-slate-500">
                        <th className="pb-3 pr-3 font-medium">Order</th>
                        <th className="pb-3 pr-3 font-medium">Type</th>
                        <th className="pb-3 pr-3 font-medium">Items</th>
                        <th className="pb-3 text-right font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...orders].slice(-6).reverse().map((order) => (
                        <tr key={order.id} className="border-b border-slate-800/80 last:border-0">
                          <td className="py-3 pr-3 font-semibold text-white">
                            {order.order_number}
                          </td>
                          <td className="py-3 pr-3 text-slate-400">
                            {order.order_type.replace('_', ' ')}
                          </td>
                          <td className="py-3 pr-3 text-slate-400">
                            {order.items.length}
                          </td>
                          <td className="py-3 text-right">
                            <span className="inline-flex rounded-full border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200">
                              {order.status.replace('_', ' ')}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </article>
          )}

          {canReadKitchen && (
            <article className="min-w-0 rounded-2xl border border-slate-700/80 bg-slate-900 p-5 shadow-lg shadow-slate-950/10">
              <div className="mb-5 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold tracking-[0.16em] text-orange-400">
                    LIVE OPERATIONS
                  </p>
                  <h3 className="mt-1 text-lg font-semibold text-white">
                    Live kitchen activity
                  </h3>
                  <p className="mt-1 text-xs text-slate-400">
                    Kitchen queue · automatically refreshed
                  </p>
                </div>
                <Link
                  to="/kitchen"
                  className="shrink-0 text-sm font-medium text-orange-400 hover:text-orange-300"
                >
                  Open kitchen <ArrowUpRight className="inline" size={15} />
                </Link>
              </div>

              {kitchenQuery.isLoading ? (
                <p className="py-8 text-sm text-slate-400">Loading kitchen activity...</p>
              ) : kitchenQuery.isError ? (
                <p role="alert" className="py-8 text-sm text-red-400">
                  Kitchen activity could not be loaded.
                </p>
              ) : activeKitchenItems.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-700 p-6 text-center">
                  <CookingPot className="mx-auto mb-2 text-slate-500" size={25} />
                  <p className="text-sm font-medium text-slate-300">
                    Kitchen is all caught up
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    New active preparation items will appear here.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {activeKitchenItems.slice(0, 6).map((item) => (
                    <div
                      key={item.item_id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-white">
                          {item.item_name}
                        </p>
                        <p className="mt-1 text-xs text-slate-400">
                          {item.order_number} · Qty {item.quantity}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full border border-orange-500/30 bg-orange-500/10 px-2.5 py-1 text-[11px] font-medium text-orange-300">
                        {item.kitchen_status.replace('_', ' ')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </article>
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
