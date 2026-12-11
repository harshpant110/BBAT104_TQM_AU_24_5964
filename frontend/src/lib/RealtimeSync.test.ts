import { describe, expect, it } from 'vitest'
import {
  getInvalidationRoots,
  SseEventParser,
} from './realtime-events'

describe('SSE event parser', () => {
  it('parses a complete event', () => {
    const parser = new SseEventParser()
    expect(parser.push('event: orders.changed\ndata: {}\n\n'))
      .toEqual(['orders.changed'])
  })

  it('preserves partial events across chunks', () => {
    const parser = new SseEventParser()

    expect(parser.push('event: kitchen.')).toEqual([])
    expect(parser.push('changed\ndata: {}\n\n'))
      .toEqual(['kitchen.changed'])
  })

  it('parses multiple events and ignores heartbeat comments', () => {
    const parser = new SseEventParser()

    expect(
      parser.push(': keep-alive\n\nevent: orders.changed\ndata: {}\n\n' +
        'event: billing.changed\ndata: {}\n\n'),
    ).toEqual(['orders.changed', 'billing.changed'])
  })

  it('supports CRLF event boundaries', () => {
    const parser = new SseEventParser()
    expect(parser.push('event: menu.changed\r\ndata: {}\r\n\r\n'))
      .toEqual(['menu.changed'])
  })
})

describe('real-time query invalidation map', () => {
  it('invalidates order and kitchen dependencies', () => {
    expect(getInvalidationRoots('orders.changed')).toContain('kitchen')
    expect(getInvalidationRoots('orders.changed')).toContain('inventory')
  })

  it('invalidates billing dependencies', () => {
    expect(getInvalidationRoots('billing.changed')).toEqual(
      expect.arrayContaining(['billing', 'orders', 'tables', 'reports']),
    )
  })

  it('resynchronizes all business query roots on overflow', () => {
    expect(getInvalidationRoots('system.resync')).toContain('billing')
    expect(getInvalidationRoots('system.resync')).toContain('reservations')
  })

  it('ignores unknown events', () => {
    expect(getInvalidationRoots('unknown.event')).toEqual([])
  })
})
