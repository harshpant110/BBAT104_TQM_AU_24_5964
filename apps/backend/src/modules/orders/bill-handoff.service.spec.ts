import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '@nodedr-restaurant/types';
import { BillHandoffService } from './bill-handoff.service';

function makeFixture(order: Record<string, unknown> | null) {
  const prisma = {
    order: {
      findFirst: jest.fn().mockResolvedValue(order),
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        id: 'o1',
        orderNumber: '20261221-0010',
        type: 'DINE_IN',
        status: 'OPEN',
        guestName: null,
        totalAmount: '690.00',
        billRequestedAt: new Date('2026-12-21T12:00:00Z'),
        billTakenAt: null,
        table: { id: 't1', number: '4', name: null },
        billRequestedBy: { id: 'w1', name: 'Ravi' },
        billTakenBy: null,
        payments: [],
        refunds: [],
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const orders = { assertOrderVisible: jest.fn().mockResolvedValue(undefined) };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const notifications = {
    notifyByPermission: jest.fn().mockResolvedValue(undefined),
  };
  const realtime = { emitToBranch: jest.fn() };
  const time = { tzForBranch: jest.fn().mockResolvedValue('Asia/Calcutta') };
  const service = new BillHandoffService(
    prisma as never,
    orders as never,
    audit as never,
    notifications as never,
    realtime as never,
    time as never,
  );
  return { service, prisma, orders, audit, notifications, realtime };
}

const waiter = {
  id: 'w1',
  name: 'Ravi',
  restaurantId: 'r1',
  permissions: ['orders.create'],
} as SessionUser;
const cashier = {
  id: 'c1',
  name: 'Meena',
  restaurantId: 'r1',
  permissions: ['payments.collect'],
} as SessionUser;

describe('BillHandoffService (Waiter -> Cashier)', () => {
  it('creates one bill request, notifies cashiers, and emits order.updated', async () => {
    const { service, prisma, audit, notifications, realtime } = makeFixture({
      id: 'o1',
      status: 'OPEN',
      acceptance: 'ACCEPTED',
      orderNumber: '20261221-0010',
      billRequestedAt: null,
      _count: { items: 2 },
      table: { number: '4' },
    });
    const res = await service.requestBill('b1', 'o1', waiter);
    expect(res.orderNumber).toBe('20261221-0010');
    expect(prisma.order.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'o1',
          branchId: 'b1',
          status: 'OPEN',
          billRequestedAt: null,
        },
      }),
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'order.bill_requested',
        entityId: 'o1',
      }),
    );
    expect(realtime.emitToBranch).toHaveBeenCalledWith('b1', 'order.updated', {
      id: 'o1',
    });
    expect(notifications.notifyByPermission).toHaveBeenCalledWith(
      'b1',
      'payments.collect',
      expect.objectContaining({ type: 'order.bill_requested' }),
    );
  });

  it('prevents duplicate active bill requests idempotently', async () => {
    const { service, prisma, realtime } = makeFixture({
      id: 'o1',
      status: 'OPEN',
      acceptance: 'ACCEPTED',
      orderNumber: '20261221-0010',
      billRequestedAt: new Date('2026-12-21T12:00:00Z'),
      _count: { items: 2 },
      table: { number: '4' },
    });
    await service.requestBill('b1', 'o1', waiter);
    expect(prisma.order.updateMany).not.toHaveBeenCalled();
    expect(realtime.emitToBranch).not.toHaveBeenCalled();
  });

  it('rejects cancelled, pending, empty, and missing orders', async () => {
    await expect(
      makeFixture(null).service.requestBill('b1', 'missing', waiter),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      makeFixture({
        id: 'o2',
        status: 'CANCELLED',
        acceptance: 'NOT_REQUIRED',
        orderNumber: 'X',
        billRequestedAt: null,
        _count: { items: 1 },
        table: null,
      }).service.requestBill('b1', 'o2', waiter),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      makeFixture({
        id: 'o3',
        status: 'OPEN',
        acceptance: 'PENDING',
        orderNumber: 'X',
        billRequestedAt: null,
        _count: { items: 1 },
        table: null,
      }).service.requestBill('b1', 'o3', waiter),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      makeFixture({
        id: 'o4',
        status: 'OPEN',
        acceptance: 'NOT_REQUIRED',
        orderNumber: 'X',
        billRequestedAt: null,
        _count: { items: 0 },
        table: null,
      }).service.requestBill('b1', 'o4', waiter),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('prevents two cashiers from claiming the same bill simultaneously', async () => {
    const fx = makeFixture({
      status: 'OPEN',
      orderNumber: '20261221-0010',
      billRequestedAt: new Date('2026-12-21T12:00:00Z'),
      billTakenById: 'other-cashier',
    });
    fx.prisma.order.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      fx.service.takeBill('b1', 'o1', cashier),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
