import { Injectable } from '@nestjs/common';
import { round2 } from '../../common/money';
import { BranchTimeService } from '../../common/services/branch-time.service';
import { localDate, zonedRange } from '../../common/time';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * The cashier's view of one day at the till (RestroFlow phase 4): what was
 * collected and how, the tax on the bills settled, refunds given and bills
 * still part-paid. Billing and tax-collection information only: no business
 * trends, margins or GST returns (those stay with Manager and Owner).
 */
@Injectable()
export class TillSummaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly time: BranchTimeService,
  ) {}

  async summary(branchId: string, day: string | undefined, userId: string) {
    const tz = await this.time.tzForBranch(branchId);
    const date = day ?? localDate(new Date(), tz);
    const range = zonedRange(date, date, tz);

    const [payments, settled, refunds, partPaid] = await Promise.all([
      this.prisma.payment.findMany({
        where: { createdAt: range, order: { branchId } },
        select: { method: true, amount: true, createdById: true },
      }),
      this.prisma.order.findMany({
        where: { branchId, status: 'PAID', billedAt: range },
        select: { totalAmount: true, taxAmount: true, voidedAt: true },
      }),
      this.prisma.refund.findMany({
        where: { createdAt: range, order: { branchId } },
        select: { amount: true, method: true },
      }),
      this.prisma.order.findMany({
        where: { branchId, status: 'OPEN', payments: { some: {} } },
        select: { totalAmount: true, payments: { select: { amount: true } } },
      }),
    ]);

    const byMethod = new Map<
      string,
      { method: string; count: number; amount: number; mine: number }
    >();
    for (const p of payments) {
      const row = byMethod.get(p.method) ?? {
        method: p.method,
        count: 0,
        amount: 0,
        mine: 0,
      };
      row.count += 1;
      row.amount = round2(row.amount + Number(p.amount));
      if (p.createdById === userId)
        row.mine = round2(row.mine + Number(p.amount));
      byMethod.set(p.method, row);
    }
    const collected = round2(
      payments.reduce((sum, p) => sum + Number(p.amount), 0),
    );
    const refunded = round2(
      refunds.reduce((sum, r) => sum + Number(r.amount), 0),
    );
    return {
      date,
      timezone: tz,
      collected,
      collectedByYou: round2(
        payments
          .filter((p) => p.createdById === userId)
          .reduce((sum, p) => sum + Number(p.amount), 0),
      ),
      byMethod: [...byMethod.values()].sort((a, b) => b.amount - a.amount),
      billsSettled: settled.length,
      billsVoided: settled.filter((o) => o.voidedAt).length,
      salesSettled: round2(
        settled.reduce((sum, o) => sum + Number(o.totalAmount), 0),
      ),
      taxCollected: round2(
        settled.reduce((sum, o) => sum + Number(o.taxAmount), 0),
      ),
      refunds: { count: refunds.length, amount: refunded },
      netCollected: round2(collected - refunded),
      partPaid: {
        count: partPaid.length,
        balanceDue: round2(
          partPaid.reduce(
            (sum, o) =>
              sum +
              Number(o.totalAmount) -
              o.payments.reduce((s, p) => s + Number(p.amount), 0),
            0,
          ),
        ),
      },
    };
  }
}
