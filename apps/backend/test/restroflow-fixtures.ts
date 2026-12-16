import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service';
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

interface StaffBody {
  name: string;
  email: string;
  password: string;
  roleId: string;
  branchIds: string[];
  phone?: string;
}

/**
 * Creates a staff account the way the Staff screen does, through the API.
 * RestroFlow refuses retired roles (Chef, Accountant, Delivery staff, ...) on
 * every endpoint, so for those this writes the account straight to the
 * database instead: it stands for an account that existed before the
 * upgrade, which keeps working. Suites that cover those legacy modules use it.
 */
export async function createStaff(
  app: INestApplication,
  agent: ReturnType<typeof request.agent> | null,
  body: StaffBody,
): Promise<{ body: { id: string; email: string } }> {
  const prisma = app.get(PrismaService);
  const role = await prisma.role.findUniqueOrThrow({
    where: { id: body.roleId },
  });
  if (!role.retiredAt) {
    if (!agent) throw new Error('createStaff: an active role needs an agent');
    const res = await agent.post('/api/v1/users').send(body).expect(201);
    return { body: res.body as { id: string; email: string } };
  }
  const user = await prisma.user.create({
    data: {
      restaurantId: role.restaurantId,
      roleId: role.id,
      name: body.name,
      email: body.email,
      phone: body.phone ?? null,
      passwordHash: await bcrypt.hash(body.password, 4),
      branches: { create: body.branchIds.map((branchId) => ({ branchId })) },
    },
  });
  return { body: { id: user.id, email: user.email ?? body.email } };
}
