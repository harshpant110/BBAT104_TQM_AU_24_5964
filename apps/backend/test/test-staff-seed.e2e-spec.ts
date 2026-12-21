// RestroFlow test-staff seed: one individual login per staff role, attached to
// the restaurant that already exists. Runs against a seeded database.
//   TEST_STAFF_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand test-staff-seed
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { seedTestStaff, TEST_STAFF } from './../prisma/test-staff';

interface LoginBody {
  user: { id: string; roleName: string; permissions: string[] };
}

const run = process.env.TEST_STAFF_E2E ? describe : describe.skip;

run('RestroFlow test staff seed (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const password = 'Rf-e2e-test-staff-pw-1';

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
  });

  afterAll(async () => {
    await app?.close();
  });

  it('refuses to run with NODE_ENV=production unless explicitly allowed', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await expect(seedTestStaff(prisma, { password })).rejects.toThrow(
        /production/,
      );
    } finally {
      process.env.NODE_ENV = previous;
    }
  });

  it('creates one account per role with two separate waiters, idempotently', async () => {
    const first = await seedTestStaff(prisma, {
      password,
      resetExisting: true,
    });
    expect(first.staff).toHaveLength(TEST_STAFF.length);
    const restaurant = await prisma.restaurant.findFirst({
      orderBy: { createdAt: 'asc' },
    });
    expect(first.restaurantId).toBe(restaurant!.id);

    const waiters = first.staff.filter((s) => s.roleName === 'WAITER');
    expect(waiters).toHaveLength(2);
    expect(new Set(waiters.map((w) => w.userId)).size).toBe(2);

    // Running again changes nothing and creates no duplicates.
    const second = await seedTestStaff(prisma, { password });
    expect(second.staff.every((s) => !s.created)).toBe(true);
    expect(second.staff.map((s) => s.userId)).toEqual(
      first.staff.map((s) => s.userId),
    );
    const restaurantCount = await prisma.restaurant.count();
    expect(restaurantCount).toBeGreaterThan(0);
    for (const spec of TEST_STAFF) {
      expect(
        await prisma.user.count({
          where: { restaurantId: first.restaurantId, email: spec.email },
        }),
      ).toBe(1);
    }
  });

  it.each(TEST_STAFF.map((s) => [s.key, s.email, s.roleName]))(
    '%s can sign in and gets their own identity and role',
    async (_key, email, roleName) => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password })
        .expect(201);
      const body = res.body as LoginBody;
      expect(body.user.roleName).toBe(roleName);
      const user = await prisma.user.findFirst({ where: { email } });
      expect(body.user.id).toBe(user!.id);
    },
  );

  it('waiters do not hold staff or role management permissions', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'waiter1@restroflow.test', password })
      .expect(201);
    const perms = (res.body as LoginBody).user.permissions;
    expect(perms).not.toContain('staff.manage');
    expect(perms).not.toContain('roles.manage');
  });
});
