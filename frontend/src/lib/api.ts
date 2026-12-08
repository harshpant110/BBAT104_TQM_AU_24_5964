import axios, { type InternalAxiosRequestConfig } from 'axios'
import type { TokenResponse } from '../types/auth'

const baseURL = import.meta.env.VITE_API_BASE_URL || '/api/v1'

let accessToken: string | null = null
let refreshPromise: Promise<string> | null = null

let onSessionExpired: (() => void) | null = null

export function setOnSessionExpired(callback: (() => void) | null) {
  onSessionExpired = callback
}

export function setAccessToken(token: string | null) {
  accessToken = token
}

export const api = axios.create({
  baseURL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
})

api.interceptors.request.use((config) => {
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`
  }
  return config
})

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
    const authEndpoints = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout']

    if (authEndpoints.some((endpoint) => url.includes(endpoint)) || originalRequest._retry) {
      return Promise.reject(error)
    }

    originalRequest._retry = true

    try {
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

      const token = await refreshPromise
      originalRequest.headers.Authorization = `Bearer ${token}`
      return await api(originalRequest)
    } catch (refreshError) {
      setAccessToken(null)
      onSessionExpired?.()
      return Promise.reject(refreshError)
    }
  },
)
