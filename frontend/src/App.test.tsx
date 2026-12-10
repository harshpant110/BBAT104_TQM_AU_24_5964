import type { ReactNode } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'

const { useAuthMock } = vi.hoisted(() => ({
  useAuthMock: vi.fn(),
}))

vi.mock('./features/auth/useAuth', () => ({
  useAuth: useAuthMock,
}))

vi.mock('./features/auth/AuthContext', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}))

vi.mock('./pages/DashboardPage', () => ({
  default: () => <div>Dashboard test page</div>,
}))

vi.mock('./pages/LoginPage', () => ({
  default: () => <div>Login test page</div>,
}))

vi.mock('./pages/RegisterPage', () => ({
  default: () => <div>Register test page</div>,
}))

vi.mock('./features/orders/OrdersPage', () => ({
  default: () => <div>Orders test page</div>,
}))

const authenticatedUser = {
  id: 'user-1',
  username: 'testuser',
  email: 'test@example.com',
  full_name: 'Test User',
  is_active: true,
  role: 'Manager',
  permissions: ['orders.read'],
}

function setRoute(path: string) {
  window.history.replaceState({}, '', path)
}

describe('Application route protection', () => {
  beforeEach(() => {
    setRoute('/')
    useAuthMock.mockReset()
  })

  afterEach(() => {
    cleanup()
  })

  it('shows the loading screen while restoring the session', () => {
    useAuthMock.mockReturnValue({
      isLoading: true,
      isAuthenticated: false,
      user: null,
      logout: vi.fn(),
    })

    render(<App />)

    expect(screen.queryByText('Login test page')).toBeNull()
    expect(screen.queryByText('Dashboard test page')).toBeNull()
  })

  it('redirects unauthenticated users from protected routes to login', () => {
    setRoute('/orders')

    useAuthMock.mockReturnValue({
      isLoading: false,
      isAuthenticated: false,
      user: null,
      logout: vi.fn(),
    })

    render(<App />)

    expect(screen.getByText('Login test page')).toBeTruthy()
    expect(screen.queryByText('Orders test page')).toBeNull()
  })

  it('allows authenticated users to access the dashboard', () => {
    useAuthMock.mockReturnValue({
      isLoading: false,
      isAuthenticated: true,
      user: authenticatedUser,
      logout: vi.fn(),
    })

    render(<App />)

    expect(screen.getByText('Dashboard test page')).toBeTruthy()
  })

  it('allows users with the required permission to access a module', () => {
    setRoute('/orders')

    useAuthMock.mockReturnValue({
      isLoading: false,
      isAuthenticated: true,
      user: authenticatedUser,
      logout: vi.fn(),
    })

    render(<App />)

    expect(screen.getByText('Orders test page')).toBeTruthy()
    expect(screen.queryByText('Access denied')).toBeNull()
  })

  it.each(['Customer', 'customer'])(
    'denies Customer role variant %s access to staff modules',
    (role) => {
      setRoute('/orders')

      useAuthMock.mockReturnValue({
        isLoading: false,
        isAuthenticated: true,
        user: {
          ...authenticatedUser,
          role,
          permissions: ['orders.read'],
        },
        logout: vi.fn(),
      })

      render(<App />)

      expect(screen.getByText('Access denied')).toBeTruthy()
      expect(screen.queryByText('Orders test page')).toBeNull()
    },
  )

  it.each(['Dine In', 'dine_in', 'DINE-IN'])(
    'denies Dine In role variant %s access to staff modules',
    (role) => {
      setRoute('/orders')

      useAuthMock.mockReturnValue({
        isLoading: false,
        isAuthenticated: true,
        user: {
          ...authenticatedUser,
          role,
          permissions: ['orders.read'],
        },
        logout: vi.fn(),
      })

      render(<App />)

      expect(screen.getByText('Access denied')).toBeTruthy()
      expect(screen.queryByText('Orders test page')).toBeNull()
    },
  )

  it('denies access when the user lacks the required permission', () => {
    setRoute('/orders')

    useAuthMock.mockReturnValue({
      isLoading: false,
      isAuthenticated: true,
      user: {
        ...authenticatedUser,
        permissions: [],
      },
      logout: vi.fn(),
    })

    render(<App />)

    expect(screen.getByText('Access denied')).toBeTruthy()
    expect(
      screen.getByText(
        'Your account does not have permission to access this staff module.',
      ),
    ).toBeTruthy()
    expect(screen.queryByText('Orders test page')).toBeNull()
  })
})
