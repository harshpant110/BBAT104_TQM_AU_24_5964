import { useState } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import {
  ChefHat, LayoutDashboard, ClipboardList, CookingPot, Utensils,
  Armchair, CalendarDays, Boxes, CreditCard, Users, Menu, X, LogOut,
  Sun,
  Moon,
} from 'lucide-react'
import { useAuth } from '../features/auth/useAuth'
import { useTheme } from '../features/theme/useTheme'

const navigation = [
  { label: 'Overview', path: '/', icon: LayoutDashboard },
  { label: 'Orders', path: '/orders', icon: ClipboardList, permission: 'orders.read' },
  { label: 'Kitchen', path: '/kitchen', icon: CookingPot, permission: 'kitchen.read' },
  { label: 'Menu', path: '/menu', icon: Utensils, permission: 'menu.read' },
  { label: 'Tables', path: '/tables', icon: Armchair, permission: 'tables.read' },
  { label: 'Reservations', path: '/reservations', icon: CalendarDays, permission: 'reservations.read' },
  { label: 'Inventory', path: '/inventory', icon: Boxes, permission: 'inventory.read' },
  { label: 'Billing', path: '/billing', icon: CreditCard, permission: 'bills.read' },
  { label: 'Team & access', path: '/team', icon: Users, permission: 'users.read' },
]

export default function AppLayout() {
  const { user, logout } = useAuth()
  const { mode, toggleMode, accent, setAccent } = useTheme()
  const navigate = useNavigate()
  const [mobileOpen, setMobileOpen] = useState(false)

  async function handleLogout() {
    try {
      await logout()
    } catch {
      // Local session is cleared by AuthContext even if the API is unavailable.
    } finally {
      navigate('/login', { replace: true })
    }
  }

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex h-20 items-center gap-3 border-b border-slate-800 px-6">
        <div className="rounded-xl bg-orange-500 p-2 text-white"><ChefHat size={22} /></div>
        <div>
          <p className="font-semibold text-white">ServiceOS</p>
          <p className="text-xs text-slate-500">Restaurant workspace</p>
        </div>
      </div>

      <div className="px-4 pt-7">
        <p className="mb-3 px-3 text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-500">Workspace</p>
        <nav className="space-y-1">
          {navigation
            .filter(({ permission }) =>
              !permission ||
              (
                user?.role !== 'Customer' &&
                user?.role !== 'Dine In' &&
                user?.permissions.includes(permission)
              ),
            )
            .map(({ label, path, icon: Icon }) => (
            <NavLink
              key={path}
              to={path}
              end={path === '/'}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition ${
                  isActive ? 'bg-orange-500/15 font-medium text-orange-400' : 'nav-link text-slate-400 hover:bg-slate-800 hover:text-white'
                }`
              }
            >
              <Icon size={18} />
              {label}
            </NavLink>
          ))}
        </nav>
      </div>

      <div className="mt-auto border-t border-slate-800 p-4">
        <div className="mb-3 flex items-center gap-3 px-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-700 text-sm font-semibold text-white">
            {user?.full_name?.charAt(0).toUpperCase() || 'U'}
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-white">{user?.full_name}</p>
            <p className="truncate text-xs text-slate-500">{user?.email}</p>
          </div>
        </div>
        <button onClick={() => void handleLogout()} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-slate-400 hover:bg-slate-800 hover:text-white">
          <LogOut size={17} /> Sign out
        </button>
      </div>
    </div>
  )

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-slate-800 bg-slate-900 lg:block">
        {sidebar}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button aria-label="Close navigation" onClick={() => setMobileOpen(false)} className="absolute inset-0 bg-black/60" />
          <aside className="relative h-full w-72 bg-slate-900">{sidebar}</aside>
        </div>
      )}

      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-800 bg-slate-950/90 px-5 backdrop-blur md:px-8">
          <button aria-label="Open navigation" onClick={() => setMobileOpen(true)} className="rounded-lg p-2 text-slate-300 hover:bg-slate-800 lg:hidden">
            {mobileOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
          <div className="hidden text-sm text-slate-400 sm:block">Restaurant Management & Smart POS</div>
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                role="switch"
                aria-checked={mode === 'dark'}
                aria-label="Dark mode"
                onClick={toggleMode}
                className="flex items-center gap-2 rounded-lg border border-slate-700 px-2.5 py-1.5 text-sm text-slate-300 transition hover:bg-slate-800"
                title={mode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              >
                {mode === 'dark'
                  ? <Moon size={16} aria-hidden="true" />
                  : <Sun size={16} aria-hidden="true" />}
                <span className="hidden sm:inline">
                  {mode === 'dark' ? 'Dark' : 'Light'}
                </span>
                <span
                  aria-hidden="true"
                  className={`relative h-5 w-9 rounded-full transition ${
                    mode === 'dark' ? 'bg-orange-500' : 'bg-slate-400'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition ${
                      mode === 'dark' ? 'left-[18px]' : 'left-0.5'
                    }`}
                  />
                </span>
              </button>

              <label className="flex items-center gap-2 rounded-lg border border-slate-700 px-2.5 py-1.5 text-sm text-slate-300">
                <span className="sr-only">Accent theme</span>
                <select
                  value={accent}
                  onChange={(event) => setAccent(event.target.value as typeof accent)}
                  aria-label="Accent theme"
                  className="max-w-28 bg-transparent py-0.5 text-sm text-inherit outline-none"
                >
                  <option value="orange">Orange</option>
                  <option value="ocean">Ocean</option>
                  <option value="forest">Forest</option>
                  <option value="violet">Violet</option>
                  <option value="rose">Rose</option>
                </select>
              </label>
            </div>
            <div className="text-sm text-slate-400">Signed in as <span className="font-medium text-slate-200">{user?.username}</span></div>
          </div>
        </header>

        <main className="mx-auto max-w-[1500px] p-5 md:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
