/* Pure helpers for SSE parsing and query invalidation. */

const eventInvalidations: Record<string, readonly string[]> = {
  'orders.changed': [
    'orders',
    'kitchen',
    'tables',
    'inventory',
  ],

  'kitchen.changed': [
    'kitchen',
    'orders',
    'inventory',
  ],

  'billing.changed': [
    'billing',
    'orders',
    'tables',
    'reports',
  ],

  'inventory.changed': [
    'inventory',
    'menu',
  ],

  'menu.changed': [
    'menu',
    'orders',
  ],

  'tables.changed': [
    'tables',
    'reservations',
    'orders',
  ],

  'reservations.changed': [
    'reservations',
    'tables',
  ],

  'access.changed': [
    'access',
    'team',
    'auth',
  ],
}

const allBusinessRoots = [
  'auth',
  'menu',
  'inventory',
  'tables',
  'reservations',
  'orders',
  'kitchen',
  'billing',
  'access',
  'team',
  'reports',
] as const

export function getInvalidationRoots(eventType: string): readonly string[] {
  if (eventType === 'system.resync') {
    return allBusinessRoots
  }

  return eventInvalidations[eventType] ?? []
}

export class SseEventParser {
  private buffer = ''

  push(chunk: string): string[] {
    this.buffer += chunk
    const events: string[] = []

    while (true) {
      const boundary = /\r?\n\r?\n/.exec(this.buffer)
      if (!boundary || boundary.index === undefined) break

      const block = this.buffer.slice(0, boundary.index)
      this.buffer = this.buffer.slice(
        boundary.index + boundary[0].length,
      )

      let eventType = ''

      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith(':')) continue

        if (line.startsWith('event:')) {
          eventType = line.slice(6).trim()
        }
      }

      if (eventType) events.push(eventType)
    }

    return events
  }
}
