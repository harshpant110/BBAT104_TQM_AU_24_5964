import type { PrismaClient } from '@prisma/client';
import { DEFAULT_ROLE_PERMISSIONS } from '@nodedr-restaurant/types';

/**
 * RestroFlow: a real Owner holds no day-to-day operational permissions (and no
 * role holds orders.delete). The inherited OrderRestro suites drive whole
 * modules through an Owner account they create, so this gives that ONE test
 * account every other permission through explicit per-user grants, the same
 * way the demo seed does. Role defaults are untouched. Suites that test
 * RestroFlow's own restrictions use accounts without these grants.
 */
export async function grantLegacyFullAccess(
  db: Pick<PrismaClient, 'permission' | 'userPermissionOverride'>,
  userId: string,
): Promise<void> {
  const ownerKeys = new Set<string>(DEFAULT_ROLE_PERMISSIONS.OWNER);
  const all = await db.permission.findMany({ select: { id: true, key: true } });
  for (const p of all) {
    if (ownerKeys.has(p.key)) continue;
    await db.userPermissionOverride.upsert({
      where: { userId_permissionId: { userId, permissionId: p.id } },
      update: { effect: 'GRANT', expiresAt: null },
      create: {
        userId,
        permissionId: p.id,
        effect: 'GRANT',
        reason: 'Test fixture: legacy full access',
      },
    });
  }
}
