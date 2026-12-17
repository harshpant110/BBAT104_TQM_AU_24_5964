import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { SessionUser } from '@nodedr-restaurant/types';
import type {
  GatewayPaymentStatus,
  GatewayRefundStatus,
  OrderStatus,
} from '@prisma/client';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { grantLegacyFullAccess } from './restroflow-fixtures';
import { PrismaService } from '../src/prisma/prisma.service';

const run = process.env.ORDER_DELETION_E2E ? describe : describe.skip;

run('Finished bills are voided, never deleted', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let owner: ReturnType<typeof request.agent>;
  let user: SessionUser;
  let branchId: string;
  const password = 'Password123!';
  const provider = 'stripe';
  const order = (status: OrderStatus = 'CANCELLED', deliveryFee = 0) =>
    db.order.create({
      data: {
        branchId,
        createdById: user.id,
        deliveryFee,
        status,
        orderNumber: randomUUID(),
      },
    });
  const remove = (orderIds: string[], suppliedPassword = password) =>
    owner
      .post(`/api/v1/orders/delete-bulk?branchId=${branchId}`)
      .send({ orderIds, password: suppliedPassword });
  const history = (orderId: string) => ({
    orderId,
    restaurantId: user.restaurantId,
    createdById: user.id,
    provider,
    currency: 'USD',
    amountMinor: 100,
  });
  const payment = (orderId: string, status: GatewayPaymentStatus) =>
    db.gatewayPayment.create({
      data: {
        ...history(orderId),
        branchId,
        mode: 'TEST',
        status,
        providerRef: randomUUID(),
      },
    });
  const refund = (
    orderId: string,
    gatewayPaymentId: string,
    status: GatewayRefundStatus,
  ) =>
    db.gatewayRefund.create({
      data: { ...history(orderId), gatewayPaymentId, status },
    });
  const audits = (ids: string[]) =>
    db.auditLog.findMany({
      where: { action: 'order.deleted', entityId: { in: ids } },
    });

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
    owner = request.agent(app.getHttpServer());
    const prior = process.env.ALLOW_PUBLIC_SIGNUP;
    process.env.ALLOW_PUBLIC_SIGNUP = 'true';
    try {
      const response = await owner
        .post('/api/v1/auth/register')
        .send({
          ownerName: 'Order history owner',
          email: `order-history-${randomUUID()}@example.com`,
          password,
          restaurantName: 'Order history',
          branchName: 'Main',
        })
        .expect(201);
      user = (response.body as { user: SessionUser }).user;
      // Hard deletion is granted to no role in RestroFlow; this suite still
      // proves the legacy endpoint's safety checks for an account that has it.
      await grantLegacyFullAccess(db, user.id);
    } finally {
      if (prior === undefined) delete process.env.ALLOW_PUBLIC_SIGNUP;
      else process.env.ALLOW_PUBLIC_SIGNUP = prior;
    }
    branchId = (
      await db.branch.findFirstOrThrow({
        where: { restaurantId: user.restaurantId },
      })
    ).id;
    // A gateway only works for a branch in its own country.
    await db.branch.update({
      where: { id: branchId },
      data: { country: 'US' },
    });
    await db.paymentGatewayConnection.create({
      data: {
        restaurantId: user.restaurantId,
        provider,
        country: 'US',
        testKeys: ['secretKey', 'webhookSecret'],
      },
    });
  });

  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => app.close());

  // RestroFlow phase 4 (Harsh, 2026-12-16): financial records are never
  // deleted through the app. The upstream bulk delete answers 410 Gone even
  // for an account that holds orders.delete, and finished bills are voided
  // instead. These tests replace the upstream deletion tests.
  const voidBill = (orderId: string, reason = 'Entered by mistake') =>
    owner
      .post(`/api/v1/orders/${orderId}/void?branchId=${branchId}`)
      .send({ reason });

  it.each(['PAID', 'CANCELLED'] as const)(
    'never deletes a %s bill, even for an account holding orders.delete',
    async (status) => {
      const { id } = await order(status);
      await remove([id]).expect(410);
      expect(await db.order.count({ where: { id } })).toBe(1);
      expect(await audits([id])).toHaveLength(0);
    },
  );

  it('voids a cancelled bill and keeps it with its gateway history', async () => {
    const { id } = await order();
    const attempt = await payment(id, 'FAILED');
    await refund(id, attempt.id, 'FAILED');
    await voidBill(id).expect(201);
    const kept = await db.order.findUniqueOrThrow({ where: { id } });
    expect(kept.voidedAt).not.toBeNull();
    expect(kept.voidReason).toBe('Entered by mistake');
    expect(await db.gatewayPayment.count({ where: { orderId: id } })).toBe(1);
    expect(
      await db.auditLog.count({
        where: { action: 'order.voided', entityId: id },
      }),
    ).toBe(1);
  });

  it('keeps money: a paid bill with an unrefunded payment cannot be voided', async () => {
    const { id } = await order('PAID');
    await db.payment.create({
      data: { orderId: id, method: 'CASH', amount: 1, createdById: user.id },
    });
    await voidBill(id).expect(409);
    await db.refund.create({
      data: {
        orderId: id,
        method: 'CASH',
        amount: 1,
        reason: 'test',
        createdById: user.id,
      },
    });
    await voidBill(id).expect(201);
    expect(await db.payment.count({ where: { orderId: id } })).toBe(1);
    expect(await db.refund.count({ where: { orderId: id } })).toBe(1);
  });

  it.each(['CREATED', 'NEEDS_REVIEW'] as const)(
    'waits for a %s gateway payment before voiding',
    async (status) => {
      const { id } = await order();
      await payment(id, status);
      await voidBill(id).expect(409);
      expect(
        (await db.order.findUniqueOrThrow({ where: { id } })).voidedAt,
      ).toBeNull();
    },
  );

  it.each(['PENDING', 'SUCCEEDED', 'NEEDS_REVIEW'] as const)(
    'waits for an unlinked %s gateway refund before voiding',
    async (status) => {
      const { id } = await order();
      const attempt = await payment(id, 'FAILED');
      await refund(id, attempt.id, status);
      await voidBill(id).expect(409);
    },
  );

  it('needs a reason, refuses open bills and other branches', async () => {
    const finished = await order();
    await voidBill(finished.id, '').expect(400);
    const open = await order('OPEN');
    await voidBill(open.id).expect(400);
    const other = await db.branch.create({
      data: { restaurantId: user.restaurantId, name: 'Other' },
    });
    const outside = await db.order.create({
      data: {
        branchId: other.id,
        createdById: user.id,
        orderNumber: randomUUID(),
        status: 'CANCELLED',
      },
    });
    await voidBill(outside.id).expect(404);
  });
});
