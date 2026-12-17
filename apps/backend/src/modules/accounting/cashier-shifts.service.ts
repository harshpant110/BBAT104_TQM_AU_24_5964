import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  OpenShiftDto,
  SessionUser,
  ShiftDecisionDto,
  SubmitShiftDto,
} from '@nodedr-restaurant/types';
import { CashierShiftStatus, Prisma } from '@prisma/client';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { expectedCash, round2 } from './accounting.calc';

type Shift = Prisma.CashierShiftGetPayload<object>;

/**
 * RestroFlow cashier shift closing (phase 8). A cashier opens a shift with the float in the drawer;
 * the server works out what the drawer should hold from that cashier's own cash movements in the
 * shift window; the cashier counts and submits; a Manager or Owner other than the cashier approves
 * or rejects. Counts are immutable rows (also enforced by a database trigger); a rejected shift is
 * corrected by a new count with a correction reason. The branch day closing is untouched.
 */
@Injectable()
export class CashierShiftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Cash this cashier took in, paid back and paid out between openedAt and `until`.
   * - Sales: CASH payment rows they recorded (amount is net of change; each part payment is its own row).
   * - Refunds: CASH refunds they issued. A refund is its own row, so a reversal is never netted twice.
   * - Paid out: APPROVED expenses they paid from the till, the same rule as the branch day closing.
   *   Pending till payouts are reported separately so a reviewer sees why the drawer is short; once
   *   approved, a recount after a rejection picks them up. Rejected payouts stay a shortage.
   * Petty cash is a separate box and is not part of the till.
   */
  async figures(shift: Shift, until: Date) {
    const window = { gte: shift.openedAt, lt: until };
    const [sales, refunds, paidOut, pending] = await Promise.all([
      this.prisma.payment.aggregate({
        where: {
          method: 'CASH',
          createdById: shift.cashierId,
          createdAt: window,
          order: { branchId: shift.branchId },
        },
        _sum: { amount: true },
      }),
      this.prisma.refund.aggregate({
        where: {
          method: 'CASH',
          createdById: shift.cashierId,
          createdAt: window,
          order: { branchId: shift.branchId },
        },
        _sum: { amount: true },
      }),
      this.prisma.expense.aggregate({
        where: {
          branchId: shift.branchId,
          createdById: shift.cashierId,
          paidFromCash: true,
          status: 'APPROVED',
          createdAt: window,
        },
        _sum: { amount: true },
      }),
      this.prisma.expense.aggregate({
        where: {
          branchId: shift.branchId,
          createdById: shift.cashierId,
          paidFromCash: true,
          status: 'PENDING',
          createdAt: window,
        },
        _sum: { amount: true },
      }),
    ]);
    const cashSales = round2(Number(sales._sum.amount ?? 0));
    const cashRefunds = round2(Number(refunds._sum.amount ?? 0));
    const cashExpenses = round2(Number(paidOut._sum.amount ?? 0));
    return {
      openingFloat: Number(shift.openingFloat),
      cashSales,
      cashRefunds,
      cashExpenses,
      pendingExpenses: round2(Number(pending._sum.amount ?? 0)),
      expectedCash: expectedCash(
        Number(shift.openingFloat),
        cashSales,
        cashRefunds,
        cashExpenses,
      ),
    };
  }

  private async view(shift: Shift & { cashier?: { name: string } }) {
    const submissions = await this.prisma.cashierShiftSubmission.findMany({
      where: { shiftId: shift.id },
      orderBy: { attempt: 'asc' },
    });
    const names = await this.names(
      submissions.flatMap((s) => [s.decidedById, s.submittedById]),
    );
    return {
      ...shift,
      openingFloat: Number(shift.openingFloat),
      live:
        shift.status === 'OPEN'
          ? await this.figures(shift, new Date())
          : undefined,
      submissions: submissions.map((s) => ({
        ...s,
        cashSales: Number(s.cashSales),
        cashRefunds: Number(s.cashRefunds),
        cashExpenses: Number(s.cashExpenses),
        pendingExpenses: Number(s.pendingExpenses),
        expectedCash: Number(s.expectedCash),
        countedCash: Number(s.countedCash),
        variance: Number(s.variance),
        submittedByName: names.get(s.submittedById) ?? null,
        decidedByName: s.decidedById
          ? (names.get(s.decidedById) ?? null)
          : null,
      })),
    };
  }

  private async names(ids: (string | null)[]) {
    const unique = [...new Set(ids.filter((x): x is string => !!x))];
    const users = unique.length
      ? await this.prisma.user.findMany({
          where: { id: { in: unique } },
          select: { id: true, name: true },
        })
      : [];
    return new Map(users.map((u) => [u.id, u.name]));
  }

  /** My open shift here, else my latest one still waiting for a decision or a correction. */
  async current(user: SessionUser, branchId: string) {
    const shift = await this.prisma.cashierShift.findFirst({
      where: {
        cashierId: user.id,
        branchId,
        status: { in: ['OPEN', 'SUBMITTED', 'REJECTED'] },
      },
      orderBy: [{ status: 'asc' }, { openedAt: 'desc' }], // OPEN first
    });
    return { shift: shift ? await this.view(shift) : null };
  }

  async open(user: SessionUser, branchId: string, dto: OpenShiftDto) {
    let shift: Shift;
    try {
      shift = await this.prisma.cashierShift.create({
        data: { branchId, cashierId: user.id, openingFloat: dto.openingFloat },
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        throw new ConflictException({
          message: 'You already have an open shift. Close it first.',
          code: 'SHIFT_ALREADY_OPEN',
        });
      }
      throw e;
    }
    await this.audit.record({
      userId: user.id,
      action: 'cashier_shift.opened',
      entity: 'CashierShift',
      entityId: shift.id,
      metadata: { branchId, openingFloat: dto.openingFloat },
    });
    return this.view(shift);
  }

  private async load(id: string, restaurantId: string) {
    const shift = await this.prisma.cashierShift.findFirst({
      where: { id, branch: { restaurantId } },
    });
    if (!shift) throw new NotFoundException('Shift not found');
    return shift;
  }

  async submit(user: SessionUser, id: string, dto: SubmitShiftDto) {
    const shift = await this.load(id, user.restaurantId);
    if (shift.cashierId !== user.id) {
      throw new ForbiddenException(
        'Only the cashier of this shift can count it',
      );
    }
    if (shift.status !== 'OPEN' && shift.status !== 'REJECTED') {
      throw new ConflictException(
        shift.status === 'SUBMITTED'
          ? 'This shift is already waiting for approval'
          : 'This shift is approved and closed',
      );
    }
    const correction = dto.correctionReason?.trim();
    if (shift.status === 'REJECTED' && !correction) {
      throw new BadRequestException(
        'Say what was corrected before counting a rejected shift again',
      );
    }
    // The window is fixed at the first count, so a recount covers exactly the same transactions.
    const closedAt = shift.closedAt ?? new Date();
    const f = await this.figures(shift, closedAt);
    const variance = round2(dto.countedCash - f.expectedCash);

    const submission = await this.prisma.$transaction(async (tx) => {
      const moved = await tx.cashierShift.updateMany({
        where: { id, status: shift.status },
        data: { status: 'SUBMITTED', closedAt },
      });
      if (moved.count !== 1) {
        throw new ConflictException('This shift changed meanwhile. Reload it.');
      }
      const attempt =
        (await tx.cashierShiftSubmission.count({ where: { shiftId: id } })) + 1;
      return tx.cashierShiftSubmission.create({
        data: {
          shiftId: id,
          attempt,
          cashSales: f.cashSales,
          cashRefunds: f.cashRefunds,
          cashExpenses: f.cashExpenses,
          pendingExpenses: f.pendingExpenses,
          expectedCash: f.expectedCash,
          countedCash: dto.countedCash,
          variance,
          note: dto.note?.trim() || null,
          correctionReason: attempt > 1 ? correction : null,
          submittedById: user.id,
        },
      });
    });
    await this.audit.record({
      userId: user.id,
      action:
        submission.attempt > 1
          ? 'cashier_shift.resubmitted'
          : 'cashier_shift.submitted',
      entity: 'CashierShift',
      entityId: id,
      metadata: {
        attempt: submission.attempt,
        openingFloat: f.openingFloat,
        cashSales: f.cashSales,
        cashRefunds: f.cashRefunds,
        cashExpenses: f.cashExpenses,
        pendingExpenses: f.pendingExpenses,
        expectedCash: f.expectedCash,
        countedCash: dto.countedCash,
        variance,
        openedAt: shift.openedAt.toISOString(),
        closedAt: closedAt.toISOString(),
        ...(submission.correctionReason
          ? { correctionReason: submission.correctionReason }
          : {}),
      },
    });
    return this.view({ ...shift, status: 'SUBMITTED', closedAt });
  }

  async decide(
    user: SessionUser,
    id: string,
    approve: boolean,
    dto: ShiftDecisionDto,
  ) {
    const shift = await this.load(id, user.restaurantId);
    if (shift.cashierId === user.id) {
      throw new ForbiddenException({
        message: 'You cannot approve or reject your own shift',
        code: 'OWN_SHIFT',
      });
    }
    const latest = await this.prisma.cashierShiftSubmission.findFirst({
      where: { shiftId: id },
      orderBy: { attempt: 'desc' },
    });
    if (shift.status !== 'SUBMITTED' || latest?.status !== 'SUBMITTED') {
      throw new ConflictException('This shift is not waiting for a decision');
    }
    const reason = dto.reason?.trim();
    const variance = Number(latest.variance);
    if (!reason && (!approve || variance !== 0)) {
      throw new BadRequestException(
        approve
          ? 'Give a reason to approve a count that does not match'
          : 'Give a reason for the rejection',
      );
    }
    const status: CashierShiftStatus = approve ? 'APPROVED' : 'REJECTED';
    const decidedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      // Only one decision wins, even if two approvers press at once.
      const moved = await tx.cashierShift.updateMany({
        where: { id, status: 'SUBMITTED' },
        data: { status },
      });
      if (moved.count !== 1) {
        throw new ConflictException('Someone else already decided this shift');
      }
      await tx.cashierShiftSubmission.update({
        where: { id: latest.id },
        data: {
          status,
          decidedById: user.id,
          decidedAt,
          decisionReason: reason || null,
          investigationNote: dto.investigationNote?.trim() || null,
        },
      });
    });
    await this.audit.record({
      userId: user.id,
      action: approve ? 'cashier_shift.approved' : 'cashier_shift.rejected',
      entity: 'CashierShift',
      entityId: id,
      metadata: {
        cashierId: shift.cashierId,
        attempt: latest.attempt,
        expectedCash: Number(latest.expectedCash),
        countedCash: Number(latest.countedCash),
        variance,
        reason: reason || null,
        investigationNote: dto.investigationNote?.trim() || null,
      },
    });
    return this.view({ ...shift, status });
  }

  /** Manager/Owner list: shifts in a branch, newest first, with the latest count. */
  async list(
    branchId: string,
    opts: { status?: string; from?: string; to?: string },
  ) {
    const status = Object.values(CashierShiftStatus).find(
      (s) => s === opts.status,
    );
    const openedAt: Prisma.DateTimeFilter = {};
    if (opts.from) openedAt.gte = new Date(`${opts.from}T00:00:00.000Z`);
    if (opts.to)
      openedAt.lt = new Date(
        new Date(`${opts.to}T00:00:00.000Z`).getTime() + 86_400_000,
      );
    const shifts = await this.prisma.cashierShift.findMany({
      where: {
        branchId,
        ...(status ? { status } : {}),
        ...(opts.from || opts.to ? { openedAt } : {}),
      },
      include: {
        cashier: { select: { id: true, name: true } },
        submissions: { orderBy: { attempt: 'desc' }, take: 1 },
      },
      orderBy: { openedAt: 'desc' },
      take: 200,
    });
    return shifts.map(({ submissions, ...s }) => {
      const last = submissions[0];
      return {
        ...s,
        openingFloat: Number(s.openingFloat),
        attempts: last?.attempt ?? 0,
        latest: last
          ? {
              expectedCash: Number(last.expectedCash),
              pendingExpenses: Number(last.pendingExpenses),
              countedCash: Number(last.countedCash),
              variance: Number(last.variance),
              submittedAt: last.submittedAt,
              status: last.status,
              decisionReason: last.decisionReason,
            }
          : null,
      };
    });
  }

  /** Full history of one shift: for Managers/Owners, or the cashier who ran it. */
  async detail(user: SessionUser, id: string, canReview: boolean) {
    const shift = await this.load(id, user.restaurantId);
    if (!canReview && shift.cashierId !== user.id) {
      throw new NotFoundException('Shift not found');
    }
    const cashier = await this.prisma.user.findUnique({
      where: { id: shift.cashierId },
      select: { id: true, name: true },
    });
    return { ...(await this.view(shift)), cashier };
  }
}
