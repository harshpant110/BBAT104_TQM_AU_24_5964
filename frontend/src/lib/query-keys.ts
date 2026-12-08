export const queryKeys = {
  auth: {
    currentUser: ['auth', 'current-user'] as const,
  },
  menu: {
    all: ['menu'] as const,
    categories: () => ['menu', 'categories'] as const,
    items: (filters?: Record<string, unknown>) =>
      ['menu', 'items', filters ?? {}] as const,
  },
  inventory: {
    all: ['inventory'] as const,
    ingredients: (filters?: Record<string, unknown>) =>
      ['inventory', 'ingredients', filters ?? {}] as const,
    stock: () => ['inventory', 'stock'] as const,
    recipes: () => ['inventory', 'recipes'] as const,
  },
  tables: {
    all: ['tables'] as const,
    list: () => ['tables', 'list'] as const,
    sessions: () => ['tables', 'sessions'] as const,
  },
  reservations: {
    all: ['reservations'] as const,
    list: (filters?: Record<string, unknown>) =>
      ['reservations', 'list', filters ?? {}] as const,
  },
  orders: {
    all: ['orders'] as const,
    list: (filters?: Record<string, unknown>) =>
      ['orders', 'list', filters ?? {}] as const,
    detail: (id: string) => ['orders', 'detail', id] as const,
  },
  kitchen: {
    queue: ['kitchen', 'queue'] as const,
  },
  billing: {
    all: ['billing'] as const,
    bill: (id: string) => ['billing', 'bill', id] as const,
    payments: (billId: string) => ['billing', 'payments', billId] as const,
  },
  access: {
    roles: ['access', 'roles'] as const,
    permissions: ['access', 'permissions'] as const,
  },
}
