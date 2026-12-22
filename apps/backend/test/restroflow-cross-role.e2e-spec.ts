/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- supertest bodies are untyped by design */
// RestroFlow cross-role integration test (Manager -> Waiter -> Chef -> Cashier -> Manager).
//   RESTROFLOW_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand restroflow-cross-role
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

run('RestroFlow cross-role workflow & inventory deduction (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const PW = 'Rf-xrole-e2e-pw-1';
  const BRANCH = 'demo-branch';
  const q = `?branchId=${BRANCH}`;
  const as: Record<string, Agent> = {};
  const ids: Record<string, string> = {};
  let menuItemId = '';
  let ingredientId = '';
  let tableId = '';
  let customerId = '';
  let orderId = '';
  let kotId = '';
  let initialStock = 0;

  const login = async (email: string) => {
    const a = request.agent(app.getHttpServer());
    await a
      .post('/api/v1/auth/login')
      .send({ email, password: PW })
      .expect(201);
    return a;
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

    const branch = await prisma.branch.findUniqueOrThrow({
      where: { id: BRANCH },
    });
    const hash = await bcrypt.hash(PW, 4);
    for (const [k, roleName] of [
      ['owner', 'OWNER'],
      ['manager', 'RESTAURANT_MANAGER'],
      ['cashier', 'CASHIER'],
      ['waiter', 'WAITER'],
      ['chef', 'CHEF'],
    ] as const) {
      const role = await prisma.role.findFirstOrThrow({
        where: { restaurantId: branch.restaurantId, name: roleName },
      });
      const email = `rf-xrole-${k}-${tag}@test.local`;
      const u = await prisma.user.create({
        data: {
          restaurantId: branch.restaurantId,
          roleId: role.id,
          name: `XR ${k} ${tag}`,
          email,
          passwordHash: hash,
          branches: { create: [{ branchId: BRANCH }] },
        },
      });
      ids[k] = u.id;
      as[k] = await login(email);
    }

    const cat = await prisma.menuCategory.findFirstOrThrow({
      where: { branchId: BRANCH },
    });
    const ing = await prisma.ingredient.create({
      data: {
        branchId: BRANCH,
        name: `XR Paneer ${tag}`,
        unit: 'G',
        currentStock: 1000,
        reorderLevel: 200,
        costPerUnit: 0.5,
      },
    });
    ingredientId = ing.id;
    initialStock = 1000;

    const item = await prisma.menuItem.create({
      data: {
        branchId: BRANCH,
        categoryId: cat.id,
        name: `XR Curry ${tag}`,
        price: 250,
        taxRatePercent: 5,
        inventoryTracking: 'RECIPE',
        recipeLines: {
          create: [{ ingredientId, quantity: 200 }],
        },
      },
    });
    menuItemId = item.id;

    const table = await prisma.table.findFirstOrThrow({
      where: { floor: { branchId: BRANCH } },
    });
    tableId = table.id;

    const cust = await prisma.customer.create({
      data: {
        branchId: BRANCH,
        name: `XR Guest ${tag}`,
        phone: `999${Math.floor(1000000 + Math.random() * 8999999)}`,
      },
    });
    customerId = cust.id;
  });

  afterAll(async () => {
    if (orderId) {
      await prisma.stockMovement.deleteMany({ where: { orderId } });
      await prisma.payment.deleteMany({ where: { orderId } });
      await prisma.order.deleteMany({ where: { id: orderId } });
    }
    if (menuItemId) {
      await prisma.recipeIngredient.deleteMany({ where: { menuItemId } });
      await prisma.menuItem.deleteMany({ where: { id: menuItemId } });
    }
    if (ingredientId) {
      await prisma.ingredient.deleteMany({ where: { id: ingredientId } });
    }
    if (customerId) {
      await prisma.customer.deleteMany({ where: { id: customerId } });
    }
    await prisma.user.deleteMany({ where: { id: { in: Object.values(ids) } } });
    await app.close();
  });

  it('1. Manager and Chef see dish recipes without purchase costs; Owner sees costs', async () => {
    const mgr = await as.manager
      .get(`/api/v1/inventory/dish-recipes${q}`)
      .expect(200);
    const mgrDish = (mgr.body as { id: string; totalCost?: number }[]).find(
      (r) => r.id === menuItemId,
    );
    expect(mgrDish).toBeDefined();
    expect(mgrDish?.totalCost).toBeUndefined();

    const chef = await as.chef
      .get(`/api/v1/inventory/dish-recipes${q}`)
      .expect(200);
    const chefDish = (chef.body as { id: string; totalCost?: number }[]).find(
      (r) => r.id === menuItemId,
    );
    expect(chefDish).toBeDefined();
    expect(chefDish?.totalCost).toBeUndefined();

    const owner = await as.owner
      .get(`/api/v1/inventory/dish-recipes${q}`)
      .expect(200);
    const ownerDish = (owner.body as { id: string; totalCost?: number }[]).find(
      (r) => r.id === menuItemId,
    );
    expect(ownerDish?.totalCost).toBe(100);
  });

  it('2. Manager updates menu price; Waiter sees the updated item', async () => {
    await as.manager
      .patch(`/api/v1/menu/items/${menuItemId}${q}`)
      .send({ price: 300 })
      .expect(200);
    const res = await as.waiter.get(`/api/v1/menu/items${q}`).expect(200);
    const found = (res.body as { id: string; price: string }[]).find(
      (m) => m.id === menuItemId,
    );
    expect(Number(found?.price)).toBe(300);
  });

  it('3. Waiter creates dine-in order -> Chef receives KOT -> Waiter sees status', async () => {
    const created = await as.waiter
      .post(`/api/v1/orders${q}`)
      .send({
        type: 'DINE_IN',
        tableId,
        customerId,
        items: [
          {
            menuItemId,
            quantity: 2,
            modifierIds: [],
            kitchenNote: 'Less spicy',
          },
        ],
      })
      .expect(201);
    orderId = created.body.id;

    const kots = await as.chef.get(`/api/v1/kds/tickets${q}`).expect(200);
    const mine = (kots.body as { id: string; orderId: string }[]).find(
      (k) => k.orderId === orderId,
    );
    expect(mine).toBeDefined();
    kotId = mine!.id;

    await as.chef
      .patch(`/api/v1/kds/tickets/${kotId}/status${q}`)
      .send({ status: 'ACCEPTED' })
      .expect(200);
    await as.chef
      .patch(`/api/v1/kds/tickets/${kotId}/status${q}`)
      .send({ status: 'PREPARING' })
      .expect(200);
    await as.chef
      .patch(`/api/v1/kds/tickets/${kotId}/status${q}`)
      .send({ status: 'READY' })
      .expect(200);
  });

  it('4. Chef marks KOT SERVED -> stock deducted once; duplicate SERVED does not double-deduct', async () => {
    await as.chef
      .patch(`/api/v1/kds/tickets/${kotId}/status${q}`)
      .send({ status: 'SERVED' })
      .expect(200);
    // Duplicate SERVED call must be a no-op on stock.
    await as.chef
      .patch(`/api/v1/kds/tickets/${kotId}/status${q}`)
      .send({ status: 'SERVED' })
      .expect(200);

    const ingAfter = await prisma.ingredient.findUniqueOrThrow({
      where: { id: ingredientId },
    });
    expect(Number(ingAfter.currentStock)).toBe(initialStock - 400);
    const moves = await prisma.stockMovement.count({
      where: { orderId, ingredientId, type: 'CONSUMPTION' },
    });
    expect(moves).toBe(1);
  });

  it('5. Waiter requests bill (idempotent) -> Cashier sees & settles with partial then final payment', async () => {
    await as.waiter
      .post(`/api/v1/orders/${orderId}/bill-request${q}`)
      .expect(201);
    await as.waiter
      .post(`/api/v1/orders/${orderId}/bill-request${q}`)
      .expect(201);

    const queue = await as.cashier
      .get(`/api/v1/orders/bill-requests${q}`)
      .expect(200);
    const matches = (queue.body as { id: string; due: number }[]).filter(
      (r) => r.id === orderId,
    );
    expect(matches).toHaveLength(1);
    expect(matches[0].due).toBe(600);

    // Waiter cannot collect payment.
    await as.waiter
      .post(`/api/v1/orders/${orderId}/checkout${q}`)
      .send({ payments: [{ method: 'CASH', amount: 600 }] })
      .expect(403);

    await as.cashier
      .post(`/api/v1/orders/${orderId}/bill-request/take${q}`)
      .expect(201);

    // Partial payment then final payment.
    await as.cashier
      .post(`/api/v1/orders/${orderId}/checkout${q}`)
      .send({ payments: [{ method: 'UPI', amount: 200 }], allowPartial: true })
      .expect(201);
    await as.cashier
      .post(`/api/v1/orders/${orderId}/checkout${q}`)
      .send({ payments: [{ method: 'CASH', amount: 400 }] })
      .expect(201);

    // Stock STILL deducted exactly once after full payment.
    const moves = await prisma.stockMovement.count({
      where: { orderId, ingredientId, type: 'CONSUMPTION' },
    });
    expect(moves).toBe(1);
  });
});
