import { DashboardService } from './dashboard.service';

describe('dashboard reporting region and revenue accuracy', () => {
  it('uses the restaurant day on payment timestamps for revenue, order counts and trend buckets', async () => {
    const sale = new Date('2026-06-15T01:00:00Z');
    jest.useFakeTimers().setSystemTime(sale);
    try {
      const prisma = {
        branch: {
          findUniqueOrThrow: jest.fn().mockResolvedValue({
            restaurant: { currency: 'BRL', timezone: 'America/Sao_Paulo' },
          }),
        },
        payment: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ amount: 25, createdAt: sale }]),
        },
        refund: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        order: {
          count: jest.fn().mockResolvedValue(1),
          groupBy: jest.fn().mockResolvedValue([]),
          findMany: jest.fn().mockResolvedValue([]),
        },
        table: { groupBy: jest.fn().mockResolvedValue([]) },
        kot: { groupBy: jest.fn().mockResolvedValue([]) },
        wasteLog: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const service = new DashboardService(prisma as never);
      expect(await service.getSummary('b1')).toMatchObject({
        currency: 'BRL',
        timezone: 'America/Sao_Paulo',
        todayRevenue: 25,
      });
      const range = {
        gte: new Date('2026-06-14T03:00:00Z'),
        lt: new Date('2026-06-15T03:00:00Z'),
      };
      expect(prisma.payment.findMany).toHaveBeenCalledWith({
        where: {
          createdAt: range,
          order: {
            branchId: 'b1',
            voidedAt: null,
            status: { not: 'CANCELLED' },
          },
        },
        select: { amount: true, createdAt: true },
      });
      expect(prisma.order.count).toHaveBeenCalledWith({
        where: { branchId: 'b1', createdAt: range },
      });
      expect((await service.getTrends('b1', 2)).revenue).toEqual([
        { date: '2026-06-13', amount: 0 },
        { date: '2026-06-14', amount: 25 },
      ]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('handles partial/multiple payments without double-counting, deducts refunds, handles midnight IST boundaries, and returns 0 when empty', async () => {
    const now = new Date('2026-12-21T18:10:00Z'); // 23:40 IST on 2026-12-21
    jest.useFakeTimers().setSystemTime(now);
    try {
      const makePrisma = (
        payments: { amount: string | number; createdAt: Date }[],
        refunds: { amount: string | number; createdAt: Date }[],
      ) => ({
        branch: {
          findUniqueOrThrow: jest.fn().mockResolvedValue({
            restaurant: { currency: 'INR', timezone: 'Asia/Calcutta' },
          }),
        },
        payment: { findMany: jest.fn().mockResolvedValue(payments) },
        refund: { findMany: jest.fn().mockResolvedValue(refunds) },
        order: {
          count: jest.fn().mockResolvedValue(0),
          groupBy: jest.fn().mockResolvedValue([]),
          findMany: jest.fn().mockResolvedValue([]),
        },
        table: { groupBy: jest.fn().mockResolvedValue([]) },
        kot: { groupBy: jest.fn().mockResolvedValue([]) },
        wasteLog: { findMany: jest.fn().mockResolvedValue([]) },
      });

      // Multiple payments on one bill + partial payment + refund today
      const p1 = makePrisma(
        [
          { amount: '600.00', createdAt: new Date('2026-12-20T18:30:00Z') }, // 00:00 IST today
          { amount: '400.50', createdAt: new Date('2026-12-21T10:00:00Z') },
          { amount: '250.25', createdAt: new Date('2026-12-21T18:29:59Z') }, // 23:59:59 IST today
        ],
        [{ amount: '100.25', createdAt: new Date('2026-12-21T12:00:00Z') }],
      );
      const summary = await new DashboardService(p1 as never).getSummary('b1');
      expect(summary.todayRevenue).toBe(1150.5);
      expect(p1.payment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            createdAt: {
              gte: new Date('2026-12-20T18:30:00Z'),
              lt: new Date('2026-12-21T18:30:00Z'),
            },
            order: {
              branchId: 'b1',
              voidedAt: null,
              status: { not: 'CANCELLED' },
            },
          },
        }),
      );

      // No transactions today -> clean 0 (never null/NaN)
      const empty = await new DashboardService(
        makePrisma([], []) as never,
      ).getSummary('b1');
      expect(empty.todayRevenue).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });
});
