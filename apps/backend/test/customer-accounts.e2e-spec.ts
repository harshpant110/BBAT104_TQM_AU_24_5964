/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- supertest bodies are untyped by design */
// Website customer accounts against a real Postgres: sign-up, sign-in, sessions, reset, and the wall to staff.
//   CUSTOMER_ACCOUNTS_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand customer-accounts
import { randomInt, randomUUID } from 'crypto';
import { INestApplication } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { CustomersService } from './../src/modules/customers/customers.service';
import { EmailService } from './../src/modules/email/email.service';
import { PrismaService } from './../src/prisma/prisma.service';

const run = process.env.CUSTOMER_ACCOUNTS_E2E ? describe : describe.skip;
const PASS = 'Saffron-Rice-9';
const tag = randomUUID().slice(0, 8);
const newPhone = () => `9${randomInt(100_000_000, 999_999_999)}`;

run('Customer accounts (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mailOn = true;
  let mailbox: { to: string; text: string }[] = [];
  const agent = () => request.agent(app.getHttpServer());
  const c = (path: string) => `/api/v1/customer/${path}`;
  const signUp = (body: object, a = agent()) =>
    a
      .post(c('register'))
      .send({ name: 'Asha Rao', password: PASS, acceptTerms: true, ...body });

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
      .overrideProvider(EmailService)
      .useValue({
        isConfigured: () => mailOn,
        send: (m: { to: string; text: string }) => {
          mailbox.push(m);
          return Promise.resolve();
        },
      })
      .compile();
    app = mod.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api', { exclude: [] });
    await app.init();
    prisma = app.get(PrismaService);
  });
  afterAll(() => app?.close());

  it('signs up with a mobile number, stays signed in, and never stores the password', async () => {
    const phone = newPhone();
    const a = agent();
    const res = await signUp({ phone: `+91 ${phone}` }, a).expect(201);
    expect(res.body).toEqual({
      name: 'Asha Rao',
      email: null,
      phone: `+91${phone}`,
      memberSince: expect.any(String),
    });
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/^restroflow_guest=[a-f0-9]{64};/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect((await a.get(c('me')).expect(200)).body.name).toBe('Asha Rao');

    const row = await prisma.customerAccount.findFirstOrThrow({
      where: { phoneKey: phone },
      include: { customer: true, sessions: true },
    });
    expect(row.passwordHash).toMatch(/^\$2[aby]\$12\$/);
    expect(row.customer.marketingOptOut).toBe(true);
    // Neither the password nor the session token can be read back from the database.
    expect(JSON.stringify(row)).not.toContain(PASS);
    expect(cookie).not.toContain(row.sessions[0].tokenHash);
  });

  it('refuses incomplete or unsafe sign-ups', async () => {
    const bad = [
      { phone: undefined }, // nothing to sign in with
      { phone: '123' },
      { email: 'not-an-email' },
      { phone: newPhone(), password: 'short' },
      { phone: newPhone(), name: '' },
      { phone: newPhone(), acceptTerms: false },
      { phone: newPhone(), acceptTerms: undefined },
      // A role, a permission or a staff flag is refused, not ignored.
      { phone: newPhone(), roleId: 'x' },
      { phone: newPhone(), permissions: ['settings.manage'] },
      { phone: newPhone(), customerId: 'x' },
    ];
    for (const body of bad) await signUp(body).expect(400);
  });

  it('keeps one account per email and per mobile number, also when two arrive together', async () => {
    const email = `one-${tag}@example.com`;
    const phone = newPhone();
    await signUp({ email, phone }).expect(201);
    const again = await signUp({ email: email.toUpperCase() }).expect(409);
    expect(again.body.code).toBe('ACCOUNT_EXISTS');
    await signUp({ phone: `0${phone}` }).expect(409);

    const racePhone = newPhone();
    const both = await Promise.all([
      signUp({ phone: racePhone }),
      signUp({ phone: racePhone }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('never attaches or reveals a profile the restaurant already has for that number', async () => {
    const phone = newPhone();
    const existing = await prisma.customer.create({
      data: {
        branchId: 'demo-branch',
        name: 'Known Guest',
        phone,
        phoneKey: phone,
        notes: 'private note',
        loyaltyPoints: 500,
      },
    });
    const res = await signUp({ phone, name: 'Somebody Else' }).expect(201);
    expect(JSON.stringify(res.body)).not.toMatch(/Known|private|500/);
    const account = await prisma.customerAccount.findFirstOrThrow({
      where: { phoneKey: phone },
      include: { customer: true },
    });
    expect(account.customerId).not.toBe(existing.id);
    expect(account.customer.phone).toBeNull();
    expect(
      await prisma.customer.findUniqueOrThrow({ where: { id: existing.id } }),
    ).toEqual(existing);
  });

  it('signs in by email or mobile, answers every wrong login alike, and locks after many tries', async () => {
    const email = `login-${tag}@example.com`;
    const phone = newPhone();
    await signUp({ email, phone }).expect(201);
    for (const identifier of [email, ` ${email.toUpperCase()} `, phone]) {
      const a = agent();
      await a.post(c('login')).send({ identifier, password: PASS }).expect(200);
      await a.get(c('me')).expect(200);
    }
    const wrong = await agent()
      .post(c('login'))
      .send({ identifier: email, password: 'nope-nope' })
      .expect(401);
    const unknown = await agent()
      .post(c('login'))
      .send({ identifier: `nobody-${tag}@example.com`, password: 'nope-nope' })
      .expect(401);
    expect(wrong.body).toEqual(unknown.body);

    for (let i = 0; i < 9; i++)
      await agent()
        .post(c('login'))
        .send({ identifier: email, password: 'nope-nope' });
    // Even the right password waits now.
    await agent()
      .post(c('login'))
      .send({ identifier: phone, password: PASS })
      .expect(429);
  });

  it('signing out ends that session only; an old or made-up cookie is refused', async () => {
    const phone = newPhone();
    const one = agent();
    const res = await signUp({ phone }, one).expect(201);
    const stolen = String(res.headers['set-cookie']).split(';')[0];
    const two = agent();
    await two
      .post(c('login'))
      .send({ identifier: phone, password: PASS })
      .expect(200);
    await one.post(c('logout')).expect(200);
    await one.get(c('me')).expect(401);
    const http = request(app.getHttpServer());
    await http.get(c('me')).set('Cookie', stolen).expect(401);
    await http
      .get(c('me'))
      .set('Cookie', `restroflow_guest=${'a'.repeat(64)}`)
      .expect(401);
    await two.get(c('me')).expect(200);
    // The website asks who is signed in on every page: signed out is an answer, not an error.
    expect((await one.get(c('session')).expect(200)).body).toEqual({
      customer: null,
    });
    expect(
      (await two.get(c('session')).expect(200)).body.customer.name,
    ).toBeTruthy();
    await prisma.customerSession.updateMany({
      where: { account: { phoneKey: phone } },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await two.get(c('me')).expect(401);
  });

  it('a new visitor and a signed-in staff browser are both nobody on the website', async () => {
    const staff = agent();
    await staff
      .post('/api/v1/auth/login')
      .send({ email: 'owner@demo.local', password: 'Password123!' })
      .expect(201);
    for (const visitor of [agent(), staff]) {
      const res = await visitor.get(c('session')).expect(200);
      expect(res.body).toEqual({ customer: null });
      expect(res.headers['set-cookie']).toBeUndefined();
      const site = await visitor.get('/api/v1/public/restaurant').expect(200);
      expect(site.headers['set-cookie']).toBeUndefined();
      expect(JSON.stringify(site.body)).not.toContain('owner@demo.local');
    }
  });

  it('the sign-in ends with the browser unless the person asks to be remembered', async () => {
    const phone = newPhone();
    const DAY = 86_400_000;
    const cookieOf = (res: { headers: Record<string, unknown> }) =>
      String(res.headers['set-cookie']);
    const lasts = async () =>
      (
        await prisma.customerSession.findFirstOrThrow({
          where: { account: { phoneKey: phone } },
          orderBy: { createdAt: 'desc' },
        })
      ).expiresAt.getTime() - Date.now();

    expect(cookieOf(await signUp({ phone }).expect(201))).not.toMatch(
      /Max-Age|Expires/i,
    );
    expect(await lasts()).toBeLessThan(DAY);
    const login = (remember?: boolean) =>
      agent()
        .post(c('login'))
        .send({ identifier: phone, password: PASS, remember })
        .expect(200);
    expect(cookieOf(await login())).not.toMatch(/Max-Age|Expires/i);
    expect(cookieOf(await login(true))).toMatch(/Max-Age=1209600/);
    expect(await lasts()).toBeGreaterThan(13 * DAY);
    // The cookie name used before, remembered without being asked, no longer signs anyone in.
    const token = cookieOf(await login(true))
      .split(';')[0]
      .split('=')[1];
    await request(app.getHttpServer())
      .get(c('me'))
      .set('Cookie', `restroflow_customer=${token}`)
      .expect(401);
  });

  it('customers and staff cannot use each other’s sessions, and both work in one browser', async () => {
    const a = agent();
    await signUp({ phone: newPhone() }, a).expect(201);
    for (const path of ['auth/me', 'orders?branchId=demo-branch', 'users'])
      await a.get(`/api/v1/${path}`).expect(401);
    const customerToken = String(
      (
        await a
          .post(c('change-password'))
          .send({ currentPassword: PASS, newPassword: `${PASS}!` })
          .expect(200)
      ).headers['set-cookie'],
    )
      .split(';')[0]
      .split('=')[1];
    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', `nodedr_session=${customerToken}`)
      .expect(401);

    const login = await a
      .post('/api/v1/auth/login')
      .send({ email: 'owner@demo.local', password: 'Password123!' })
      .expect(201);
    const staffToken = String(login.headers['set-cookie'])
      .split(';')[0]
      .split('=')[1];
    await request(app.getHttpServer())
      .get(c('me'))
      .set('Cookie', `restroflow_guest=${staffToken}`)
      .expect(401);
    // Same browser, both signed in; signing the customer out leaves the staff session alone.
    await a.get(c('me')).expect(200);
    await a.get('/api/v1/auth/me').expect(200);
    await a.post(c('logout')).expect(200);
    await a.get('/api/v1/auth/me').expect(200);
  });

  it('edits only the own profile; sign-in details need the password', async () => {
    const phone = newPhone();
    const a = agent();
    await signUp({ phone }, a).expect(201);
    const other = newPhone();
    await signUp({ phone: other }).expect(201);
    expect(
      (await a.patch(c('me')).send({ name: 'Asha R', phone }).expect(200)).body
        .name,
    ).toBe('Asha R');
    const email = `new-${tag}@example.com`;
    expect(
      (
        await a
          .patch(c('me'))
          .send({ name: 'Asha R', phone, email })
          .expect(400)
      ).body.code,
    ).toBe('PASSWORD_REQUIRED');
    await a
      .patch(c('me'))
      .send({ name: 'Asha R', phone, email, currentPassword: 'wrong-one' })
      .expect(400);
    await a
      .patch(c('me'))
      .send({ name: 'Asha R', phone, email, currentPassword: PASS })
      .expect(200);
    await a
      .patch(c('me'))
      .send({ name: 'Asha R', phone: other, currentPassword: PASS })
      .expect(409);
    await a
      .patch(c('me'))
      .send({ name: 'Asha R', phone, isActive: true })
      .expect(400);
    await a.patch(c('me')).send({ name: 'Asha R' }).expect(400); // nothing left to sign in with
    await request(app.getHttpServer())
      .patch(c('me'))
      .send({ name: 'X Y', phone })
      .expect(401);
  });

  it('a new password signs the other browsers out', async () => {
    const phone = newPhone();
    const one = agent();
    await signUp({ phone }, one).expect(201);
    const two = agent();
    await two
      .post(c('login'))
      .send({ identifier: phone, password: PASS })
      .expect(200);
    await one
      .post(c('change-password'))
      .send({ currentPassword: 'wrong-one', newPassword: 'Another-Pass-1' })
      .expect(400);
    await one
      .post(c('change-password'))
      .send({ currentPassword: PASS, newPassword: 'Another-Pass-1' })
      .expect(200);
    await one.get(c('me')).expect(200);
    await two.get(c('me')).expect(401);
  });

  it('resets a forgotten password with a one-time emailed link', async () => {
    const email = `reset-${tag}@example.com`;
    const a = agent();
    await signUp({ email }, a).expect(201);
    mailbox = [];
    const known = await agent().post(c('forgot-password')).send({ email });
    const unknown = await agent()
      .post(c('forgot-password'))
      .send({ email: `nobody-${tag}@example.com` });
    expect([known.status, known.body]).toEqual([unknown.status, unknown.body]);
    expect(known.status).toBe(200);
    expect(mailbox).toHaveLength(1);
    expect(mailbox[0].to).toBe(email);
    // Asking again at once does not send a second email.
    await agent().post(c('forgot-password')).send({ email }).expect(200);
    expect(mailbox).toHaveLength(1);

    const token = /\/account\/reset#([a-f0-9]{64})/.exec(mailbox[0].text)![1];
    const row = await prisma.customerAccount.findFirstOrThrow({
      where: { email },
    });
    expect(row.resetTokenHash).not.toBe(token);
    await agent()
      .post(c('reset-password'))
      .send({ token: 'b'.repeat(64), password: 'Brand-New-Pass' })
      .expect(401);
    await agent()
      .post(c('reset-password'))
      .send({ token, password: 'Brand-New-Pass' })
      .expect(200);
    await agent()
      .post(c('reset-password'))
      .send({ token, password: 'Brand-New-Pass-2' })
      .expect(401);
    await a.get(c('me')).expect(401); // the old session is over
    await agent()
      .post(c('login'))
      .send({ identifier: email, password: 'Brand-New-Pass' })
      .expect(200);
  });

  it('refuses an expired reset link, and says so when email is not set up', async () => {
    const email = `late-${tag}@example.com`;
    await signUp({ email }).expect(201);
    mailbox = [];
    await agent().post(c('forgot-password')).send({ email }).expect(200);
    const token = /#([a-f0-9]{64})/.exec(mailbox[0].text)![1];
    await prisma.customerAccount.updateMany({
      where: { email },
      data: { resetExpiresAt: new Date(Date.now() - 1000) },
    });
    await agent()
      .post(c('reset-password'))
      .send({ token, password: 'Brand-New-Pass' })
      .expect(401);
    mailOn = false;
    const off = await agent()
      .post(c('forgot-password'))
      .send({ email })
      .expect(503);
    mailOn = true;
    expect(off.body.code).toBe('EMAIL_NOT_CONFIGURED');
  });

  it('a switched-off account cannot sign in, and a merge moves the sign-in to the surviving profile', async () => {
    const phone = newPhone();
    const a = agent();
    await signUp({ phone }, a).expect(201);
    const account = await prisma.customerAccount.findFirstOrThrow({
      where: { phoneKey: phone },
    });
    const survivor = await prisma.customer.create({
      data: { branchId: 'demo-branch', name: `Survivor ${tag}` },
    });
    const owner = await prisma.user.findFirstOrThrow({
      where: { email: 'owner@demo.local' },
    });
    await app.get(CustomersService).mergeCustomers('demo-branch', owner.id, {
      survivorId: survivor.id,
      duplicateId: account.customerId,
    });
    expect((await a.get(c('me')).expect(200)).body.name).toBe(
      `Survivor ${tag}`,
    );
    await prisma.customerAccount.update({
      where: { id: account.id },
      data: { isActive: false },
    });
    await a.get(c('me')).expect(401);
    await agent()
      .post(c('login'))
      .send({ identifier: phone, password: PASS })
      .expect(401);
  });
});
