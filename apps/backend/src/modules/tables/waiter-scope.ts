import {
  permissionSatisfied,
  type SessionUser,
} from '@nodedr-restaurant/types';

/**
 * RestroFlow waiter isolation on the table screens. Someone without
 * orders.view.all (a waiter) still sees every table's state, so they can seat
 * guests at a free table, but only their own tables' bills and guest calls.
 * "Their own" means assigned to them, or carrying an open order they took.
 * Undefined means no narrowing (Manager, Cashier, Owner).
 */
export interface WaiterScope {
  userId: string;
}

export function waiterScope(
  user: Pick<SessionUser, 'id' | 'permissions'>,
): WaiterScope | undefined {
  if (permissionSatisfied(user.permissions, 'orders.view.all'))
    return undefined;
  return { userId: user.id };
}
