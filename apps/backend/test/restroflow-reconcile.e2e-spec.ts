/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- supertest bodies are untyped by design */
// RestroFlow phase 4 reconciliation (Harsh, 2026-12-17): who sees and sets the
// approval limits, what an empty or zero limit means, refunds of money received
// on part-paid bills, and which reports each role can reach through the API.
//   RESTROFLOW_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand restroflow-reconcile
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

run('RestroFlow phase 4 reconciliation (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const PW = 'Rf-reconcile-e2e-pw-1';
  const MANAGER_PIN = '482913';
  const BRANCH = 'demo-branch';
  const q = `?branchId=${BRANCH}`;
  const as: Record<string, Agent> = {};
  const ids: Record<string, string> = {};
  let restaurantId = '';
  let plainItem = ''; // 100.00, no tax
  let admin: Agent; // demo owner with legacy full access (menu edits only)
  let saved: {
    refundApprovalLimit: unknown;
    cancelApprovalLimit: unknown;
    maxManualDiscountPercent: unknown;
  };

  const login = async (email: string, password = PW) => {
    const a = request.agent(app.getHttpServer());
    await a.post('/api/v1/auth/login').send({ email, password }).expect(201);
    return a;
  };
  const call = (
    who: string,
    method: 'get' | 'post' | 'patch',
    path: string,
    body?: object,
  ) => as[who][method](`/api/v1${path}`).send(body);
  const openOrder = async (itemId = plainItem, qty = 1, who = 'cashier') =>
    (
      await call(who, 'post', `/orders${q}`, {
        type: 'TAKEAWAY',
        items: [{ menuItemId: itemId, quantity: qty, modifierIds: [] }],
      }).expect(201)
    ).body.id as string;
  const pay = (
    id: string,
    payments: { method: string; amount: number }[],
    extra: object = {},
    who = 'cashier',
  ) =>
    call(who, 'post', `/orders/${id}/checkout${q}`, {
      requestId: randomUUID(),
      payments,
      ...extra,
    });
  const setLimits = (data: object) =>
    prisma.restaurant.update({ where: { id: restaurantId }, data });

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
    saved = {
      refundApprovalLimit: branch.restaurant.refundApprovalLimit,
      cancelApprovalLimit: branch.restaurant.cancelApprovalLimit,
      maxManualDiscountPercent: branch.restaurant.maxManualDiscountPercent,
    };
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
      ['cashier', 'CASHIER'],
      ['cashier2', 'CASHIER'],
      ['waiter', 'WAITER'],
      ['kitchen', 'KITCHEN_STAFF'],
    ];
    for (const [key, role] of make) {
      const u = await prisma.user.create({
        data: {
          restaurantId,
          roleId: roles[role],
          name: `RF ${key} ${tag}`,
          email: `rf-rec-${key}-${tag}@restroflow.test`,
          passwordHash: hash,
          pinHash: key === 'manager' ? await bcrypt.hash(MANAGER_PIN, 4) : null,
          branches: { create: [{ branchId: BRANCH }] },
        },
      });
      ids[key] = u.id;
      as[key] = await login(`rf-rec-${key}-${tag}@restroflow.test`);
    }
    admin = await login('owner@demo.local', 'Password123!');
    const cats = (await admin.get(`/api/v1/menu/categories${q}`).expect(200))
      .body;
    const item = async (name: string, taxRatePercent: number) =>
      (
        await admin
          .post(`/api/v1/menu/items${q}`)
          .send({
            categoryId: cats[0].id,
            name: `${name} ${tag}`,
            price: 100,
            taxRatePercent,
          })
          .expect(201)
      ).body.id as string;
    plainItem = await item('Reconcile dish', 0);
  });

  afterAll(async () => {
    if (prisma && restaurantId) {
      await setLimits(saved);
      await prisma.user.updateMany({
        where: { id: { in: Object.values(ids) } },
        data: { isActive: false },
      });
    }
    await app?.close();
  });

  const refund = (
    who: string,
    id: string,
    amount: number,
    extra: object = {},
  ) =>
    call(who, 'post', `/orders/${id}/refund${q}`, {
      amount,
      method: 'CASH',
      reason: 'Guest left early',
      ...extra,
    });
  const preview = async (
    id: string,
  ): Promise<{ amountPaid: number; balanceDue: number }> =>
    (
      await call(
        'cashier',
        'post',
        `/orders/${id}/bill-preview${q}`,
        {},
      ).expect(201)
    ).body as { amountPaid: number; balanceDue: number };

  describe('A1 refund limit: Owner sets it, Manager and Cashier can see it', () => {
    it('Manager and Cashier read the limits; only the Owner changes them', async () => {
      await setLimits({ refundApprovalLimit: 0, cancelApprovalLimit: 0 });
      for (const who of ['manager', 'cashier']) {
        const res = await call(who, 'get', '/settings/approval-limits').expect(
          200,
        );
        expect(res.body).toMatchObject({
          refundApprovalLimit: 0,
          cancelApprovalLimit: 0,
        });
      }
      for (const who of ['waiter', 'kitchen']) {
        expect(
          (await call(who, 'get', '/settings/approval-limits')).status,
        ).toBe(403);
      }
      for (const who of ['manager', 'cashier']) {
        expect(
          (
            await call(who, 'patch', `/settings/restaurant${q}`, {
              refundApprovalLimit: 500,
            })
          ).status,
        ).toBe(403);
      }
      expect(
        Number(
          (
            await prisma.restaurant.findUniqueOrThrow({
              where: { id: restaurantId },
            })
          ).refundApprovalLimit,
        ),
      ).toBe(0);
      await call('owner', 'patch', `/settings/restaurant${q}`, {
        refundApprovalLimit: 25,
      }).expect(200);
      expect(
        (await call('manager', 'get', '/settings/approval-limits')).body
          .refundApprovalLimit,
      ).toBe(25);
      await setLimits({ refundApprovalLimit: 0 });
    });

    it('A3: a zero limit means every cashier refund, however small, needs an approver', async () => {
      await setLimits({ refundApprovalLimit: 0 });
      const id = await openOrder();
      await pay(id, [{ method: 'CASH', amount: 100 }]).expect(201);
      const tiny = await refund('cashier', id, 0.01);
      expect(tiny.status).toBe(403);
      expect(tiny.body.code).toBe('APPROVAL_REQUIRED');
      await refund('cashier', id, 0.01, {
        approval: { approverId: ids.manager, pin: MANAGER_PIN },
      }).expect(201);
      // The Owner approves just as well; one approval is enough.
      await refund('cashier', id, 0.01, {
        approval: { approverId: ids.owner, password: PW },
      }).expect(201);
      const rows = await prisma.refund.findMany({ where: { orderId: id } });
      expect(rows.map((r) => r.approvedById).sort()).toEqual(
        [ids.manager, ids.owner].sort(),
      );
      const audits = await prisma.auditLog.findMany({
        where: { action: 'order.refunded', entityId: id },
      });
      expect(audits).toHaveLength(2);
      for (const a of audits) {
        expect(a.userId).toBe(ids.cashier);
        expect(a.metadata).toMatchObject({
          amount: 0.01,
          reason: 'Guest left early',
        });
      }
    });
  });

  describe('A5 cancellation limit is never empty', () => {
    it('the column has no empty value and 0 is its default', async () => {
      const col = await prisma.$queryRaw<
        { is_nullable: string; column_default: string | null }[]
      >`SELECT is_nullable, column_default FROM information_schema.columns
        WHERE table_name = 'restaurants' AND column_name = 'cancelApprovalLimit'`;
      expect(col[0].is_nullable).toBe('NO');
      expect(String(col[0].column_default)).toMatch(/^0/);
      // An empty value sent by an old client is read as 0, never stored as empty.
      await call('owner', 'patch', `/settings/restaurant${q}`, {
        cancelApprovalLimit: null,
      });
      expect(
        Number(
          (
            await prisma.restaurant.findUniqueOrThrow({
              where: { id: restaurantId },
            })
          ).cancelApprovalLimit,
        ),
      ).toBe(0);
    });

    it('at 0 every cancellation by someone without the approval permission needs one; a set limit allows small ones', async () => {
      const perm = await prisma.permission.findUniqueOrThrow({
        where: { key: 'orders.cancel' },
      });
      await prisma.userPermissionOverride.create({
        data: {
          userId: ids.cashier2,
          permissionId: perm.id,
          effect: 'GRANT',
          reason: 'test',
        },
      });
      as.cashier2 = await login(`rf-rec-cashier2-${tag}@restroflow.test`);
      await setLimits({ cancelApprovalLimit: 0 });
      const a = await openOrder();
      const blocked = await call(
        'cashier2',
        'post',
        `/orders/${a}/cancel${q}`,
        {
          reason: 'Guest changed mind',
        },
      );
      expect(blocked.status).toBe(403);
      expect(blocked.body.code).toBe('APPROVAL_REQUIRED');
      await call('cashier2', 'post', `/orders/${a}/cancel${q}`, {
        reason: 'Guest changed mind',
        approval: { approverId: ids.manager, pin: MANAGER_PIN },
      }).expect(201);
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'order.cancelled', entityId: a },
      });
      expect(audit.userId).toBe(ids.cashier2);
      expect(audit.metadata).toMatchObject({
        approvedById: ids.manager,
        reason: 'Guest changed mind',
      });
      // The manager holds orders.cancel.approve and cancels directly.
      const b = await openOrder();
      await call('manager', 'post', `/orders/${b}/cancel${q}`, {
        reason: 'Duplicate order',
      }).expect(201);
      // A limit of 150 lets the 100 bill go without approval.
      await setLimits({ cancelApprovalLimit: 150 });
      const c = await openOrder();
      await call('cashier2', 'post', `/orders/${c}/cancel${q}`, {
        reason: 'Guest changed mind',
      }).expect(201);
      const d = await openOrder(plainItem, 2); // 200 > 150
      expect(
        (
          await call('cashier2', 'post', `/orders/${d}/cancel${q}`, {
            reason: 'Guest changed mind',
          })
        ).status,
      ).toBe(403);
      await setLimits({ cancelApprovalLimit: 0 });
    });
  });

  describe('A4 refunds of money received on a part-paid bill', () => {
    beforeAll(() => setLimits({ refundApprovalLimit: 2000 }));
    afterAll(() => setLimits({ refundApprovalLimit: 0 }));

    it('refunds only what was received; the rest stays due and nothing pretends to be paid', async () => {
      const id = await openOrder(plainItem, 10); // 1,000
      await pay(id, [{ method: 'CASH', amount: 400 }], {
        allowPartial: true,
      }).expect(201);
      expect(await preview(id)).toMatchObject({
        amountPaid: 400,
        balanceDue: 600,
      });
      // More than was received, or to a gift card: refused.
      expect((await refund('cashier', id, 400.01)).status).toBe(400);
      expect(
        (await refund('cashier', id, 50, { method: 'GIFT_CARD' })).status,
      ).toBe(400);
      await refund('cashier', id, 150).expect(201);
      const order = await prisma.order.findUniqueOrThrow({
        where: { id },
        include: { payments: true, refunds: true },
      });
      expect(order.status).toBe('OPEN');
      expect(order.payments.map((p) => Number(p.amount))).toEqual([400]);
      expect(order.refunds).toHaveLength(1);
      expect(order.refunds[0]).toMatchObject({ beforeSettlement: true });
      expect(Number(order.refunds[0].amount)).toBe(150);
      expect(await preview(id)).toMatchObject({
        amountPaid: 250,
        balanceDue: 750,
      });
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'order.refunded', entityId: id },
      });
      expect(audit.metadata).toMatchObject({
        amount: 150,
        beforeSettlement: true,
      });
      // The till summary shows the bill with its real balance.
      const till = (
        await call('cashier', 'get', `/orders/till-summary${q}`).expect(200)
      ).body;
      expect(till.partPaid.balanceDue).toBeGreaterThanOrEqual(750);
      // Settling later collects the full remaining balance.
      const last = await pay(id, [{ method: 'CARD', amount: 750 }]).expect(201);
      expect(last.body.settlement).toMatchObject({
        fullyPaid: true,
        balanceDue: 0,
        amountPaid: 1000,
      });
      // The settled bill can be refunded up to its full total, not less.
      expect((await refund('manager', id, 1000.01)).status).toBe(400);
      await refund('manager', id, 1000).expect(201);
      expect((await refund('manager', id, 0.01)).status).toBe(400);
    });

    it('two refunds racing for the same part payment never give back more than was received', async () => {
      const id = await openOrder(plainItem, 3); // 300
      await pay(id, [{ method: 'UPI', amount: 100 }], {
        allowPartial: true,
      }).expect(201);
      const results = await Promise.all([
        refund('cashier', id, 80),
        refund('cashier2', id, 80),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
      expect(
        await prisma.refund.aggregate({
          where: { orderId: id },
          _sum: { amount: true },
        }),
      ).toMatchObject({ _sum: { amount: expect.anything() } });
      const sum = await prisma.refund.aggregate({
        where: { orderId: id },
        _sum: { amount: true },
      });
      expect(Number(sum._sum.amount)).toBe(80);
    });

    it('a bill with no money received cannot be refunded; a fully refunded part-paid bill can be cancelled and keeps its records', async () => {
      const none = await openOrder();
      expect((await refund('cashier', none, 10)).status).toBe(400);
      const id = await openOrder(plainItem, 2); // 200
      await pay(id, [{ method: 'CASH', amount: 50 }], {
        allowPartial: true,
      }).expect(201);
      // Money is still held: cancelling is refused.
      expect(
        (
          await call('manager', 'post', `/orders/${id}/cancel${q}`, {
            reason: 'Guest walked out',
          })
        ).status,
      ).toBe(400);
      await refund('cashier', id, 50).expect(201);
      await call('manager', 'post', `/orders/${id}/cancel${q}`, {
        reason: 'Guest walked out',
      }).expect(201);
      const o = await prisma.order.findUniqueOrThrow({
        where: { id },
        include: { payments: true, refunds: true },
      });
      expect(o.status).toBe('CANCELLED');
      expect(o.payments).toHaveLength(1);
      expect(o.refunds).toHaveLength(1);
    });
  });

  describe('A6 report access through the API', () => {
    const range = `${q}&from=2026-01-01&to=2026-12-31`;
    const status = async (who: string, path: string) =>
      (await call(who, 'get', path)).status;

    it('Cashier: no restaurant-wide sales, dashboard or financial reports; keeps the till summary', async () => {
      for (const path of [
        `/dashboard/summary${q}`,
        `/dashboard/trends${q}`,
        `/reports${q}`,
        `/reports/sales-daily${range}`,
        `/reports/payment-methods${range}`,
        `/reports/tax${range}`,
        `/reports/refunds${range}`,
        `/accounting/gst${range}`,
        `/accounting/profit-loss${range}`,
        `/accounting/balance-sheet${q}&asOf=2026-12-31`,
        `/accounting/budgets${q}`,
        `/accounting/bank${q}`,
        `/accounting/branches${range}`,
        `/accounting/export/journal${range}`,
        `/accounting/closing${q}`,
        `/accounting/expenses${q}`,
        `/settings${q}`,
      ]) {
        expect([path, await status('cashier', path)]).toEqual([path, 403]);
      }
      expect(await status('cashier', `/orders/till-summary${q}`)).toBe(200);
    });

    it('Manager: operational sales and tax summary, never P&L, ledger, balance sheet or full GST', async () => {
      for (const path of [
        `/accounting/gst${range}`,
        `/accounting/profit-loss${range}`,
        `/accounting/balance-sheet${q}&asOf=2026-12-31`,
        `/accounting/budgets${q}`,
        `/accounting/bank${q}`,
        `/accounting/branches${range}`,
        `/accounting/export/journal${range}`,
        `/reports/food-cost${range}`,
        `/settings${q}`,
      ]) {
        expect([path, await status('manager', path)]).toEqual([path, 403]);
      }
      for (const path of [
        `/dashboard/summary${q}`,
        `/reports/sales-daily${range}`,
        `/reports/tax${range}`,
        `/reports/refunds${range}`,
        `/orders/till-summary${q}`,
      ]) {
        expect([path, await status('manager', path)]).toEqual([path, 200]);
      }
    });

    it('Owner keeps full financial reporting; waiter and kitchen get none of it', async () => {
      for (const path of [
        `/accounting/gst${range}`,
        `/accounting/profit-loss${range}`,
        `/accounting/balance-sheet${q}&asOf=2026-12-31`,
      ]) {
        expect([path, await status('owner', path)]).toEqual([path, 200]);
      }
      for (const who of ['waiter', 'kitchen']) {
        for (const path of [
          `/dashboard/summary${q}`,
          `/reports${q}`,
          `/accounting/gst${range}`,
          `/orders/till-summary${q}`,
        ]) {
          expect([who, path, await status(who, path)]).toEqual([
            who,
            path,
            403,
          ]);
        }
      }
    });
  });
});
