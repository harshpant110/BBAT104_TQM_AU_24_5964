import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  permissionSatisfied,
  type CreateApprovalRequestDto,
  type SessionUser,
} from '@nodedr-restaurant/types';
import { ApprovalRequestKind, Prisma } from '@prisma/client';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeGateway } from '../../realtime/realtime.gateway';
import { OrdersService } from './orders.service';
import type { DiscountDetails } from './settlement';

/** Who may decide each kind: the same permissions the on-the-spot PIN approval stands in for. */
export const DECIDE_PERMISSION: Record<ApprovalRequestKind, string> = {
  DISCOUNT: 'discounts.unlimited',
  CANCEL: 'orders.cancel.approve',
};

/**
 * RestroFlow phase 9 approval queue. Staff ask; someone else who holds the approving permission
 * decides from their own screen. Next to it, the on-the-spot PIN approval keeps working.
 * - DISCOUNT: approval lets the requester charge exactly that discount once (checkout marks it USED).
 * - CANCEL: approving cancels the order there and then, as the approver.
 */
@Injectable()
export class ApprovalRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async create(
    user: SessionUser,
    branchId: string,
    dto: CreateApprovalRequestDto,
  ) {
    await this.orders.assertOrderVisible(branchId, dto.orderId, user);
    const order = await this.prisma.order.findFirst({
      where: { id: dto.orderId, branchId },
      include: { payments: { select: { id: true } } },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (order.status !== 'OPEN') {
      throw new BadRequestException('Only an open bill can have a request');
    }
    let amount = Number(order.totalAmount);
    let details: DiscountDetails | undefined;
    if (dto.kind === 'DISCOUNT') {
      if (!permissionSatisfied(user.permissions, 'discounts.apply')) {
        throw new ForbiddenException('Missing permission to apply a discount');
      }
      if (order.payments.length > 0) {
        throw new BadRequestException(
          'The discount is fixed once a payment has been taken',
        );
      }
      details = {
        discountPercent: dto.discountPercent,
        discountFlat: dto.discountFlat,
        itemDiscounts: dto.itemDiscounts,
      };
      const bill = (await this.orders.previewBill(
        branchId,
        dto.orderId,
        details,
      )) as {
        discountAmount: number;
      };
      amount = bill.discountAmount;
      if (!(amount > 0))
        throw new BadRequestException('There is no discount to approve');
    } else if (
      !permissionSatisfied(user.permissions, 'orders.create') &&
      !permissionSatisfied(user.permissions, 'orders.cancel')
    ) {
      throw new ForbiddenException('Missing permission');
    }

    const request = await this.prisma.$transaction(async (tx) => {
      // A new request replaces my earlier open one of the same kind on this bill.
      await tx.approvalRequest.updateMany({
        where: {
          orderId: dto.orderId,
          kind: dto.kind,
          requestedById: user.id,
          status: { in: ['PENDING', 'APPROVED'] },
        },
        data: { status: 'WITHDRAWN' },
      });
      return tx.approvalRequest.create({
        data: {
          branchId,
          orderId: dto.orderId,
          kind: dto.kind,
          requestedById: user.id,
          reason: dto.reason,
          details: details
            ? (details as Prisma.InputJsonValue)
            : Prisma.JsonNull,
          amount,
        },
      });
    });
    await this.audit.record({
      userId: user.id,
      action: 'approval_request.created',
      entity: 'ApprovalRequest',
      entityId: request.id,
      metadata: {
        kind: dto.kind,
        orderId: dto.orderId,
        orderNumber: order.orderNumber,
        amount,
        reason: dto.reason,
        ...(details ? { details } : {}),
      },
    });
    this.realtime.emitToBranch(branchId, 'approval.requested', {
      id: request.id,
      kind: dto.kind,
    });
    return this.shape(request);
  }

  /** Pending (or recent) requests a person may decide: only kinds they hold the permission for. */
  async list(user: SessionUser, branchId: string, status = 'PENDING') {
    const kinds = (
      Object.keys(DECIDE_PERMISSION) as ApprovalRequestKind[]
    ).filter((k) =>
      permissionSatisfied(user.permissions, DECIDE_PERMISSION[k]),
    );
    if (!kinds.length) throw new ForbiddenException('Missing permission');
    const allowedStatuses = new Set([
      'ALL',
      'PENDING',
      'APPROVED',
      'REJECTED',
      'WITHDRAWN',
      'USED',
    ]);
    if (!allowedStatuses.has(status)) {
      throw new BadRequestException(
        `Unknown approval request status "${status}"`,
      );
    }
    const rows = await this.prisma.approvalRequest.findMany({
      where: {
        branchId,
        kind: { in: kinds },
        ...(status === 'ALL' ? {} : { status: status as never }),
      },
      include: {
        order: {
          select: {
            orderNumber: true,
            totalAmount: true,
            subtotal: true,
            type: true,
            table: { select: { number: true, name: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return this.withNames(rows);
  }

  /** My own requests on a bill (or all my recent ones), so the till can show their status. */
  async mine(user: SessionUser, branchId: string, orderId?: string) {
    const rows = await this.prisma.approvalRequest.findMany({
      where: {
        branchId,
        requestedById: user.id,
        ...(orderId ? { orderId } : {}),
      },
      include: {
        order: {
          select: {
            orderNumber: true,
            totalAmount: true,
            subtotal: true,
            type: true,
            table: { select: { number: true, name: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return this.withNames(rows);
  }

  async decide(
    user: SessionUser,
    branchId: string,
    id: string,
    approve: boolean,
    reason?: string,
  ) {
    const req = await this.prisma.approvalRequest.findFirst({
      where: { id, branchId },
    });
    if (!req) throw new NotFoundException('Request not found');
    if (!permissionSatisfied(user.permissions, DECIDE_PERMISSION[req.kind])) {
      throw new ForbiddenException('Missing permission');
    }
    if (req.requestedById === user.id) {
      throw new ForbiddenException({
        message: 'You cannot decide your own request',
        code: 'OWN_REQUEST',
      });
    }
    if (!approve && !reason?.trim()) {
      throw new BadRequestException('Give a reason for the rejection');
    }
    const decided = {
      decidedById: user.id,
      decidedAt: new Date(),
      decisionReason: reason?.trim() || null,
    };
    // Claim it: only one decision wins.
    const claimed = await this.prisma.approvalRequest.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: approve ? 'APPROVED' : 'REJECTED', ...decided },
    });
    if (claimed.count !== 1) {
      throw new ConflictException(
        'This request was already decided or withdrawn',
      );
    }
    if (approve && req.kind === 'CANCEL') {
      try {
        await this.orders.cancelOrder(
          branchId,
          req.orderId,
          user.id,
          req.reason,
          {
            confirmStarted: true,
            actor: user,
          },
        );
      } catch (e) {
        // The cancellation did not happen: put the request back for another try.
        await this.prisma.approvalRequest.update({
          where: { id },
          data: {
            status: 'PENDING',
            decidedById: null,
            decidedAt: null,
            decisionReason: null,
          },
        });
        throw e;
      }
      await this.prisma.approvalRequest.update({
        where: { id },
        data: { status: 'USED', usedAt: new Date() },
      });
    }
    await this.audit.record({
      userId: user.id,
      action: approve
        ? 'approval_request.approved'
        : 'approval_request.rejected',
      entity: 'ApprovalRequest',
      entityId: id,
      metadata: {
        kind: req.kind,
        orderId: req.orderId,
        requestedById: req.requestedById,
        amount: Number(req.amount),
        reason: req.reason,
        decisionReason: decided.decisionReason,
      },
    });
    this.realtime.emitToBranch(branchId, 'approval.decided', { id, approve });
    return this.shape(
      await this.prisma.approvalRequest.findUniqueOrThrow({ where: { id } }),
    );
  }

  async withdraw(user: SessionUser, branchId: string, id: string) {
    const done = await this.prisma.approvalRequest.updateMany({
      where: {
        id,
        branchId,
        requestedById: user.id,
        status: { in: ['PENDING', 'APPROVED'] },
      },
      data: { status: 'WITHDRAWN' },
    });
    if (done.count !== 1)
      throw new ConflictException('This request can no longer be withdrawn');
    await this.audit.record({
      userId: user.id,
      action: 'approval_request.withdrawn',
      entity: 'ApprovalRequest',
      entityId: id,
    });
    return { ok: true };
  }

  private async withNames<
    T extends { requestedById: string; decidedById: string | null },
  >(rows: (T & Parameters<ApprovalRequestsService['shape']>[0])[]) {
    const ids = [
      ...new Set(
        rows.flatMap((r) => [r.requestedById, r.decidedById]).filter(Boolean),
      ),
    ] as string[];
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    const name = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({
      ...this.shape(r),
      requestedByName: name.get(r.requestedById) ?? null,
      decidedByName: r.decidedById ? (name.get(r.decidedById) ?? null) : null,
    }));
  }

  private shape<T extends { amount: Prisma.Decimal }>(r: T) {
    return { ...r, amount: Number(r.amount) };
  }
}
