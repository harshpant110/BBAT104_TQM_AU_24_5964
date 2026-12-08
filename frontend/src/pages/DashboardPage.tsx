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
    description:
      'Manage staff access and coordinate the restaurant workspace.',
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
    description:
      'Coordinate daily service, restaurant operations and team activity.',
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
    description:
      'Access the tools used for table service and waiter-assisted orders.',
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
    description:
      'Focus on kitchen tickets, menu information and stock availability.',
    priority: ['/kitchen', '/menu', '/inventory', '/orders'],
  },
  Cashier: {
    heading: 'Cashier Dashboard',
    description:
      'Access billing and the operational information needed at the register.',
    priority: ['/billing', '/orders', '/tables', '/menu'],
  },
  Customer: {
    heading: 'Customer Dashboard',
    description: 'Your customer account workspace.',
    priority: [],
  },
}

export default function DashboardPage() {
  const { user } = useAuth()
  const role = user?.role || 'Staff'
  const presentation = rolePresentation[role] || {
    heading: 'Restaurant Dashboard',
    description: 'Your available restaurant workspace modules.',
    priority: [],
  }

  // Customer permissions are not equivalent to permission to use staff-facing
  // operational screens. A dedicated customer portal is a separate feature.
  const visibleModules =
    role === 'Customer'
      ? []
      : modules
          .filter(({ permission }) =>
            user?.permissions.includes(permission),
          )
          .sort((a, b) => {
            const aIndex = presentation.priority.indexOf(a.path)
            const bIndex = presentation.priority.indexOf(b.path)
            return (
              (aIndex === -1 ? Number.MAX_SAFE_INTEGER : aIndex) -
              (bIndex === -1 ? Number.MAX_SAFE_INTEGER : bIndex)
            )
          })

  return (
    <div>
      <div className="mb-8">
        <p className="text-sm font-medium text-orange-400">WORKSPACE OVERVIEW</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white">
          Welcome, {user?.full_name?.split(' ')[0] || 'there'}
        </h1>
        <h2 className="mt-3 text-xl font-semibold text-slate-200">
          {presentation.heading}
        </h2>
        <p className="mt-2 text-slate-400">{presentation.description}</p>
      </div>

      {role === 'Customer' ? (
        <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6">
          <h3 className="font-semibold text-white">
            Customer portal not yet available
          </h3>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
            Your customer account is active. Customer self-service features
            such as browsing for ordering, order history and personal billing
            will be provided through a dedicated customer interface. Staff
            operational screens are not available to customer accounts.
          </p>
        </section>
      ) : (
        <>
          <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="font-semibold text-white">Workspace connected</h3>
                <p className="mt-1 text-sm text-slate-400">
                  Your account is authenticated with the restaurant API.
                </p>
              </div>
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-400">
                Authenticated
              </span>
            </div>
            <p className="mt-3 text-xs text-slate-500">
              Active role: {role}
            </p>
          </section>

          <div className="mb-4 mt-9 flex items-center justify-between">
            <h3 className="text-lg font-semibold text-white">
              Your workspace
            </h3>
            <span className="text-xs text-slate-500">
              {visibleModules.length} available modules
            </span>
          </div>

          {visibleModules.length > 0 ? (
            <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {visibleModules.map(
                ({ title, description, path, icon: Icon }) => (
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
                ),
              )}
            </section>
          ) : (
            <section className="rounded-2xl border border-slate-800 bg-slate-900 p-6">
              <h3 className="font-semibold text-white">
                No modules currently available
              </h3>
              <p className="mt-2 text-sm text-slate-400">
                Your account does not currently have access to any dashboard
                modules. Contact an administrator if you believe this is
                incorrect.
              </p>
            </section>
          )}

          <p className="mt-8 rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-sm leading-6 text-slate-500">
            Operational totals and activity will appear here when connected
            to verified backend reporting endpoints. No sample figures are
            presented as live restaurant data.
          </p>
        </>
      )}
    </div>
  )
}
