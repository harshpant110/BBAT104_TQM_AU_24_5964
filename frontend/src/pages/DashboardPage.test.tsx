import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import DashboardPage from './DashboardPage'

const { useAuthMock } = vi.hoisted(() => ({
  useAuthMock: vi.fn(),
}))

vi.mock('../features/auth/useAuth', () => ({
  useAuth: useAuthMock,
}))

const baseUser = {
  id: 'user-1',
  username: 'testuser',
  email: 'test@example.com',
  full_name: 'Test User',
  is_active: true,
  role: 'Manager',
  permissions: ['orders.read', 'kitchen.read', 'tables.read'],
}

function renderDashboard(role: string, permissions: string[]) {
  useAuthMock.mockReturnValue({
    user: { ...baseUser, role, permissions },
  })

  return render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  )
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Role-specific dashboards', () => {
  it('renders the Owner dashboard with permitted modules', () => {
    renderDashboard('Owner', [
      'orders.read',
      'kitchen.read',
      'users.read',
      'bills.read',
    ])

    expect(screen.getByText('Owner Dashboard')).toBeTruthy()
    expect(screen.getByText('Order management')).toBeTruthy()
    expect(screen.getByText('Team & access')).toBeTruthy()
    expect(screen.getByText('POS & billing')).toBeTruthy()
  })

  it('renders the Chef dashboard with kitchen-focused modules', () => {
    renderDashboard('Chef', [
      'kitchen.read',
      'menu.read',
      'inventory.read',
      'orders.read',
    ])

    expect(screen.getByText('Kitchen Dashboard')).toBeTruthy()
    expect(screen.getByText('Kitchen operations')).toBeTruthy()
    expect(screen.getByText('Inventory control')).toBeTruthy()
    expect(screen.queryByText('Team & access')).toBeNull()
  })

  it('does not expose staff modules on the Customer dashboard', () => {
    renderDashboard('Customer', [
      'menu.read',
      'orders.read',
      'orders.create',
      'bills.read',
      'payments.read',
    ])

    expect(screen.getByText('Customer Dashboard')).toBeTruthy()
    expect(screen.getByText('Customer portal not yet available')).toBeTruthy()
    expect(screen.queryByText('Order management')).toBeNull()
    expect(screen.queryByText('POS & billing')).toBeNull()
  })

  it('does not show modules that the user lacks permission to access', () => {
    renderDashboard('Waiter', ['tables.read', 'reservations.read'])

    expect(screen.getByText('Service Dashboard')).toBeTruthy()
    expect(screen.getByText('Table management')).toBeTruthy()
    expect(screen.getByText('Reservations')).toBeTruthy()
    expect(screen.queryByText('Team & access')).toBeNull()
  })
})
