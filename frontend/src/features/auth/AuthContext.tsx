import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { api, setAccessToken, setOnSessionExpired } from '../../lib/api'
import { isSessionExpiredError } from '../../lib/realtime-auth'
import type {
  LoginPayload,
  RegisterPayload,
  TokenResponse,
  User,
} from '../../types/auth'
import { AuthContext, type AuthContextValue } from './auth-context'

let sessionRestorePromise: Promise<User | null> | null = null

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    setOnSessionExpired(() => {
      setUser(null)
    })

    return () => {
      setOnSessionExpired(null)
    }
  }, [])

  const loadCurrentUser = useCallback(async () => {
    const { data } = await api.get<User>('/auth/me')
    setUser(data)
    return data
  }, [])

  const establishSession = useCallback(async (token: string) => {
    setAccessToken(token)

    try {
      await loadCurrentUser()
    } catch (error) {
      setAccessToken(null)
      setUser(null)
      throw error
    }
  }, [loadCurrentUser])

  useEffect(() => {
    let active = true

    if (!sessionRestorePromise) {
      sessionRestorePromise = (async () => {
        const maxAttempts = 3

        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
          try {
            const { data } = await api.post<TokenResponse>('/auth/refresh')
            setAccessToken(data.access_token)

            const { data: currentUser } = await api.get<User>('/auth/me')
            return currentUser
          } catch (error) {
            if (isSessionExpiredError(error)) {
              setAccessToken(null)
              return null
            }

            if (attempt === maxAttempts - 1) {
              console.warn(
                'Session restoration failed after retries. The refresh session may still be valid.',
                error,
              )
              return null
            }

            await new Promise((resolve) =>
              window.setTimeout(resolve, 100 * (2 ** attempt)),
            )
          }
        }

        return null
      })().finally(() => {
        sessionRestorePromise = null
      })
    }

    void sessionRestorePromise.then((restoredUser) => {
      if (active) {
        setUser(restoredUser)
        setIsLoading(false)
      }
    })

    return () => {
      active = false
    }
  }, [])

  const login = useCallback(async (payload: LoginPayload) => {
    const { data } = await api.post<TokenResponse>('/auth/login', payload)
    await establishSession(data.access_token)
  }, [establishSession])

  const register = useCallback(async (payload: RegisterPayload) => {
    const { data } = await api.post<TokenResponse>('/auth/register', payload)
    await establishSession(data.access_token)
  }, [establishSession])

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout')
    } finally {
      setAccessToken(null)
      setUser(null)
    }
  }, [])

  const value = useMemo<AuthContextValue>(() => ({
    user,
    isLoading,
    isAuthenticated: user !== null,
    login,
    register,
    logout,
  }), [user, isLoading, login, register, logout])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
