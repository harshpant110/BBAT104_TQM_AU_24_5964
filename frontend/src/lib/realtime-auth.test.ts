import { describe, expect, it } from 'vitest'
import { isSessionExpiredError } from './realtime-auth'

describe('real-time refresh error classification', () => {
  it.each([401, 403])(
    'treats HTTP %i from refresh as an expired session',
    (status) => {
      expect(isSessionExpiredError({ response: { status } })).toBe(true)
    },
  )

  it.each([400, 408, 429, 500, 502, 503])(
    'does not expire the session for HTTP %i',
    (status) => {
      expect(isSessionExpiredError({ response: { status } })).toBe(false)
    },
  )

  it('does not expire the session for network errors', () => {
    expect(isSessionExpiredError(new Error('Network Error'))).toBe(false)
    expect(isSessionExpiredError({ code: 'ECONNABORTED' })).toBe(false)
  })
})
