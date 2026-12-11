import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  setAccessToken: vi.fn(),
  setOnSessionExpired: vi.fn(),
}))

vi.mock('../../lib/api', () => ({
  api: {
    get: mocks.get,
    post: mocks.post,
  },
  setAccessToken: mocks.setAccessToken,
  setOnSessionExpired: mocks.setOnSessionExpired,
}))

import { AuthProvider } from './AuthContext'
import { useAuth } from './useAuth'

const testUser = {
  id: 'user-1',
  username: 'testcustomer',
  email: 'test@example.com',
  full_name: 'Test Customer',
  role: 'Customer',
  permissions: [],
  is_active: true,
}

function AuthConsumer() {
  const auth = useAuth()

  return (
    <div>
      <span data-testid="auth-status">
        {auth.isAuthenticated ? 'authenticated' : 'unauthenticated'}
      </span>
      <span data-testid="username">{auth.user?.username ?? 'none'}</span>
      <span data-testid="loading">{String(auth.isLoading)}</span>
      <button onClick={() => void auth.login({
        identifier: 'test@example.com',
        password: 'Strong-Password-2026!',
      }).catch(() => undefined)}>
        Login
      </button>
      <button onClick={() => void auth.register({
        username: 'newcustomer',
        email: 'new@example.com',
        password: 'Strong-Password-2026!',
        full_name: 'New Customer',
      }).catch(() => undefined)}>
        Register
      </button>
    </div>
  )
}

function renderAuth() {
  return render(
    <AuthProvider>
      <AuthConsumer />
    </AuthProvider>,
  )
}

async function waitForRestore() {
  await waitFor(() => {
    expect(screen.getByTestId('loading').textContent).toBe('false')
  })
}

afterEach(() => {
  cleanup()
})

describe('AuthProvider session lifecycle', () => {
  beforeEach(() => {
    mocks.get.mockReset()
    mocks.post.mockReset()
    mocks.setAccessToken.mockReset()
    mocks.setOnSessionExpired.mockReset()

    // Default: no existing refresh session.
    mocks.post.mockRejectedValue({ response: { status: 401 } })
    mocks.get.mockResolvedValue({ data: testUser })
  })

  it('restores an existing session successfully', async () => {
    mocks.post.mockResolvedValueOnce({
      data: { access_token: 'restored-token', token_type: 'bearer' },
    })

    mocks.get.mockResolvedValueOnce({ data: testUser })

    renderAuth()

    await waitForRestore()

    expect(screen.getByTestId('auth-status').textContent)
      .toBe('authenticated')

    expect(screen.getByTestId('username').textContent)
      .toBe('testcustomer')

    expect(mocks.setAccessToken).toHaveBeenCalledWith('restored-token')
  })

  it('retries session restoration after a temporary server failure', async () => {
    let refreshAttempts = 0

    mocks.post.mockImplementation(async (url: string) => {
      if (url !== '/auth/refresh') {
        throw new Error(`Unexpected endpoint: ${url}`)
      }

      refreshAttempts += 1

      if (refreshAttempts === 1) {
        throw { response: { status: 503 } }
      }

      return {
        data: { access_token: 'restored-token', token_type: 'bearer' },
      }
    })

    mocks.get.mockResolvedValueOnce({ data: testUser })

    renderAuth()
    await waitForRestore()

    expect(refreshAttempts).toBe(2)
    expect(screen.getByTestId('auth-status').textContent)
      .toBe('authenticated')
  })

  it('does not retry restoration when the refresh session is invalid', async () => {
    mocks.post.mockRejectedValue({ response: { status: 401 } })

    renderAuth()
    await waitForRestore()

    expect(mocks.post).toHaveBeenCalledTimes(1)
    expect(mocks.setAccessToken).toHaveBeenCalledWith(null)
    expect(screen.getByTestId('auth-status').textContent)
      .toBe('unauthenticated')
  })

  it('clears the user when the session-expiration callback runs', async () => {
    mocks.post.mockResolvedValueOnce({
      data: { access_token: 'restored-token', token_type: 'bearer' },
    })

    mocks.get.mockResolvedValueOnce({ data: testUser })

    renderAuth()

    await waitForRestore()

    let expirationCallback: (() => void) | null = null

    await waitFor(() => {
      expect(mocks.setOnSessionExpired).toHaveBeenCalled()
    })

    expirationCallback = mocks.setOnSessionExpired.mock.calls
      .map((call) => call[0])
      .find((callback) => typeof callback === 'function') ?? null

    expect(expirationCallback).not.toBeNull()

    act(() => {
      expirationCallback?.()
    })

    expect(screen.getByTestId('auth-status').textContent)
      .toBe('unauthenticated')

    expect(screen.getByTestId('username').textContent).toBe('none')
  })

  it('clears the access token when login succeeds but loading the user fails', async () => {
    mocks.post.mockImplementation(async (url: string) => {
      if (url === '/auth/login') {
        return {
          data: { access_token: 'login-token', token_type: 'bearer' },
        }
      }

      throw { response: { status: 401 } }
    })

    mocks.get.mockRejectedValue(new Error('Unable to load user'))

    renderAuth()
    await waitForRestore()

    await act(async () => {
      screen.getByText('Login').click()
    })

    await waitFor(() => {
      expect(mocks.setAccessToken).toHaveBeenCalledWith(null)
    })

    expect(screen.getByTestId('auth-status').textContent)
      .toBe('unauthenticated')
  })

  it('clears the access token when registration succeeds but loading the user fails', async () => {
    mocks.post.mockImplementation(async (url: string) => {
      if (url === '/auth/register') {
        return {
          data: { access_token: 'register-token', token_type: 'bearer' },
        }
      }

      throw { response: { status: 401 } }
    })

    mocks.get.mockRejectedValue(new Error('Unable to load user'))

    renderAuth()
    await waitForRestore()

    await act(async () => {
      screen.getByText('Register').click()
    })

    await waitFor(() => {
      expect(mocks.setAccessToken).toHaveBeenCalledWith(null)
    })

    expect(screen.getByTestId('auth-status').textContent)
      .toBe('unauthenticated')
  })
})
