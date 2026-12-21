/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- supertest bodies are untyped by design */
// RestroFlow phase 9: till-shift rule for cash, item discounts and personal discount limits
// with fresh role accounts that have NO extra per-user grants.
//   RESTROFLOW_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand restroflow-finance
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

run('RestroFlow phase 9 finance (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const PW = 'Rf-fin-e2e-pw-1';
  const BRANCH = 'demo-branch';
  const q = `?branchId=${BRANCH}`;
  const as: Record<string, Agent> = {};
  const ids: Record<string, string> = {};
  let restaurantId = '';
  let item = ''; // 100.00, no tax
  let item2 = ''; // 100.00, no tax
  let savedLimit: unknown;

  const login = async (email: string) => {
    const a = request.agent(app.getHttpServer());
    await a
      .post('/api/v1/auth/login')
      .send({ email, password: PW })
      .expect(201);
    return a;
  };
  const call = (
    who: string,
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    body?: object,
  ) => as[who][method](`/api/v1${path}`).send(body);
  const openOrder = async (who: string, qty = 1) =>
    (
      await call(who, 'post', `/orders${q}`, {
        type: 'TAKEAWAY',
        items: [{ menuItemId: item, quantity: qty, modifierIds: [] }],
      }).expect(201)
    ).body.id as string;
  const pay = (
    who: string,
    id: string,
    method: string,
    amount: number,
    allowPartial = false,
  ) =>
    call(who, 'post', `/orders/${id}/checkout${q}`, {
      requestId: randomUUID(),
      payments: [{ method, amount }],
      ...(allowPartial ? { allowPartial } : {}),
    }).expect(201);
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
      include: { restaurant: true },
    });
    restaurantId = branch.restaurantId;
    savedLimit = branch.restaurant.refundApprovalLimit;
    await prisma.restaurant.update({
      where: { id: restaurantId },
      data: { refundApprovalLimit: 50 },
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
    const make: [string, string][] = [
      ['owner', 'OWNER'],
      ['manager', 'RESTAURANT_MANAGER'],
      ['manager2', 'RESTAURANT_MANAGER'],
      ['cashier', 'CASHIER'],
      ['cashier2', 'CASHIER'],
      ['waiter', 'WAITER'],
    ];
    for (const [key, role] of make) {
      const u = await prisma.user.create({
        data: {
          restaurantId,
          roleId: roles[role],
          name: `RF ${key} ${tag}`,
          email: `rf-fin-${key}-${tag}@restroflow.test`,
          passwordHash: hash,
          pinHash: key === 'manager' ? await bcrypt.hash('482913', 4) : null,
          branches: { create: [{ branchId: BRANCH }] },
        },
      });
      ids[key] = u.id;
      as[key] = await login(`rf-fin-${key}-${tag}@restroflow.test`);
    }
    const admin = request.agent(app.getHttpServer());
    await admin
      .post('/api/v1/auth/login')
      .send({ email: 'owner@demo.local', password: 'Password123!' })
      .expect(201);
    const cats = (await admin.get(`/api/v1/menu/categories${q}`).expect(200))
      .body;
    item = (
      await admin
        .post(`/api/v1/menu/items${q}`)
        .send({
          categoryId: cats[0].id,
          name: `Finance dish ${tag}`,
          price: 100,
          taxRatePercent: 0,
        })
        .expect(201)
    ).body.id;
    item2 = (
      await admin
        .post(`/api/v1/menu/items${q}`)
        .send({
          categoryId: cats[0].id,
          name: `Finance side ${tag}`,
          price: 100,
          taxRatePercent: 0,
        })
        .expect(201)
    ).body.id;
  });

  afterAll(async () => {
    if (prisma && restaurantId) {
      await prisma.restaurant.update({
        where: { id: restaurantId },
        data: {
          refundApprovalLimit: savedLimit as number,
          requireTillShiftForCash: false,
        },
      });
      await prisma.cashierShift.updateMany({
        where: { cashierId: { in: Object.values(ids) }, status: 'OPEN' },
        data: { status: 'SUBMITTED' },
      });
      await prisma.user.updateMany({
        where: { id: { in: Object.values(ids) } },
        data: { isActive: false },
      });
    }
    await app?.close();
  });

  const twoLines = async (who = 'cashier') => {
    const res = await call(who, 'post', `/orders${q}`, {
      type: 'TAKEAWAY',
      items: [item, item2].map((menuItemId) => ({
        menuItemId,
        quantity: 1,
        modifierIds: [],
      })),
    }).expect(201);
    const o = await prisma.order.findUniqueOrThrow({
      where: { id: res.body.id },
      include: { items: true },
    });
    return { id: o.id, lines: o.items.map((i) => i.id) };
  };
  const checkout = (who: string, id: string, body: object) =>
    call(who, 'post', `/orders/${id}/checkout${q}`, {
      requestId: randomUUID(),
      ...body,
    });

  describe('cash only inside an open till shift', () => {
    beforeAll(() =>
      prisma.restaurant.update({
        where: { id: restaurantId },
        data: { requireTillShiftForCash: true },
      }),
    );

    it('refuses cash without an open shift, allows card, then cash once the shift is open', async () => {
      const a = await openOrder('cashier');
      const none = await checkout('cashier', a, {
        payments: [{ method: 'CASH', amount: 100 }],
      });
      expect(none.status).toBe(409);
      expect(none.body.code).toBe('TILL_SHIFT_REQUIRED');
      expect(await prisma.payment.count({ where: { orderId: a } })).toBe(0);
      await checkout('cashier', a, {
        payments: [{ method: 'CARD', amount: 100 }],
      }).expect(201);
      await call('cashier', 'post', `/cashier-shifts/open${q}`, {
        openingFloat: 0,
      }).expect(201);
      await pay('cashier', await openOrder('cashier'), 'CASH', 100);
    });

    it('only the Owner turns the rule off, and the change is audited', async () => {
      expect(
        (
          await call('manager', 'patch', `/settings/restaurant`, {
            requireTillShiftForCash: false,
          })
        ).status,
      ).toBe(403);
      await as.owner
        .patch(`/api/v1/settings/restaurant`)
        .send({ requireTillShiftForCash: false })
        .expect(200);
      expect(
        await prisma.auditLog.count({
          where: {
            userId: ids.owner,
            metadata: {
              path: ['changes', 'requireTillShiftForCash'],
              equals: false,
            },
          },
        }),
      ).toBe(1);
      // cashier2 has no shift and may now take cash.
      await pay('cashier2', await openOrder('cashier2'), 'CASH', 100);
    });
  });

  describe('item discounts', () => {
    it('a discount on one line is previewed, charged and stored on that line', async () => {
      const { id, lines } = await twoLines();
      const itemDiscounts = [{ orderItemId: lines[0], amount: 20 }];
      const preview = await call(
        'cashier',
        'post',
        `/orders/${id}/bill-preview${q}`,
        {
          itemDiscounts,
        },
      ).expect(201);
      expect(preview.body).toMatchObject({
        subtotal: 200,
        discountAmount: 20,
        totalDue: 180,
      });
      await checkout('cashier', id, {
        itemDiscounts,
        payments: [{ method: 'CARD', amount: 180 }],
      }).expect(201);
      const o = await prisma.order.findUniqueOrThrow({
        where: { id },
        include: { items: true },
      });
      expect(Number(o.discountAmount)).toBe(20);
      expect(Number(o.totalAmount)).toBe(180);
      expect(
        o.items.map((i) => Number(i.discountAmount)).sort((x, y) => x - y),
      ).toEqual([0, 20]);
    });

    it('a waiter cannot give an item discount; a foreign line is refused', async () => {
      const { id, lines } = await twoLines('waiter');
      expect(
        (
          await call('waiter', 'post', `/orders/${id}/bill-preview${q}`, {
            itemDiscounts: [{ orderItemId: lines[0], amount: 5 }],
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await checkout('cashier', id, {
            itemDiscounts: [{ orderItemId: 'not-a-line', amount: 5 }],
            payments: [{ method: 'CARD', amount: 195 }],
          })
        ).status,
      ).toBe(400);
    });
  });

  describe('personal discount limits', () => {
    it('a Manager sets a cashier limit (audited); nobody sets their own', async () => {
      await call('manager', 'patch', `/users/${ids.cashier}`, {
        discountLimitAmount: 15,
        discountLimitPercent: 10,
      }).expect(200);
      expect(
        (
          await call('cashier', 'patch', `/users/${ids.cashier}`, {
            discountLimitAmount: 1000,
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await call('manager', 'patch', `/users/${ids.manager}`, {
            discountLimitAmount: 1000,
          })
        ).status,
      ).toBe(403);
      const u = await prisma.user.findUniqueOrThrow({
        where: { id: ids.cashier },
      });
      expect(Number(u.discountLimitAmount)).toBe(15);
      expect(
        await prisma.auditLog.count({
          where: {
            action: 'staff.updated',
            entityId: ids.cashier,
            userId: ids.manager,
          },
        }),
      ).toBeGreaterThanOrEqual(1);
    });

    it('above the personal limit a cashier needs a Manager approval and a reason', async () => {
      const { id, lines } = await twoLines();
      const body = {
        itemDiscounts: [{ orderItemId: lines[0], amount: 20 }],
        payments: [{ method: 'CARD', amount: 180 }],
      };
      const none = await checkout('cashier', id, body);
      expect(none.status).toBe(403);
      expect(none.body.code).toBe('APPROVAL_REQUIRED');
      const noReason = await checkout('cashier', id, {
        ...body,
        approval: { approverId: ids.manager, pin: '482913' },
      });
      expect(noReason.status).toBe(400);
      await checkout('cashier', id, {
        ...body,
        discountReason: 'Dish arrived late',
        approval: { approverId: ids.manager, pin: '482913' },
      }).expect(201);
      // Within the limit no approval is needed: 10 % of 200 = 20 > 15, but 7 % = 14 is fine.
      const { id: b } = await twoLines();
      await checkout('cashier', b, {
        discountPercent: 7,
        payments: [{ method: 'CARD', amount: 186 }],
      }).expect(201);
      const { id: c } = await twoLines();
      expect(
        (
          await checkout('cashier', c, {
            discountPercent: 12,
            payments: [{ method: 'CARD', amount: 176 }],
          })
        ).body.code,
      ).toBe('APPROVAL_REQUIRED');
    });
  });

  describe('expenses are voided, never deleted (ALL-010)', () => {
    it('delete is gone; a Manager voids with a reason; the row stays and stops counting; audited', async () => {
      const day = new Date().toISOString().slice(0, 10);
      const exp = (
        await call('manager', 'post', `/accounting/expenses${q}`, {
          spentOn: day,
          category: `Void test ${tag}`,
          amount: 77,
        }).expect(201)
      ).body;
      const approvedSum = async () =>
        Number(
          (
            await prisma.expense.aggregate({
              where: { id: exp.id, status: 'APPROVED' },
              _sum: { amount: true },
            })
          )._sum.amount ?? 0,
        );
      expect(await approvedSum()).toBe(77);
      expect(
        (await call('manager', 'delete', `/accounting/expenses/${exp.id}${q}`))
          .status,
      ).toBe(410);
      for (const who of ['cashier', 'waiter'])
        expect(
          (
            await call(who, 'post', `/accounting/expenses/${exp.id}/void${q}`, {
              reason: 'Entered twice',
            })
          ).status,
        ).toBe(403);
      await call('manager', 'post', `/accounting/expenses/${exp.id}/void${q}`, {
        reason: ' ',
      }).expect(400);
      await call('manager', 'post', `/accounting/expenses/${exp.id}/void${q}`, {
        reason: 'Entered twice',
      }).expect(201);
      const row = await prisma.expense.findUniqueOrThrow({
        where: { id: exp.id },
      });
      expect(row).toMatchObject({
        status: 'VOIDED',
        voidedById: ids.manager,
        voidReason: 'Entered twice',
      });
      expect(await approvedSum()).toBe(0);
      const log = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'expense.voided', entityId: exp.id },
      });
      expect(log).toMatchObject({ userId: ids.manager });
      expect(log.metadata).toMatchObject({
        reason: 'Entered twice',
        amount: '77',
        previousStatus: 'APPROVED',
      });
      // Twice is refused; an unknown expense is 404.
      expect(
        (
          await call(
            'manager',
            'post',
            `/accounting/expenses/${exp.id}/void${q}`,
            {
              reason: 'Again',
            },
          )
        ).status,
      ).toBe(400);
      await call('manager', 'post', `/accounting/expenses/nope/void${q}`, {
        reason: 'Nothing',
      }).expect(404);
    });
  });
});
