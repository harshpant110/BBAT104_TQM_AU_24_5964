import { settledRevenue } from './revenue';

const range = {
  gte: new Date('2026-12-20T18:30:00Z'), // 21 December, 00:00 to 24:00 IST
  lt: new Date('2026-12-21T18:30:00Z'),
};
const db = (orders: unknown[], refunds: unknown[]) => ({
  order: { findMany: jest.fn().mockResolvedValue(orders) },
  refund: { findMany: jest.fn().mockResolvedValue(refunds) },
});
const at = new Date('2026-12-21T10:00:00Z');
const run = (d: ReturnType<typeof db>) =>
  settledRevenue(d as never, 'b1', range);

describe('settledRevenue', () => {
  it('asks only for bills settled, and settled bills refunded, inside the period', async () => {
    const d = db([], []);
    expect(await run(d)).toMatchObject({ gross: 0, refunded: 0, net: 0 });
    expect(d.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { branchId: 'b1', status: 'PAID', billedAt: range },
      }),
    );
    expect(d.refund.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          createdAt: range,
          beforeSettlement: false,
          order: { branchId: 'b1', status: 'PAID' },
        },
      }),
    );
  });

  it('leaves tips out and takes refunds off once, tip last', async () => {
    const order = {
      type: 'DINE_IN',
      totalAmount: '550.50',
      tipAmount: '50',
      refunds: [
        { id: 'r1', amount: '100.25' },
        { id: 'r2', amount: '450.25' },
      ],
    };
    const orders = [{ ...order, billedAt: at }];
    const refund = (i: number) => ({
      ...order.refunds[i],
      createdAt: at,
      order,
    });
    expect(await run(db(orders, []))).toMatchObject({ net: 500.5 });
    expect(await run(db(orders, [refund(0)]))).toMatchObject({
      gross: 500.5,
      refunded: 100.25,
      net: 400.25,
    });
    // Both refunds together return the tip as well: the bill ends at zero, not at minus the tip.
    expect(await run(db(orders, [refund(0), refund(1)]))).toMatchObject({
      refunded: 500.5,
      net: 0,
    });
  });
});
