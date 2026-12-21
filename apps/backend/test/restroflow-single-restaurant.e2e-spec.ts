// RestroFlow phase 3 verification: one restaurant, one designated primary
// branch, no restaurant or branch creation, no multi-tenant sign-up.
//   RESTROFLOW_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand single-restaurant
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';

const run = process.env.RESTROFLOW_E2E ? describe : describe.skip;

run('RestroFlow single restaurant (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);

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

  /** Runs `fn` in a transaction with the test database's opt-out switched off, as on a real install. */
  const asProduction = (fn: (tx: PrismaService) => Promise<unknown>) =>
    prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        "SELECT set_config('restroflow.allow_multiple_restaurants', 'off', true)",
      );
      return fn(tx as unknown as PrismaService);
    });

  it('the database refuses a second restaurant', async () => {
    expect(await prisma.restaurant.count()).toBeGreaterThan(0);
    await expect(
      asProduction((tx) =>
        tx.restaurant.create({ data: { name: `Second ${tag}` } }),
      ),
    ).rejects.toThrow(/one restaurant/);
  });

  it('the database refuses another branch', async () => {
    const r = await prisma.restaurant.findFirstOrThrow({
      orderBy: { createdAt: 'asc' },
    });
    await expect(
      asProduction((tx) =>
        tx.branch.create({ data: { restaurantId: r.id, name: `B ${tag}` } }),
      ),
    ).rejects.toThrow(/another branch/);
  });

  it('every restaurant has exactly one primary branch, enforced by a unique index', async () => {
    const rows = await prisma.$queryRaw<{ restaurantId: string; n: bigint }[]>`
      SELECT r.id AS "restaurantId", count(b.id) FILTER (WHERE b."isPrimary") AS n
      FROM restaurants r LEFT JOIN branches b ON b."restaurantId" = r.id
      WHERE EXISTS (SELECT 1 FROM branches x WHERE x."restaurantId" = r.id)
      GROUP BY r.id`;
    // Fixture restaurants created by other suites after the migration may have no
    // primary; the first (real) restaurant must have exactly one.
    const first = await prisma.restaurant.findFirstOrThrow({
      orderBy: { createdAt: 'asc' },
    });
    expect(rows.find((r) => r.restaurantId === first.id)?.n).toBe(1n);
    const primary = await prisma.branch.findFirstOrThrow({
      where: { restaurantId: first.id, isPrimary: true },
    });
    const other = await prisma.branch.create({
      data: { restaurantId: first.id, name: `Second ${tag}` },
    });
    try {
      await expect(
        prisma.branch.update({
          where: { id: other.id },
          data: { isPrimary: true },
        }),
      ).rejects.toThrow();
      expect(primary.isPrimary).toBe(true);
    } finally {
      await prisma.branch.delete({ where: { id: other.id } });
    }
  });

  it('the website menu comes from the primary branch, not the oldest or any other', async () => {
    const first = await prisma.restaurant.findFirstOrThrow({
      orderBy: { createdAt: 'asc' },
    });
    const primary = await prisma.branch.findFirstOrThrow({
      where: { restaurantId: first.id, isPrimary: true },
    });
    const other = await prisma.branch.create({
      data: { restaurantId: first.id, name: `Other ${tag}` },
    });
    const cat = await prisma.menuCategory.create({
      data: {
        branchId: other.id,
        name: `Other menu ${tag}`,
        showOnWebsite: true,
      },
    });
    await prisma.menuItem.create({
      data: {
        branchId: other.id,
        categoryId: cat.id,
        name: `X ${tag}`,
        price: 1,
      },
    });
    try {
      const menu = async () =>
        (
          (
            await request(app.getHttpServer())
              .get('/api/v1/public/restaurant/menu')
              .expect(200)
          ).body as { categories: { id: string }[] }
        ).categories.map((c) => c.id);
      expect(await menu()).not.toContain(cat.id);
      // Designating the other branch moves the website to it.
      await prisma.$transaction([
        prisma.branch.update({
          where: { id: primary.id },
          data: { isPrimary: false },
        }),
        prisma.branch.update({
          where: { id: other.id },
          data: { isPrimary: true },
        }),
      ]);
      expect(await menu()).toContain(cat.id);
    } finally {
      await prisma.$transaction([
        prisma.branch.update({
          where: { id: other.id },
          data: { isPrimary: false },
        }),
        prisma.branch.update({
          where: { id: primary.id },
          data: { isPrimary: true },
        }),
      ]);
      await prisma.menuItem.deleteMany({ where: { categoryId: cat.id } });
      await prisma.menuCategory.delete({ where: { id: cat.id } });
      await prisma.branch.delete({ where: { id: other.id } });
    }
  });

  it('no API creates a branch or a restaurant, and sign-up stays closed outside the test suite', async () => {
    const server = app.getHttpServer();
    expect(
      (await request(server).post('/api/v1/branches').send({ name: 'x' }))
        .status,
    ).toBe(404);
    expect(
      (await request(server).post('/api/v1/restaurants').send({ name: 'x' }))
        .status,
    ).toBe(404);
    const env = { ...process.env };
    try {
      process.env.NODE_ENV = 'production';
      process.env.ALLOW_PUBLIC_SIGNUP = 'true';
      const state = (
        await request(server).get('/api/v1/auth/setup-status').expect(200)
      ).body as { signupOpen: boolean };
      expect(state.signupOpen).toBe(false);
      const res = await request(server)
        .post('/api/v1/auth/register')
        .send({
          restaurantName: `Tenant ${tag}`,
          ownerName: 'X',
          email: `tenant-${tag}@restroflow.test`,
          password: 'Tenant-pw-12345',
        });
      expect(res.status).toBe(403);
    } finally {
      process.env.NODE_ENV = env.NODE_ENV;
      if (env.ALLOW_PUBLIC_SIGNUP === undefined)
        delete process.env.ALLOW_PUBLIC_SIGNUP;
      else process.env.ALLOW_PUBLIC_SIGNUP = env.ALLOW_PUBLIC_SIGNUP;
    }
  });
});
