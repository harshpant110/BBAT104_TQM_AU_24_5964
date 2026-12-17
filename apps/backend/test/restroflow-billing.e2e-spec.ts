/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call -- supertest bodies are untyped by design */
// RestroFlow phase 4: financial integrity and billing controls, through the API
// with fresh role accounts that have NO extra per-user grants.
//   RESTROFLOW_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand restroflow-billing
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

run('RestroFlow billing controls (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const PW = 'Rf-billing-e2e-pw-1';
  const MANAGER_PIN = '482913';
  const BRANCH = 'demo-branch';
  const q = `?branchId=${BRANCH}`;
  const as: Record<string, Agent> = {};
  const ids: Record<string, string> = {};
  let restaurantId = '';
  let plainItem = ''; // 100.00, no tax
  let taxedItem = ''; // 100.00 at 5 %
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
  const paidOrder = async (itemId = plainItem) => {
    const id = await openOrder(itemId);
    await pay(id, [{ method: 'CASH', amount: 100 }]).expect(201);
    return id;
  };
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
          email: `rf-bill-${key}-${tag}@restroflow.test`,
          passwordHash: hash,
          pinHash: key === 'manager' ? await bcrypt.hash(MANAGER_PIN, 4) : null,
          branches: { create: [{ branchId: BRANCH }] },
        },
      });
      ids[key] = u.id;
      as[key] = await login(`rf-bill-${key}-${tag}@restroflow.test`);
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
    plainItem = await item('Billing dish', 0);
    taxedItem = await item('Billing taxed dish', 5);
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

  describe('role preset v3', () => {
    it('Cashier takes payments and refunds; Waiter cannot take payment; Cashier has no dashboard', async () => {
      const keys = async (name: string) =>
        (
          await prisma.rolePermission.findMany({
            where: { role: { restaurantId, name } },
            include: { permission: true },
          })
        ).map((rp) => rp.permission.key);
      const cashier = await keys('CASHIER');
      expect(cashier).toEqual(
        expect.arrayContaining(['payments.collect', 'refunds.process']),
      );
      expect(cashier).not.toContain('dashboard.sales.view');
      expect(await keys('WAITER')).not.toContain('payments.collect');
      expect(await keys('WAITER')).toContain('bills.print');
      for (const k of [
        'orders.void',
        'refunds.approve',
        'orders.cancel.approve',
      ]) {
        expect(await keys('OWNER')).toContain(k);
        expect(await keys('RESTAURANT_MANAGER')).toContain(k);
        expect(cashier).not.toContain(k);
      }
    });
  });

  describe('payments.collect', () => {
    it('a waiter can open and print a bill but not take payment', async () => {
      const id = await openOrder(plainItem, 1, 'waiter');
      await call('waiter', 'post', `/orders/${id}/bill-preview${q}`, {}).expect(
        201,
      );
      expect(
        (await pay(id, [{ method: 'CASH', amount: 100 }], {}, 'waiter')).status,
      ).toBe(403);
      // The cashier settles the waiter's bill.
      await pay(id, [{ method: 'CASH', amount: 100 }]).expect(201);
    });

    it('kitchen and owner cannot take payment', async () => {
      const id = await openOrder();
      for (const who of ['kitchen', 'owner']) {
        expect(
          (await pay(id, [{ method: 'CASH', amount: 100 }], {}, who)).status,
        ).toBe(403);
      }
    });

    it('waiters cannot start a card payment link or record phone sales', async () => {
      const id = await openOrder(plainItem, 1, 'waiter');
      expect(
        (await call('waiter', 'post', `/orders/${id}/gateway-payments${q}`, {}))
          .status,
      ).toBe(403);
      expect(
        (await call('waiter', 'post', `/mobile/standalone/collections${q}`, {}))
          .status,
      ).toBe(403);
    });
  });

  describe('partial, split and duplicate payments', () => {
    it('a split payment (two methods) settles the bill exactly', async () => {
      const id = await openOrder(plainItem, 2); // 200
      const res = await pay(id, [
        { method: 'CASH', amount: 120 },
        { method: 'CARD', amount: 80 },
      ]).expect(201);
      expect(res.body.settlement).toMatchObject({
        fullyPaid: true,
        balanceDue: 0,
        amountPaid: 200,
      });
      const o = await prisma.order.findUniqueOrThrow({
        where: { id },
        include: { payments: true },
      });
      expect(o.status).toBe('PAID');
      expect(
        o.payments.map((p) => [p.method, Number(p.amount)]).sort(),
      ).toEqual([
        ['CARD', 80],
        ['CASH', 120],
      ]);
    });

    it('part payments keep the bill open with the balance, then settle it', async () => {
      const id = await openOrder(plainItem, 2); // 200
      const first = await pay(id, [{ method: 'UPI', amount: 50 }], {
        allowPartial: true,
      }).expect(201);
      expect(first.body.settlement).toMatchObject({
        fullyPaid: false,
        balanceDue: 150,
      });
      // A short payment without allowPartial is refused, as before.
      expect((await pay(id, [{ method: 'CASH', amount: 10 }])).status).toBe(
        400,
      );
      // Another cashier finishes it.
      const last = await pay(
        id,
        [{ method: 'CASH', amount: 150 }],
        {},
        'cashier2',
      ).expect(201);
      expect(last.body.settlement).toMatchObject({
        fullyPaid: true,
        amountPaid: 200,
      });
    });

    it('the same request sent twice is charged once', async () => {
      const id = await openOrder();
      const body = {
        requestId: randomUUID(),
        payments: [{ method: 'CARD', amount: 100 }],
      };
      const [a, b] = await Promise.all([
        call('cashier', 'post', `/orders/${id}/checkout${q}`, body),
        call('cashier', 'post', `/orders/${id}/checkout${q}`, body),
      ]);
      expect([a.status, b.status]).toEqual([201, 201]);
      await call('cashier', 'post', `/orders/${id}/checkout${q}`, body).expect(
        201,
      );
      expect(await prisma.payment.count({ where: { orderId: id } })).toBe(1);
    });

    it('two tills paying the whole bill at once never charge twice', async () => {
      const id = await openOrder();
      const results = await Promise.all([
        pay(id, [{ method: 'CARD', amount: 100 }]),
        pay(id, [{ method: 'CARD', amount: 100 }], {}, 'cashier2'),
      ]);
      // One wins; the other is refused (409 lost the race, or 400 once the
      // bill is already paid) and nothing extra is recorded.
      const statuses = results.map((r) => r.status).sort();
      expect(statuses[0]).toBe(201);
      expect([400, 409]).toContain(statuses[1]);
      const sum = await prisma.payment.aggregate({
        where: { orderId: id },
        _sum: { amount: true },
      });
      expect(Number(sum._sum.amount)).toBe(100);
    });
  });

  describe('historical prices and taxes', () => {
    it('a paid bill keeps its prices, tax rate and totals after the menu changes', async () => {
      const id = await paidOrder(taxedItem);
      const before = await prisma.order.findUniqueOrThrow({
        where: { id },
        include: { items: true },
      });
      await admin
        .patch(`/api/v1/menu/items/${taxedItem}${q}`)
        .send({ price: 250, taxRatePercent: 18 })
        .expect(200);
      const after = await prisma.order.findUniqueOrThrow({
        where: { id },
        include: { items: true },
      });
      expect(Number(after.items[0].unitPriceSnapshot)).toBe(100);
      expect(Number(after.items[0].taxRateSnapshot)).toBe(5);
      expect(after.totalAmount.toString()).toBe(before.totalAmount.toString());
      expect(after.taxAmount.toString()).toBe(before.taxAmount.toString());
      // The receipt is rebuilt from the stored figures, not today's menu.
      const receipt = await call('cashier', 'get', `/orders/${id}/receipt${q}`);
      expect(receipt.status).toBe(200);
      expect(receipt.text).not.toContain('250');
    });
  });

  describe('refunds', () => {
    beforeAll(() => setLimits({ refundApprovalLimit: 30 }));

    it('a refund needs a reason', async () => {
      const id = await paidOrder();
      const res = await call('manager', 'post', `/orders/${id}/refund${q}`, {
        amount: 10,
        method: 'CASH',
      });
      expect(res.status).toBe(400);
      expect(await prisma.refund.count({ where: { orderId: id } })).toBe(0);
    });

    it('a cashier refunds up to the limit alone', async () => {
      const id = await paidOrder();
      await call('cashier', 'post', `/orders/${id}/refund${q}`, {
        amount: 30,
        method: 'CASH',
        reason: 'Cold soup',
      }).expect(201);
      const r = await prisma.refund.findFirstOrThrow({
        where: { orderId: id },
      });
      expect(r).toMatchObject({ reason: 'Cold soup', approvedById: null });
    });

    it('above the limit a cashier needs a manager approval, checked by PIN', async () => {
      const id = await paidOrder();
      const body = { amount: 60, method: 'CASH', reason: 'Wrong dish' };
      const none = await call(
        'cashier',
        'post',
        `/orders/${id}/refund${q}`,
        body,
      );
      expect(none.status).toBe(403);
      expect(none.body.code).toBe('APPROVAL_REQUIRED');
      const wrong = await call('cashier', 'post', `/orders/${id}/refund${q}`, {
        ...body,
        approval: { approverId: ids.manager, pin: '000000' },
      });
      expect(wrong.status).toBe(403);
      // A cashier cannot approve another cashier's refund.
      const peer = await call('cashier', 'post', `/orders/${id}/refund${q}`, {
        ...body,
        approval: { approverId: ids.cashier2, password: PW },
      });
      expect(peer.status).toBe(403);
      // Nor approve their own.
      const self = await call('cashier', 'post', `/orders/${id}/refund${q}`, {
        ...body,
        approval: { approverId: ids.cashier, password: PW },
      });
      expect(self.status).toBe(403);
      expect(await prisma.refund.count({ where: { orderId: id } })).toBe(0);
      await call('cashier', 'post', `/orders/${id}/refund${q}`, {
        ...body,
        approval: { approverId: ids.manager, pin: MANAGER_PIN },
      }).expect(201);
      const r = await prisma.refund.findFirstOrThrow({
        where: { orderId: id },
      });
      expect(r).toMatchObject({
        createdById: ids.cashier,
        approvedById: ids.manager,
        reason: 'Wrong dish',
      });
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'order.refunded', entityId: id },
      });
      expect(audit.metadata).toMatchObject({ approvedById: ids.manager });
    });

    it('a manager refunds above the limit without a second person (Harsh, 2026-12-17)', async () => {
      const id = await paidOrder();
      await call('manager', 'post', `/orders/${id}/refund${q}`, {
        amount: 100,
        method: 'CASH',
        reason: 'Order never arrived',
      }).expect(201);
      const r = await prisma.refund.findFirstOrThrow({
        where: { orderId: id },
      });
      expect(r).toMatchObject({ createdById: ids.manager, approvedById: null });
    });

    it('waiters and kitchen cannot refund; the approver list holds approvers only', async () => {
      const id = await paidOrder();
      for (const who of ['waiter', 'kitchen']) {
        expect(
          (
            await call(who, 'post', `/orders/${id}/refund${q}`, {
              amount: 5,
              method: 'CASH',
              reason: 'test',
            })
          ).status,
        ).toBe(403);
      }
      const list = (
        await call(
          'cashier',
          'get',
          '/orders/approvers?permission=refunds.approve',
        ).expect(200)
      ).body as { id: string }[];
      const listed = list.map((u) => u.id);
      expect(listed).toContain(ids.manager);
      expect(listed).not.toContain(ids.cashier);
      expect(listed).not.toContain(ids.cashier2);
      expect(
        (
          await call(
            'cashier',
            'get',
            '/orders/approvers?permission=roles.manage',
          )
        ).status,
      ).toBe(400);
    });
  });

  describe('void instead of delete', () => {
    it('bulk delete is gone for everyone', async () => {
      const id = await paidOrder();
      for (const who of ['owner', 'manager', 'cashier']) {
        const s = (
          await call(who, 'post', `/orders/delete-bulk${q}`, {
            orderIds: [id],
            password: PW,
          })
        ).status;
        expect([403, 410]).toContain(s);
      }
      expect(await prisma.order.count({ where: { id } })).toBe(1);
    });

    it('a paid bill is voided only after it is fully refunded, and the record stays', async () => {
      const id = await paidOrder();
      expect(
        (
          await call('cashier', 'post', `/orders/${id}/void${q}`, {
            reason: 'Test bill',
          })
        ).status,
      ).toBe(403);
      expect(
        (await call('manager', 'post', `/orders/${id}/void${q}`, {})).status,
      ).toBe(400);
      expect(
        (
          await call('manager', 'post', `/orders/${id}/void${q}`, {
            reason: 'Test bill',
          })
        ).status,
      ).toBe(409);
      await call('manager', 'post', `/orders/${id}/refund${q}`, {
        amount: 100,
        method: 'CASH',
        reason: 'Entered by mistake',
      }).expect(201);
      const voided = await call('manager', 'post', `/orders/${id}/void${q}`, {
        reason: 'Entered by mistake',
      }).expect(201);
      expect(voided.body).toMatchObject({
        status: 'PAID',
        voidReason: 'Entered by mistake',
        voidedById: ids.manager,
      });
      const kept = await prisma.order.findUniqueOrThrow({
        where: { id },
        include: { payments: true, refunds: true, items: true },
      });
      expect(kept.payments).toHaveLength(1);
      expect(kept.refunds).toHaveLength(1);
      expect(kept.items).toHaveLength(1);
      expect(
        (
          await call('manager', 'post', `/orders/${id}/void${q}`, {
            reason: 'again',
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await call('manager', 'post', `/orders/${id}/refund${q}`, {
            amount: 1,
            method: 'CASH',
            reason: 'after void',
          })
        ).status,
      ).toBe(400);
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'order.voided', entityId: id },
      });
      expect(audit.metadata).toMatchObject({ reason: 'Entered by mistake' });
      // Owner voids too (sensitive approval), and sees it in reports.
      const today = new Date().toISOString().slice(0, 10);
      const from = new Date(Date.now() - 2 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const to = new Date(Date.now() + 2 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      expect(today).toBeTruthy();
      const voids = await call(
        'owner',
        'get',
        `/reports/voids${q}&from=${from}&to=${to}`,
      ).expect(200);
      expect(voids.body.rowOrderIds).toContain(id);
      const book = await call(
        'manager',
        'get',
        `/reports/invoices${q}&from=${from}&to=${to}`,
      ).expect(200);
      const row = book.body.rows[book.body.rowOrderIds.indexOf(id)];
      expect(row[row.length - 1]).toBe('Voided: Entered by mistake');
      const refunds = await call(
        'manager',
        'get',
        `/reports/refunds${q}&from=${from}&to=${to}`,
      ).expect(200);
      expect(refunds.body.rowOrderIds).toContain(id);
      expect(
        (
          await call(
            'cashier',
            'get',
            `/reports/voids${q}&from=${from}&to=${to}`,
          )
        ).status,
      ).toBe(403);
    });

    it('a cancelled bill can be voided; an open one cannot', async () => {
      const open = await openOrder(plainItem, 1, 'manager');
      expect(
        (
          await call('manager', 'post', `/orders/${open}/void${q}`, {
            reason: 'Mistake',
          })
        ).status,
      ).toBe(400);
      await call('manager', 'post', `/orders/${open}/cancel${q}`, {
        reason: 'Guest left',
      }).expect(201);
      await call('owner', 'post', `/orders/${open}/void${q}`, {
        reason: 'Test order',
      }).expect(201);
    });
  });

  describe('approval limits', () => {
    afterAll(() => setLimits(saved));

    it('a discount above the cap needs an approver holding discounts.unlimited', async () => {
      await setLimits({ maxManualDiscountPercent: 10 });
      const id = await openOrder();
      const body = {
        discountPercent: 50,
        discountReason: 'Regular guest',
        payments: [{ method: 'CASH', amount: 50 }],
      };
      const none = await pay(id, body.payments, body);
      expect(none.status).toBe(403);
      expect(none.body.code).toBe('APPROVAL_REQUIRED');
      expect(await prisma.payment.count({ where: { orderId: id } })).toBe(0);
      const ok = await pay(id, body.payments, {
        ...body,
        approval: { approverId: ids.manager, pin: MANAGER_PIN },
      }).expect(201);
      expect(ok.body.settlement.fullyPaid).toBe(true);
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'order.paid', entityId: id },
      });
      expect(audit.metadata).toMatchObject({
        discountApprovedById: ids.manager,
      });
      // Within the cap nobody else is needed.
      const small = await openOrder();
      await pay(small, [{ method: 'CASH', amount: 95 }], {
        discountPercent: 5,
      }).expect(201);
    });

    it('cancelling a bill above the cancellation limit needs orders.cancel.approve', async () => {
      await setLimits({ cancelApprovalLimit: 50 });
      // Give one cashier the cancel permission (as an Owner might) to show
      // the limit applies to whoever cancels without the approval permission.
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
      as.cashier2 = await login(`rf-bill-cashier2-${tag}@restroflow.test`);
      const big = await openOrder(plainItem, 1, 'cashier2'); // 100 > 50
      const none = await call('cashier2', 'post', `/orders/${big}/cancel${q}`, {
        reason: 'Guest left',
      });
      expect(none.status).toBe(403);
      expect(none.body.code).toBe('APPROVAL_REQUIRED');
      await call('cashier2', 'post', `/orders/${big}/cancel${q}`, {
        reason: 'Guest left',
        approval: { approverId: ids.manager, pin: MANAGER_PIN },
      }).expect(201);
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'order.cancelled', entityId: big },
      });
      expect(audit.metadata).toMatchObject({ approvedById: ids.manager });
      // The manager holds the approval permission and cancels directly.
      const other = await openOrder(plainItem, 1, 'manager');
      await call('manager', 'post', `/orders/${other}/cancel${q}`, {
        reason: 'Guest left',
      }).expect(201);
    });

    it('only the Owner changes the limits', async () => {
      expect(
        (
          await call('manager', 'patch', `/settings/restaurant${q}`, {
            refundApprovalLimit: 999,
          })
        ).status,
      ).toBe(403);
    });
  });

  describe('GST split and financial reports', () => {
    const range = `${q}&from=2026-01-01&to=2026-12-31`;
    it('full GST and P&L are Owner-only; the Manager keeps the tax summary', async () => {
      await call('owner', 'get', `/accounting/gst${range}`).expect(200);
      await call('owner', 'get', `/accounting/profit-loss${range}`).expect(200);
      expect(
        (await call('manager', 'get', `/accounting/gst${range}`)).status,
      ).toBe(403);
      expect(
        (await call('manager', 'get', `/accounting/profit-loss${range}`))
          .status,
      ).toBe(403);
      await call('manager', 'get', `/reports/tax${range}`).expect(200);
      expect(
        (await call('cashier', 'get', `/reports/tax${range}`)).status,
      ).toBe(403);
      expect(
        (await call('cashier', 'get', `/accounting/gst${range}`)).status,
      ).toBe(403);
      expect(
        (await call('cashier', 'get', `/dashboard/summary${q}`)).status,
      ).toBe(403);
      expect(
        (await call('manager', 'get', `/reports/food-cost${range}`)).status,
      ).toBe(403);
    });

    it('the cashier sees their till: collections, tax on bills, refunds', async () => {
      const id = await openOrder(taxedItem);
      const bill = await call(
        'cashier',
        'post',
        `/orders/${id}/bill-preview${q}`,
        {},
      ).expect(201);
      await pay(id, [{ method: 'CASH', amount: bill.body.totalDue }]).expect(
        201,
      );
      const s = (
        await call('cashier', 'get', `/orders/till-summary${q}`).expect(200)
      ).body;
      expect(s.collected).toBeGreaterThan(0);
      expect(s.collectedByYou).toBeGreaterThan(0);
      expect(s.taxCollected).toBeGreaterThan(0);
      expect(s.byMethod.length).toBeGreaterThan(0);
      for (const who of ['waiter', 'kitchen', 'owner']) {
        expect(
          (await call(who, 'get', `/orders/till-summary${q}`)).status,
        ).toBe(403);
      }
    });
  });
});
