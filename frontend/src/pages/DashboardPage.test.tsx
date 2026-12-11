import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import DashboardPage from './DashboardPage'

const { useAuthMock, useOrdersMock, useKitchenMock, useReservationsMock } =
  vi.hoisted(() => ({
    useAuthMock: vi.fn(),
    useOrdersMock: vi.fn(),
    useKitchenMock: vi.fn(),
    useReservationsMock: vi.fn(),
  }))

vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({
    data: undefined,
    isLoading: false,
    isError: false,
  }),
}))

vi.mock('../features/auth/useAuth', () => ({
  useAuth: useAuthMock,
}))

vi.mock('../features/orders/useOrders', () => ({
  useOrders: useOrdersMock,
}))

vi.mock('../features/kitchen/useKitchen', () => ({
  useKitchenQueue: useKitchenMock,
}))

vi.mock('../features/reservations/useReservations', () => ({
  useReservations: useReservationsMock,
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

  useOrdersMock.mockReturnValue({ data: [], isLoading: false, isError: false })
  useKitchenMock.mockReturnValue({ data: [], isLoading: false, isError: false })
  useReservationsMock.mockReturnValue({
    data: [],
    isLoading: false,
    isError: false,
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

  it('blocks Customer accounts from the staff dashboard', () => {
    renderDashboard('Customer', [
      'menu.read',
      'orders.read',
      'orders.create',
      'bills.read',
      'payments.read',
    ])

    expect(screen.getByText('Portal access required')).toBeTruthy()
    expect(screen.queryByText('Order management')).toBeNull()
    expect(screen.queryByText('POS & billing')).toBeNull()
  })

  it('blocks Dine In accounts from the staff dashboard', () => {
    renderDashboard('Dine In', ['menu.read', 'orders.read', 'tables.read'])

    expect(screen.getByText('Portal access required')).toBeTruthy()
    expect(screen.queryByText('Order management')).toBeNull()
    expect(screen.queryByText('Table management')).toBeNull()
  })

  it('does not show modules that the user lacks permission to access', () => {
    renderDashboard('Waiter', ['tables.read', 'reservations.read'])

    expect(screen.getByText('Service Dashboard')).toBeTruthy()
    expect(screen.getByText('Table management')).toBeTruthy()
    expect(screen.getByText('Reservations')).toBeTruthy()
    expect(screen.queryByText('Team & access')).toBeNull()
  })
})
