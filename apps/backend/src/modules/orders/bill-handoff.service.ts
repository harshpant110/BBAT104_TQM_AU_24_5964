import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '@nodedr-restaurant/types';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../audit/audit.service';
import { round2 } from '../../common/money';
import { BranchTimeService } from '../../common/services/branch-time.service';
import { localDate, zonedRange } from '../../common/time';
import { NotificationsService } from '../../notifications/notifications.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeGateway } from '../../realtime/realtime.gateway';
import { OrdersService } from './orders.service';

const ROW_SELECT = {
  id: true,
  orderNumber: true,
  type: true,
  status: true,
  guestName: true,
  totalAmount: true,
  billRequestedAt: true,
  billTakenAt: true,
  table: { select: { id: true, number: true, name: true } },
  billRequestedBy: { select: { id: true, name: true } },
  billTakenBy: { select: { id: true, name: true } },
  payments: { select: { amount: true } },
  refunds: { where: { beforeSettlement: true }, select: { amount: true } },
} satisfies Prisma.OrderSelect;

type HandoffRow = Prisma.OrderGetPayload<{ select: typeof ROW_SELECT }>;

/**
 * RestroFlow Phase 5: the waiter-to-cashier bill handoff and the waiter's own
 * day. A waiter asks for the bill (they never take the money); a cashier sees
 * the queue, takes a bill so two cashiers do not work on it at once, and
 * settles it through the normal checkout. The request ends when the bill is
 * settled or cancelled, because the queue only lists open bills.
 */
@Injectable()
export class BillHandoffService {
  private readonly logger = new Logger(BillHandoffService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeGateway,
    private readonly time: BranchTimeService,
  ) {}

  /** A waiter (or anyone who may see the order) asks a cashier for the bill. */
  async requestBill(branchId: string, orderId: string, user: SessionUser) {
    await this.orders.assertOrderVisible(branchId, orderId, user);
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, branchId },
      select: {
        id: true,
        status: true,
        acceptance: true,
        orderNumber: true,
        billRequestedAt: true,
        _count: { select: { items: true } },
        table: { select: { number: true } },
      },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (order.status !== 'OPEN')
      throw new BadRequestException(
        'Only an open bill can be sent to the cashier',
      );
    if (order.acceptance === 'PENDING' || order.acceptance === 'REJECTED')
      throw new BadRequestException(
        'Accept this order before sending the bill to the cashier',
      );
    if (order._count.items === 0)
      throw new BadRequestException('This bill has no items yet');
    // Asking twice changes nothing: the first request keeps its place in the queue.
    if (order.billRequestedAt) return this.requestRow(orderId);

    const claimed = await this.prisma.order.updateMany({
      where: { id: orderId, branchId, status: 'OPEN', billRequestedAt: null },
      data: { billRequestedAt: new Date(), billRequestedById: user.id },
    });
    if (claimed.count === 1) {
      await this.audit.record({
        userId: user.id,
        action: 'order.bill_requested',
        entity: 'Order',
        entityId: orderId,
        metadata: { orderNumber: order.orderNumber },
      });
      this.realtime.emitToBranch(branchId, 'order.updated', { id: orderId });
      try {
        await this.notifications.notifyByPermission(
          branchId,
          'payments.collect',
          {
            type: 'order.bill_requested',
            title: 'Bill requested',
            body: order.table
              ? `Order ${order.orderNumber}, table ${order.table.number}, is ready to settle`
              : `Order ${order.orderNumber} is ready to settle`,
            entity: 'Order',
            entityId: orderId,
          },
        );
      } catch (err) {
        this.logger.warn(
          `Failed to notify cashiers about bill ${orderId}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return this.requestRow(orderId);
  }

  /** The cashier takes a requested bill. Someone else's bill answers 409. */
  async takeBill(branchId: string, orderId: string, user: SessionUser) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, branchId },
      select: {
        status: true,
        orderNumber: true,
        billRequestedAt: true,
        billTakenById: true,
      },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (order.status !== 'OPEN' || !order.billRequestedAt)
      throw new BadRequestException('Nobody has asked for this bill');
    if (order.billTakenById === user.id) return this.requestRow(orderId);
    const taken = await this.prisma.order.updateMany({
      where: {
        id: orderId,
        branchId,
        status: 'OPEN',
        billRequestedAt: { not: null },
        billTakenById: null,
      },
      data: { billTakenAt: new Date(), billTakenById: user.id },
    });
    if (taken.count === 0)
      throw new ConflictException(
        'Another cashier has already taken this bill',
      );
    await this.audit.record({
      userId: user.id,
      action: 'order.bill_taken',
      entity: 'Order',
      entityId: orderId,
      metadata: { orderNumber: order.orderNumber },
    });
    this.realtime.emitToBranch(branchId, 'order.updated', { id: orderId });
    return this.requestRow(orderId);
  }

  /** Open bills a waiter has passed to the till, oldest first. */
  async queue(branchId: string) {
    const rows = await this.prisma.order.findMany({
      where: { branchId, status: 'OPEN', billRequestedAt: { not: null } },
      select: ROW_SELECT,
      orderBy: { billRequestedAt: 'asc' },
    });
    return rows.map((r) => this.shape(r));
  }

  /** The signed-in person's own orders today: what a waiter sees as personal performance. */
  async myStats(branchId: string, userId: string) {
    const tz = await this.time.tzForBranch(branchId);
    const date = localDate(new Date(), tz);
    const range = zonedRange(date, date, tz);
    const orders = await this.prisma.order.findMany({
      where: { branchId, createdById: userId, createdAt: range },
      select: {
        status: true,
        type: true,
        voidedAt: true,
        totalAmount: true,
        guestCount: true,
        billRequestedAt: true,
        items: { select: { quantity: true } },
      },
    });
    const settled = orders.filter((o) => o.status === 'PAID' && !o.voidedAt);
    return {
      date,
      orders: orders.length,
      open: orders.filter((o) => o.status === 'OPEN').length,
      settled: settled.length,
      cancelled: orders.filter((o) => o.status === 'CANCELLED').length,
      dineIn: orders.filter((o) => o.type === 'DINE_IN').length,
      takeaway: orders.filter((o) => o.type === 'TAKEAWAY').length,
      items: orders.reduce(
        (sum, o) => sum + o.items.reduce((s, i) => s + i.quantity, 0),
        0,
      ),
      covers: orders.reduce((sum, o) => sum + (o.guestCount ?? 0), 0),
      billsRequested: orders.filter((o) => o.billRequestedAt).length,
      settledValue: round2(
        settled.reduce((sum, o) => sum + Number(o.totalAmount), 0),
      ),
    };
  }

  private shape(r: HandoffRow) {
    const received = round2(
      r.payments.reduce((s, p) => s + Number(p.amount), 0) -
        r.refunds.reduce((s, x) => s + Number(x.amount), 0),
    );
    const total = Number(r.totalAmount);
    return {
      id: r.id,
      orderNumber: r.orderNumber,
      type: r.type,
      status: r.status,
      guestName: r.guestName,
      table: r.table,
      total,
      received,
      due: round2(Math.max(0, total - received)),
      requestedAt: r.billRequestedAt,
      requestedBy: r.billRequestedBy,
      takenAt: r.billTakenAt,
      takenBy: r.billTakenBy,
    };
  }

  private async requestRow(orderId: string) {
    const row = await this.prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      select: ROW_SELECT,
    });
    return this.shape(row);
  }
}
