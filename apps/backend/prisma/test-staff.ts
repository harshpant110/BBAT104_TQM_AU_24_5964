import type { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';

// RestroFlow test staff: one login per staff role (two waiters, because every
// waiter must have an individual account) attached to the restaurant that
// already exists on this server. It never creates a restaurant, branch or
// role, and never touches the Owner account made during first-run setup.
//
// Kept under prisma/ (like seed.ts) because the runtime image ships only
// dist/ + prisma/, so `src/` is not importable from a container.

export interface TestStaffSpec {
  key: string;
  name: string;
  email: string;
  roleName: string;
}

// Mapped to the roles OrderRestro already seeds. Phase 2 reshapes the role
// set (Manager, Cashier, Waiter, Kitchen); this list moves with it.
export const TEST_STAFF: readonly TestStaffSpec[] = [
  {
    key: 'manager',
    name: 'Test Manager',
    email: 'manager@restroflow.test',
    roleName: 'RESTAURANT_MANAGER',
  },
  {
    key: 'cashier',
    name: 'Test Cashier',
    email: 'cashier@restroflow.test',
    roleName: 'CASHIER',
  },
  {
    key: 'waiter1',
    name: 'Test Waiter One',
    email: 'waiter1@restroflow.test',
    roleName: 'WAITER',
  },
  {
    key: 'waiter2',
    name: 'Test Waiter Two',
    email: 'waiter2@restroflow.test',
    roleName: 'WAITER',
  },
  {
    key: 'chef',
    name: 'Test Chef',
    email: 'chef@restroflow.test',
    roleName: 'CHEF',
  },
];

export interface SeedTestStaffOptions {
  /** Password for every test account. Generated when omitted. */
  password?: string;
  /** Required to run when NODE_ENV=production. */
  allowProduction?: boolean;
  /** Reset the password of accounts that already exist. Default false. */
  resetExisting?: boolean;
}

export interface SeededStaff {
  key: string;
  email: string;
  roleName: string;
  userId: string;
  created: boolean;
}

export interface SeedTestStaffResult {
  restaurantId: string;
  branchId: string;
  password: string;
  passwordGenerated: boolean;
  staff: SeededStaff[];
}

export function generateTestPassword(): string {
  // 18 random bytes -> 24 base64url chars; prefix keeps it readable in logs.
  return `Rf-${randomBytes(18).toString('base64url')}`;
}

export async function seedTestStaff(
  prisma: PrismaClient,
  options: SeedTestStaffOptions = {},
): Promise<SeedTestStaffResult> {
  if (process.env.NODE_ENV === 'production' && !options.allowProduction) {
    throw new Error(
      'Refusing to create test staff with NODE_ENV=production. ' +
        'Set ALLOW_TEST_STAFF_SEED=true only on a throwaway instance.',
    );
  }
  const password = options.password ?? generateTestPassword();
  if (password.length < 8) {
    throw new Error('Test staff password must be at least 8 characters.');
  }

  // Single-restaurant install: the restaurant made during first-run setup.
  const restaurants = await prisma.restaurant.findMany({
    select: { id: true },
    orderBy: { createdAt: 'asc' },
    take: 2,
  });
  if (restaurants.length === 0) {
    throw new Error(
      'No restaurant exists yet. Complete first-run setup (owner account) before seeding test staff.',
    );
  }
  const restaurantId = restaurants[0].id;

  const branch = await prisma.branch.findFirst({
    where: { restaurantId },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
  });
  if (!branch) throw new Error('The restaurant has no branch.');

  const roles = await prisma.role.findMany({
    where: { restaurantId },
    select: { id: true, name: true },
  });
  const roleIdByName = new Map(roles.map((r) => [r.name, r.id]));
  const missing = TEST_STAFF.filter((s) => !roleIdByName.has(s.roleName));
  if (missing.length) {
    throw new Error(
      `Missing roles: ${[...new Set(missing.map((s) => s.roleName))].join(', ')}`,
    );
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const staff: SeededStaff[] = [];
  for (const spec of TEST_STAFF) {
    const roleId = roleIdByName.get(spec.roleName)!;
    const existing = await prisma.user.findFirst({
      where: { restaurantId, email: spec.email },
      select: { id: true, roleId: true },
    });
    if (existing) {
      if (existing.roleId !== roleId) {
        throw new Error(
          `${spec.email} already exists with a different role; not changing it.`,
        );
      }
      if (options.resetExisting) {
        await prisma.user.update({
          where: { id: existing.id },
          data: { passwordHash, isActive: true, sessionsValidFrom: new Date() },
        });
      }
      await prisma.userBranch.upsert({
        where: {
          userId_branchId: { userId: existing.id, branchId: branch.id },
        },
        update: {},
        create: { userId: existing.id, branchId: branch.id },
      });
      staff.push({
        key: spec.key,
        email: spec.email,
        roleName: spec.roleName,
        userId: existing.id,
        created: false,
      });
      continue;
    }
    const user = await prisma.user.create({
      data: {
        restaurantId,
        roleId,
        name: spec.name,
        email: spec.email,
        passwordHash,
        branches: { create: [{ branchId: branch.id }] },
      },
      select: { id: true },
    });
    await prisma.auditLog.create({
      data: {
        userId: null,
        action: 'staff.created',
        entity: 'User',
        entityId: user.id,
        metadata: {
          name: spec.name,
          email: spec.email,
          roleId,
          source: 'seed-test-staff',
        },
      },
    });
    staff.push({
      key: spec.key,
      email: spec.email,
      roleName: spec.roleName,
      userId: user.id,
      created: true,
    });
  }

  return {
    restaurantId,
    branchId: branch.id,
    password,
    passwordGenerated: options.password === undefined,
    staff,
  };
}
