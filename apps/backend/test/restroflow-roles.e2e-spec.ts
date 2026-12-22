// RestroFlow phase 2: each staff role is refused, by the API, what the role
// tracker's "Restrictions (must NOT)" rows forbid; the staff account hierarchy;
// own password change; and Owner emergency access. Runs on the seeded demo
// restaurant with fresh accounts that have NO extra per-user grants.
//   RESTROFLOW_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand restroflow-roles
import { INestApplication } from '@nestjs/common';
import { ROLE_PRESET_VERSION } from '@nodedr-restaurant/types';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import * as bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { EmergencyAccessService } from './../src/auth/emergency-access.service';
import {
  effectivePermissions,
  permissionInclude,
} from './../src/auth/effective-permissions';
import { PermissionsSyncService } from './../src/permissions/permissions-sync.service';
import { PrismaService } from './../src/prisma/prisma.service';

const run = process.env.RESTROFLOW_E2E ? describe : describe.skip;
type Agent = ReturnType<typeof request.agent>;
interface Body {
  id: string;
  permissions: string[];
  startsAt: string;
  expiresAt: string;
  user: {
    permissions: string[];
    emergencyAccess: { id: string; permissions: string[] } | null;
  };
}

run('RestroFlow roles, permissions and sign-in (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const PW = 'Rf-roles-e2e-pw-1';
  const BRANCH = 'demo-branch';
  const q = `?branchId=${BRANCH}`;
  const range = `${q}&from=2026-01-01&to=2026-12-31`;
  const as: Record<string, Agent> = {};
  const ids: Record<string, string> = {};
  let roles: Record<string, string> = {};
  let restaurantId = '';
  let menuItemId = '';

  const login = async (email: string, password = PW) => {
    const a = request.agent(app.getHttpServer());
    await a.post('/api/v1/auth/login').send({ email, password }).expect(201);
    return a;
  };
  const status = async (
    who: string,
    method: 'get' | 'post' | 'patch' | 'put',
    path: string,
    body?: object,
  ) => (await as[who][method](`/api/v1${path}`).send(body)).status;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({
        increment: () =>
          Promise.resolve({
            totalHits: 1,
            timeToExpire: 60,
            isBlocked: false,
            timeToBlockExpire: 0,
          }),
      })
      .compile();
    app = mod.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api', { exclude: [] });
    await app.init();
    prisma = app.get(PrismaService);

    const branch = await prisma.branch.findUniqueOrThrow({
      where: { id: BRANCH },
    });
    restaurantId = branch.restaurantId;
    roles = Object.fromEntries(
      (
        await prisma.role.findMany({
          where: { restaurantId },
          select: { id: true, name: true },
        })
      ).map((r) => [r.name, r.id]),
    );
    const hash = await bcrypt.hash(PW, 4);
    const make: [string, string][] = [
      ['owner', 'OWNER'],
      ['manager', 'RESTAURANT_MANAGER'],
      ['cashier', 'CASHIER'],
      ['waiter1', 'WAITER'],
      ['waiter2', 'WAITER'],
      ['kitchen', 'KITCHEN_STAFF'],
      ['chef', 'CHEF'],
    ];
    for (const [key, role] of make) {
      const u = await prisma.user.create({
        data: {
          restaurantId,
          roleId: roles[role],
          name: `RF ${key} ${tag}`,
          email: `rf-${key}-${tag}@restroflow.test`,
          passwordHash: hash,
          branches: { create: [{ branchId: BRANCH }] },
        },
      });
      ids[key] = u.id;
      as[key] = await login(`rf-${key}-${tag}@restroflow.test`);
    }
    menuItemId = (
      await prisma.menuItem.findFirstOrThrow({
        where: { category: { branchId: BRANCH } },
      })
    ).id;
  });

  afterAll(async () => {
    // Leave the shared demo restaurant as we found it: other suites rely on
    // owner@demo.local being the only active owner.
    if (prisma && Object.keys(ids).length) {
      const userIds = Object.values(ids);
      await prisma.emergencyAccessGrant.updateMany({
        where: { userId: { in: userIds }, endedAt: null },
        data: { endedAt: new Date(), endedReason: 'ended_by_owner' },
      });
      await prisma.user.updateMany({
        where: { id: { in: userIds } },
        data: { isActive: false },
      });
    }
    await app?.close();
  });

  describe('role preset', () => {
    it('the six active roles carry RestroFlow labels; the others are retired, not deleted', async () => {
      const all = await prisma.role.findMany({ where: { restaurantId } });
      const by = Object.fromEntries(all.map((r) => [r.name, r]));
      expect(by.RESTAURANT_MANAGER.label).toBe('Manager');
      expect(by.CHEF.label).toBe('Chef');
      expect(by.KITCHEN_STAFF.label).toBe('Kitchen staff');
      for (const r of [
        'OWNER',
        'RESTAURANT_MANAGER',
        'CASHIER',
        'WAITER',
        'CHEF',
        'KITCHEN_STAFF',
      ]) {
        expect(by[r].retiredAt).toBeNull();
      }
      for (const r of [
        'ADMINISTRATOR',
        'BARTENDER',
        'ACCOUNTANT',
        'DELIVERY_STAFF',
        'INVENTORY_MANAGER',
        'STOCK_JOURNAL_MANAGER',
      ]) {
        expect(by[r].retiredAt).not.toBeNull();
      }
      const restaurant = await prisma.restaurant.findUniqueOrThrow({
        where: { id: restaurantId },
      });
      expect(restaurant.rolePresetVersion).toBeGreaterThanOrEqual(1);
    });

    it('the staff forms offer exactly the six staff roles', async () => {
      for (const who of ['owner', 'manager']) {
        const res = await as[who].get('/api/v1/users/roles').expect(200);
        expect(
          (res.body as { name: string }[]).map((r) => r.name).sort(),
        ).toEqual(
          [
            'CASHIER',
            'CHEF',
            'KITCHEN_STAFF',
            'OWNER',
            'RESTAURANT_MANAGER',
            'WAITER',
          ].sort(),
        );
      }
    });

    it('no new role can be created, and a staff role keeps its name', async () => {
      const res = await as.owner.post('/api/v1/roles').send({
        name: `BARISTA_${tag}`,
        label: 'Barista',
        permissionKeys: ['kds.manage'],
      });
      expect(res.status).toBe(400);
      expect(
        await prisma.role.count({ where: { name: `BARISTA_${tag}` } }),
      ).toBe(0);
      expect(
        await status('owner', 'patch', `/roles/${roles.WAITER}`, {
          label: 'Server',
        }),
      ).toBe(400);
      // The Owner can still adjust a role's grants (and put them back).
      const waiter = await prisma.role.findUniqueOrThrow({
        where: { id: roles.WAITER },
        include: { permissions: { include: { permission: true } } },
      });
      const keys = waiter.permissions.map((p) => p.permission.key);
      expect(
        await status('owner', 'patch', `/roles/${roles.WAITER}`, {
          label: waiter.label,
          permissionKeys: keys,
        }),
      ).toBe(200);
    });
  });

  describe('Owner: oversight, not operations (OWN-040..045)', () => {
    it('sees business figures, finance and the audit log', async () => {
      expect(await status('owner', 'get', `/dashboard/summary${q}`)).toBe(200);
      expect(await status('owner', 'get', `/reports/sales-daily${range}`)).toBe(
        200,
      );
      expect(
        await status('owner', 'get', `/accounting/profit-loss${range}`),
      ).toBe(200);
      expect(await status('owner', 'get', '/audit-logs')).not.toBe(403);
    });
    it('cannot see waiter orders, customers, reservations or the kitchen display', async () => {
      expect(await status('owner', 'get', `/orders${q}`)).toBe(403);
      expect(await status('owner', 'get', `/orders/manage${q}`)).toBe(403);
      expect(await status('owner', 'get', `/customers${q}`)).toBe(403);
      expect(await status('owner', 'get', `/reservations${q}`)).toBe(403);
      expect(await status('owner', 'get', `/kds/tickets${q}`)).toBe(403);
    });
    it('cannot delete finished bills', async () => {
      expect(
        await status('owner', 'post', `/orders/delete-bulk${q}`, {
          orderIds: ['x'],
          password: PW,
        }),
      ).toBe(403);
    });
  });

  describe('staff account hierarchy (approved 2026-12-16)', () => {
    const newStaff = (role: string, label: string) => ({
      name: `${label} ${tag}`,
      email: `rf-${label}-${tag}@restroflow.test`,
      password: PW,
      roleId: roles[role],
      branchIds: [BRANCH],
    });
    it('Owner creates Managers', async () => {
      expect(
        await status(
          'owner',
          'post',
          '/users',
          newStaff('RESTAURANT_MANAGER', 'mgr2'),
        ),
      ).toBe(201);
    });
    it('Manager creates Cashier, Waiter, Chef and Kitchen staff accounts', async () => {
      for (const r of ['CASHIER', 'WAITER', 'CHEF', 'KITCHEN_STAFF']) {
        expect(
          await status('manager', 'post', '/users', newStaff(r, `m-${r}`)),
        ).toBe(201);
      }
    });
    it('Manager cannot create Owners or Managers, or assign permissions', async () => {
      expect(
        await status('manager', 'post', '/users', newStaff('OWNER', 'm-own')),
      ).toBe(403);
      expect(
        await status(
          'manager',
          'post',
          '/users',
          newStaff('RESTAURANT_MANAGER', 'm-mgr'),
        ),
      ).toBe(403);
      expect(
        await status(
          'manager',
          'put',
          `/users/${ids.waiter1}/permission-overrides`,
          { overrides: [] },
        ),
      ).toBe(403);
      expect(await status('manager', 'get', '/roles')).toBe(403);
    });
    it('no other role can create staff accounts', async () => {
      for (const who of ['cashier', 'waiter1', 'kitchen']) {
        expect(
          await status(who, 'post', '/users', newStaff('WAITER', `${who}-w`)),
        ).toBe(403);
      }
    });
    it('Owner role cannot permanently take operational permissions or drop locked ones', async () => {
      const ownerRole = await prisma.role.findUniqueOrThrow({
        where: { id: roles.OWNER },
        include: { permissions: { include: { permission: true } } },
      });
      const keys = ownerRole.permissions.map((p) => p.permission.key);
      expect(
        await status('owner', 'patch', `/roles/${roles.OWNER}`, {
          permissionKeys: [...keys, 'orders.create'],
        }),
      ).toBe(400);
      expect(
        await status('owner', 'patch', `/roles/${roles.OWNER}`, {
          permissionKeys: keys.filter((k) => k !== 'roles.manage'),
        }),
      ).toBe(400);
    });
  });

  describe('retired roles (Harsh 2026-12-16: never assignable)', () => {
    const retired = [
      'ADMINISTRATOR',
      'BARTENDER',
      'ACCOUNTANT',
      'DELIVERY_STAFF',
      'INVENTORY_MANAGER',
      'STOCK_JOURNAL_MANAGER',
    ];
    it('no one can create an account on a retired role', async () => {
      for (const role of retired) {
        if (!roles[role]) continue;
        for (const who of ['owner', 'manager']) {
          const res = await as[who].post(`/api/v1/users`).send({
            name: `retired ${role} ${tag}`,
            email: `rf-ret-${who}-${role.toLowerCase()}-${tag}@restroflow.test`,
            password: PW,
            roleId: roles[role],
            branchIds: [BRANCH],
          });
          expect(res.status).toBe(400);
        }
      }
      expect(
        await prisma.user.count({
          where: { email: { startsWith: 'rf-ret-' }, name: { contains: tag } },
        }),
      ).toBe(0);
    });

    it('no one can move an account onto a retired role', async () => {
      for (const role of retired) {
        if (!roles[role]) continue;
        const res = await as.manager
          .patch(`/api/v1/users/${ids.waiter2}`)
          .send({ roleId: roles[role] });
        expect(res.status).toBe(400);
      }
      const owner = await as.owner
        .patch(`/api/v1/users/${ids.manager}`)
        .send({ roleId: roles.ADMINISTRATOR });
      expect(owner.status).toBe(400);
      const w2 = await prisma.user.findUniqueOrThrow({
        where: { id: ids.waiter2 },
      });
      expect(w2.roleId).toBe(roles.WAITER);
    });

    it('accounts already on a retired role move to its successor, keeping their id and history', async () => {
      const hash = await bcrypt.hash(PW, 4);
      const made: Record<string, string> = {};
      for (const role of [
        'ADMINISTRATOR',
        'BARTENDER',
        'ACCOUNTANT',
        'DELIVERY_STAFF',
      ]) {
        made[role] = (
          await prisma.user.create({
            data: {
              restaurantId,
              roleId: roles[role],
              name: `legacy ${role} ${tag}`,
              email: `rf-legacy-${role.toLowerCase()}-${tag}@restroflow.test`,
              passwordHash: hash,
            },
          })
        ).id;
      }
      await prisma.restaurant.update({
        where: { id: restaurantId },
        data: { rolePresetVersion: 1 },
      });
      const before = await prisma.role.findMany({
        where: { restaurantId },
        include: { permissions: true },
      });
      await app.get(PermissionsSyncService).sync();

      const roleOf = async (id: string) =>
        (
          await prisma.user.findUniqueOrThrow({
            where: { id },
            include: { role: true },
          })
        ).role.name;
      expect(await roleOf(made.ADMINISTRATOR)).toBe('RESTAURANT_MANAGER');
      expect(await roleOf(made.BARTENDER)).toBe('KITCHEN_STAFF');
      expect(await roleOf(made.ACCOUNTANT)).toBe('CASHIER');
      // No RestroFlow successor: stays put, still not assignable to anyone else.
      expect(await roleOf(made.DELIVERY_STAFF)).toBe('DELIVERY_STAFF');
      const moved = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'users.role_migrated', entityId: made.BARTENDER },
      });
      expect(moved.metadata).toMatchObject({
        fromRole: 'BARTENDER',
        toRole: 'KITCHEN_STAFF',
      });
      // The v1 role reset does not run again: role grants are untouched.
      const after = await prisma.role.findMany({
        where: { restaurantId },
        include: { permissions: true },
      });
      const grants = (rs: typeof before) =>
        Object.fromEntries(
          rs.map((r) => [
            r.name,
            r.permissions.map((p) => p.permissionId).sort(),
          ]),
        );
      expect(grants(after)).toEqual(grants(before));
      expect(
        (
          await prisma.restaurant.findUniqueOrThrow({
            where: { id: restaurantId },
          })
        ).rolePresetVersion,
      ).toBe(ROLE_PRESET_VERSION);
      await prisma.user.updateMany({
        where: { id: { in: Object.values(made) } },
        data: { isActive: false },
      });
    });

    it('preset v4 brings Chef back: accounts v2 moved to Kitchen staff return to Chef, nobody else moves', async () => {
      const hash = await bcrypt.hash(PW, 4);
      const mk = async (key: string) =>
        (
          await prisma.user.create({
            data: {
              restaurantId,
              roleId: roles.KITCHEN_STAFF,
              name: `v4 ${key} ${tag}`,
              email: `rf-v4-${key}-${tag}@restroflow.test`,
              passwordHash: hash,
            },
          })
        ).id;
      const wasChef = await mk('was-chef');
      const cook = await mk('cook');
      // The state a database is in after presets v1-v3: Chef retired, its
      // accounts moved to Kitchen staff with an audit entry.
      await prisma.auditLog.create({
        data: {
          action: 'users.role_migrated',
          entity: 'User',
          entityId: wasChef,
          metadata: {
            actor: 'system',
            presetVersion: 2,
            fromRole: 'CHEF',
            toRole: 'KITCHEN_STAFF',
          },
        },
      });
      await prisma.role.update({
        where: { id: roles.CHEF },
        data: { retiredAt: new Date(), label: 'Chef (retired, use Kitchen)' },
      });
      await prisma.role.update({
        where: { id: roles.KITCHEN_STAFF },
        data: { label: 'Kitchen' },
      });
      await prisma.restaurant.update({
        where: { id: restaurantId },
        data: { rolePresetVersion: 3 },
      });
      const ordersBefore = await prisma.order.count();
      const auditBefore = await prisma.auditLog.count();

      await app.get(PermissionsSyncService).sync();

      const user = (id: string) =>
        prisma.user.findUniqueOrThrow({
          where: { id },
          include: { role: true },
        });
      expect((await user(wasChef)).role.name).toBe('CHEF');
      expect((await user(cook)).role.name).toBe('KITCHEN_STAFF');
      const chef = await prisma.role.findUniqueOrThrow({
        where: { id: roles.CHEF },
        include: { permissions: { include: { permission: true } } },
      });
      expect(chef.retiredAt).toBeNull();
      expect(chef.label).toBe('Chef');
      expect(chef.permissions.map((p) => p.permission.key)).toContain(
        'allergens.manage',
      );
      expect(
        (
          await prisma.role.findUniqueOrThrow({
            where: { id: roles.KITCHEN_STAFF },
          })
        ).label,
      ).toBe('Kitchen staff');
      expect(
        await prisma.auditLog.findFirst({
          where: {
            action: 'users.role_migrated',
            entityId: wasChef,
            metadata: { path: ['presetVersion'], equals: 4 },
          },
        }),
      ).not.toBeNull();
      // Nothing is deleted: orders untouched, audit log only grows.
      expect(await prisma.order.count()).toBe(ordersBefore);
      expect(await prisma.auditLog.count()).toBeGreaterThan(auditBefore);
      // Running it again changes nothing (the preset is applied once).
      await app.get(PermissionsSyncService).sync();
      expect((await user(wasChef)).role.name).toBe('CHEF');
      await prisma.user.updateMany({
        where: { id: { in: [wasChef, cook] } },
        data: { isActive: false },
      });
    });
  });

  describe('Owner is not an employee (no clock-in, no leave requests)', () => {
    it('the Owner cannot clock in or request leave; staff still can', async () => {
      expect(
        await status('owner', 'post', '/attendance/clock-in', {
          branchId: BRANCH,
        }),
      ).toBe(403);
      expect(
        await status('owner', 'post', '/attendance/events', {
          type: 'IN',
          at: new Date().toISOString(),
          branchId: BRANCH,
          idempotencyKey: `owner-in-${tag}`,
        }),
      ).toBe(403);
      expect(
        await status('owner', 'post', '/hr/leave', {
          branchId: BRANCH,
          startDate: '2026-12-24',
          endDate: '2026-12-25',
        }),
      ).toBe(403);
      expect(
        await prisma.attendance.count({ where: { userId: ids.owner } }),
      ).toBe(0);
      expect(
        await prisma.leaveRequest.count({ where: { userId: ids.owner } }),
      ).toBe(0);

      expect(
        await status('waiter2', 'post', '/attendance/clock-in', {
          branchId: BRANCH,
        }),
      ).toBe(201);
      expect(await status('waiter2', 'post', '/attendance/clock-out', {})).toBe(
        201,
      );
      expect(
        await status('kitchen', 'post', '/hr/leave', {
          branchId: BRANCH,
          startDate: '2026-12-24',
          endDate: '2026-12-25',
        }),
      ).toBe(201);
      // The Owner still supervises staff attendance.
      expect(
        await status('owner', 'get', `/attendance?branchId=${BRANCH}`),
      ).toBe(200);
    });
  });

  describe('Manager limits (MGR-086, no owner finance)', () => {
    it('runs operations but has no P&L, payroll, roles or critical settings', async () => {
      expect(await status('manager', 'get', `/orders/manage${q}`)).toBe(200);
      expect(await status('manager', 'get', `/inventory/ingredients${q}`)).toBe(
        200,
      );
      expect(
        await status('manager', 'get', `/accounting/profit-loss${range}`),
      ).toBe(403);
      expect(await status('manager', 'get', `/hr/payroll${q}`)).toBe(403);
      expect(await status('manager', 'patch', '/settings/restaurant', {})).toBe(
        403,
      );
      expect(
        await status('manager', 'post', `/orders/delete-bulk${q}`, {
          orderIds: ['x'],
          password: PW,
        }),
      ).toBe(403);
    });
  });

  describe('Cashier restrictions (CSH-057..059)', () => {
    it('bills every order but cannot change policies, inventory or owner finance', async () => {
      expect(await status('cashier', 'get', `/orders/manage${q}`)).toBe(200);
      expect(await status('cashier', 'get', '/roles')).toBe(403);
      expect(await status('cashier', 'patch', '/settings/restaurant', {})).toBe(
        403,
      );
      expect(await status('cashier', 'get', `/inventory/ingredients${q}`)).toBe(
        403,
      );
      expect(
        await status('cashier', 'get', `/accounting/profit-loss${range}`),
      ).toBe(403);
      expect(await status('cashier', 'get', `/hr/payroll${q}`)).toBe(403);
      expect(
        await status('cashier', 'post', `/orders/delete-bulk${q}`, {
          orderIds: ['x'],
          password: PW,
        }),
      ).toBe(403);
    });
  });

  describe('Waiter: own orders only (WTR-040, WTR-051..058)', () => {
    let mine = '';
    beforeAll(async () => {
      const res = await as.waiter1
        .post(`/api/v1/orders${q}`)
        .send({
          type: 'TAKEAWAY',
          items: [{ menuItemId, quantity: 1, modifierIds: [] }],
        })
        .expect(201);
      mine = (res.body as Body).id;
      const order = await prisma.order.findUniqueOrThrow({
        where: { id: mine },
      });
      expect(order.createdById).toBe(ids.waiter1);
    });
    it('every order records the waiter who created it', async () => {
      const res = await as.waiter1.get(`/api/v1/orders/${mine}${q}`);
      expect(res.status).toBe(200);
    });
    it('another waiter cannot see, list or change it', async () => {
      expect(await status('waiter2', 'get', `/orders/${mine}${q}`)).toBe(404);
      expect(
        await status('waiter2', 'patch', `/orders/${mine}${q}`, {
          notes: 'x',
        }),
      ).toBe(404);
      const list = await as.waiter2
        .get(`/api/v1/orders/manage${q}`)
        .expect(200);
      expect((list.body as { id: string }[]).some((o) => o.id === mine)).toBe(
        false,
      );
      const open = await as.waiter2.get(`/api/v1/orders${q}`).expect(200);
      expect((open.body as { id: string }[]).some((o) => o.id === mine)).toBe(
        false,
      );
    });
    it('the cashier and manager still see it', async () => {
      expect(await status('cashier', 'get', `/orders/${mine}${q}`)).toBe(200);
      expect(await status('manager', 'get', `/orders/${mine}${q}`)).toBe(200);
    });
    it('a table assigned to the waiter brings its orders into view', async () => {
      const table = await prisma.table.findFirstOrThrow({
        where: { floor: { branchId: BRANCH } },
      });
      const res = await as.cashier.post(`/api/v1/orders${q}`).send({
        type: 'DINE_IN',
        tableId: table.id,
        items: [{ menuItemId, quantity: 1, modifierIds: [] }],
      });
      expect(res.status).toBe(201);
      expect(
        await status('waiter2', 'get', `/orders/${(res.body as Body).id}${q}`),
      ).toBe(404);
      await prisma.table.update({
        where: { id: table.id },
        data: { assignedWaiterId: ids.waiter2 },
      });
      expect(
        await status('waiter2', 'get', `/orders/${(res.body as Body).id}${q}`),
      ).toBe(200);
      await prisma.table.update({
        where: { id: table.id },
        data: { assignedWaiterId: null },
      });
    });
    it('no financial reports, settlements, supplier costs, inventory, discounts or prices', async () => {
      expect(await status('waiter1', 'get', `/dashboard/summary${q}`)).toBe(
        403,
      );
      expect(
        await status('waiter1', 'get', `/reports/sales-daily${range}`),
      ).toBe(403);
      expect(await status('waiter1', 'get', `/accounting/closing${q}`)).toBe(
        403,
      );
      expect(await status('waiter1', 'get', `/inventory/ingredients${q}`)).toBe(
        403,
      );
      expect(
        await status(
          'waiter1',
          'get',
          `/inventory/procurement/price-variance${q}`,
        ),
      ).toBe(403);
      expect(
        await status('waiter1', 'patch', `/menu/items/${menuItemId}${q}`, {
          price: 1,
        }),
      ).toBe(403);
      expect(await status('waiter1', 'patch', '/settings/branch', {})).toBe(
        403,
      );
    });
  });

  describe('Chef: the kitchen plus allergen declarations', () => {
    it('runs the KDS and allergens, sees no customers, bills, payments, reports or prices', async () => {
      expect(await status('chef', 'get', `/kds/tickets${q}`)).toBe(200);
      expect(await status('chef', 'get', `/allergens${q}`)).toBe(200);
      expect(await status('kitchen', 'get', `/allergens${q}`)).toBe(403);
      expect(await status('chef', 'get', `/customers${q}`)).toBe(403);
      expect(await status('chef', 'get', `/orders/manage${q}`)).toBe(403);
      expect(await status('chef', 'get', `/reports/sales-daily${range}`)).toBe(
        403,
      );
      expect(
        await status('chef', 'patch', `/menu/items/${menuItemId}${q}`, {
          price: 1,
        }),
      ).toBe(403);
      expect(await status('chef', 'post', '/users', {})).toBe(403);
    });
  });

  describe('Kitchen restrictions (CHF-046..052)', () => {
    it('sees kitchen tickets but no customers, bills, payments, reports, payroll or prices', async () => {
      expect(await status('kitchen', 'get', `/kds/tickets${q}`)).toBe(200);
      expect(await status('kitchen', 'get', `/customers${q}`)).toBe(403);
      expect(await status('kitchen', 'get', `/orders/manage${q}`)).toBe(403);
      expect(
        await status('kitchen', 'get', `/reports/sales-daily${range}`),
      ).toBe(403);
      expect(await status('kitchen', 'get', `/hr/payroll${q}`)).toBe(403);
      expect(
        await status('kitchen', 'patch', `/menu/items/${menuItemId}${q}`, {
          price: 1,
        }),
      ).toBe(403);
      expect(await status('kitchen', 'get', `/accounting/gst${range}`)).toBe(
        403,
      );
    });
  });

  describe('own password change (ALL-002)', () => {
    it('needs the current password, signs out other sessions and keeps this one', async () => {
      const email = `rf-waiter2-${tag}@restroflow.test`;
      const other = await login(email);
      expect(
        await status('waiter2', 'post', '/auth/change-password', {
          currentPassword: 'wrong-password',
          newPassword: 'Rf-new-password-2',
        }),
      ).toBe(400);
      expect(
        await status('waiter2', 'post', '/auth/change-password', {
          currentPassword: PW,
          newPassword: 'short',
        }),
      ).toBe(400);
      const ok = await as.waiter2
        .post('/api/v1/auth/change-password')
        .send({ currentPassword: PW, newPassword: 'Rf-new-password-2' });
      expect(ok.status).toBe(201);
      expect(JSON.stringify(ok.body)).not.toMatch(/Rf-new-password-2/);
      await as.waiter2.get('/api/v1/auth/me').expect(200);
      await other.get('/api/v1/auth/me').expect(401);
      await login(email, 'Rf-new-password-2');
      const audit = await prisma.auditLog.findFirst({
        where: { action: 'auth.password_changed', userId: ids.waiter2 },
      });
      expect(audit).not.toBeNull();
      expect(JSON.stringify(audit?.metadata)).not.toMatch(/password-2/);
    });
  });

  describe('Owner emergency access (decision 3, approved 2026-12-16)', () => {
    const activate = (body: object, who = 'owner') =>
      as[who].post('/api/v1/auth/emergency-access').send(body);
    const valid = {
      permissions: ['orders.create', 'orders.view.all'],
      reason: 'Cashier is ill, covering the evening counter',
      durationMinutes: 60,
    };

    it('only the Owner can use it', async () => {
      expect((await activate(valid, 'manager')).status).toBe(403);
      expect((await activate(valid, 'cashier')).status).toBe(403);
    });

    it('needs a reason, an eligible scope and at most 4 hours', async () => {
      expect((await activate({ ...valid, reason: 'short' })).status).toBe(400);
      expect((await activate({ ...valid, durationMinutes: 241 })).status).toBe(
        400,
      );
      for (const key of [
        'roles.manage',
        'users.manage',
        'settings.manage',
        'orders.delete',
        'discounts.unlimited',
        'emergency.activate',
        // Harsh 2026-12-16: discounts and refunds stay separately authorised.
        'discounts.apply',
        'refunds.process',
      ]) {
        expect((await activate({ ...valid, permissions: [key] })).status).toBe(
          400,
        );
      }
    });

    it('grants exactly the chosen permissions, audits them and expires automatically', async () => {
      expect(await status('owner', 'get', `/orders${q}`)).toBe(403);
      const res = await activate(valid);
      expect(res.status).toBe(201);
      const grantId = (res.body as Body).id;
      expect((res.body as Body).permissions.sort()).toEqual(
        ['orders.create', 'orders.view.all'].sort(),
      );
      const minutes =
        (new Date((res.body as Body).expiresAt).getTime() -
          new Date((res.body as Body).startsAt).getTime()) /
        60_000;
      expect(minutes).toBe(60);

      // Live on the open session, nothing more than chosen.
      expect(await status('owner', 'get', `/orders${q}`)).toBe(200);
      expect(await status('owner', 'get', `/customers${q}`)).toBe(403);
      const me = (
        (await as.owner.get('/api/v1/auth/me').expect(200)).body as Body
      ).user;
      expect(me.emergencyAccess?.id).toBe(grantId);
      expect(me.permissions).not.toContain('kds.manage');

      // One at a time.
      expect((await activate(valid)).status).toBe(409);

      const activated = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'emergency_access.activated', entityId: grantId },
      });
      expect(activated.userId).toBe(ids.owner);
      expect(activated.metadata).toMatchObject({
        permissions: ['orders.create', 'orders.view.all'],
        reason: valid.reason,
        durationMinutes: 60,
      });
      expect((activated.metadata as Record<string, string>).startsAt).toBe(
        (res.body as Body).startsAt,
      );
      expect((activated.metadata as Record<string, string>).expiresAt).toBe(
        (res.body as Body).expiresAt,
      );

      // Time runs out: access stops on the next request, then the job records it.
      await prisma.emergencyAccessGrant.update({
        where: { id: grantId },
        data: { expiresAt: new Date(Date.now() - 1_000) },
      });
      expect(await status('owner', 'get', `/orders${q}`)).toBe(403);
      const after = (
        (await as.owner.get('/api/v1/auth/me').expect(200)).body as Body
      ).user;
      expect(after.emergencyAccess).toBeNull();
      await app.get(EmergencyAccessService).closeExpired();
      const row = await prisma.emergencyAccessGrant.findUniqueOrThrow({
        where: { id: grantId },
      });
      expect(row.endedReason).toBe('expired');
      expect(
        await prisma.auditLog.count({
          where: { action: 'emergency_access.expired', entityId: grantId },
        }),
      ).toBe(1);
      // Idempotent.
      await app.get(EmergencyAccessService).closeExpired();
      expect(
        await prisma.auditLog.count({
          where: { action: 'emergency_access.expired', entityId: grantId },
        }),
      ).toBe(1);
    });

    it('can be ended early, which is audited', async () => {
      const res = await activate({
        ...valid,
        permissions: ['kds.manage'],
        durationMinutes: 30,
      });
      expect(res.status).toBe(201);
      expect(await status('owner', 'get', `/kds/tickets${q}`)).toBe(200);
      await as.owner
        .post(`/api/v1/auth/emergency-access/${(res.body as Body).id}/end`)
        .send({})
        .expect(201);
      expect(await status('owner', 'get', `/kds/tickets${q}`)).toBe(403);
      expect(
        await prisma.auditLog.count({
          where: {
            action: 'emergency_access.ended',
            entityId: (res.body as Body).id,
          },
        }),
      ).toBe(1);
    });

    it('never reaches staff API keys', async () => {
      const res = await activate({ ...valid, durationMinutes: 15 });
      expect(res.status).toBe(201);
      const u = await prisma.user.findUniqueOrThrow({
        where: { id: ids.owner },
        include: permissionInclude,
      });
      expect(effectivePermissions(u)).not.toContain('orders.create');
      await as.owner
        .post(`/api/v1/auth/emergency-access/${(res.body as Body).id}/end`)
        .send({})
        .expect(201);
    });
  });
});
