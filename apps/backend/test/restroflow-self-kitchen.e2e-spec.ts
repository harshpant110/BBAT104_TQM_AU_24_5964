/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- supertest bodies are untyped by design */
// RestroFlow phase 9: kitchen marks dishes unavailable (KIT-016) and every staff member edits
// their own basic profile (ALL-006).
//   RESTROFLOW_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand restroflow-self-kitchen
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

run('RestroFlow phase 9 kitchen availability and own profile (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const PW = 'Rf-self-e2e-pw-1';
  const BRANCH = 'demo-branch';
  const q = `?branchId=${BRANCH}`;
  const as: Record<string, Agent> = {};
  const ids: Record<string, string> = {};
  let item = '';

  const call = (
    who: string,
    method: 'get' | 'post' | 'patch',
    path: string,
    body?: object,
  ) => as[who][method](`/api/v1${path}`).send(body);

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
      ['manager', 'RESTAURANT_MANAGER'],
      ['kitchen', 'KITCHEN_STAFF'],
      ['waiter', 'WAITER'],
      ['cashier', 'CASHIER'],
    ]) {
      const u = await prisma.user.create({
        data: {
          restaurantId,
          roleId: roles[role],
          name: `RF ${key} ${tag}`,
          email: `rf-self-${key}-${tag}@restroflow.test`,
          phone: null,
          passwordHash: hash,
          branches: { create: [{ branchId: BRANCH }] },
        },
      });
      ids[key] = u.id;
      as[key] = request.agent(app.getHttpServer());
      await as[key]
        .post('/api/v1/auth/login')
        .send({ email: `rf-self-${key}-${tag}@restroflow.test`, password: PW })
        .expect(201);
    }
    const cats = (
      await call('manager', 'get', `/menu/categories${q}`).expect(200)
    ).body;
    item = (
      await call('manager', 'post', `/menu/items${q}`, {
        categoryId: cats[0].id,
        name: `Kitchen dish ${tag}`,
        price: 123,
        taxRatePercent: 0,
      }).expect(201)
    ).body.id;
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.menuItem.updateMany({
        where: { id: item },
        data: { isActive: false, pausedUntil: null },
      });
      await prisma.user.updateMany({
        where: { id: { in: Object.values(ids) } },
        data: { isActive: false },
      });
    }
    await app?.close();
  });

  it('the kitchen lists dishes without prices and pauses and resumes one, audited', async () => {
    const list = (
      await call('kitchen', 'get', `/menu/kitchen/availability${q}`).expect(200)
    ).body as Record<string, unknown>[];
    const dish = list.find((d) => d.id === item);
    expect(dish).toBeDefined();
    expect(Object.keys(dish!).sort()).toEqual(
      ['category', 'id', 'name', 'pausedUntil'].sort(),
    );
    // Kitchen still cannot edit the menu or use the manager pause.
    expect(
      (
        await call('kitchen', 'patch', `/menu/items/${item}/pause${q}`, {
          minutes: 30,
        })
      ).status,
    ).toBe(403);
    expect((await call('kitchen', 'get', `/menu/items${q}`)).status).toBe(403);
    // Waiters and cashiers may not mark dishes unavailable.
    for (const who of ['waiter', 'cashier']) {
      expect(
        (await call(who, 'get', `/menu/kitchen/availability${q}`)).status,
      ).toBe(403);
      expect(
        (
          await call(who, 'patch', `/menu/kitchen/items/${item}/pause${q}`, {
            minutes: 30,
          })
        ).status,
      ).toBe(403);
    }
    const paused = (
      await call('kitchen', 'patch', `/menu/kitchen/items/${item}/pause${q}`, {
        minutes: 60,
      }).expect(200)
    ).body;
    expect(Object.keys(paused).sort()).toEqual(['id', 'pausedUntil']);
    expect(new Date(paused.pausedUntil).getTime()).toBeGreaterThan(Date.now());
    // Bad input is refused; an unknown dish is 404.
    await call('kitchen', 'patch', `/menu/kitchen/items/${item}/pause${q}`, {
      minutes: 0,
    }).expect(400);
    await call('kitchen', 'patch', `/menu/kitchen/items/nope/pause${q}`, {
      minutes: 5,
    }).expect(404);
    await call('kitchen', 'patch', `/menu/kitchen/items/${item}/pause${q}`, {
      resume: true,
    }).expect(200);
    const logs = await prisma.auditLog.findMany({
      where: { entity: 'MenuItem', entityId: item, userId: ids.kitchen },
      select: { action: true },
    });
    expect(logs.map((l) => l.action).sort()).toEqual([
      'menu_item.paused',
      'menu_item.resumed',
    ]);
    expect(
      (await prisma.menuItem.findUniqueOrThrow({ where: { id: item } }))
        .pausedUntil,
    ).toBeNull();
  });

  it('anyone edits their own name and phone; email and other fields are refused; audited', async () => {
    const before = (await call('waiter', 'get', '/auth/profile').expect(200))
      .body;
    expect(before).toEqual({
      id: ids.waiter,
      name: `RF waiter ${tag}`,
      email: `rf-self-waiter-${tag}@restroflow.test`,
      phone: null,
      themePreference: 'midnight-dark',
    });
    await call('waiter', 'patch', '/auth/profile', {
      name: 'x',
      email: 'other@restroflow.test',
    }).expect(400);
    await call('waiter', 'patch', '/auth/profile', {
      name: 'x',
      roleId: 'anything',
    }).expect(400);
    await call('waiter', 'patch', '/auth/profile', { name: '   ' }).expect(400);
    const after = (
      await call('waiter', 'patch', '/auth/profile', {
        name: `  RF waiter renamed ${tag} `,
        phone: '+91 98765 43210',
      }).expect(200)
    ).body;
    expect(after).toMatchObject({
      name: `RF waiter renamed ${tag}`,
      phone: '+91 98765 43210',
      email: `rf-self-waiter-${tag}@restroflow.test`,
    });
    const me = (await call('waiter', 'get', '/auth/me').expect(200)).body;
    expect(me.user.name).toBe(`RF waiter renamed ${tag}`);
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'user.profile_updated', entityId: ids.waiter },
    });
    expect(log.metadata).toEqual({ self: true, changed: ['name', 'phone'] });
    // Clearing the phone works; nobody else's profile changes.
    await call('waiter', 'patch', '/auth/profile', {
      name: `RF waiter renamed ${tag}`,
      phone: null,
    }).expect(200);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: ids.cashier } }))
        .name,
    ).toBe(`RF cashier ${tag}`);
    // Signed out: 401.
    await request(app.getHttpServer())
      .patch('/api/v1/auth/profile')
      .send({ name: 'x' })
      .expect(401);
  });
});
