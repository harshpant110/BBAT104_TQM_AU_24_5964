/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- supertest bodies are untyped by design */
// RestroFlow phase 6 (Harsh, 2026-12-17): the dine-in guest at the table.
// Table QR session security, shared table tab, server pricing and
// availability, kitchen path and live status, waiter confirmation, waiter
// calls and bill requests, running bill, and what a guest can never reach.
//   RESTROFLOW_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand restroflow-guest
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import * as bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { BillShareService } from './../src/modules/bill-share/bill-share.service';
import { PrismaService } from './../src/prisma/prisma.service';

const run = process.env.RESTROFLOW_E2E ? describe : describe.skip;
type Agent = ReturnType<typeof request.agent>;
type T = 'a' | 'b' | 'c';

run('RestroFlow phase 6 dine-in guest (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const PW = 'Rf-guest-e2e-pw-1';
  const BRANCH = 'demo-branch';
  const q = `?branchId=${BRANCH}`;
  const as: Record<string, Agent> = {};
  const ids: Record<string, string> = {};
  const tables = {} as Record<T, { id: string; qr: string }>;
  let guest: Agent;
  let restaurantId = '';
  let floorId = '';
  let dish = ''; // 100.00, no tax, has an optional "Extra cheese" +20 modifier
  let cheese = '';
  let paused = '';
  let menuIds: string[] = [];
  const grant: Record<string, string> = {};

  const login = async (email: string, password = PW) => {
    const a = request.agent(app.getHttpServer());
    await a.post('/api/v1/auth/login').send({ email, password }).expect(201);
    return a;
  };
  const staff = (
    who: string,
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    body?: object,
  ) => as[who][method](`/api/v1${path}`).send(body);
  const pub = (t: T, path = '') => `/api/v1/public/menu/${tables[t].qr}${path}`;
  const openSession = async (t: T) =>
    (
      await staff(
        'waiter1',
        'post',
        `/tables/${tables[t].id}/session${q}`,
        {},
      ).expect(201)
    ).body as { code: string; sessionId: string };
  const guestOrder = (
    t: T,
    token: string | undefined,
    body: Record<string, unknown> = {},
    device?: string,
  ) => {
    const r = guest.post(pub(t, '/order'));
    if (token) r.set('x-table-session', token);
    if (device) r.set('x-table-device', device);
    return r.send({
      guestName: 'Asha',
      items: [{ menuItemId: dish, quantity: 1, modifierIds: [] }],
      ...body,
    });
  };
  const status = (t: T, token?: string, device?: string) => {
    const r = guest.get(pub(t, '/status'));
    if (token) r.set('x-table-session', token);
    if (device) r.set('x-table-device', device);
    return r;
  };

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
    guest = request.agent(app.getHttpServer());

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
    for (const [key, role] of [
      ['manager', 'RESTAURANT_MANAGER'],
      ['cashier', 'CASHIER'],
      ['waiter1', 'WAITER'],
      ['waiter2', 'WAITER'],
      ['kitchen', 'KITCHEN_STAFF'],
    ] as const) {
      const u = await prisma.user.create({
        data: {
          restaurantId,
          roleId: roles[role],
          name: `RF ${key} ${tag}`,
          email: `rf-guest-${key}-${tag}@restroflow.test`,
          passwordHash: hash,
          branches: { create: [{ branchId: BRANCH }] },
        },
      });
      ids[key] = u.id;
      as[key] = await login(`rf-guest-${key}-${tag}@restroflow.test`);
    }
    as.owner = await login('owner@demo.local', 'Password123!');
    await staff('owner', 'patch', `/inventory/manufacturing/settings${q}`, {
      requireTableSession: true,
    }).expect(200);
    await staff('owner', 'patch', `/settings/branch${q}`, {
      confirmQrOrders: false,
      autoConfirmOrders: false,
    }).expect(200);
    await prisma.branch.update({
      where: { id: BRANCH },
      data: { customerOrderingPaused: false },
    });

    floorId = (
      await prisma.floor.create({
        data: { branchId: BRANCH, name: `RF guest ${tag}` },
      })
    ).id;
    for (const [t, waiter] of [
      ['a', ids.waiter1],
      ['b', ids.waiter2],
      ['c', ids.waiter1],
    ] as const) {
      const row = await prisma.table.create({
        data: {
          floorId,
          number: `G${t.toUpperCase()}${tag}`,
          capacity: 4,
          assignedWaiterId: waiter,
        },
      });
      const qr = (
        await staff('owner', 'post', `/tables/${row.id}/qr-token${q}`).expect(
          201,
        )
      ).body.qrToken as string;
      tables[t] = { id: row.id, qr };
    }

    const cats = (
      await staff('owner', 'get', `/menu/categories${q}`).expect(200)
    ).body as { id: string; showOnWebsite?: boolean; isActive?: boolean }[];
    const cat =
      cats.find((c) => c.showOnWebsite !== false && c.isActive !== false) ??
      cats[0];
    const mk = async (name: string) =>
      (
        await staff('owner', 'post', `/menu/items${q}`, {
          categoryId: cat.id,
          name: `${name} ${tag}`,
          price: 100,
          taxRatePercent: 0,
        }).expect(201)
      ).body.id as string;
    dish = await mk('Guest dish');
    paused = await mk('Paused dish');
    await prisma.menuItem.update({
      where: { id: paused },
      data: { pausedUntil: new Date(Date.now() + 3_600_000) },
    });
    const group = await prisma.modifierGroup.create({
      data: {
        branchId: BRANCH,
        name: `Extras ${tag}`,
        minSelect: 0,
        maxSelect: 1,
        modifiers: { create: [{ name: 'Extra cheese', priceAdjustment: 20 }] },
        menuItems: { create: [{ menuItemId: dish }] },
      },
      include: { modifiers: true },
    });
    cheese = group.modifiers[0].id;
    menuIds = [dish, paused];
  });

  afterAll(async () => {
    if (prisma && restaurantId) {
      await prisma.order.updateMany({
        where: {
          tableId: { in: Object.values(tables).map((t) => t.id) },
          status: 'OPEN',
        },
        data: { status: 'CANCELLED' },
      });
      await prisma.tableSession.updateMany({
        where: {
          tableId: { in: Object.values(tables).map((t) => t.id) },
          status: 'ACTIVE',
        },
        data: { status: 'CLOSED', closedAt: new Date() },
      });
      await prisma.table.updateMany({
        where: { floorId },
        data: { hidden: true },
      });
      await prisma.menuItem.updateMany({
        where: { id: { in: menuIds } },
        data: { isActive: false },
      });
      await prisma.branch.update({
        where: { id: BRANCH },
        data: { confirmQrOrders: false, websiteTakeawayEnabled: false },
      });
      await prisma.user.updateMany({
        where: { id: { in: Object.values(ids) } },
        data: { isActive: false },
      });
    }
    await app?.close();
  });

  describe('step 1: table QR session', () => {
    it('an unknown or guessed QR token opens nothing', async () => {
      await guest.get('/api/v1/public/menu/not-a-real-token').expect(404);
      await guest
        .post('/api/v1/public/menu/not-a-real-token/order')
        .send({ guestName: 'X', items: [{ menuItemId: dish, quantity: 1 }] })
        .expect(404);
      await guest.get(`/api/v1/public/menu/${tables.a.id}`).expect(404); // the table id is not the token
    });

    it('the table menu shows public menu data only: no cost, staff or paused-for-sale secrets', async () => {
      const m = (await guest.get(pub('a')).expect(200)).body;
      expect(m.tableName ?? m.table?.name ?? '').toBeDefined();
      expect(m.session.required).toBe(true);
      const json = JSON.stringify(m);
      for (const banned of [
        'costPrice',
        'passwordHash',
        'email',
        'assignedWaiter',
        'createdById',
        'stockIngredient',
      ])
        expect(json).not.toContain(banned);
      const items = (
        m.categories as {
          items: { id: string; price: unknown; modifierGroups?: unknown[] }[];
        }[]
      ).flatMap((c) => c.items);
      const mine = items.find((i) => i.id === dish);
      expect(mine).toBeDefined();
      expect(Number(mine!.price)).toBe(100);
      expect(JSON.stringify(mine)).toContain('Extra cheese');
    });

    it('without a live session the static QR cannot order, call staff or see the bill', async () => {
      expect((await guestOrder('a', undefined)).status).toBe(403);
      expect((await guestOrder('a', 'made-up-token')).status).toBe(403);
      expect(
        (await guest.post(pub('a', '/request')).send({ type: 'WAITER' }))
          .status,
      ).toBe(403);
      const scan = await guest
        .post(pub('a', '/session/scan'))
        .send({ deviceId: 'phone-1' });
      expect(scan.status).toBe(403);
      expect(scan.body.code).toBe('TABLE_SESSION_EXPIRED');
      expect(
        await prisma.order.count({ where: { tableId: tables.a.id } }),
      ).toBe(0);
    });

    it('the waiter opens the table; the first phone scans in, a second phone needs the code', async () => {
      const s = await openSession('a');
      const first = await guest
        .post(pub('a', '/session/scan'))
        .send({ deviceId: 'phone-1' })
        .expect(201);
      grant.p1 = first.body.token;
      const second = await guest
        .post(pub('a', '/session/scan'))
        .send({ deviceId: 'phone-2' });
      expect(second.status).toBe(409);
      const joined = await guest
        .post(pub('a', '/session'))
        .send({ code: s.code })
        .expect(201);
      grant.p2 = joined.body.token;
      expect(grant.p2).not.toBe(grant.p1);
      const audits = await prisma.auditLog.count({
        where: { action: 'table_session.joined', entityId: tables.a.id },
      });
      expect(audits).toBeGreaterThanOrEqual(2);
      const stored = await prisma.tableSessionGrant.findMany({
        where: { sessionId: s.sessionId },
        select: { tokenHash: true },
      });
      expect(stored.map((g) => g.tokenHash)).not.toContain(grant.p1); // only hashes are stored
    });

    it('a grant for table A works on no other table, and a stolen grant fails on another phone', async () => {
      await openSession('b');
      const r = await guestOrder('b', grant.p2);
      expect(r.status).toBe(403);
      expect(
        await prisma.order.count({ where: { tableId: tables.b.id } }),
      ).toBe(0);
      // the scan grant is bound to phone-1
      expect((await guestOrder('a', grant.p1, {}, 'phone-9')).status).toBe(403);
    });
  });

  describe('step 2: dine-in ordering', () => {
    let tab = '';

    it('prices come from the server only; modifiers and kitchen notes reach the kitchen ticket', async () => {
      const r = await guestOrder(
        'a',
        grant.p1,
        {
          items: [
            {
              menuItemId: dish,
              quantity: 2,
              modifierIds: [cheese],
              kitchenNote: 'No onion please',
              price: 1,
              unitPrice: 1,
              customPrice: 1,
            },
          ],
          totalAmount: 1,
          discountAmount: 500,
          status: 'PAID',
          idempotencyKey: `round-one-${tag}`,
        },
        'phone-1',
      );
      expect([201, 400]).toContain(r.status);
      if (r.status === 400) {
        // strict schema: customPrice is rejected outright; resend without it
        const ok = await guestOrder(
          'a',
          grant.p1,
          {
            items: [
              {
                menuItemId: dish,
                quantity: 2,
                modifierIds: [cheese],
                kitchenNote: 'No onion please',
              },
            ],
            idempotencyKey: `round-one-${tag}`,
          },
          'phone-1',
        ).expect(201);
        tab = ok.body.id;
      } else tab = r.body.id;
      const o = await prisma.order.findUniqueOrThrow({
        where: { id: tab },
        include: { items: { include: { modifiers: true } }, kots: true },
      });
      expect(o.type).toBe('QR_ORDER');
      expect(o.tableId).toBe(tables.a.id);
      expect(o.status).toBe('OPEN');
      expect(Number(o.totalAmount)).toBe(240); // (100 + 20) x 2
      expect(Number(o.discountAmount)).toBe(0);
      expect(o.items[0].kitchenNote).toBe('No onion please');
      expect(o.items[0].modifiers[0].nameSnapshot).toBe('Extra cheese');
      expect(o.kots.length).toBeGreaterThan(0); // the normal kitchen path
      expect(o.createdById).toBe(ids.waiter1); // the table's waiter owns it
    });

    it('a double submit with the same key makes no second order and no second round', async () => {
      const before = await prisma.orderItem.count({ where: { orderId: tab } });
      const again = await guestOrder(
        'a',
        grant.p1,
        {
          items: [
            {
              menuItemId: dish,
              quantity: 2,
              modifierIds: [cheese],
              kitchenNote: 'No onion please',
            },
          ],
          idempotencyKey: `round-one-${tag}`,
        },
        'phone-1',
      ).expect(201);
      expect(again.body.id).toBe(tab);
      expect(again.body.duplicate).toBe(true);
      expect(await prisma.orderItem.count({ where: { orderId: tab } })).toBe(
        before,
      );
    });

    it('a second guest on the same session adds to the same table tab', async () => {
      const r = await guestOrder('a', grant.p2, {
        guestName: 'Ravi',
        idempotencyKey: `round-two-${tag}`,
      }).expect(201);
      expect(r.body.id).toBe(tab);
      expect(
        await prisma.order.count({
          where: { tableId: tables.a.id, status: 'OPEN' },
        }),
      ).toBe(1);
      const o = await prisma.order.findUniqueOrThrow({ where: { id: tab } });
      expect(Number(o.totalAmount)).toBe(340);
    });

    it('an item that is paused, inactive or unknown is refused at submit and nothing is added', async () => {
      const before = await prisma.orderItem.count({ where: { orderId: tab } });
      for (const id of [paused, 'cm-unknown-item-id']) {
        const r = await guestOrder('a', grant.p2, {
          items: [{ menuItemId: id, quantity: 1, modifierIds: [] }],
        });
        expect(r.status).toBeGreaterThanOrEqual(400);
        expect(r.status).toBeLessThan(500);
      }
      expect(await prisma.orderItem.count({ where: { orderId: tab } })).toBe(
        before,
      );
    });

    it('the guest sees live kitchen progress but never kitchen tickets or staff data', async () => {
      const kot = await prisma.kot.findFirstOrThrow({
        where: { orderId: tab },
      });
      const seen = async () =>
        (await status('a', grant.p2).expect(200)).body as {
          order: { kitchen: string };
        };
      expect(['NEW', 'SENT']).toContain((await seen()).order.kitchen);
      await staff('kitchen', 'patch', `/kds/tickets/${kot.id}/status${q}`, {
        status: 'ACCEPTED',
      }).expect(200);
      await staff('kitchen', 'patch', `/kds/tickets/${kot.id}/status${q}`, {
        status: 'PREPARING',
      }).expect(200);
      const s = await seen();
      expect(s.order.kitchen).toBe('PREPARING');
      const json = JSON.stringify(s);
      for (const banned of [
        'kots',
        'createdById',
        'email',
        'stationId',
        'costPrice',
      ])
        expect(json).not.toContain(banned);
    });
  });

  describe('step 3: waiter calls, bill requests and the running bill', () => {
    it('a waiter call goes to the waiter who owns the table (and managers), once', async () => {
      const r = await guest
        .post(pub('a', '/request'))
        .set('x-table-session', grant.p2)
        .send({ type: 'WAITER' })
        .expect(201);
      expect(r.body).toEqual({ ok: true, alreadyRequested: false });
      const again = await guest
        .post(pub('a', '/request'))
        .set('x-table-session', grant.p2)
        .send({ type: 'WAITER' })
        .expect(201);
      expect(again.body.alreadyRequested).toBe(true);
      expect(
        await prisma.tableRequest.count({
          where: { tableId: tables.a.id, type: 'WAITER', resolvedAt: null },
        }),
      ).toBe(1);
      const mine = await prisma.notification.count({
        where: {
          recipientUserId: ids.waiter1,
          type: 'table.waiter',
          entityId: tables.a.id,
        },
      });
      const other = await prisma.notification.count({
        where: { recipientUserId: ids.waiter2, entityId: tables.a.id },
      });
      const mgr = await prisma.notification.count({
        where: {
          recipientUserId: ids.manager,
          type: 'table.waiter',
          entityId: tables.a.id,
        },
      });
      expect([mine, other, mgr]).toEqual([1, 0, 1]);
      // the waiter sees it on their table board; another waiter does not
      const w1 = (
        await staff('waiter1', 'get', `/tables/requests${q}`).expect(200)
      ).body as { tableId?: string; table?: { id: string } }[];
      const w2 = (
        await staff('waiter2', 'get', `/tables/requests${q}`).expect(200)
      ).body as { tableId?: string; table?: { id: string } }[];
      const has = (rows: typeof w1) =>
        rows.some((x) => (x.tableId ?? x.table?.id) === tables.a.id);
      expect([has(w1), has(w2)]).toEqual([true, false]);
    });

    it('a bill request notifies the table waiter, who hands it to the cashier queue', async () => {
      await guest
        .post(pub('a', '/request'))
        .set('x-table-session', grant.p1)
        .set('x-table-device', 'phone-1')
        .send({ type: 'BILL' })
        .expect(201);
      expect(
        await prisma.notification.count({
          where: {
            recipientUserId: ids.waiter1,
            type: 'table.bill',
            entityId: tables.a.id,
          },
        }),
      ).toBe(1);
      const tab = await prisma.order.findFirstOrThrow({
        where: { tableId: tables.a.id, status: 'OPEN' },
      });
      await staff(
        'waiter1',
        'post',
        `/orders/${tab.id}/bill-request${q}`,
      ).expect(201);
      const queue = (
        await staff('cashier', 'get', `/orders/bill-requests${q}`).expect(200)
      ).body as { id: string }[];
      expect(queue.some((r) => r.id === tab.id)).toBe(true);
    });

    it('the running bill adds every unsettled round and shows what is still to pay; the guest cannot pay or discount it', async () => {
      const tab = await prisma.order.findFirstOrThrow({
        where: { tableId: tables.a.id, status: 'OPEN' },
      });
      // a staff round on the same table is part of the same bill
      await staff('waiter1', 'post', `/orders${q}`, {
        type: 'DINE_IN',
        tableId: tables.a.id,
        items: [{ menuItemId: dish, quantity: 1, modifierIds: [] }],
      }).expect(201);
      let bill = (await status('a', grant.p2).expect(200)).body.bill;
      expect(bill).toMatchObject({
        subtotal: 440,
        discount: 0,
        tax: 0,
        total: 440,
        paid: 0,
        due: 440,
      });
      // a guest has no way to touch money
      await guest
        .post(`/api/v1/orders/${tab.id}/checkout${q}`)
        .send({ payments: [{ method: 'CASH', amount: 340 }] })
        .expect(401);
      await guest
        .patch(`/api/v1/orders/${tab.id}${q}`)
        .send({ discountAmount: 340 })
        .expect(401);
      const paid = await staff(
        'cashier',
        'post',
        `/orders/${tab.id}/checkout${q}`,
        {
          requestId: randomUUID(),
          allowPartial: true,
          payments: [{ method: 'CASH', amount: 100 }],
        },
      );
      expect([paid.status, paid.body.message]).toEqual([201, undefined]);
      bill = (await status('a', grant.p2).expect(200)).body.bill;
      expect(bill.total).toBe(440);
      expect(bill.paid).toBe(100);
      expect(bill.due).toBe(340);
      const json = JSON.stringify(bill);
      expect(json).not.toContain('method');
      expect(json).not.toContain('CASH');
    });

    it('a phone without the session sees only a status line: no items, no bill', async () => {
      const s = (await status('a').expect(200)).body;
      expect(s.bill).toBeUndefined();
      expect(s.order.items).toBeUndefined();
      expect(s.order.totalAmount).toBeUndefined();
      // and table B's guest sees nothing of table A
      const b = (await status('b').expect(200)).body;
      expect(b.order).toBeNull();
    });

    it('closing the table kills every phone on it', async () => {
      await staff(
        'waiter1',
        'delete',
        `/tables/${tables.a.id}/session${q}`,
      ).expect(200);
      expect((await guestOrder('a', grant.p2)).status).toBe(403);
      expect(
        (
          await guest
            .post(pub('a', '/request'))
            .set('x-table-session', grant.p2)
            .send({ type: 'WAITER' })
        ).status,
      ).toBe(403);
      expect(
        (await status('a', grant.p2).expect(200)).body.bill,
      ).toBeUndefined();
    });
  });

  describe('waiter confirmation of table QR orders (optional setting)', () => {
    it('only a settings manager can switch it on', async () => {
      await staff('waiter1', 'patch', `/settings/branch${q}`, {
        confirmQrOrders: true,
      }).expect(403);
      await staff('owner', 'patch', `/settings/branch${q}`, {
        confirmQrOrders: true,
        autoConfirmOrders: true,
      }).expect(200);
    });

    it('when on, a new QR tab waits for a waiter even with auto-confirm on, and the kitchen gets it only after Accept', async () => {
      await openSession('c');
      const g = (
        await guest
          .post(pub('c', '/session/scan'))
          .send({ deviceId: 'phone-c' })
          .expect(201)
      ).body.token as string;
      const r = await guestOrder('c', g, {}, 'phone-c').expect(201);
      let o = await prisma.order.findUniqueOrThrow({
        where: { id: r.body.id },
        include: { kots: true },
      });
      expect(o.acceptance).toBe('PENDING');
      const shown = (await status('c', g, 'phone-c').expect(200)).body.order;
      expect(shown.acceptance).toBe('PENDING');
      await staff('waiter1', 'post', `/orders/${o.id}/accept${q}`).expect(201);
      o = await prisma.order.findUniqueOrThrow({
        where: { id: o.id },
        include: { kots: true },
      });
      expect(o.acceptance).toBe('ACCEPTED');
      expect(o.kots.length).toBeGreaterThan(0);
      await staff('owner', 'patch', `/settings/branch${q}`, {
        confirmQrOrders: false,
        autoConfirmOrders: false,
      }).expect(200);
    });
  });

  describe('step 4: guest takeaway from the website', () => {
    const tw = '/api/v1/public/takeaway';
    const body = (over: Record<string, unknown> = {}) => ({
      requestId: randomUUID(),
      customerName: 'Meera',
      customerPhone: '+91 98765 43210',
      items: [{ menuItemId: dish, quantity: 1, modifierIds: [cheese] }],
      ...over,
    });
    let token = '';
    let orderNumber = '';

    it('is off until the restaurant turns it on, and only a settings manager can', async () => {
      await staff('owner', 'patch', `/settings/branch${q}`, {
        websiteTakeawayEnabled: false,
      }).expect(200);
      const m = (await guest.get(`${tw}/menu`).expect(200)).body;
      expect(m).toMatchObject({
        open: false,
        reason: 'DISABLED',
        categories: [],
      });
      expect((await guest.post(`${tw}/order`).send(body())).status).toBe(400);
      await staff('waiter1', 'patch', `/settings/branch${q}`, {
        websiteTakeawayEnabled: true,
      }).expect(403);
      await staff('owner', 'patch', `/settings/branch${q}`, {
        websiteTakeawayEnabled: true,
      }).expect(200);
      const on = (await guest.get(`${tw}/menu`).expect(200)).body;
      expect(on.open).toBe(true);
      const json = JSON.stringify(on);
      expect(json).toContain('Extra cheese');
      for (const banned of [
        'costPrice',
        'email',
        'kioskToken',
        'stockIngredient',
      ])
        expect(json).not.toContain(banned);
    });

    it('rejects bad contact details and baskets before anything is created', async () => {
      const before = await prisma.order.count({
        where: { type: 'TAKEAWAY', guestName: 'Meera' },
      });
      for (const bad of [
        body({ customerPhone: 'call me' }),
        body({ customerName: '' }),
        body({ items: [] }),
        body({ items: [{ menuItemId: dish, quantity: 99, modifierIds: [] }] }),
        body({ requestId: 'not-a-uuid' }),
      ])
        expect((await guest.post(`${tw}/order`).send(bad)).status).toBe(400);
      expect(
        (
          await guest.post(`${tw}/order`).send(
            body({
              items: [{ menuItemId: paused, quantity: 1, modifierIds: [] }],
            }),
          )
        ).status,
      ).toBeGreaterThanOrEqual(400);
      expect(
        await prisma.order.count({
          where: { type: 'TAKEAWAY', guestName: 'Meera' },
        }),
      ).toBe(before);
    });

    it('creates one server-priced TAKEAWAY order that waits for staff; a retry returns the same order', async () => {
      const b = body({ totalAmount: 1, price: 1, status: 'PAID' });
      const r = await guest.post(`${tw}/order`).send(b).expect(201);
      expect(r.body).toMatchObject({ acceptance: 'PENDING', total: 120 });
      token = r.body.statusToken;
      orderNumber = r.body.orderNumber;
      const again = await guest.post(`${tw}/order`).send(b).expect(201);
      expect(again.body.orderNumber).toBe(orderNumber);
      const rows = await prisma.order.findMany({
        where: { clientRequestId: `web-takeaway:${b.requestId}` },
        include: { kots: true },
      });
      expect(rows).toHaveLength(1);
      const o = rows[0];
      expect(o).toMatchObject({
        type: 'TAKEAWAY',
        channel: 'ONLINE',
        status: 'OPEN',
        guestName: 'Meera',
        customerId: null,
        tableId: null,
      });
      expect(Number(o.totalAmount)).toBe(120);
      expect(o.kots).toHaveLength(0); // not in the kitchen until accepted
    });

    it('the status link follows it to ready for pickup and shows nothing internal', async () => {
      const st = async () =>
        (await guest.get(`${tw}/status/${token}`).expect(200)).body as {
          stage: string;
          orderNumber: string;
          total: number;
        };
      expect(await st()).toMatchObject({
        stage: 'AWAITING_CONFIRMATION',
        orderNumber,
        total: 120,
      });
      const o = await prisma.order.findFirstOrThrow({
        where: {
          orderNumber,
          type: 'TAKEAWAY',
          clientRequestId: { startsWith: 'web-takeaway:' },
        },
      });
      await staff('cashier', 'post', `/orders/${o.id}/accept${q}`).expect(201);
      expect((await st()).stage).toBe('RECEIVED');
      const kot = await prisma.kot.findFirstOrThrow({
        where: { orderId: o.id },
      });
      for (const s of ['ACCEPTED', 'PREPARING'])
        await staff('kitchen', 'patch', `/kds/tickets/${kot.id}/status${q}`, {
          status: s,
        }).expect(200);
      expect((await st()).stage).toBe('PREPARING');
      await staff('kitchen', 'patch', `/kds/tickets/${kot.id}/status${q}`, {
        status: 'READY',
      }).expect(200);
      const ready = await st();
      expect(ready.stage).toBe('READY');
      const json = JSON.stringify(ready);
      for (const banned of [
        o.id,
        'createdById',
        'kots',
        '98765',
        'email',
        'payments',
      ])
        expect(json).not.toContain(banned);
      // the cashier settles it at pickup through the normal till
      await staff('cashier', 'post', `/orders/${o.id}/checkout${q}`, {
        requestId: randomUUID(),
        payments: [{ method: 'CASH', amount: 120 }],
      }).expect(201);
      expect(
        (await guest.get(`${tw}/status/${token}`).expect(200)).body.paid,
      ).toBe(true);
    });

    it('a paid order shows when it was paid (the receipt) and cannot be cancelled by the guest', async () => {
      const st = (await guest.get(`${tw}/status/${token}`).expect(200)).body;
      expect(st.canCancel).toBe(false);
      expect(new Date(st.paidAt).getTime()).toBeGreaterThan(0);
      const r = await guest.post(`${tw}/status/${token}/cancel`).send({});
      expect(r.status).toBe(409);
      expect(r.body.code).toBe('CANNOT_CANCEL');
    });

    it('the guest cancels a waiting order once; after the kitchen starts only a call can', async () => {
      const place = async () =>
        (await guest.post(`${tw}/order`).send(body()).expect(201)).body
          .statusToken as string;
      const t1 = await place();
      expect(
        (await guest.get(`${tw}/status/${t1}`).expect(200)).body.canCancel,
      ).toBe(true);
      await guest
        .post(`${tw}/status/${t1}/cancel`)
        .send({ reason: 'x'.repeat(201) })
        .expect(400);
      await guest
        .post(`${tw}/status/${t1}/cancel`)
        .send({ reason: 'Plans changed', status: 'PAID' })
        .expect(400);
      const done = (
        await guest
          .post(`${tw}/status/${t1}/cancel`)
          .send({ reason: 'Plans changed' })
          .expect(200)
      ).body;
      expect(done).toMatchObject({ stage: 'CANCELLED', canCancel: false });
      const { orderId } = app.get(BillShareService).verifyTrackToken(t1);
      const o = await prisma.order.findUniqueOrThrow({
        where: { id: orderId },
      });
      expect(o).toMatchObject({
        status: 'CANCELLED',
        cancelSource: 'CUSTOMER',
        cancelledById: null,
        cancelReason: 'Cancelled by the guest online: Plans changed',
      });
      const log = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'order.cancelled', entityId: orderId },
      });
      expect(log.userId).toBeNull();
      expect(
        (await guest.post(`${tw}/status/${t1}/cancel`).send({})).status,
      ).toBe(409);

      const t2 = await place();
      const { orderId: id2 } = app.get(BillShareService).verifyTrackToken(t2);
      await staff('cashier', 'post', `/orders/${id2}/accept${q}`).expect(201);
      // accepted but not started: still cancellable
      expect(
        (await guest.get(`${tw}/status/${t2}`).expect(200)).body.canCancel,
      ).toBe(true);
      const kot = await prisma.kot.findFirstOrThrow({
        where: { orderId: id2 },
      });
      for (const s of ['ACCEPTED', 'PREPARING'])
        await staff('kitchen', 'patch', `/kds/tickets/${kot.id}/status${q}`, {
          status: s,
        }).expect(200);
      expect(
        (await guest.get(`${tw}/status/${t2}`).expect(200)).body.canCancel,
      ).toBe(false);
      expect(
        (await guest.post(`${tw}/status/${t2}/cancel`).send({})).status,
      ).toBe(409);
      expect(
        (await prisma.order.findUniqueOrThrow({ where: { id: id2 } })).status,
      ).toBe('OPEN');
      await guest.post(`${tw}/status/not-a-token/cancel`).send({}).expect(401);
      // tidy: staff cancel the started order
      await staff('manager', 'post', `/orders/${id2}/cancel${q}`, {
        reason: 'test tidy',
        confirmStarted: true,
      }).expect(201);
    });

    it('a forged token, or a token for any other order, shows nothing', async () => {
      await guest.get(`${tw}/status/not-a-token`).expect(401);
      await guest.get(`${tw}/status/${token.slice(0, -2)}xx`).expect(401);
      const qrTab = await prisma.order.findFirstOrThrow({
        where: { tableId: tables.a.id },
      });
      const other = app.get(BillShareService).issueTrackToken(qrTab.id, BRANCH);
      await guest.get(`${tw}/status/${other}`).expect(404);
    });

    it('the emergency pause stops new website orders', async () => {
      await prisma.branch.update({
        where: { id: BRANCH },
        data: { customerOrderingPaused: true },
      });
      expect((await guest.get(`${tw}/menu`).expect(200)).body).toMatchObject({
        open: false,
        reason: 'PAUSED',
      });
      expect((await guest.post(`${tw}/order`).send(body())).status).toBe(400);
      await prisma.branch.update({
        where: { id: BRANCH },
        data: { customerOrderingPaused: false, websiteTakeawayEnabled: false },
      });
    });
  });

  describe('step 5: table booking from the website (no account)', () => {
    const bk = '/api/v1/public/booking';
    let date = '';
    let tz = '';
    let savedHours: {
      dayOfWeek: number;
      opensAt: string;
      closesAt: string;
      sortOrder: number;
    }[] = [];
    let token = '';
    const slotAt = async (time: string, guests = 2) => {
      const a = (
        await guest
          .get(`${bk}/availability?date=${date}&guests=${guests}`)
          .expect(200)
      ).body as {
        slots: { time: string; at: string; available: boolean }[];
      };
      return a.slots.find((x) => x.time === time)!;
    };
    const book = (over: Record<string, unknown>) =>
      guest.post(bk).send({
        requestId: randomUUID(),
        customerName: 'Kiran',
        phone: '+91 90000 11111',
        guestCount: 2,
        ...over,
      });

    beforeAll(async () => {
      const r = await prisma.restaurant.findUniqueOrThrow({
        where: { id: restaurantId },
      });
      tz = r.timezone;
      savedHours = await prisma.restaurantOpeningHours.findMany({
        where: { restaurantId },
        select: {
          dayOfWeek: true,
          opensAt: true,
          closesAt: true,
          sortOrder: true,
        },
      });
      await prisma.restaurantOpeningHours.deleteMany({
        where: { restaurantId },
      });
      await prisma.restaurantOpeningHours.createMany({
        data: [0, 1, 2, 3, 4, 5, 6].map((d) => ({
          restaurantId,
          dayOfWeek: d,
          opensAt: '12:00',
          closesAt: '22:00',
        })),
      });
      // a date a week ahead, in the restaurant's own calendar, with no special hours or closures
      const local = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(
        new Date(Date.now() + 7 * 86_400_000),
      );
      date = local;
      const day = new Date(`${date}T00:00:00Z`);
      await prisma.restaurantSpecialHours.deleteMany({
        where: { restaurantId, date: day },
      });
      await prisma.restaurantClosure.deleteMany({
        where: { restaurantId, startsOn: { lte: day }, endsOn: { gte: day } },
      });
    });
    afterAll(async () => {
      await prisma.restaurantOpeningHours.deleteMany({
        where: { restaurantId },
      });
      if (savedHours.length)
        await prisma.restaurantOpeningHours.createMany({
          data: savedHours.map((h) => ({ ...h, restaurantId })),
        });
      await prisma.branch.update({
        where: { id: BRANCH },
        data: { websiteBookingEnabled: false },
      });
    });

    it('is off until the restaurant turns it on', async () => {
      await staff('owner', 'patch', `/settings/branch${q}`, {
        websiteBookingEnabled: false,
      }).expect(200);
      expect(
        (
          await guest
            .get(`${bk}/availability?date=${date}&guests=2`)
            .expect(200)
        ).body,
      ).toMatchObject({ open: false, slots: [] });
      expect(
        (await book({ reservedAt: new Date().toISOString() })).status,
      ).toBe(400);
      await staff('waiter1', 'patch', `/settings/branch${q}`, {
        websiteBookingEnabled: true,
      }).expect(403);
      await staff('owner', 'patch', `/settings/branch${q}`, {
        websiteBookingEnabled: true,
      }).expect(200);
    });

    it('offers half-hour slots from the opening hours, up to an hour before closing', async () => {
      const a = (
        await guest.get(`${bk}/availability?date=${date}&guests=2`).expect(200)
      ).body;
      expect(a.open).toBe(true);
      const times = (a.slots as { time: string }[]).map((x) => x.time);
      expect(times[0]).toBe('12:00');
      expect(times[times.length - 1]).toBe('21:00');
      expect(times).toHaveLength(19);
      expect(
        (a.slots as { available: boolean }[]).every((x) => x.available),
      ).toBe(true);
      // nothing in the past, and nothing beyond the booking horizon
      expect(
        (
          await guest
            .get(`${bk}/availability?date=2001-01-01&guests=2`)
            .expect(200)
        ).body.slots,
      ).toEqual([]);
      expect(
        (
          await guest
            .get(`${bk}/availability?date=2999-01-01&guests=2`)
            .expect(200)
        ).body.slots,
      ).toEqual([]);
      // a party bigger than the largest table is told to call
      const big = (await slotAt('19:00', Number(a.maxGuests) + 1)).available;
      expect(big).toBe(false);
    });

    it('books an offered slot once, notifies the floor, and hands the guest a manage link', async () => {
      const at = (await slotAt('19:00')).at;
      const requestId = randomUUID();
      const r = await book({
        requestId,
        reservedAt: at,
        email: 'kiran@example.test',
        specialRequests: 'Window seat',
      }).expect(201);
      expect(['RESERVED', 'CONFIRMED']).toContain(r.body.status);
      expect(r.body.token).toMatch(/^[0-9a-f-]{36}$/);
      token = r.body.token;
      const again = await book({
        requestId,
        reservedAt: at,
        email: 'kiran@example.test',
        specialRequests: 'Window seat',
      }).expect(201);
      expect(again.body.token).toBe(token);
      const row = await prisma.reservation.findFirstOrThrow({
        where: { publicToken: token },
      });
      expect(row).toMatchObject({
        branchId: BRANCH,
        channel: 'ONLINE',
        guestCount: 2,
        customerName: 'Kiran',
      });
      // the booking holds a real table that seats the party
      const held = await prisma.table.findUniqueOrThrow({
        where: { id: row.tableId! },
        include: { floor: true },
      });
      expect(held.floor.branchId).toBe(BRANCH);
      expect(held.capacity).toBeGreaterThanOrEqual(2);
      expect(row.reservedAt.toISOString()).toBe(at);
      expect(
        await prisma.notification.count({
          where: {
            recipientUserId: ids.manager,
            type: 'reservation.new',
            entityId: row.id,
          },
        }),
      ).toBe(1);
    });

    it('refuses times that are not offered: off the grid, too soon, closed, or for too many guests', async () => {
      const at = new Date((await slotAt('19:00')).at);
      expect(
        (
          await book({
            reservedAt: new Date(at.getTime() + 10 * 60_000).toISOString(),
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await book({
            reservedAt: new Date(Date.now() + 5 * 60_000).toISOString(),
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await book({
            reservedAt: new Date(at.getTime() + 4 * 3_600_000).toISOString(),
          })
        ).status,
      ).toBe(400); // 23:00, closed
      expect(
        (await book({ reservedAt: at.toISOString(), guestCount: 50 })).status,
      ).toBe(400);
      expect(
        (await book({ reservedAt: at.toISOString(), phone: 'nope' })).status,
      ).toBe(400);
    });

    it('the manage link shows only that booking and cancels it once; other tokens see nothing', async () => {
      const v = (
        await guest.get(`/api/v1/public/reservations/${token}`).expect(200)
      ).body;
      expect(v).toMatchObject({
        customerName: 'Kiran',
        guestCount: 2,
        canCancel: true,
      });
      // RestroFlow phase 9: the page formats the time in the restaurant's zone.
      const { restaurant } = await prisma.branch.findUniqueOrThrow({
        where: { id: BRANCH },
        include: { restaurant: true },
      });
      expect(v.timezone).toBe(restaurant.timezone || 'UTC');
      expect(JSON.stringify(v)).not.toContain('kiran@example.test');
      expect(JSON.stringify(v)).not.toContain('90000');
      await guest
        .get(`/api/v1/public/reservations/${randomUUID()}`)
        .expect(404);
      await guest
        .post(`/api/v1/public/reservations/${token}/cancel`)
        .expect(201);
      expect(
        (await guest.get(`/api/v1/public/reservations/${token}`).expect(200))
          .body.status,
      ).toBe('CANCELLED');
      await guest
        .post(`/api/v1/public/reservations/${token}/cancel`)
        .expect(400);
      // guests never reach the staff booking list
      await guest.get(`/api/v1/reservations${q}`).expect(401);
    });
  });

  it('guests cannot reach staff APIs at all', async () => {
    for (const path of [
      `/orders${q}`,
      `/tables/requests${q}`,
      `/kds/tickets${q}`,
      `/orders/bill-requests${q}`,
      `/users${q}`,
    ])
      expect((await guest.get(`/api/v1${path}`)).status).toBe(401);
  });
});
