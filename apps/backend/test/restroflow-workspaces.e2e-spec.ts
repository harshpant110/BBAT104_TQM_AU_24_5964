/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- supertest bodies are untyped by design */
// RestroFlow phase 5 (Harsh, 2026-12-17): the waiter-to-cashier bill handoff,
// waiter-vs-waiter data isolation on the table and kitchen screens, the
// waiter's own day, and which workspace APIs each staff role can reach.
//   RESTROFLOW_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand restroflow-workspaces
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
interface QueueRow {
  id: string;
  type: string;
  total: number;
  received: number;
  due: number;
  table: { id: string } | null;
  requestedBy: { id: string } | null;
  takenBy: { id: string } | null;
}

run('RestroFlow phase 5 role workspaces (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const PW = 'Rf-workspace-e2e-pw-1';
  const BRANCH = 'demo-branch';
  const q = `?branchId=${BRANCH}`;
  const as: Record<string, Agent> = {};
  const ids: Record<string, string> = {};
  const tables: Record<'a' | 'b' | 'c', string> = { a: '', b: '', c: '' };
  let restaurantId = '';
  let floorId = '';
  let dish = ''; // 100.00, no tax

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
  const status = async (who: string, path: string) =>
    (await call(who, 'get', path)).status;
  const order = async (
    who: string,
    type: 'DINE_IN' | 'TAKEAWAY',
    tableId?: string,
  ) =>
    (
      await call(who, 'post', `/orders${q}`, {
        type,
        ...(tableId ? { tableId } : {}),
        items: [{ menuItemId: dish, quantity: 1, modifierIds: [] }],
      }).expect(201)
    ).body.id as string;
  const queue = async (who = 'cashier') =>
    (await call(who, 'get', `/orders/bill-requests${q}`).expect(200))
      .body as QueueRow[];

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
      ['waiter1', 'WAITER'],
      ['waiter2', 'WAITER'],
      ['kitchen', 'KITCHEN_STAFF'],
    ];
    for (const [key, role] of make) {
      const u = await prisma.user.create({
        data: {
          restaurantId,
          roleId: roles[role],
          name: `RF ${key} ${tag}`,
          email: `rf-ws-${key}-${tag}@restroflow.test`,
          passwordHash: hash,
          branches: { create: [{ branchId: BRANCH }] },
        },
      });
      ids[key] = u.id;
      as[key] = await login(`rf-ws-${key}-${tag}@restroflow.test`);
    }
    const floor = await prisma.floor.create({
      data: { branchId: BRANCH, name: `RF workspace ${tag}` },
    });
    floorId = floor.id;
    const table = (number: string, assignedWaiterId: string | null) =>
      prisma.table.create({
        data: { floorId, number, capacity: 4, assignedWaiterId },
      });
    tables.a = (await table(`WA${tag}`, ids.waiter1)).id;
    tables.b = (await table(`WB${tag}`, ids.waiter2)).id;
    tables.c = (await table(`WC${tag}`, null)).id;

    const admin = await login('owner@demo.local', 'Password123!');
    const cats = (await admin.get(`/api/v1/menu/categories${q}`).expect(200))
      .body;
    dish = (
      await admin
        .post(`/api/v1/menu/items${q}`)
        .send({
          categoryId: cats[0].id,
          name: `Workspace dish ${tag}`,
          price: 100,
          taxRatePercent: 0,
        })
        .expect(201)
    ).body.id as string;
  });

  afterAll(async () => {
    if (prisma && restaurantId) {
      await prisma.order.updateMany({
        where: { tableId: { in: Object.values(tables) }, status: 'OPEN' },
        data: { status: 'CANCELLED' },
      });
      await prisma.table.updateMany({
        where: { floorId },
        data: { hidden: true },
      });
      await prisma.user.updateMany({
        where: { id: { in: Object.values(ids) } },
        data: { isActive: false },
      });
    }
    await app?.close();
  });

  describe('waiter-to-cashier bill handoff', () => {
    let dineIn = '';

    it('a waiter asks for the bill on their own dine-in order, once', async () => {
      dineIn = await order('waiter1', 'DINE_IN', tables.a);
      const first = await call(
        'waiter1',
        'post',
        `/orders/${dineIn}/bill-request${q}`,
      ).expect(201);
      expect(first.body).toMatchObject({
        id: dineIn,
        type: 'DINE_IN',
        total: 100,
        due: 100,
        requestedBy: { id: ids.waiter1 },
        takenBy: null,
      });
      const again = await call(
        'waiter1',
        'post',
        `/orders/${dineIn}/bill-request${q}`,
      ).expect(201);
      expect(again.body.requestedAt).toBe(first.body.requestedAt);
      const audits = await prisma.auditLog.count({
        where: { action: 'order.bill_requested', entityId: dineIn },
      });
      expect(audits).toBe(1);
    });

    it('cashiers are notified; the waiter never reaches the queue, the take or the till', async () => {
      const note = await prisma.notification.findFirst({
        where: {
          recipientUserId: ids.cashier,
          type: 'order.bill_requested',
          entityId: dineIn,
        },
      });
      expect(note).not.toBeNull();
      expect(await status('waiter1', `/orders/bill-requests${q}`)).toBe(403);
      await call(
        'waiter1',
        'post',
        `/orders/${dineIn}/bill-request/take${q}`,
      ).expect(403);
      await call('waiter1', 'post', `/orders/${dineIn}/checkout${q}`, {
        requestId: randomUUID(),
        payments: [{ method: 'CASH', amount: 100 }],
      }).expect(403);
    });

    it("another waiter cannot ask for someone else's bill; the kitchen cannot either", async () => {
      await call(
        'waiter2',
        'post',
        `/orders/${dineIn}/bill-request${q}`,
      ).expect(404);
      await call(
        'kitchen',
        'post',
        `/orders/${dineIn}/bill-request${q}`,
      ).expect(403);
    });

    it('the cashier sees it in the queue and takes it; a second cashier gets 409', async () => {
      const row = (await queue()).find((r) => r.id === dineIn);
      expect(row).toMatchObject({
        table: { id: tables.a },
        requestedBy: { id: ids.waiter1 },
        due: 100,
      });
      const taken = await call(
        'cashier',
        'post',
        `/orders/${dineIn}/bill-request/take${q}`,
      ).expect(201);
      expect(taken.body.takenBy).toMatchObject({ id: ids.cashier });
      await call(
        'cashier2',
        'post',
        `/orders/${dineIn}/bill-request/take${q}`,
      ).expect(409);
      await call(
        'cashier',
        'post',
        `/orders/${dineIn}/bill-request/take${q}`,
      ).expect(201);
      expect(
        await prisma.auditLog.count({
          where: { action: 'order.bill_taken', entityId: dineIn },
        }),
      ).toBe(1);
    });

    it('settling the bill ends the request; asking again on a settled bill is refused', async () => {
      await call('cashier', 'post', `/orders/${dineIn}/checkout${q}`, {
        requestId: randomUUID(),
        payments: [{ method: 'CASH', amount: 100 }],
      }).expect(201);
      expect((await queue()).some((r) => r.id === dineIn)).toBe(false);
      await call(
        'waiter1',
        'post',
        `/orders/${dineIn}/bill-request${q}`,
      ).expect(400);
      await call(
        'cashier2',
        'post',
        `/orders/${dineIn}/bill-request/take${q}`,
      ).expect(400);
    });

    it('takeaway goes through the same handoff and shows what is still due after a part payment', async () => {
      const takeaway = await order('waiter1', 'TAKEAWAY');
      await call(
        'waiter1',
        'post',
        `/orders/${takeaway}/bill-request${q}`,
      ).expect(201);
      await call('cashier', 'post', `/orders/${takeaway}/checkout${q}`, {
        requestId: randomUUID(),
        payments: [{ method: 'CASH', amount: 40 }],
        allowPartial: true,
      }).expect(201);
      const row = (await queue()).find((r) => r.id === takeaway);
      expect(row).toMatchObject({
        type: 'TAKEAWAY',
        table: null,
        total: 100,
        received: 40,
        due: 60,
      });
      await call('cashier', 'post', `/orders/${takeaway}/checkout${q}`, {
        requestId: randomUUID(),
        payments: [{ method: 'UPI', amount: 60 }],
      }).expect(201);
      expect((await queue()).some((r) => r.id === takeaway)).toBe(false);
    });

    it('the manager works the same queue (payments.collect); owner and kitchen do not', async () => {
      expect(await status('manager', `/orders/bill-requests${q}`)).toBe(200);
      expect(await status('owner', `/orders/bill-requests${q}`)).toBe(403);
      expect(await status('kitchen', `/orders/bill-requests${q}`)).toBe(403);
    });
  });

  describe('waiter data isolation', () => {
    let a = '';
    let b = '';

    beforeAll(async () => {
      a = await order('waiter1', 'DINE_IN', tables.a);
      b = await order('waiter2', 'DINE_IN', tables.b);
      await prisma.tableRequest.createMany({
        data: [
          { branchId: BRANCH, tableId: tables.a, type: 'WAITER' },
          { branchId: BRANCH, tableId: tables.b, type: 'BILL' },
          { branchId: BRANCH, tableId: tables.c, type: 'WAITER' },
        ],
      });
    });

    it("kitchen progress shows a waiter only their own orders' tickets", async () => {
      const progress = async (who: string) =>
        new Set(
          (
            (await call(who, 'get', `/kds/progress${q}`).expect(200)).body as {
              orderId: string;
            }[]
          ).map((k) => k.orderId),
        );
      const w1 = await progress('waiter1');
      const w2 = await progress('waiter2');
      const cashier = await progress('cashier');
      expect(cashier.has(a) && cashier.has(b)).toBe(true);
      expect(w1.has(a)).toBe(true);
      expect(w1.has(b)).toBe(false);
      expect(w2.has(b)).toBe(true);
      expect(w2.has(a)).toBe(false);
    });

    it('guest calls: own tables and unassigned tables only; another waiter cannot resolve them', async () => {
      const calls = async (who: string) =>
        (
          (await call(who, 'get', `/tables/requests${q}`).expect(200)).body as {
            id: string;
            tableId: string;
          }[]
        ).filter((r) => Object.values(tables).includes(r.tableId));
      const w1 = await calls('waiter1');
      expect(w1.map((r) => r.tableId).sort()).toEqual(
        [tables.a, tables.c].sort(),
      );
      const manager = await calls('manager');
      expect(manager).toHaveLength(3);
      const onA = w1.find((r) => r.tableId === tables.a)!;
      await call(
        'waiter2',
        'patch',
        `/tables/requests/${onA.id}/resolve${q}`,
      ).expect(404);
      await call(
        'waiter1',
        'patch',
        `/tables/requests/${onA.id}/resolve${q}`,
      ).expect(200);
    });

    it("the table board shows every table's state but only the waiter's own bill totals", async () => {
      const board = async (who: string) =>
        (
          (await call(who, 'get', `/tables/overview${q}`).expect(200)).body
            .tables as {
            id: string;
            billTotal: string | null;
            guestCount: number | null;
            assignedToMe?: boolean;
            visible?: boolean;
            orderCount: number;
          }[]
        ).filter((t) => Object.values(tables).includes(t.id));
      const w1 = await board('waiter1');
      expect(w1).toHaveLength(3);
      const mineA = w1.find((t) => t.id === tables.a)!;
      const theirsB = w1.find((t) => t.id === tables.b)!;
      expect(mineA).toMatchObject({ assignedToMe: true, visible: true });
      expect(Number(mineA.billTotal)).toBeGreaterThanOrEqual(100);
      expect(theirsB).toMatchObject({
        visible: false,
        billTotal: null,
        guestCount: null,
      });
      expect(theirsB.orderCount).toBeGreaterThan(0); // the table is busy: state stays visible
      const manager = await board('manager');
      expect(
        Number(manager.find((t) => t.id === tables.b)!.billTotal),
      ).toBeGreaterThanOrEqual(100);
    });

    it('a waiter cannot take over a table (and its orders); only a manager assigns waiters', async () => {
      await call('waiter2', 'patch', `/tables/${tables.a}/status${q}`, {
        status: 'OCCUPIED',
        assignedWaiterId: ids.waiter2,
      }).expect(403);
      await call('waiter2', 'patch', `/tables/${tables.a}/waiter${q}`, {
        waiterId: ids.waiter2,
      }).expect(403);
      expect(await status('waiter2', `/orders/${a}${q}`)).toBe(404);
      // the kitchen does not take orders, so it cannot be given a table
      await call('manager', 'patch', `/tables/${tables.c}/waiter${q}`, {
        waiterId: ids.kitchen,
      }).expect(400);
      const candidates = (
        await call('manager', 'get', `/tables/waiters${q}`).expect(200)
      ).body as { id: string }[];
      expect(candidates.some((c) => c.id === ids.waiter1)).toBe(true);
      expect(candidates.some((c) => c.id === ids.kitchen)).toBe(false);
      expect(await status('waiter1', `/tables/waiters${q}`)).toBe(403);
      await call('manager', 'patch', `/tables/${tables.c}/waiter${q}`, {
        waiterId: ids.waiter2,
      }).expect(200);
      expect(
        (await prisma.table.findUniqueOrThrow({ where: { id: tables.c } }))
          .assignedWaiterId,
      ).toBe(ids.waiter2);
      await call('manager', 'patch', `/tables/${tables.c}/waiter${q}`, {
        waiterId: null,
      }).expect(200);
      expect(
        await prisma.auditLog.count({
          where: { action: 'table.waiter_assigned', entityId: tables.c },
        }),
      ).toBe(2);
    });

    it("my-stats counts only the caller's own orders", async () => {
      const w1 = (
        await call('waiter1', 'get', `/orders/my-stats${q}`).expect(200)
      ).body;
      const w2 = (
        await call('waiter2', 'get', `/orders/my-stats${q}`).expect(200)
      ).body;
      // waiter1: 3 orders (dine-in settled, takeaway settled, isolation dine-in)
      expect(w1).toMatchObject({
        orders: 3,
        open: 1,
        settled: 2,
        dineIn: 2,
        takeaway: 1,
        billsRequested: 2,
        settledValue: 200,
      });
      expect(w2).toMatchObject({ orders: 1, open: 1, settled: 0 });
      expect(await status('kitchen', `/orders/my-stats${q}`)).toBe(403);
    });

    it('a ready ticket on an unassigned table or takeaway notifies the waiter who took it', async () => {
      const takeaway = await order('waiter2', 'TAKEAWAY');
      const kot = await prisma.kot.findFirstOrThrow({
        where: { orderId: takeaway },
      });
      for (const s of ['ACCEPTED', 'PREPARING', 'READY'])
        await call('kitchen', 'patch', `/kds/tickets/${kot.id}/status${q}`, {
          status: s,
        }).expect(200);
      const note = await prisma.notification.findFirst({
        where: {
          recipientUserId: ids.waiter2,
          type: 'order.ready',
          entityId: takeaway,
        },
      });
      expect(note).not.toBeNull();
    });
  });

  describe('workspace APIs per role', () => {
    const range = `${q}&from=2026-01-01&to=2026-12-31`;
    const expectAll = async (who: string, paths: string[], code: number) => {
      for (const path of paths)
        expect([path, await status(who, path)]).toEqual([path, code]);
    };

    it('Owner: business figures and oversight, no operational screens', async () => {
      await expectAll(
        'owner',
        [
          `/dashboard/summary${q}`,
          `/dashboard/trends${q}`,
          `/accounting/profit-loss${range}`,
          `/accounting/gst${range}`,
          `/audit-logs?page=1&pageSize=5`,
          `/settings/approval-limits`,
          `/users`,
        ],
        200,
      );
      await expectAll(
        'owner',
        [
          `/orders${q}`,
          `/orders/manage${q}`,
          `/orders/till-summary${q}`,
          `/orders/bill-requests${q}`,
          `/kds/tickets${q}`,
          `/kds/progress${q}`,
          `/orders/my-stats${q}`,
        ],
        403,
      );
    });

    it('Manager: operations and approvals, no P&L or GST, limits read-only', async () => {
      await expectAll(
        'manager',
        [
          `/orders/manage${q}&tab=active`,
          `/kds/tickets${q}`,
          `/tables/overview${q}`,
          `/reservations${q}`,
          `/inventory/ingredients/low-stock${q}`,
          `/settings/approval-limits`,
          `/orders/bill-requests${q}`,
          `/dashboard/summary${q}`,
        ],
        200,
      );
      await expectAll(
        'manager',
        [
          `/accounting/profit-loss${range}`,
          `/accounting/gst${range}`,
          `/audit-logs?page=1&pageSize=5`,
        ],
        403,
      );
      await call('manager', 'patch', `/settings/restaurant${q}`, {
        refundApprovalLimit: 5,
      }).expect(403);
    });

    it('Cashier: till, queue and dues, no dashboard or reports', async () => {
      await expectAll(
        'cashier',
        [
          `/orders${q}`,
          `/orders/bill-requests${q}`,
          `/orders/till-summary${q}`,
          `/orders/dues${q}`,
          `/settings/approval-limits`,
        ],
        200,
      );
      await expectAll(
        'cashier',
        [`/dashboard/summary${q}`, `/reports${q}`, `/kds/tickets${q}`],
        403,
      );
    });

    it('Waiter: own orders and stats, no money or reports', async () => {
      await expectAll(
        'waiter1',
        [
          `/orders${q}`,
          `/orders/my-stats${q}`,
          `/kds/progress${q}`,
          `/tables/overview${q}`,
          `/tables/requests${q}`,
        ],
        200,
      );
      await expectAll(
        'waiter1',
        [
          `/orders/till-summary${q}`,
          `/orders/bill-requests${q}`,
          `/orders/dues${q}`,
          `/dashboard/summary${q}`,
          `/reports${q}`,
          `/settings/approval-limits`,
          `/kds/tickets${q}`,
        ],
        403,
      );
    });

    it('Kitchen: tickets only, no billing, payments or finance', async () => {
      await expectAll(
        'kitchen',
        [`/kds/tickets${q}`, `/kds/performance${q}`],
        200,
      );
      await expectAll(
        'kitchen',
        [
          `/orders${q}`,
          `/orders/till-summary${q}`,
          `/orders/bill-requests${q}`,
          `/dashboard/summary${q}`,
          `/settings/approval-limits`,
          `/tables/overview${q}`,
        ],
        403,
      );
    });
  });
});
