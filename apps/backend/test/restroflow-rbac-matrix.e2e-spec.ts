/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- supertest bodies are untyped by design */
// RestroFlow final verification: who may do what, per role, at the API (the
// "cannot" rows of the role tracker). Fresh accounts with only their role grants.
//   RESTROFLOW_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand restroflow-rbac-matrix
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import * as bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';

const run = process.env.RESTROFLOW_E2E ? describe : describe.skip;
type Agent = ReturnType<typeof request.agent>;
type Method = 'get' | 'post' | 'patch' | 'delete';

run('RestroFlow role permission matrix (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const PW = 'Rf-rbac-e2e-pw-1';
  const BRANCH = 'demo-branch';
  const q = `?branchId=${BRANCH}`;
  const as: Record<string, Agent> = {};
  const ids: Record<string, string> = {};
  let order = '';
  let item = '';
  let table = '';
  const call = (who: string, method: Method, path: string, body?: object) =>
    as[who][method](`/api/v1${path}`).send(body);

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
    const { restaurantId } = await prisma.branch.findUniqueOrThrow({
      where: { id: BRANCH },
    });
    const roles = Object.fromEntries(
      (
        await prisma.role.findMany({
          where: { restaurantId },
          select: { id: true, name: true },
        })
      ).map((r) => [r.name, r.id]),
    );
    const hash = await bcrypt.hash(PW, 4);
    for (const [key, role] of [
      ['owner', 'OWNER'],
      ['manager', 'RESTAURANT_MANAGER'],
      ['cashier', 'CASHIER'],
      ['waiter', 'WAITER'],
      ['waiter2', 'WAITER'],
      ['kitchen', 'KITCHEN_STAFF'],
    ]) {
      const u = await prisma.user.create({
        data: {
          restaurantId,
          roleId: roles[role],
          name: `RF ${key} ${tag}`,
          email: `rf-rbac-${key}-${tag}@restroflow.test`,
          passwordHash: hash,
          branches: { create: [{ branchId: BRANCH }] },
        },
      });
      ids[key] = u.id;
      as[key] = request.agent(app.getHttpServer());
      await as[key]
        .post('/api/v1/auth/login')
        .send({ email: `rf-rbac-${key}-${tag}@restroflow.test`, password: PW })
        .expect(201);
    }
    item = (
      await prisma.menuItem.findFirstOrThrow({
        where: { branchId: BRANCH, isActive: true, pausedUntil: null },
      })
    ).id;
    table = (
      await prisma.table.findFirstOrThrow({
        where: { floor: { branchId: BRANCH } },
      })
    ).id;
    order = (
      await call('waiter', 'post', `/orders${q}`, {
        type: 'TAKEAWAY',
        items: [{ menuItemId: item, quantity: 1, modifierIds: [] }],
      }).expect(201)
    ).body.id;
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.order.updateMany({
        where: { id: order, status: 'OPEN' },
        data: { status: 'CANCELLED', cancelReason: 'rbac test tidy' },
      });
      await prisma.user.updateMany({
        where: { id: { in: Object.values(ids) } },
        data: { isActive: false },
      });
    }
    await app?.close();
  });

  const day = new Date().toISOString().slice(0, 10);
  const range = `${q}&from=${day}&to=${day}`;
  // [tracker rows, who, method, path, expected: 'ok' (2xx) or a status]
  const matrix = (): [
    string,
    string,
    Method,
    string,
    'ok' | number,
    object?,
  ][] => [
    // Owner: business oversight, no floor or kitchen operations.
    ['OWN-040', 'owner', 'get', `/orders${q}`, 403],
    ['OWN-040', 'owner', 'get', `/orders/manage${q}`, 403],
    ['OWN-042', 'owner', 'get', `/reservations${q}`, 403],
    [
      'OWN-042',
      'owner',
      'patch',
      `/tables/${table}/waiter${q}`,
      403,
      { waiterId: null },
    ],
    ['OWN-043', 'owner', 'get', `/kds/tickets${q}`, 403],
    ['OWN-041', 'owner', 'get', `/customers${q}`, 403],
    ['OWN-004', 'owner', 'get', `/reports/payment-methods${range}`, 'ok'],
    [
      'OWN-027',
      'owner',
      'get',
      `/audit-logs?page=1&pageSize=5&action=order`,
      'ok',
    ],
    ['OWN-016', 'owner', 'get', `/cashier-shifts${q}`, 'ok'],
    ['OWN-015', 'owner', 'get', `/accounting/closing${q}`, 'ok'],
    // Cashier: billing only.
    ['CSH-008', 'cashier', 'get', `/orders${q}`, 'ok'],
    [
      'CSH-057',
      'cashier',
      'patch',
      `/settings/restaurant${q}`,
      403,
      { requireTillShiftForCash: false },
    ],
    [
      'CSH-057',
      'cashier',
      'patch',
      `/users/${ids.cashier}`,
      403,
      { discountLimitPercent: 100 },
    ],
    ['CSH-058', 'cashier', 'get', `/inventory/ingredients${q}`, 403],
    ['CSH-058', 'cashier', 'get', `/kds/tickets${q}`, 403],
    ['CSH-058', 'cashier', 'get', `/inventory/suppliers${q}`, 403],
    // Waiter: own tables and orders only.
    ['WTR-051', 'waiter', 'get', `/reports/sales-daily${range}`, 403],
    ['WTR-051', 'waiter', 'get', `/accounting/profit-loss${range}`, 403],
    ['WTR-052', 'waiter', 'get', `/cashier-shifts${q}`, 403],
    ['WTR-053', 'waiter', 'get', `/inventory/suppliers${q}`, 403],
    ['WTR-053', 'waiter', 'get', `/inventory/purchase-orders${q}`, 403],
    ['WTR-054', 'waiter', 'get', `/inventory/ingredients${q}`, 403],
    ['WTR-055', 'waiter2', 'get', `/orders/${order}${q}`, 404],
    ['WTR-055', 'waiter', 'get', `/orders/${order}${q}`, 'ok'],
    ['WTR-057', 'waiter', 'get', `/approval-requests${q}`, 403],
    [
      'WTR-058',
      'waiter',
      'patch',
      `/menu/items/${item}${q}`,
      403,
      { price: 1 },
    ],
    [
      'WTR-058',
      'waiter',
      'patch',
      `/settings/branch${q}`,
      403,
      { taxMode: 'EXCLUSIVE' },
    ],
    [
      'WTR-056',
      'waiter',
      'post',
      `/orders/${order}/checkout${q}`,
      403,
      { requestId: randomUUID(), payments: [{ method: 'CASH', amount: 1 }] },
    ],
    // Kitchen: tickets, no customers, money, reports, payroll or prices.
    ['KIT-046', 'kitchen', 'get', `/customers${q}`, 403],
    ['KIT-047', 'kitchen', 'get', `/orders${q}`, 403],
    ['KIT-047', 'kitchen', 'get', `/reports/invoices${range}`, 403],
    ['KIT-048', 'kitchen', 'get', `/orders/till-summary${q}`, 403],
    ['KIT-048', 'kitchen', 'get', `/cashier-shifts${q}`, 403],
    ['KIT-049', 'kitchen', 'get', `/reports/sales-daily${range}`, 403],
    ['KIT-049', 'kitchen', 'get', `/accounting/profit-loss${range}`, 403],
    ['KIT-050', 'kitchen', 'get', `/hr/payroll${q}`, 403],
    [
      'KIT-051',
      'kitchen',
      'patch',
      `/menu/items/${item}${q}`,
      403,
      { price: 1 },
    ],
    [
      'KIT-051',
      'kitchen',
      'patch',
      `/settings/restaurant${q}`,
      403,
      { requireTillShiftForCash: false },
    ],
    ['KIT-054', 'kitchen', 'get', `/inventory/production/items${q}`, 'ok'],
    ['KIT-054', 'kitchen', 'get', `/inventory/ingredients${q}`, 403],
    // Manager: operations, approvals, no Owner-only finance or policies.
    ['MGR-019', 'manager', 'get', `/orders${q}`, 'ok'],
    ['MGR-037', 'manager', 'get', `/users`, 'ok'],
    ['MGR-043', 'manager', 'get', `/reports/sales-daily${range}`, 'ok'],
    ['MGR-061', 'manager', 'get', `/reports/discounts${range}`, 'ok'],
    ['MGR-061', 'manager', 'get', `/reports/refunds${range}`, 'ok'],
    ['MGR-061', 'manager', 'get', `/reports/cancellations${range}`, 'ok'],
    ['MGR-076', 'manager', 'get', `/reports/invoices${range}`, 'ok'],
    ['MGR-060', 'manager', 'get', `/reports/payment-methods${range}`, 'ok'],
    ['P4', 'manager', 'get', `/accounting/profit-loss${range}`, 403],
    [
      'P4',
      'manager',
      'patch',
      `/settings/restaurant${q}`,
      403,
      { requireTillShiftForCash: false },
    ],
  ];

  it('every role gets exactly what its row of the tracker allows', async () => {
    const wrong: string[] = [];
    for (const [row, who, method, path, want, body] of matrix()) {
      const res = await call(who, method, path, body);
      const okay =
        want === 'ok'
          ? res.status >= 200 && res.status < 300
          : res.status === want;
      if (!okay) wrong.push(`${row} ${who} ${method} ${path}: ${res.status}`);
    }
    expect(wrong).toEqual([]);
  });

  it('KIT-052: kitchen tickets and incoming orders carry no prices or customer phone', async () => {
    await call('manager', 'post', `/orders/${order}/accept${q}`);
    const keys = new Set<string>();
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object')
        for (const [k, x] of Object.entries(v)) {
          keys.add(k);
          walk(x);
        }
    };
    const tickets = (
      await call('kitchen', 'get', `/kds/tickets${q}`).expect(200)
    ).body as unknown[];
    expect(tickets.length).toBeGreaterThan(0);
    walk(tickets);
    walk((await call('kitchen', 'get', `/kds/incoming${q}`).expect(200)).body);
    expect(keys).toContain('nameSnapshot');
    const leaked = [...keys].filter((k) =>
      /price|total|amount|discount|tax|phone|email|payment/i.test(k),
    );
    expect(leaked).toEqual([]);
  });
  it('Manager runs the menu, tables and staff; the waiter orders with a guest count; the audit log records it', async () => {
    // MGR-011/012/014: category, modifier group, item with GST rate and veg flag.
    const cat = (
      await call('manager', 'post', `/menu/categories${q}`, {
        name: `RF cat ${tag}`,
      }).expect(201)
    ).body.id as string;
    const group = (
      await call('manager', 'post', `/menu/modifier-groups${q}`, {
        name: `RF spice ${tag}`,
        modifiers: [{ name: 'Extra cheese', priceAdjustment: 20 }],
      }).expect(201)
    ).body;
    const dish = (
      await call('manager', 'post', `/menu/items${q}`, {
        categoryId: cat,
        name: `RF dish ${tag}`,
        price: 200,
        taxRatePercent: 5,
        isVeg: false,
        modifierGroupIds: [group.id],
      }).expect(201)
    ).body;
    expect(Number(dish.taxRatePercent)).toBe(5);
    expect(dish.isVeg).toBe(false);
    await call('manager', 'patch', `/menu/items/${dish.id}${q}`, {
      price: 220,
    }).expect(200);
    // MGR-013 / WTR-019: a paused item cannot be sold, resuming brings it back.
    await call('manager', 'patch', `/menu/items/${dish.id}/pause${q}`, {
      minutes: 30,
    }).expect(200);
    await call('waiter', 'post', `/orders${q}`, {
      type: 'TAKEAWAY',
      items: [{ menuItemId: dish.id, quantity: 1, modifierIds: [] }],
    }).expect((r) => expect(r.status).toBeGreaterThanOrEqual(400));
    await call('manager', 'patch', `/menu/items/${dish.id}/pause${q}`, {
      resume: true,
    }).expect(200);

    // MGR-016 / MGR-036: create a floor and table, assign the waiter.
    const floor = (
      await call('manager', 'post', `/tables/floors${q}`, {
        name: `RF floor ${tag}`,
      }).expect(201)
    ).body.id as string;
    const tbl = (
      await call('manager', 'post', `/tables${q}`, {
        floorId: floor,
        number: `RF-${tag}`,
        capacity: 4,
      }).expect(201)
    ).body.id as string;
    await call('manager', 'patch', `/tables/${tbl}/waiter${q}`, {
      waiterId: ids.waiter,
    }).expect(200);

    // WTR-016/017/020-023: dine-in order with guest count, modifier and note.
    const mod = group.modifiers[0].id as string;
    const o = (
      await call('waiter', 'post', `/orders${q}`, {
        type: 'DINE_IN',
        tableId: tbl,
        guestCount: 3,
        items: [
          {
            menuItemId: dish.id,
            quantity: 2,
            modifierIds: [mod],
            kitchenNote: 'less oil',
          },
        ],
      }).expect(201)
    ).body;
    expect(o.guestCount).toBe(3);
    // 2 x (220 + 20) before tax.
    expect(Number(o.subtotal ?? o.totalAmount)).toBeGreaterThanOrEqual(480);

    // MGR-020 / CSH-009: find it by order number in the management list.
    const found = (
      await call(
        'manager',
        'get',
        `/orders/manage${q}&tab=active&q=${encodeURIComponent(o.orderNumber)}`,
      ).expect(200)
    ).body;
    const rows = (
      Array.isArray(found) ? found : (found.data ?? found.items)
    ) as {
      id: string;
    }[];
    expect(rows.map((r) => r.id)).toContain(o.id);

    // MGR-023: cancel with a reason (nothing cooked yet).
    await call('manager', 'post', `/orders/${o.id}/cancel${q}`, {
      reason: 'guest left',
    }).expect((r) => expect(r.status).toBeLessThan(300));

    // MGR-034: a deactivated waiter can no longer sign in.
    await call('manager', 'patch', `/users/${ids.waiter2}`, {
      isActive: false,
    }).expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: `rf-rbac-waiter2-${tag}@restroflow.test`, password: PW })
      .expect(401);

    // OWN-027 / ALL-015: the owner filters the audit log by user.
    const audit = (
      await call(
        'owner',
        'get',
        `/audit-logs?userId=${ids.manager}&pageSize=100`,
      ).expect(200)
    ).body as { data: { action: string }[]; total: number };
    expect(audit.total).toBeGreaterThan(0);
  });
});
