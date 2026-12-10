import './App.css'
import type { ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import LoadingScreen from './components/LoadingScreen'
import { AuthProvider } from './features/auth/AuthContext'
import { useAuth } from './features/auth/useAuth'
import MenuPage from './features/menu/MenuPage'
import InventoryPage from './features/inventory/InventoryPage'
import OrdersPage from './features/orders/OrdersPage'
import KitchenPage from './features/kitchen/KitchenPage'
import BillingPage from './features/billing/BillingPage'
import TeamPage from './features/team/TeamPage'
import TablesPage from './features/tables/TablesPage'
import ReservationsPage from './features/reservations/ReservationsPage'
import AppLayout from './layouts/AppLayout'
import DashboardPage from './pages/DashboardPage'
import CustomerPortalPage from './pages/CustomerPortalPage'
import DineInPortalPage from './pages/DineInPortalPage'
import LoginPage from './pages/LoginPage'
import RegisterPage from './pages/RegisterPage'

function ProtectedLayout() {
  const { isAuthenticated, isLoading } = useAuth()

  if (isLoading) return <LoadingScreen />
  if (!isAuthenticated) return <Navigate to="/login" replace />

  return <AppLayout />
}

function RoleHome() {
  const { user } = useAuth()
  const role = user?.role?.trim().toLowerCase()

  if (role === 'customer') return <CustomerPortalPage />
  if (role === 'dine in' || role === 'dine-in' || role === 'dine_in') {
    return <DineInPortalPage />
  }

  return <DashboardPage />
}

function RequirePermission({
  permission,
  children,
}: {
  permission: string
  children: ReactNode
}) {
  const { user } = useAuth()

  const normalizedRole = user?.role?.trim().toLowerCase().replace(/[_-]/g, ' ')
  const isPortalRole =
    normalizedRole === 'customer' || normalizedRole === 'dine in'

  if (isPortalRole || !user?.permissions.includes(permission)) {
    return (
      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-8">
        <h1 className="text-xl font-semibold text-white">Access denied</h1>
        <p className="mt-2 text-sm text-slate-400">
          Your account does not have permission to access this staff module.
        </p>
      </section>
    )
  }

  return children
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route element={<ProtectedLayout />}>
        <Route index element={<RoleHome />} />
        <Route
          path="orders"
          element={
            <RequirePermission permission="orders.read">
              <OrdersPage />
            </RequirePermission>
          }
        />
        <Route
          path="kitchen"
          element={
            <RequirePermission permission="kitchen.read">
              <KitchenPage />
            </RequirePermission>
          }
        />
        <Route
          path="menu"
          element={
            <RequirePermission permission="menu.read">
              <MenuPage />
            </RequirePermission>
          }
        />
        <Route
          path="tables"
          element={
            <RequirePermission permission="tables.read">
              <TablesPage />
            </RequirePermission>
          }
        />
        <Route
          path="reservations"
          element={
            <RequirePermission permission="reservations.read">
              <ReservationsPage />
            </RequirePermission>
          }
        />
        <Route
          path="inventory"
          element={
            <RequirePermission permission="inventory.read">
              <InventoryPage />
            </RequirePermission>
          }
        />
        <Route
          path="billing"
          element={
            <RequirePermission permission="bills.read">
              <BillingPage />
            </RequirePermission>
          }
        />
        <Route
          path="team"
          element={
            <RequirePermission permission="users.read">
              <TeamPage />
            </RequirePermission>
          }
        />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  )
}
