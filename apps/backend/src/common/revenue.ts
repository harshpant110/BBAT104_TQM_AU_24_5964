import type { OrderType, Prisma } from '@prisma/client';
import { round2 } from './money';

interface RevenueEntry {
  at: Date;
  amount: number; // refunds are positive here
  type: OrderType;
}

/**
 * The one definition of revenue, used by the dashboard, the workspaces, Reports and Profit & loss:
 * bills settled in the period (after discounts, tax included, tips excluded) minus refunds made on settled bills in
 * the period. An open bill counts nothing, however much was paid towards it, so money returned before a bill was
 * settled is not a refund of revenue. A void needs a full refund first, so a voided bill ends at zero.
 */
export async function settledRevenue(
  db: Prisma.TransactionClient,
  branchId: string,
  range: { gte: Date; lt: Date },
) {
  const [orders, refundRows] = await Promise.all([
    db.order.findMany({
      where: { branchId, status: 'PAID', billedAt: range },
      select: {
        billedAt: true,
        totalAmount: true,
        tipAmount: true,
        type: true,
      },
    }),
    db.refund.findMany({
      where: {
        createdAt: range,
        beforeSettlement: false,
        order: { branchId, status: 'PAID' },
      },
      select: {
        id: true,
        amount: true,
        createdAt: true,
        order: {
          select: {
            type: true,
            totalAmount: true,
            tipAmount: true,
            refunds: {
              where: { beforeSettlement: false },
              select: { id: true, amount: true },
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            },
          },
        },
      },
    }),
  ]);
  const sales = orders.map((o): RevenueEntry => ({
    at: o.billedAt!,
    amount: Number(o.totalAmount) - Number(o.tipAmount),
    type: o.type,
  }));
  const refunds = refundRows.map((r): RevenueEntry => {
    // The tip was never revenue, so it is the last part of a bill to come off: refunding all of it ends at zero.
    let left = Number(r.order.totalAmount) - Number(r.order.tipAmount);
    for (const earlier of r.order.refunds) {
      if (earlier.id === r.id) break;
      left -= Number(earlier.amount);
    }
    return {
      at: r.createdAt,
      amount: Math.min(Number(r.amount), Math.max(left, 0)),
      type: r.order.type,
    };
  });
  const sum = (rows: RevenueEntry[]) =>
    round2(rows.reduce((a, r) => a + r.amount, 0));
  const gross = sum(sales);
  const refunded = sum(refunds);
  return { sales, refunds, gross, refunded, net: round2(gross - refunded) };
}
