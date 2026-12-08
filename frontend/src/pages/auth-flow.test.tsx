import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const { useAuthMock } = vi.hoisted(() => ({
  useAuthMock: vi.fn(),
}))

vi.mock('../features/auth/useAuth', () => ({
  useAuth: useAuthMock,
}))

import LoginPage from './LoginPage'
import RegisterPage from './RegisterPage'
import AppLayout from '../layouts/AppLayout'

const testUser = {
  id: 'user-1',
  username: 'testcustomer',
  email: 'test@example.com',
  full_name: 'Test Customer',
  is_active: true,
  role: 'Customer',
  permissions: [],
}

function renderPage(page: React.ReactNode) {
  return render(<MemoryRouter initialEntries={['/']}>{page}</MemoryRouter>)
}

beforeEach(() => {
  useAuthMock.mockReset()
})

afterEach(() => {
  cleanup()
})

describe('Login form', () => {
  it('submits the trimmed identifier and password', async () => {
    const login = vi.fn().mockResolvedValue(undefined)
    useAuthMock.mockReturnValue({
      login,
      isAuthenticated: false,
    })

    renderPage(<LoginPage />)

    fireEvent.change(screen.getByLabelText(/username or email/i), {
      target: { value: '  test@example.com  ' },
    })
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'Strong-Password-2026!' },
    })
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }))

    await waitFor(() => {
      expect(login).toHaveBeenCalledWith({
        identifier: 'test@example.com',
        password: 'Strong-Password-2026!',
      })
    })
  })

  it('displays an error when login fails', async () => {
    const login = vi.fn().mockRejectedValue(new Error('Invalid credentials'))
    useAuthMock.mockReturnValue({
      login,
      isAuthenticated: false,
    })

    renderPage(<LoginPage />)

    fireEvent.change(screen.getByLabelText(/username or email/i), {
      target: { value: 'wrong-user' },
    })
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'Wrong-Password-2026!' },
    })
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }))

    expect((await screen.findByRole('alert')).textContent).toBe(
      'An unexpected error occurred.',
    )
  })
})

describe('Registration form', () => {
  it('submits the trimmed customer registration payload', async () => {
    const register = vi.fn().mockResolvedValue(undefined)
    useAuthMock.mockReturnValue({
      register,
      isAuthenticated: false,
    })

    renderPage(<RegisterPage />)

    fireEvent.change(screen.getByLabelText(/full name/i), {
      target: { value: '  Test Customer  ' },
    })
    fireEvent.change(screen.getByLabelText(/^username$/i), {
      target: { value: '  testcustomer  ' },
    })
    fireEvent.change(screen.getByLabelText(/^email$/i), {
      target: { value: '  test@example.com  ' },
    })
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'Strong-Password-2026!' },
    })
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))

    await waitFor(() => {
      expect(register).toHaveBeenCalledWith({
        full_name: 'Test Customer',
        username: 'testcustomer',
        email: 'test@example.com',
        password: 'Strong-Password-2026!',
      })
    })
  })
})

describe('Logout flow', () => {
  it('redirects to login even when the logout API request fails', async () => {
    const logout = vi.fn().mockRejectedValue(new Error('Network unavailable'))
    useAuthMock.mockReturnValue({
      user: testUser,
      logout,
    })

    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<AppLayout />}>
            <Route index element={<div>Workspace test page</div>} />
          </Route>
          <Route path="/login" element={<div>Login destination</div>} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: /sign out/i }))

    expect(await screen.findByText('Login destination')).toBeTruthy()
    expect(logout).toHaveBeenCalledOnce()
  })
})
