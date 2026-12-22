/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- supertest bodies are untyped by design */
// RestroFlow phase 9: approval requests (discount, cancel after KOT) and per-order waiter reassignment
// with fresh role accounts that have NO extra per-user grants.
//   RESTROFLOW_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand restroflow-approvals
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import * as bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { BranchTimeService } from './../src/common/services/branch-time.service';
import { localDate } from './../src/common/time';
import { PrismaService } from './../src/prisma/prisma.service';

const run = process.env.RESTROFLOW_E2E ? describe : describe.skip;
type Agent = ReturnType<typeof request.agent>;

run('RestroFlow phase 9 approval queue and waiter reassignment (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const PW = 'Rf-apq-e2e-pw-1';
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
      ['manager3', 'RESTAURANT_MANAGER'],
      ['cashier', 'CASHIER'],
      ['cashier2', 'CASHIER'],
      ['waiter', 'WAITER'],
      ['waiter2', 'WAITER'],
    ];
    for (const [key, role] of make) {
      const u = await prisma.user.create({
        data: {
          restaurantId,
          roleId: roles[role],
          name: `RF ${key} ${tag}`,
          email: `rf-apq-${key}-${tag}@restroflow.test`,
          passwordHash: hash,
          pinHash: key === 'manager' ? await bcrypt.hash('482913', 4) : null,
          branches: { create: [{ branchId: BRANCH }] },
        },
      });
      ids[key] = u.id;
      as[key] = await login(`rf-apq-${key}-${tag}@restroflow.test`);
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
  const ask = (who: string, body: object) =>
    call(who, 'post', `/approval-requests${q}`, body);
  const decide = (who: string, id: string, verdict: string, body = {}) =>
    call(who, 'post', `/approval-requests/${id}/${verdict}${q}`, body);

  describe('discount requests', () => {
    beforeAll(() =>
      prisma.user.update({
        where: { id: ids.cashier },
        data: { discountLimitAmount: 10 },
      }),
    );

    it('a cashier asks; only someone else with the right permission decides; the approval is used once', async () => {
      const { id, lines } = await twoLines();
      const discount = {
        itemDiscounts: [{ orderItemId: lines[0], amount: 20 }],
      };
      const req = (
        await ask('cashier', {
          kind: 'DISCOUNT',
          orderId: id,
          reason: 'Regular guest, cold starter',
          ...discount,
        }).expect(201)
      ).body;
      expect(req).toMatchObject({ status: 'PENDING', amount: 20 });
      // Pending: the till still cannot charge it.
      const early = await checkout('cashier', id, {
        ...discount,
        approvalRequestId: req.id,
        payments: [{ method: 'CARD', amount: 180 }],
      });
      expect(early.status).toBe(403);
      expect(early.body.code).toBe('APPROVAL_REQUIRED');
      // Cashiers and waiters cannot decide.
      expect((await decide('cashier2', req.id, 'approve')).status).toBe(403);
      expect(
        (await call('cashier', 'get', `/approval-requests${q}`)).status,
      ).toBe(403);
      // The Manager sees it in the queue and approves it.
      const queue = (
        await call('manager', 'get', `/approval-requests${q}`).expect(200)
      ).body as { id: string }[];
      const listed = queue.find((r) => r.id === req.id) as unknown as {
        kind: string;
        requestedByName: string;
        order: { orderNumber: number };
      };
      expect(listed.kind).toBe('DISCOUNT');
      expect(listed.requestedByName).toContain('cashier');
      expect(listed.order.orderNumber).toBeDefined();
      await decide('manager', req.id, 'approve').expect(200);
      // A different discount than the approved one is refused.
      expect(
        (
          await checkout('cashier', id, {
            itemDiscounts: [{ orderItemId: lines[0], amount: 30 }],
            approvalRequestId: req.id,
            payments: [{ method: 'CARD', amount: 170 }],
          })
        ).status,
      ).toBe(400);
      await checkout('cashier', id, {
        ...discount,
        approvalRequestId: req.id,
        payments: [{ method: 'CARD', amount: 180 }],
      }).expect(201);
      const after = await prisma.approvalRequest.findUniqueOrThrow({
        where: { id: req.id },
      });
      expect(after).toMatchObject({ status: 'USED', decidedById: ids.manager });
      const o = await prisma.order.findUniqueOrThrow({ where: { id } });
      expect(o.discountReason).toBe('Regular guest, cold starter');
      const mine = (
        await call(
          'cashier',
          'get',
          `/approval-requests/mine${q}&orderId=${id}`,
        ).expect(200)
      ).body;
      expect(mine[0]).toMatchObject({
        id: req.id,
        status: 'USED',
        decidedByName: expect.any(String),
      });
    });

    it('nobody decides their own request; rejection needs a reason; two approvers: one wins', async () => {
      const { id, lines } = await twoLines('manager2');
      const own = (
        await ask('manager2', {
          kind: 'DISCOUNT',
          orderId: id,
          reason: 'Staff meal',
          itemDiscounts: [{ orderItemId: lines[1], amount: 50 }],
        }).expect(201)
      ).body;
      const self = await decide('manager2', own.id, 'approve');
      expect(self.status).toBe(403);
      expect(self.body.code).toBe('OWN_REQUEST');
      expect((await decide('manager', own.id, 'reject')).status).toBe(400);
      const race = await Promise.all(
        ['manager', 'manager3'].map((who) => decide(who, own.id, 'approve')),
      );
      expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(
        await prisma.auditLog.count({
          where: { entity: 'ApprovalRequest', entityId: own.id },
        }),
      ).toBe(2);
    });

    it('a rejected request shows its reason to the requester and cannot be used', async () => {
      const { id, lines } = await twoLines();
      const discount = {
        itemDiscounts: [{ orderItemId: lines[0], amount: 15 }],
      };
      const req = (
        await ask('cashier', {
          kind: 'DISCOUNT',
          orderId: id,
          reason: 'Birthday',
          ...discount,
        }).expect(201)
      ).body;
      await decide('manager', req.id, 'reject', {
        reason: 'Not our policy',
      }).expect(200);
      const mine = (
        await call(
          'cashier',
          'get',
          `/approval-requests/mine${q}&orderId=${id}`,
        )
      ).body;
      expect(mine[0]).toMatchObject({
        status: 'REJECTED',
        decisionReason: 'Not our policy',
      });
      expect(
        (
          await checkout('cashier', id, {
            ...discount,
            approvalRequestId: req.id,
            payments: [{ method: 'CARD', amount: 185 }],
          })
        ).status,
      ).toBe(403);
    });
  });

  describe('cancel after the kitchen has it', () => {
    it('a waiter asks; approving cancels the order with the waiter’s reason', async () => {
      const id = await openOrder('waiter');
      // The waiter cannot cancel it alone.
      expect(
        (
          await call('waiter', 'post', `/orders/${id}/cancel${q}`, {
            reason: 'x',
          })
        ).status,
      ).toBe(403);
      // Another waiter cannot ask about it.
      expect(
        (
          await ask('waiter2', {
            kind: 'CANCEL',
            orderId: id,
            reason: 'Guest left',
          })
        ).status,
      ).toBe(404);
      const req = (
        await ask('waiter', {
          kind: 'CANCEL',
          orderId: id,
          reason: 'Guest left before food',
        }).expect(201)
      ).body;
      expect((await decide('waiter', req.id, 'approve')).status).toBe(403);
      await decide('manager', req.id, 'approve').expect(200);
      const o = await prisma.order.findUniqueOrThrow({ where: { id } });
      expect(o).toMatchObject({
        status: 'CANCELLED',
        cancelReason: 'Guest left before food',
      });
      expect(
        (
          await prisma.approvalRequest.findUniqueOrThrow({
            where: { id: req.id },
          })
        ).status,
      ).toBe('USED');
    });
  });

  describe('per-order waiter reassignment', () => {
    it('a Manager moves one order; the old waiter loses it at once; the creator is kept; audited', async () => {
      const id = await openOrder('waiter');
      await call('waiter', 'get', `/orders/${id}${q}`).expect(200);
      expect((await call('waiter2', 'get', `/orders/${id}${q}`)).status).toBe(
        404,
      );
      expect(
        (
          await call('cashier', 'patch', `/orders/${id}/waiter${q}`, {
            waiterId: ids.waiter2,
            reason: 'x',
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await call('manager', 'patch', `/orders/${id}/waiter${q}`, {
            waiterId: ids.waiter2,
          })
        ).status,
      ).toBe(400);
      await call('manager', 'patch', `/orders/${id}/waiter${q}`, {
        waiterId: ids.waiter2,
        reason: 'Shift change',
      }).expect(200);
      expect((await call('waiter', 'get', `/orders/${id}${q}`)).status).toBe(
        404,
      );
      await call('waiter2', 'get', `/orders/${id}${q}`).expect(200);
      const o = await prisma.order.findUniqueOrThrow({ where: { id } });
      expect(o).toMatchObject({
        createdById: ids.waiter,
        waiterId: ids.waiter2,
      });
      const log = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'order.waiter_reassigned', entityId: id },
      });
      expect(log.metadata).toMatchObject({
        from: ids.waiter,
        to: ids.waiter2,
        reason: 'Shift change',
      });
      // Only to someone who takes orders.
      expect(
        (
          await call('manager', 'patch', `/orders/${id}/waiter${q}`, {
            waiterId: ids.owner,
            reason: 'x',
          })
        ).status,
      ).toBe(400);
    });
  });

  describe('reports: discounts by cashier and reason, cancelled bills (OWN-019, OWN-020)', () => {
    it('the Manager and Owner see who gave each discount and why, and every cancelled bill with value and who', async () => {
      // The restaurant's day: from midnight to 05:30 in India it is ahead of the UTC date.
      const day = localDate(
        new Date(),
        await app.get(BranchTimeService).tzForBranch(BRANCH),
      );
      const range = `${q}&from=${day}&to=${day}`;
      for (const who of ['manager', 'owner']) {
        const d = (
          await call(who, 'get', `/reports/discounts${range}`).expect(200)
        ).body as { columns: string[]; rows: unknown[][] };
        expect(d.columns).toEqual(
          expect.arrayContaining(['Reason', 'Given by']),
        );
        expect(
          d.rows.some(
            (r) =>
              r.includes('Regular guest, cold starter') &&
              r.includes(`RF cashier ${tag}`),
          ),
        ).toBe(true);
        const c = (
          await call(who, 'get', `/reports/cancellations${range}`).expect(200)
        ).body as { columns: string[]; rows: unknown[][]; totals: unknown[] };
        expect(c.columns).toContain('Cancelled by');
        expect(
          c.rows.some(
            (r) =>
              r.includes('Guest left before food') &&
              r.includes(`RF manager ${tag}`),
          ),
        ).toBe(true);
        expect(String(c.totals[1])).toMatch(/bills$/);
      }
      for (const who of ['cashier', 'waiter'])
        expect(
          (await call(who, 'get', `/reports/cancellations${range}`)).status,
        ).toBe(403);
      // OWN-041: the Owner does not see customer identity or customer counts.
      for (const key of ['customers', 'retention']) {
        expect(
          (await call('owner', 'get', `/reports/${key}${range}`)).status,
        ).toBe(403);
        await call('manager', 'get', `/reports/${key}${range}`).expect(200);
      }
      const catalog = (await call('owner', 'get', `/reports${q}`).expect(200))
        .body as { key: string }[];
      expect(catalog.map((c) => c.key)).not.toContain('customers');
      expect(catalog.map((c) => c.key)).toContain('cancellations');
    });
  });
});
