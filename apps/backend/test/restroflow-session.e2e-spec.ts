/* eslint-disable @typescript-eslint/no-unsafe-member-access -- supertest bodies are untyped by design */
// RestroFlow phase 7 (Harsh, 2026-12-17): staff session security. Idle
// timeout, activity refresh, revocation on password change and deactivation,
// logout, paired-phone exemption.
//   RESTROFLOW_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand restroflow-session
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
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
type Claims = { sub: string; ms?: number; act?: number; exp: number };

run('RestroFlow phase 7 staff sessions (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let jwt: JwtService;
  const tag = randomUUID().slice(0, 8);
  const PW = 'Rf-session-e2e-pw-1';
  const BRANCH = 'demo-branch';
  const ids: Record<string, string> = {};
  const email = (k: string) => `rf-sess-${k}-${tag}@restroflow.test`;
  const savedIdle = process.env.STAFF_IDLE_TIMEOUT_MINUTES;

  const sessionCookie = (res: request.Response) => {
    const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
    const c = (raw ?? []).find((v) => v.startsWith('nodedr_session='));
    return c ? decodeURIComponent(c.split(';')[0].split('=')[1]) : undefined;
  };
  const login = async (k: string, password = PW) => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: email(k), password })
      .expect(201);
    return sessionCookie(res)!;
  };
  const as = (token: string) => ({
    get: (p: string) =>
      request(app.getHttpServer())
        .get(`/api/v1${p}`)
        .set('Cookie', `nodedr_session=${token}`),
    post: (p: string, body?: object) =>
      request(app.getHttpServer())
        .post(`/api/v1${p}`)
        .set('Cookie', `nodedr_session=${token}`)
        .send(body),
    patch: (p: string, body?: object) =>
      request(app.getHttpServer())
        .patch(`/api/v1${p}`)
        .set('Cookie', `nodedr_session=${token}`)
        .send(body),
  });

  beforeAll(async () => {
    delete process.env.STAFF_IDLE_TIMEOUT_MINUTES; // the safe default (30 min)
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
    jwt = app.get(JwtService);

    const branch = await prisma.branch.findUniqueOrThrow({
      where: { id: BRANCH },
    });
    const roles = Object.fromEntries(
      (
        await prisma.role.findMany({
          where: { restaurantId: branch.restaurantId },
          select: { id: true, name: true },
        })
      ).map((r) => [r.name, r.id]),
    );
    const hash = await bcrypt.hash(PW, 4);
    for (const [k, role] of [
      ['owner', 'OWNER'],
      ['manager', 'RESTAURANT_MANAGER'],
      ['cashier', 'CASHIER'],
      ['waiter', 'WAITER'],
    ]) {
      const u = await prisma.user.create({
        data: {
          restaurantId: branch.restaurantId,
          roleId: roles[role],
          name: `RF session ${k} ${tag}`,
          email: email(k),
          passwordHash: hash,
          branches: { create: [{ branchId: BRANCH }] },
        },
      });
      ids[k] = u.id;
    }
  });

  afterAll(async () => {
    // Leave the shared demo restaurant as we found it: other suites rely on
    // owner@demo.local being the only active owner.
    if (prisma && Object.keys(ids).length) {
      await prisma.user.updateMany({
        where: { id: { in: Object.values(ids) } },
        data: { isActive: false },
      });
    }
    if (savedIdle === undefined) delete process.env.STAFF_IDLE_TIMEOUT_MINUTES;
    else process.env.STAFF_IDLE_TIMEOUT_MINUTES = savedIdle;
    await app.close();
  });

  it('a browser sign-in carries an activity stamp and reports the idle limit', async () => {
    const token = await login('cashier');
    const claims = jwt.decode<Claims>(token);
    expect(typeof claims.act).toBe('number');
    expect(Math.abs(claims.act! - Date.now())).toBeLessThan(60_000);
    const me = await as(token).get('/auth/me').expect(200);
    expect(me.body.idleTimeoutMinutes).toBe(30);
    // The sign-in answer carries it too: the browser starts the timer without another /auth/me.
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: email('cashier'), password: PW })
      .expect(201);
    expect(res.body.idleTimeoutMinutes).toBe(30);
  });

  it('a session idle past the limit is refused everywhere, with a clear code', async () => {
    const now = Date.now();
    const idle = await jwt.signAsync({
      sub: ids.cashier,
      ms: now - 40 * 60_000,
      act: now - 31 * 60_000,
    });
    const me = await as(idle).get('/auth/me').expect(401);
    expect(me.body.code).toBe('SESSION_IDLE');
    await as(idle).get(`/orders?branchId=${BRANCH}`).expect(401);
    // Activity cannot revive it.
    await as(idle).post('/auth/activity').expect(401);
  });

  it('just inside the limit still works', async () => {
    const now = Date.now();
    const ok = await jwt.signAsync({
      sub: ids.cashier,
      ms: now - 40 * 60_000,
      act: now - 29 * 60_000,
    });
    await as(ok).get('/auth/me').expect(200);
  });

  it('activity refreshes the stamp but keeps the issue time and the absolute expiry', async () => {
    const now = Date.now();
    const old = await jwt.signAsync(
      { sub: ids.cashier, ms: now - 20 * 60_000, act: now - 20 * 60_000 },
      { expiresIn: 3600 },
    );
    const before = jwt.decode<Claims>(old);
    const res = await as(old).post('/auth/activity').expect(201);
    expect(res.body.idleTimeoutMinutes).toBe(30);
    const fresh = sessionCookie(res)!;
    const after = jwt.decode<Claims>(fresh);
    expect(after.act! - before.act!).toBeGreaterThan(19 * 60_000);
    expect(after.ms).toBe(before.ms);
    expect(Math.abs(after.exp - before.exp)).toBeLessThanOrEqual(1);
    await as(fresh).get('/auth/me').expect(200);
  });

  it('a paired phone session (no activity stamp) is not timed out', async () => {
    const phone = await jwt.signAsync({
      sub: ids.waiter,
      did: `rf-phone-${tag}`,
      ms: Date.now() - 5 * 3600_000,
    });
    await as(phone).get('/auth/me').expect(200);
    const res = await as(phone).post('/auth/activity').expect(201);
    expect(sessionCookie(res)).toBeUndefined(); // nothing to extend
  });

  it('the setting is read live; 0 turns the timeout off', async () => {
    const now = Date.now();
    const idle = await jwt.signAsync({
      sub: ids.cashier,
      ms: now - 90 * 60_000,
      act: now - 90 * 60_000,
    });
    process.env.STAFF_IDLE_TIMEOUT_MINUTES = '0';
    await as(idle).get('/auth/me').expect(200);
    process.env.STAFF_IDLE_TIMEOUT_MINUTES = '120';
    await as(idle).get('/auth/me').expect(200);
    process.env.STAFF_IDLE_TIMEOUT_MINUTES = '60';
    await as(idle).get('/auth/me').expect(401);
    delete process.env.STAFF_IDLE_TIMEOUT_MINUTES;
  });

  it('changing my password signs out my other sessions but keeps this one', async () => {
    const other = await login('waiter');
    const here = await login('waiter');
    const res = await as(here)
      .post('/auth/change-password', {
        currentPassword: PW,
        newPassword: 'Rf-session-new-pw-2',
      })
      .expect(201);
    const renewed = sessionCookie(res)!;
    await as(other).get('/auth/me').expect(401);
    await as(here).get('/auth/me').expect(401);
    await as(renewed).get('/auth/me').expect(200);
  });

  it("a manager resetting someone's password ends that person's sessions", async () => {
    const mgr = await login('manager');
    const cashier = await login('cashier');
    await as(mgr)
      .patch(`/users/${ids.cashier}`, { password: 'Rf-session-reset-pw-3' })
      .expect(200);
    await as(cashier).get('/auth/me').expect(401);
    await login('cashier', 'Rf-session-reset-pw-3');
  });

  it('deactivating an account ends its sessions at once', async () => {
    const mgr = await login('manager');
    const cashier = await login('cashier', 'Rf-session-reset-pw-3');
    await as(mgr)
      .patch(`/users/${ids.cashier}`, { isActive: false })
      .expect(200);
    await as(cashier).get('/auth/me').expect(401);
    await as(cashier).post('/auth/activity').expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: email('cashier'), password: 'Rf-session-reset-pw-3' })
      .expect(401);
  });

  it('only the owner can turn off QR table sessions, and every change is audited', async () => {
    const path = '/inventory/manufacturing/settings';
    const mgr = await login('manager');
    await as(mgr).patch(path, { requireTableSession: false }).expect(403);
    const owner = await login('owner');
    const off = await as(owner)
      .patch(path, { requireTableSession: false })
      .expect(200);
    expect(off.body.requireTableSession).toBe(false);
    await as(owner).patch(path, { requireTableSession: true }).expect(200);
    const logs = await prisma.auditLog.findMany({
      where: {
        userId: ids.owner,
        action: 'security.table_session_requirement_changed',
      },
      orderBy: { createdAt: 'asc' },
    });
    expect(logs.map((l) => l.metadata)).toEqual([
      { from: true, to: false },
      { from: false, to: true },
    ]);
  });

  it('logout clears the cookie and ends that session only', async () => {
    const other = await login('manager');
    const mgr = await login('manager');
    const res = await as(mgr).post('/auth/logout').expect(201);
    const raw = (res.headers['set-cookie'] as unknown as string[]).join(';');
    expect(raw).toMatch(/nodedr_session=;/);
    expect(raw).toMatch(/Expires=Thu, 01 Jan 1970/);
    // A copied cookie is refused from now on.
    await as(mgr).get('/auth/me').expect(401);
    await as(mgr).post('/auth/activity').expect(401);
    await as(other).get('/auth/me').expect(200);
    await as(mgr).post('/auth/logout').expect(201);
  });

  it('keeps independent per-tab slot sessions isolated for Owner, Cashier, Manager and Waiter', async () => {
    const ownerSlot = 'aaaaaaaaaaaaaaaaaaaaaaaa';
    const cashierSlot = 'bbbbbbbbbbbbbbbbbbbbbbbb';
    const managerSlot = 'cccccccccccccccccccccccc';
    const waiterSlot = 'dddddddddddddddddddddddd';
    const loginSlot = async (k: string, slot: string, password = PW) => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-RestroFlow-Session-Slot', slot)
        .send({ email: email(k), password })
        .expect(201);
      const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
      const name = `nodedr_session_s_${slot}=`;
      const hit = (raw ?? []).find((v) => v.startsWith(name));
      expect(hit).toBeDefined();
      expect(hit).toMatch(/HttpOnly/i);
      return decodeURIComponent(hit!.split(';')[0].slice(name.length));
    };

    const ownerTok = await loginSlot('owner', ownerSlot);
    const managerTok = await loginSlot('manager', managerSlot);
    // This account's password was changed by an earlier test.
    const waiterTok = await loginSlot(
      'waiter',
      waiterSlot,
      'Rf-session-new-pw-2',
    );
    const jar = [
      `nodedr_session_s_${ownerSlot}=${ownerTok}`,
      `nodedr_session_s_${managerSlot}=${managerTok}`,
      `nodedr_session_s_${waiterSlot}=${waiterTok}`,
    ].join('; ');

    // Same Cookie jar serves different roles strictly by validated slot header.
    const meOwner = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', jar)
      .set('X-RestroFlow-Session-Slot', ownerSlot)
      .expect(200);
    expect(meOwner.body.user.roleName).toBe('OWNER');

    const meMgr = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', jar)
      .set('X-RestroFlow-Session-Slot', managerSlot)
      .expect(200);
    expect(meMgr.body.user.roleName).toBe('RESTAURANT_MANAGER');

    const meWaiter = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', jar)
      .set('X-RestroFlow-Session-Slot', waiterSlot)
      .expect(200);
    expect(meWaiter.body.user.roleName).toBe('WAITER');

    // Missing or invalid slot never falls back to another tab's cookie.
    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', jar)
      .set('X-RestroFlow-Session-Slot', cashierSlot)
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', jar)
      .set('X-RestroFlow-Session-Slot', 'nodedr_session')
      .expect(400);

    // RBAC remains enforced per slot.
    await request(app.getHttpServer())
      .patch('/api/v1/inventory/manufacturing/settings')
      .set('Cookie', jar)
      .set('X-RestroFlow-Session-Slot', managerSlot)
      .send({ requireTableSession: false })
      .expect(403);

    // Logging out Manager clears only Manager's slot cookie; Owner remains valid.
    const out = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Cookie', jar)
      .set('X-RestroFlow-Session-Slot', managerSlot)
      .expect(201);
    expect(
      (out.headers['set-cookie'] as unknown as string[]).join(';'),
    ).toContain(`nodedr_session_s_${managerSlot}=;`);
    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', jar)
      .set('X-RestroFlow-Session-Slot', ownerSlot)
      .expect(200);
  });
});
