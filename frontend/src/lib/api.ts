import { isSessionExpiredError } from './realtime-auth'
import axios, { type InternalAxiosRequestConfig } from 'axios'
import type { TokenResponse } from '../types/auth'

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api/v1'

// Each browser tab keeps its own stable identifier across reloads.
export function getTabSessionId(): string {
  const key = 'serviceos-tab-session-id'

  try {
    let id = window.sessionStorage.getItem(key)
    if (!id) {
      id = crypto.randomUUID()
      window.sessionStorage.setItem(key, id)
    }
    return id
  } catch {
    throw new Error('Tab session storage is unavailable.')
  }
}

const tabSessionId = getTabSessionId()

let accessToken: string | null = null
let refreshPromise: Promise<string> | null = null
let onSessionExpired: (() => void) | null = null

export function setOnSessionExpired(callback: (() => void) | null) {
  onSessionExpired = callback
}

export function notifySessionExpired() {
  setAccessToken(null)
  onSessionExpired?.()
}

export function setAccessToken(token: string | null) {
  accessToken = token
}

export function getAccessToken(): string | null {
  return accessToken
}

export const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
})

api.interceptors.request.use((config) => {
  config.headers['X-Tab-Session-ID'] = tabSessionId

  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`
  }
  return config
})

// Shared by ordinary API requests and the SSE connection.
export function refreshAccessToken(): Promise<string> {
  if (!refreshPromise) {
    refreshPromise = api
      .post<TokenResponse>('/auth/refresh')
      .then(({ data }) => {
        setAccessToken(data.access_token)
        return data.access_token
      })
      .finally(() => {
        refreshPromise = null
      })
  }

  return refreshPromise
}

api.interceptors.response.use(
  (response) => response,
  async (error: unknown) => {
    if (!axios.isAxiosError(error)) {
      return Promise.reject(error)
    }

    const originalRequest = error.config as
      | (InternalAxiosRequestConfig & { _retry?: boolean })
      | undefined

    if (!originalRequest || error.response?.status !== 401) {
      return Promise.reject(error)
    }

    const url = originalRequest.url || ''
    const authEndpoints = [
      '/auth/login',
      '/auth/register',
      '/auth/refresh',
      '/auth/logout',
    ]

    if (
      authEndpoints.some((endpoint) => url.includes(endpoint)) ||
      originalRequest._retry
    ) {
      return Promise.reject(error)
    }

    originalRequest._retry = true

    try {
      const token = await refreshAccessToken()
      originalRequest.headers.Authorization = `Bearer ${token}`
      return await api(originalRequest)
    } catch (refreshError) {
      if (isSessionExpiredError(refreshError)) {
        notifySessionExpired()
      }

      return Promise.reject(refreshError)
    }
  },
)
