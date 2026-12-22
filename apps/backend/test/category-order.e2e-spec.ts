/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return -- supertest bodies are untyped by design */
// Menu category order: one saved order, the same on every ordering screen.
//   CATEGORY_ORDER_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand category-order
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import * as bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { CATEGORY_ORDER } from '../src/modules/menu/category-order';
import { AuditService } from '../src/audit/audit.service';
import { PrismaService } from '../src/prisma/prisma.service';

const run = process.env.CATEGORY_ORDER_E2E ? describe : describe.skip;
type Agent = ReturnType<typeof request.agent>;
type Row = { id: string; name: string; sortOrder: number };

run('Menu category order (e2e)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  const as: Record<string, Agent> = {};
  const userIds: string[] = [];
  const tag = randomUUID().slice(0, 8);
  const PW = 'Cat-order-e2e-pw-1';
  const branchId: string = randomUUID();
  const sibling = randomUUID();
  let foreignRestaurant: string;
  let foreignBranch: string;
  const qr = randomUUID();
  const kiosk = randomUUID().replaceAll('-', '');
  // Deliberately neither alphabetical nor in id order.
  const NAMES = ['Tandoori', 'Biryani', 'Drinks', 'Breads', 'Empty', 'Paused'];
  const ids: Record<string, string> = {};

  const rows = (body: unknown) => body as Row[];
  const guest = () => request(app.getHttpServer());
  const list = async (branch = branchId): Promise<Row[]> =>
    (
      await as.manager
        .get(`/api/v1/menu/categories?branchId=${branch}`)
        .expect(200)
    ).body;
  const names = async () => (await list()).map((c) => c.name);
  /** Saves from the order the menu has now, unless the test says what the caller started from. */
  const save = async (
    status: number | null,
    categoryIds: unknown,
    who = 'manager',
    branch = branchId,
    expected?: string[],
  ) => {
    const expectedCategoryIds =
      expected ??
      (
        await db.menuCategory.findMany({
          where: { branchId: branch },
          orderBy: CATEGORY_ORDER,
        })
      ).map((c) => c.id);
    const res = await as[who]
      .put(`/api/v1/menu/categories/order?branchId=${branch}`)
      .send({ categoryIds, expectedCategoryIds });
    if (status) expect(res.status).toBe(status);
    return res;
  };
  const add = (body: object) =>
    as.manager.post(`/api/v1/menu/categories?branchId=${branchId}`).send(body);
  const positions = async (branch = branchId) =>
    (
      await db.menuCategory.findMany({
        where: { branchId: branch },
        orderBy: { sortOrder: 'asc' },
      })
    ).map((c) => c.sortOrder);
  const expectUnique = (p: number[]) => expect(new Set(p).size).toBe(p.length);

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
    app.setGlobalPrefix('api');
    await app.init();
    db = app.get(PrismaService);
    const { restaurantId } = await db.branch.findUniqueOrThrow({
      where: { id: 'demo-branch' },
    });
    await db.branch.createMany({
      data: [
        {
          id: branchId,
          restaurantId,
          name: `Order ${tag}`,
          kioskToken: kiosk,
        },
        { id: sibling, restaurantId, name: `Sibling ${tag}` },
      ],
    });
    const floor = await db.floor.create({ data: { branchId, name: 'Hall' } });
    await db.table.create({
      data: { floorId: floor.id, number: '1', qrToken: qr },
    });
    const foreign = await db.restaurant.create({
      data: {
        name: `Other ${tag}`,
        branches: { create: { name: `Other ${tag}` } },
      },
      include: { branches: true },
    });
    foreignRestaurant = foreign.id;
    foreignBranch = foreign.branches[0].id;
    for (const b of [sibling, foreignBranch]) {
      await db.menuCategory.createMany({
        data: ['One', 'Two'].map((name, sortOrder) => ({
          branchId: b,
          name,
          sortOrder,
        })),
      });
    }

    const passwordHash = await bcrypt.hash(PW, 4);
    for (const [who, role] of [
      ['manager', 'RESTAURANT_MANAGER'],
      ['cashier', 'CASHIER'],
      ['waiter', 'WAITER'],
      ['kitchen', 'KITCHEN_STAFF'],
    ]) {
      const email = `cat-${who}-${tag}@restroflow.test`;
      const { id: roleId } = await db.role.findFirstOrThrow({
        where: { restaurantId, name: role },
      });
      const user = await db.user.create({
        data: {
          restaurantId,
          roleId,
          name: who,
          email,
          passwordHash,
          branches: { create: [{ branchId }] },
        },
      });
      userIds.push(user.id);
      as[who] = request.agent(app.getHttpServer());
      await as[who]
        .post('/api/v1/auth/login')
        .send({ email, password: PW })
        .expect(201);
    }

    for (const name of NAMES) {
      ids[name] = (await add({ name }).expect(201)).body.id;
      if (name === 'Empty') continue;
      await db.menuItem.create({
        data: {
          branchId,
          categoryId: ids[name],
          name: `${name} dish`,
          price: 10,
          pausedUntil:
            name === 'Paused' ? new Date(Date.now() + 3_600_000) : null,
        },
      });
    }
  });

  afterAll(async () => {
    try {
      if (db) {
        await db.user.updateMany({
          where: { id: { in: userIds } },
          data: { isActive: false },
        });
        await db.branch.deleteMany({
          where: { id: { in: [branchId, sibling] } },
        });
        await db.restaurant.deleteMany({ where: { id: foreignRestaurant } });
      }
    } finally {
      await app?.close();
    }
  });

  it('puts each new category last, whatever position the caller asks for', async () => {
    expect(await names()).toEqual(NAMES);
    expect(await positions()).toEqual([0, 1, 2, 3, 4, 5]);
    const extra = (await add({ name: 'Aaa first?', sortOrder: 0 }).expect(201))
      .body;
    expect(await names()).toEqual([...NAMES, 'Aaa first?']);
    await as.manager
      .delete(`/api/v1/menu/categories/${extra.id}?branchId=${branchId}`)
      .expect(200);
  });

  it('saves an order and serves it to staff, waiters, QR guests, the kiosk and the offline phone', async () => {
    const next = ['Drinks', 'Paused', 'Empty', 'Tandoori', 'Breads', 'Biryani'];
    const before = await db.menuItem.findMany({
      where: { branchId },
      orderBy: { id: 'asc' },
    });
    const saved = await save(
      200,
      next.map((n) => ids[n]),
    );
    expect(rows(saved.body).map((c) => c.name)).toEqual(next);
    expect(rows(saved.body).map((c) => c.sortOrder)).toEqual([
      0, 1, 2, 3, 4, 5,
    ]);

    for (const who of ['manager', 'cashier', 'waiter']) {
      const res = await as[who]
        .get(`/api/v1/menu/categories?branchId=${branchId}`)
        .expect(200);
      expect(rows(res.body).map((c) => c.name)).toEqual(next);
    }
    // Screens may leave out categories with nothing to sell; the others keep their order.
    const subset = (got: string[]) => {
      expect(got).toEqual(next.filter((n) => got.includes(n)));
      expect(got).toEqual(
        expect.arrayContaining(['Drinks', 'Tandoori', 'Breads', 'Biryani']),
      );
    };
    const qrMenu = await guest().get(`/api/v1/public/menu/${qr}`).expect(200);
    subset(rows(qrMenu.body.categories).map((c) => c.name));
    const kioskMenu = await guest()
      .get(`/api/v1/public/kiosk/${kiosk}`)
      .expect(200);
    subset(rows(kioskMenu.body.categories).map((c) => c.name));
    const phone = await as.manager
      .get(`/api/v1/mobile/standalone/snapshot?branchId=${branchId}`)
      .expect(200);
    subset(rows(phone.body.categories).map((c) => c.name));

    // Dishes stay exactly where they were.
    expect(
      await db.menuItem.findMany({
        where: { branchId },
        orderBy: { id: 'asc' },
      }),
    ).toEqual(before);
    expect(
      await db.auditLog.count({
        where: { action: 'menu_category.reordered', userId: userIds[0] },
      }),
    ).toBe(1);
  });

  it('serves the same order on the takeaway page and the website', async () => {
    const original = (await list('demo-branch')).map((c) => c.id);
    const reversed = [...original].reverse();
    const branch = { where: { id: 'demo-branch' } };
    const { websiteTakeawayEnabled } =
      await db.branch.findUniqueOrThrow(branch);
    try {
      await db.branch.update({
        ...branch,
        data: { websiteTakeawayEnabled: true },
      });
      await save(200, reversed, 'manager', 'demo-branch');
      for (const path of ['takeaway/menu', 'restaurant/menu']) {
        const menu = await guest().get(`/api/v1/public/${path}`).expect(200);
        const got = rows(menu.body.categories).map((c) => c.id);
        expect(got.length).toBeGreaterThan(1);
        expect(got).toEqual(reversed.filter((id) => got.includes(id)));
      }
    } finally {
      await db.branch.update({ ...branch, data: { websiteTakeawayEnabled } });
      await save(200, original, 'manager', 'demo-branch');
    }
  });

  it('keeps the order when a category is edited', async () => {
    const before = await list();
    await as.manager
      .patch(`/api/v1/menu/categories/${ids.Breads}?branchId=${branchId}`)
      .send({ name: 'Breads', sortOrder: 0, branchId: sibling })
      .expect(200);
    expect(await list()).toEqual(before);
  });

  it('refuses everyone without menu.manage', async () => {
    const before = await list();
    const reversed = before.map((c) => c.id).reverse();
    for (const who of ['cashier', 'waiter', 'kitchen']) {
      await save(403, reversed, who);
    }
    await guest()
      .put(`/api/v1/menu/categories/order?branchId=${branchId}`)
      .send({ categoryIds: reversed })
      .expect(401);
    expect(await list()).toEqual(before);
  });

  it('cannot touch another branch or another restaurant', async () => {
    const mine = await list();
    const siblingIds = (await list(sibling)).map((c) => c.id);
    const foreign = await db.menuCategory.findMany({
      where: { branchId: foreignBranch },
      orderBy: { sortOrder: 'asc' },
    });
    const foreignIds = foreign.map((c) => c.id);

    await save(403, [...foreignIds].reverse(), 'manager', foreignBranch);
    await save(409, [...foreignIds].reverse());
    await save(409, [...siblingIds].reverse());
    // Right length, one id swapped for a sibling branch's category.
    await save(409, [
      siblingIds[0],
      ...mine
        .slice(1)
        .map((c) => c.id)
        .reverse(),
    ]);

    expect(await list()).toEqual(mine);
    expect((await list(sibling)).map((c) => c.id)).toEqual(siblingIds);
    expect(
      await db.menuCategory.findMany({
        where: { branchId: foreignBranch },
        orderBy: { sortOrder: 'asc' },
      }),
    ).toEqual(foreign);

    await save(200, [...siblingIds].reverse(), 'manager', sibling);
    expect(await list()).toEqual(mine);
  });

  it('refuses a list that is incomplete, repeated or malformed, and changes nothing', async () => {
    const before = await list();
    const all = before.map((c) => c.id);
    await save(409, all.slice(1));
    await save(409, [...all, 'no-such-category']);
    await save(400, [...all.slice(1), all[1]]);
    await save(400, []);
    await save(400, 'nope');
    await save(400, [1, 2]);
    await as.manager
      .put('/api/v1/menu/categories/order')
      .send({ categoryIds: all })
      .expect(400);
    expect(await list()).toEqual(before);
  });

  it('writes nothing when any part of the save fails', async () => {
    const before = await list();
    const spy = jest
      .spyOn(app.get(AuditService), 'record')
      .mockRejectedValue(new Error('audit down'));
    try {
      await save(500, before.map((c) => c.id).reverse());
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
    expect(await list()).toEqual(before);
  });

  it('refuses a save that started from an order another manager has replaced', async () => {
    const start = (await list()).map((c) => c.id);
    const first = [...start.slice(1), start[0]];
    const second = [...start].reverse();
    await save(200, first, 'manager', branchId, start);
    const late = await save(409, second, 'manager', branchId, start);
    expect(late.body.message).toMatch(/changed by someone else/);
    expect((await list()).map((c) => c.id)).toEqual(first);
    // Leaving out what the caller started from is refused too, so nothing can overwrite silently.
    await as.manager
      .put(`/api/v1/menu/categories/order?branchId=${branchId}`)
      .send({ categoryIds: second })
      .expect(400);
    // After reloading, the same change goes through.
    await save(200, second, 'manager', branchId, first);
    expect((await list()).map((c) => c.id)).toEqual(second);
  });

  it('handles saves and new categories arriving together without mixing or repeating positions', async () => {
    const all = (await list()).map((c) => c.id);
    const wanted = Array.from({ length: 8 }, (_, i) => [
      ...all.slice(i % all.length),
      ...all.slice(0, i % all.length),
    ]);
    const saves = await Promise.all(
      wanted.map((o) => save(null, o, 'manager', branchId, all)),
    );
    // One save wins whole. The others are told about it instead of overwriting it, except the one asking for no change.
    const won = saves.flatMap((r, i) => (r.status === 200 ? [wanted[i]] : []));
    expect(won.length).toBeGreaterThan(0);
    for (const r of saves) expect([200, 409]).toContain(r.status);
    const moved = won.filter((o) => o.join() !== all.join());
    expect(moved.length).toBeLessThanOrEqual(1);
    expect((await list()).map((c) => c.id)).toEqual(moved[0] ?? all);

    const mixed = await Promise.all([
      ...Array.from({ length: 6 }, (_, i) => add({ name: `Burst ${i}` })),
      save(null, all),
      save(null, [...all].reverse()),
    ]);
    expect(mixed.slice(0, 6).map((r) => r.status)).toEqual(Array(6).fill(201));
    // A save that lost the race to a new category is refused, not half applied.
    for (const r of mixed.slice(6)) expect([200, 409]).toContain(r.status);
    expect(await positions()).toHaveLength(all.length + 6);
    expectUnique(await positions());
  });

  it('survives a delete: old lists are refused, the rest keep their order and can be moved again', async () => {
    const before = await list();
    const gone = before.find((c) => c.name === 'Burst 3')!;
    await as.manager
      .delete(`/api/v1/menu/categories/${gone.id}?branchId=${branchId}`)
      .expect(200);
    const rest = before.filter((c) => c.id !== gone.id);
    expect(await list()).toEqual(rest);
    await save(
      409,
      before.map((c) => c.id),
    );
    await save(200, rest.map((c) => c.id).reverse());
    expect((await list()).map((c) => c.id)).toEqual(
      rest.map((c) => c.id).reverse(),
    );
    expect(await positions()).toEqual(rest.map((_, i) => i));
    const added = (await add({ name: 'After delete' }).expect(201)).body;
    expect((await list()).at(-1)!.id).toBe(added.id);
  });

  it('moves a long list with long names', async () => {
    await db.menuCategory.createMany({
      data: Array.from({ length: 150 }, (_, i) => ({
        branchId,
        name: `${i} ${'very long name '.repeat(6)}`.trim(),
        sortOrder: 1000 + i,
      })),
    });
    const reversed = (await list()).map((c) => c.id).reverse();
    await save(200, reversed);
    expect((await list()).map((c) => c.id)).toEqual(reversed);
    expect(await positions()).toEqual(reversed.map((_, i) => i));
  });

  it('the migration gives repeated positions a fixed order and changes nothing else', async () => {
    const sql = readFileSync(
      join(
        __dirname,
        '../prisma/migrations/20261222180000_menu_category_order_backfill/migration.sql',
      ),
      'utf8',
    );
    await db.menuCategory.updateMany({
      where: { branchId: sibling },
      data: { sortOrder: 0 },
    });
    await db.menuCategory.create({
      data: { branchId: sibling, name: 'Was moved', sortOrder: 7 },
    });
    const strip = async () =>
      (await db.menuCategory.findMany({ orderBy: { id: 'asc' } })).map((c) => ({
        ...c,
        sortOrder: undefined,
      }));
    const rowsBefore = await strip();
    const itemsBefore = await db.menuItem.findMany({ orderBy: { id: 'asc' } });
    const orderBefore = (await list(sibling)).map((c) => c.id);
    const mineBefore = await list();

    await db.$executeRawUnsafe(sql);
    const first = await list(sibling);
    expect(first.map((c) => c.id)).toEqual(orderBefore);
    expect(first.map((c) => c.sortOrder)).toEqual([0, 1, 2]);
    expect(await list()).toEqual(mineBefore);
    expect(await strip()).toEqual(rowsBefore);
    expect(await db.menuItem.findMany({ orderBy: { id: 'asc' } })).toEqual(
      itemsBefore,
    );
    await db.$executeRawUnsafe(sql);
    expect(await list(sibling)).toEqual(first);
  });
});
