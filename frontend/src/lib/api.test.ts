import {
  AxiosError,
  type AxiosAdapter,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import {
  api,
  setAccessToken,
  setOnSessionExpired,
} from './api'

const originalAdapter = api.defaults.adapter

function success(
  config: InternalAxiosRequestConfig,
  data: unknown,
): AxiosResponse {
  return {
    data,
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  }
}

function unauthorized(config: InternalAxiosRequestConfig) {
  const response: AxiosResponse = {
    data: { detail: 'Unauthorized' },
    status: 401,
    statusText: 'Unauthorized',
    headers: {},
    config,
  }

  return Promise.reject(
    new AxiosError(
      'Request failed with status code 401',
      'ERR_BAD_REQUEST',
      config,
      undefined,
      response,
    ),
  )
}

function installAdapter(adapter: AxiosAdapter) {
  api.defaults.adapter = adapter
}

beforeEach(() => {
  setAccessToken(null)
  setOnSessionExpired(null)
})

afterEach(() => {
  setAccessToken(null)
  setOnSessionExpired(null)
  api.defaults.adapter = originalAdapter
})

describe('API response interceptor', () => {
  it('attaches the access token to outgoing requests', async () => {
    setAccessToken('test-access-token')

    let receivedAuthorization: unknown

    installAdapter(async (config) => {
      receivedAuthorization = config.headers.Authorization
      return success(config, { ok: true })
    })

    await api.get('/protected')

    expect(receivedAuthorization).toBe('Bearer test-access-token')
  })

  it('refreshes an expired token and retries the original request', async () => {
    setAccessToken('expired-token')

    let protectedAttempts = 0
    let refreshCalls = 0

    installAdapter(async (config) => {
      if (config.url === '/auth/refresh') {
        refreshCalls += 1
        return success(config, { access_token: 'fresh-token' })
      }

      if (config.url === '/protected') {
        protectedAttempts += 1

        if (config.headers.Authorization === 'Bearer fresh-token') {
          return success(config, { ok: true })
        }

        return unauthorized(config)
      }

      return success(config, {})
    })

    const result = await api.get('/protected')

    expect(result.data).toEqual({ ok: true })
    expect(refreshCalls).toBe(1)
    expect(protectedAttempts).toBe(2)
  })

  it('shares one refresh request between concurrent failed requests', async () => {
    setAccessToken('expired-token')

    let protectedAttempts = 0
    let refreshCalls = 0
    let resolveRefresh!: (response: AxiosResponse) => void
    let refreshConfig: InternalAxiosRequestConfig | undefined

    const refreshGate = new Promise<AxiosResponse>((resolve) => {
      resolveRefresh = resolve
    })

    installAdapter(async (config) => {
      if (config.url === '/auth/refresh') {
        refreshCalls += 1
        refreshConfig = config
        return refreshGate
      }

      protectedAttempts += 1

      if (config.headers.Authorization === 'Bearer fresh-token') {
        return success(config, { ok: true })
      }

      return unauthorized(config)
    })

    const firstRequest = api.get('/resource-one')
    const secondRequest = api.get('/resource-two')

    await vi.waitFor(() => {
      expect(protectedAttempts).toBe(2)
      expect(refreshCalls).toBe(1)
      expect(refreshConfig).toBeDefined()
    })

    resolveRefresh(
      success(refreshConfig!, { access_token: 'fresh-token' }),
    )

    const results = await Promise.all([firstRequest, secondRequest])

    expect(results).toHaveLength(2)
    expect(refreshCalls).toBe(1)
    expect(protectedAttempts).toBe(4)
  })

  it('clears the session and notifies the application when refresh fails', async () => {
    setAccessToken('expired-token')

    const onExpired = vi.fn()
    setOnSessionExpired(onExpired)

    installAdapter(async (config) => {
      if (config.url === '/auth/refresh') {
        return unauthorized(config)
      }

      return unauthorized(config)
    })

    await expect(api.get('/protected')).rejects.toBeDefined()

    expect(onExpired).toHaveBeenCalledTimes(1)
  })

  it('preserves the session when refresh fails with a server error', async () => {
    setAccessToken('expired-token')

    const onExpired = vi.fn()
    setOnSessionExpired(onExpired)

    installAdapter(async (config) => {
      if (config.url === '/auth/refresh') {
        const response: AxiosResponse = {
          data: { detail: 'Service unavailable' },
          status: 503,
          statusText: 'Service Unavailable',
          headers: {},
          config,
        }

        return Promise.reject(
          new AxiosError(
            'Request failed with status code 503',
            'ERR_BAD_RESPONSE',
            config,
            undefined,
            response,
          ),
        )
      }

      return unauthorized(config)
    })

    await expect(api.get('/protected')).rejects.toBeDefined()

    expect(onExpired).not.toHaveBeenCalled()
    expect(api.defaults.headers.common.Authorization).toBeUndefined()
  })

  it('clears the session when the retried request also returns 401', async () => {
    setAccessToken('expired-token')

    const onExpired = vi.fn()
    setOnSessionExpired(onExpired)

    let refreshCalls = 0

    installAdapter(async (config) => {
      if (config.url === '/auth/refresh') {
        refreshCalls += 1
        return success(config, { access_token: 'fresh-token' })
      }

      return unauthorized(config)
    })

    await expect(api.get('/protected')).rejects.toBeDefined()

    expect(refreshCalls).toBe(1)
    expect(onExpired).toHaveBeenCalledTimes(1)
  })

  it('does not attempt token refresh for authentication endpoints', async () => {
    let refreshCalls = 0

    installAdapter(async (config) => {
      if (config.url === '/auth/refresh') {
        refreshCalls += 1
      }

      return unauthorized(config)
    })

    await expect(
      api.post('/auth/login', {
        identifier: 'test',
        password: 'invalid',
      }),
    ).rejects.toBeDefined()

    expect(refreshCalls).toBe(0)
  })
})
