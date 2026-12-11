import { useEffect } from 'react'
import { useAuth } from '../features/auth/useAuth'
import { queryClient } from './query-client'
import { getInvalidationRoots, SseEventParser } from './realtime-events'
import { isSessionExpiredError } from './realtime-auth'
import {
  API_BASE_URL,
  getAccessToken,
  getTabSessionId,
  notifySessionExpired,
  refreshAccessToken,
} from './api'

async function readEventStream(
  response: Response,
  signal: AbortSignal,
  onEvent: (eventType: string) => void,
): Promise<void> {
  if (!response.body) {
    throw new Error('SSE response has no readable body.')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const parser = new SseEventParser()

  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read()
      if (done) break

      const chunk = decoder.decode(value, { stream: true })
      for (const eventType of parser.push(chunk)) {
        onEvent(eventType)
      }
    }

    const remaining = decoder.decode()
    for (const eventType of parser.push(remaining)) {
      onEvent(eventType)
    }
  } finally {
    reader.releaseLock()
  }
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }

    const timeout = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)

    function onAbort() {
      window.clearTimeout(timeout)
      resolve()
    }

    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export default function RealtimeSync() {
  const { isAuthenticated, isLoading } = useAuth()

  useEffect(() => {
    if (isLoading || !isAuthenticated) return

    const controller = new AbortController()
    const { signal } = controller

    const invalidate = (eventType: string) => {
      const roots = getInvalidationRoots(eventType)
      if (!roots.length) return

      void queryClient.invalidateQueries({
        predicate: (query) =>
          roots.includes(String(query.queryKey[0])),
      })
    }

    async function connect() {
      let retryDelay = 1000

      while (!signal.aborted) {
        try {
          const token = getAccessToken()
          if (!token) {
            await refreshAccessToken()
          }

          const response = await fetch(
            `${API_BASE_URL.replace(/\/+$/, '')}/events/stream`,
            {
              method: 'GET',
              credentials: 'include',
              headers: {
                Authorization: `Bearer ${getAccessToken()}`,
                'X-Tab-Session-ID': getTabSessionId(),
                Accept: 'text/event-stream',
              },
              signal,
            },
          )

          if (response.status === 401) {
            await refreshAccessToken()
            retryDelay = 1000
            continue
          }

          if (response.status === 403) {
            console.error('Real-time stream rejected: access forbidden.')
            break
          }

          if (!response.ok) {
            throw new Error(`SSE connection failed: HTTP ${response.status}`)
          }

          if (!response.headers.get('content-type')?.includes('text/event-stream')) {
            throw new Error('Server did not return an SSE response.')
          }

          // Reconcile all business data after every successful connection.
          // This also recovers changes missed while the stream was disconnected.
          invalidate('system.resync')

          retryDelay = 1000
          await readEventStream(response, signal, invalidate)
        } catch (error) {
          if (signal.aborted) break

          if (isSessionExpiredError(error)) {
            notifySessionExpired()
            break
          }

          if (error instanceof Error) {
            console.warn('Real-time connection interrupted:', error.message)
          }
        }

        if (signal.aborted) break
        await wait(retryDelay, signal)
        retryDelay = Math.min(retryDelay * 2, 30_000)
      }
    }

    void connect()

    return () => {
      controller.abort()
    }
  }, [isAuthenticated, isLoading])

  return null
}
