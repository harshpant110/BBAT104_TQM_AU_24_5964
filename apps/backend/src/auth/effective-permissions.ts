// A user's real permission set = role permissions + live GRANT overrides
// - live DENY overrides. DENY wins over both the role and a GRANT, and an
// expired override is ignored (so temporary access revokes itself without a
// cron job). Pure function: every login/JWT/API-key path funnels through it.

import {
  EMERGENCY_ELIGIBLE_PERMISSIONS,
  type SessionUser,
} from '@nodedr-restaurant/types';

export interface EmergencyGrantSource {
  id: string;
  permissions: string[];
  expiresAt: Date;
  endedAt: Date | null;
}

export interface PermissionSource {
  role: { permissions: { permission: { key: string } }[] };
  permissionOverrides?: {
    effect: 'GRANT' | 'DENY';
    expiresAt: Date | null;
    permission: { key: string };
  }[];
  /** Only loaded for interactive sessions (sessionPermissionInclude). */
  emergencyAccessGrants?: EmergencyGrantSource[];
}

export const permissionInclude = {
  role: { include: { permissions: { include: { permission: true } } } },
  permissionOverrides: { include: { permission: true } },
} as const;

/**
 * For signed-in people only (login, PIN login, cookie sessions). Adds the
 * Owner's emergency access. Staff API keys and scheduled reports use
 * `permissionInclude`, so emergency access never reaches them.
 * The newest grants by expiry come first, so a live grant is always loaded.
 */
export const sessionPermissionInclude = {
  ...permissionInclude,
  emergencyAccessGrants: {
    where: { endedAt: null },
    orderBy: { expiresAt: 'desc' },
    take: 3,
    select: { id: true, permissions: true, expiresAt: true, endedAt: true },
  },
} as const;

/** The live emergency grant, if any: not ended and not yet expired. */
export function liveEmergencyGrant(
  user: Pick<PermissionSource, 'emergencyAccessGrants'>,
  now: Date = new Date(),
): EmergencyGrantSource | null {
  return (
    (user.emergencyAccessGrants ?? []).find(
      (g) => !g.endedAt && g.expiresAt.getTime() > now.getTime(),
    ) ?? null
  );
}

/** What the session tells the app about live emergency access. */
export function emergencyAccessView(
  user: Pick<PermissionSource, 'emergencyAccessGrants'>,
  now: Date = new Date(),
): SessionUser['emergencyAccess'] {
  const g = liveEmergencyGrant(user, now);
  return g
    ? {
        id: g.id,
        permissions: g.permissions,
        expiresAt: g.expiresAt.toISOString(),
      }
    : null;
}

export function effectivePermissions(
  user: PermissionSource,
  now: Date = new Date(),
): string[] {
  const keys = new Set(user.role.permissions.map((rp) => rp.permission.key));
  const live = (user.permissionOverrides ?? []).filter(
    (o) => !o.expiresAt || o.expiresAt.getTime() > now.getTime(),
  );
  for (const o of live) if (o.effect === 'GRANT') keys.add(o.permission.key);
  // Emergency access adds only eligible operational keys, even if a stored
  // row somehow lists more. A DENY override below still wins over it.
  const emergency = liveEmergencyGrant(user, now);
  if (emergency) {
    for (const k of emergency.permissions) {
      if ((EMERGENCY_ELIGIBLE_PERMISSIONS as readonly string[]).includes(k)) {
        keys.add(k);
      }
    }
  }
  for (const o of live) {
    if (o.effect !== 'DENY') continue;
    keys.delete(o.permission.key);
    // Deleting the key alone is not enough: permissionSatisfied() would still
    // grant it through PERMISSION_IMPLIES (e.g. menu.manage -> menu.view).
    // A sentinel makes the denial first-class wherever permissions are
    // evaluated, while keeping an expired DENY completely inert.
    keys.add(`!${o.permission.key}`);
  }
  return [...keys];
}
