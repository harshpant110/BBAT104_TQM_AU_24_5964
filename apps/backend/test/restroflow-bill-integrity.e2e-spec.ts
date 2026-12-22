/* eslint-disable @typescript-eslint/no-unsafe-member-access -- supertest bodies are untyped by design */
// Stock is deducted once per order line whatever happens to the bill (more
// rounds, split, merge, returns), served food cannot be cut or cancelled
// through a split, the refund limit counts all refunds on a bill, and
// concurrent rounds keep the bill total right.
//   RESTROFLOW_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand restroflow-bill-integrity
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

run('RestroFlow bill integrity (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const PW = 'Rf-bill-e2e-pw-1';
  const BRANCH = 'demo-branch';
  const q = `?branchId=${BRANCH}`;
  const as: Record<string, Agent> = {};
  const ids: Record<string, string> = {};
  let restaurantId = '';
  let savedLimit: unknown;
  let dish = ''; // 100.00, no tax, uses 1 kg of `ingredient`
  let ingredient = '';

  const call = (
    who: string,
    method: 'get' | 'post' | 'patch',
    path: string,
    body?: object,
  ) => as[who][method](`/api/v1${path}${q}`).send(body);
  const cart = (quantity: number) => [
    { menuItemId: dish, quantity, modifierIds: [] },
  ];
  const open = async (quantity: number) =>
    (
      await call('waiter', 'post', '/orders', {
        type: 'TAKEAWAY',
        items: cart(quantity),
      }).expect(201)
    ).body.id as string;
  const addRound = (id: string, quantity: number) =>
    call('waiter', 'post', `/orders/${id}/items`, { items: cart(quantity) });
  /** Cook and serve every ticket of the bill that is not finished yet. */
  const serve = async (orderId: string) => {
    const kots = await prisma.kot.findMany({
      where: { orderId, status: 'NEW' },
    });
    for (const kot of kots)
      for (const status of ['ACCEPTED', 'PREPARING', 'READY', 'SERVED'])
        await call('admin', 'patch', `/kds/tickets/${kot.id}/status`, {
          status,
        }).expect(200);
  };
  const lines = (orderId: string) =>
    prisma.orderItem.findMany({ where: { orderId } });
  const split = async (who: string, orderId: string, quantity: number) => {
    const [line] = await lines(orderId);
    return (
      await call(who, 'post', `/orders/${orderId}/split`, {
        requestId: randomUUID(),
        lines: [{ orderItemId: line.id, quantity }],
      }).expect(201)
    ).body.id as string;
  };
  const pay = async (orderId: string) => {
    const { totalAmount } = await prisma.order.findUniqueOrThrow({
      where: { id: orderId },
    });
    await call('cashier', 'post', `/orders/${orderId}/checkout`, {
      requestId: randomUUID(),
      payments: [{ method: 'UPI', amount: Number(totalAmount) }],
    }).expect(201);
  };
  const stock = async () =>
    Number(
      (await prisma.ingredient.findUniqueOrThrow({ where: { id: ingredient } }))
        .currentStock,
    );
  /** Units of the dish taken from stock while `work` runs. */
  const used = async (work: () => Promise<unknown>) => {
    const before = await stock();
    await work();
    return before - (await stock());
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
      include: { restaurant: true },
    });
    restaurantId = branch.restaurantId;
    savedLimit = branch.restaurant.refundApprovalLimit;
    await prisma.restaurant.update({
      where: { id: restaurantId },
      data: { refundApprovalLimit: 50 },
    });
    const hash = await bcrypt.hash(PW, 4);
    for (const [key, name] of [
      ['manager', 'RESTAURANT_MANAGER'],
      ['cashier', 'CASHIER'],
      ['waiter', 'WAITER'],
    ]) {
      const role = await prisma.role.findFirstOrThrow({
        where: { restaurantId, name },
      });
      const user = await prisma.user.create({
        data: {
          restaurantId,
          roleId: role.id,
          name: `RF ${key} ${tag}`,
          email: `rf-bill-${key}-${tag}@restroflow.test`,
          passwordHash: hash,
          branches: { create: [{ branchId: BRANCH }] },
        },
      });
      ids[key] = user.id;
    }
    const signIn = async (key: string, email: string, password: string) => {
      as[key] = request.agent(app.getHttpServer());
      await as[key]
        .post('/api/v1/auth/login')
        .send({ email, password })
        .expect(201);
    };
    await signIn('admin', 'owner@demo.local', 'Password123!');
    for (const key of Object.keys(ids))
      await signIn(key, `rf-bill-${key}-${tag}@restroflow.test`, PW);

    const category = await prisma.menuCategory.findFirstOrThrow({
      where: { branchId: BRANCH },
    });
    ingredient = (
      await prisma.ingredient.create({
        data: {
          branchId: BRANCH,
          name: `RF rice ${tag}`,
          unit: 'KG',
          currentStock: 1000,
          costPerUnit: 1,
        },
      })
    ).id;
    dish = (
      await prisma.menuItem.create({
        data: {
          branchId: BRANCH,
          categoryId: category.id,
          name: `RF pulao ${tag}`,
          price: 100,
          taxRatePercent: 0,
          inventoryTracking: 'RECIPE',
          recipeLines: { create: { ingredientId: ingredient, quantity: 1 } },
        },
      })
    ).id;
  });

  afterAll(async () => {
    if (prisma && restaurantId) {
      await prisma.restaurant.update({
        where: { id: restaurantId },
        data: { refundApprovalLimit: savedLimit as number },
      });
      await prisma.user.updateMany({
        where: { id: { in: Object.values(ids) } },
        data: { isActive: false },
      });
      await prisma.menuItem.update({
        where: { id: dish },
        data: { isActive: false },
      });
    }
    await app?.close();
  });

  it('deducts a round ordered after the first one was served', async () => {
    const id = await open(2);
    expect(await used(() => serve(id))).toBe(2);
    await addRound(id, 3).expect(201);
    // Paid before the second round is served: only that round is left to take.
    expect(await used(() => pay(id))).toBe(3);
    expect(await used(() => serve(id))).toBe(0);
  });

  it('does not deduct served food again after a split or a merge', async () => {
    const id = await open(4);
    await serve(id);
    let child = '';
    expect(
      await used(async () => {
        child = await split('waiter', id, 2);
        await pay(child);
        await pay(id);
      }),
    ).toBe(0);

    // Returned food goes back once, also on the bill that was split off.
    const [line] = await lines(child);
    expect(
      await used(() =>
        call('manager', 'post', `/orders/${child}/refund`, {
          amount: 200,
          method: 'UPI',
          reason: 'Food came back unopened',
          returnedItems: [{ orderItemId: line.id, quantity: 2 }],
        }).expect(201),
      ),
    ).toBe(-2);

    const target = await open(1);
    const source = await open(2);
    await serve(target);
    await serve(source);
    expect(
      await used(async () => {
        await call('waiter', 'post', `/orders/${target}/merge`, {
          sourceOrderId: source,
        }).expect(201);
        await pay(target);
      }),
    ).toBe(0);
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'order.merged', entityId: target },
    });
    expect(log.userId).toBe(ids.waiter);
    expect(log.metadata).toMatchObject({ mergedOrderId: source });
  });

  it('keeps served food on both halves of a split bill', async () => {
    const id = await open(5);
    await serve(id);
    const child = await split('waiter', id, 4);
    for (const bill of [id, child]) {
      const [line] = await lines(bill);
      if (line.quantity > 1)
        await call('waiter', 'patch', `/orders/${bill}/items/${line.id}`, {
          quantity: 1,
        }).expect(409);
      const res = await call('manager', 'post', `/orders/${bill}/cancel`, {
        reason: 'Trying to drop served food',
      });
      expect(res.status).toBe(400);
      expect(
        await prisma.kot.count({ where: { orderId: bill, status: 'SERVED' } }),
      ).toBe(1);
    }
  });

  it('splitting before the kitchen starts gives each bill its own ticket', async () => {
    const id = await open(3);
    const child = await split('waiter', id, 1);
    const [line] = await lines(id);
    await call('waiter', 'patch', `/orders/${id}/items/${line.id}`, {
      quantity: 1,
    }).expect(200);
    await call('manager', 'post', `/orders/${id}/cancel`, {
      reason: 'Guest left',
    }).expect(201);
    // The other guest's food is still on its way.
    expect(await used(() => serve(child))).toBe(1);
  });

  it('counts every refund on the bill against the refund limit', async () => {
    const id = await open(3);
    await pay(id);
    const refund = (amount: number) =>
      call('cashier', 'post', `/orders/${id}/refund`, {
        amount,
        method: 'UPI',
        reason: 'Goodwill',
      });
    await refund(60).expect(403);
    // Two at once cannot both squeeze under the limit of 50.
    const both = await Promise.all([refund(40), refund(40)]);
    expect(both.filter((r) => r.status === 201)).toHaveLength(1);
    await refund(10).expect(201);
    const refused = await refund(1).expect(403);
    expect(refused.body.code).toBe('APPROVAL_REQUIRED');
    await call('manager', 'post', `/orders/${id}/refund`, {
      amount: 100,
      method: 'UPI',
      reason: 'Manager decision',
    }).expect(201);
  });

  it('keeps the total right when several rounds are added at once', async () => {
    const id = await open(1);
    const added = await Promise.all(
      Array.from({ length: 5 }, () => addRound(id, 1)),
    );
    expect(added.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    const order = await prisma.order.findUniqueOrThrow({ where: { id } });
    expect(Number(order.totalAmount)).toBe(600);
  });
});
