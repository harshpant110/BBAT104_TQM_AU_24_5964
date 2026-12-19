import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  DEFAULT_ROLE_PERMISSIONS,
  EMERGENCY_ELIGIBLE_PERMISSIONS,
  MANAGER_TIER_PERMISSIONS,
  OWNER_LOCKED_PERMISSIONS,
  OWNER_RESERVED_PERMISSIONS,
  STAFF_ACCOUNT_ROLES,
  isActiveStaffRole,
  permissionSatisfied,
  type SessionUser,
} from '@nodedr-restaurant/types';

/**
 * Nobody can hand out, edit or take over more access than they hold themselves. Without this, a custom role that
 * only has "manage staff" or "manage roles" could promote itself to OWNER, reset the owner's password and 2FA,
 * or add every permission to its own role. `OWNER` is also reserved: only an owner may assign, edit or manage it.
 *
 * RestroFlow additions:
 * - Account hierarchy: an account whose role can itself manage staff (a Manager) can only be created or managed
 *   by someone holding `users.manage.managers` (the Owner). Managers manage Cashier, Waiter and Kitchen accounts.
 * - The Owner (who holds the Owner-only `roles.manage` and `users.manage.managers`) is not capped by the
 *   "no more than your own" rule: the Owner deliberately holds no day-to-day operational permissions, yet must be
 *   able to manage every role and account.
 */
export interface RoleForCeiling {
  name: string;
  permissions: { permission: { key: string } }[];
}

const DENIED =
  'You cannot do that to a role or account with more access than your own.';

function holds(actor: SessionUser, key: string): boolean {
  return permissionSatisfied(actor.permissions, key);
}

/** Holds both Owner-only management permissions: may manage any role or non-owner account. */
export function isTopAuthority(actor: SessionUser): boolean {
  return holds(actor, 'roles.manage') && holds(actor, 'users.manage.managers');
}

export function mayManageRole(
  actor: SessionUser,
  role: RoleForCeiling,
): boolean {
  if (role.name === 'OWNER' && actor.roleName !== 'OWNER') return false;
  const keys = role.permissions.map((p) => p.permission.key);
  const managerTier = keys.some((k) =>
    (MANAGER_TIER_PERMISSIONS as readonly string[]).includes(k),
  );
  if (managerTier && !holds(actor, 'users.manage.managers')) return false;
  if (isTopAuthority(actor)) return true;
  return keys.every((k) => permissionSatisfied(actor.permissions, k));
}

/** A staff account's reach: its role plus any permission granted to it directly (a still-live GRANT override). */
export function userCeilingSubject(user: {
  role: RoleForCeiling & { name: string };
  permissionOverrides?: {
    effect: string;
    expiresAt: Date | null;
    permission: { key: string };
  }[];
}): RoleForCeiling {
  const now = Date.now();
  const grants = (user.permissionOverrides ?? [])
    .filter(
      (o) =>
        o.effect === 'GRANT' && (!o.expiresAt || o.expiresAt.getTime() > now),
    )
    .map((o) => ({ permission: { key: o.permission.key } }));
  return {
    name: user.role.name,
    permissions: [...user.role.permissions, ...grants],
  };
}

export function assertMayManageRole(
  actor: SessionUser,
  role: RoleForCeiling,
): void {
  if (!mayManageRole(actor, role)) throw new ForbiddenException(DENIED);
}

export function assertMayGrantKeys(
  actor: SessionUser,
  keys: readonly string[],
): void {
  if (isTopAuthority(actor)) return;
  if (!keys.every((k) => permissionSatisfied(actor.permissions, k))) {
    throw new ForbiddenException(
      'You can only give a role permissions that you hold yourself.',
    );
  }
}

/**
 * What a role's permission set may contain, whoever edits it:
 * - Owner-only permissions stay on the Owner role, and the Owner role keeps its lock-out-protected ones.
 * - Only the Owner and Manager roles may create and manage staff accounts.
 * - The Owner role cannot permanently take everyday operational permissions; emergency access covers that,
 *   time-limited and audited.
 */
export function assertRolePermissionsAllowed(
  roleName: string,
  keys: readonly string[],
): void {
  const has = (k: string) => keys.includes(k);
  if (roleName === 'OWNER') {
    const missing = OWNER_LOCKED_PERMISSIONS.filter((k) => !has(k));
    if (missing.length) {
      throw new BadRequestException(
        `The Owner role must keep: ${missing.join(', ')}`,
      );
    }
    const ownerDefault = DEFAULT_ROLE_PERMISSIONS.OWNER as readonly string[];
    const operational = keys.filter(
      (k) =>
        (EMERGENCY_ELIGIBLE_PERMISSIONS as readonly string[]).includes(k) &&
        !ownerDefault.includes(k),
    );
    if (operational.length) {
      throw new BadRequestException(
        `The Owner role cannot permanently hold operational permissions (${operational.join(', ')}). Use emergency access instead.`,
      );
    }
    return;
  }
  const reserved = keys.filter((k) =>
    (OWNER_RESERVED_PERMISSIONS as readonly string[]).includes(k),
  );
  if (reserved.length) {
    throw new BadRequestException(
      `Only the Owner role can hold: ${reserved.join(', ')}`,
    );
  }
  if (
    has('users.manage') &&
    !(STAFF_ACCOUNT_ROLES as readonly string[]).includes(roleName)
  ) {
    throw new BadRequestException(
      'Only the Owner and Manager roles can create and manage staff accounts.',
    );
  }
}

/**
 * Only the six RestroFlow staff roles can be given to anyone. Retired roles
 * (Administrator, Bartender, Accountant, ...) and any custom role made before
 * RestroFlow keep working for accounts already on them, but no endpoint may
 * put anyone on one.
 */
export function assertRoleAssignable(role: {
  name: string;
  label?: string | null;
  retiredAt?: Date | null;
}): void {
  if (role.retiredAt || !isActiveStaffRole(role.name)) {
    throw new BadRequestException(
      `The ${role.label ?? role.name} role is retired and cannot be assigned. Choose Manager, Cashier, Waiter, Chef or Kitchen staff.`,
    );
  }
}

/**
 * The Owner is not an employee: no clock-in and no leave requests that a
 * Manager would approve. Staff attendance and leave are unchanged.
 */
export function assertNotOwnerSelfService(
  actor: SessionUser,
  what: string,
): void {
  if (actor.roleName === 'OWNER') {
    throw new ForbiddenException(
      `The Owner does not ${what}. Attendance and leave are for staff.`,
    );
  }
}
