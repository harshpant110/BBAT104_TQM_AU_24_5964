import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  resolveTaxLabel,
  type PublicTakeawayOrderDto,
} from '@nodedr-restaurant/types';
import { Prisma } from '@prisma/client';
import { storedTimeZone } from '../../common/time';
import { PrismaService } from '../../prisma/prisma.service';
import { BillShareService } from '../bill-share/bill-share.service';
import { gstChargeable } from '../gst/gst.calc';
import { assertMenuItemsAvailable } from '../menu/item-availability';
import { OrdersService } from '../orders/orders.service';
import { PublicMenuService } from './public-menu.service';

const MAX_ORDER_ATTEMPTS = 3;
const KEY_PREFIX = 'web-takeaway:';

/**
 * RestroFlow phase 6: guest takeaway from the restaurant's own website.
 * No account and no staff data. The order is an ordinary TAKEAWAY order on
 * the primary branch (same kitchen and billing path as the POS), always
 * waits for staff acceptance unless the branch auto-confirms, and is priced
 * only by OrdersService. The guest gets a signed, expiring status link.
 */
@Injectable()
export class PublicTakeawayService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ordersService: OrdersService,
    private readonly publicMenu: PublicMenuService,
    private readonly links: BillShareService,
  ) {}

  private async branch() {
    // The one restaurant (the first created, as the website uses) and its primary branch.
    const r = await this.prisma.restaurant.findFirst({
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    const branch = r
      ? await this.prisma.branch.findFirst({
          where: { restaurantId: r.id, isPrimary: true, isActive: true },
          include: { restaurant: true },
        })
      : null;
    if (!branch) throw new NotFoundException('Ordering is not available');
    return branch;
  }

  async getMenu() {
    const branch = await this.branch();
    const open =
      branch.websiteTakeawayEnabled && !branch.customerOrderingPaused;
    const categories = open
      ? await this.publicMenu.menuCategoriesForBranch(branch.id)
      : [];
    return {
      open,
      // Why it is closed, so the page can say so honestly.
      reason: !branch.websiteTakeawayEnabled
        ? 'DISABLED'
        : branch.customerOrderingPaused
          ? 'PAUSED'
          : null,
      restaurantName: branch.restaurant.name,
      branchName: branch.name,
      logoUrl: branch.restaurant.logoUrl ?? null,
      country: branch.country,
      services: { dineIn: false, takeaway: true },
      currency: branch.restaurant.currency,
      timezone: storedTimeZone(branch.restaurant.timezone),
      taxMode: branch.taxMode,
      taxLabel: resolveTaxLabel(branch.taxRegime, branch.taxLabel),
      collectsGst: gstChargeable(branch, new Date()),
      gstRegistrationStatus: branch.gstRegistrationStatus,
      serviceChargePercent: branch.serviceChargePercent,
      serviceChargeFlat: branch.serviceChargeFlat,
      minOrderAmount: Number(branch.restaurant.onlineMinOrderAmount),
      categories: categories.filter((c) => c.items.length > 0),
    };
  }

  async createOrder(dto: PublicTakeawayOrderDto) {
    const branch = await this.branch();
    if (!branch.websiteTakeawayEnabled)
      throw new BadRequestException(
        'Takeaway ordering is not available online. Please call the restaurant.',
      );
    if (branch.customerOrderingPaused)
      throw new BadRequestException(
        'Online ordering is temporarily paused. Please call the restaurant.',
      );

    const clientRequestId = `${KEY_PREFIX}${dto.requestId}`;
    const existing = await this.findByRequestId(branch.id, clientRequestId);
    if (existing) return this.confirmation(existing);

    const ids = [...new Set(dto.items.map((i) => i.menuItemId))];
    assertMenuItemsAvailable(
      ids,
      await this.prisma.menuItem.findMany({
        where: { id: { in: ids }, branchId: branch.id },
        select: {
          id: true,
          isActive: true,
          pausedUntil: true,
          category: { select: { isActive: true } },
        },
      }),
    );

    const actor = await this.prisma.userBranch.findFirst({
      where: { branchId: branch.id },
      orderBy: { userId: 'asc' },
    });
    if (!actor)
      throw new NotFoundException(
        'This restaurant has no staff to receive the order',
      );
    const minOrderAmount = Number(branch.restaurant.onlineMinOrderAmount);

    for (let attempt = 1; ; attempt++) {
      try {
        const order = await this.ordersService.createOrder(
          branch.id,
          actor.userId,
          {
            type: 'TAKEAWAY',
            guestName: dto.customerName,
            guestPhone: dto.customerPhone,
            // The customer is never resolved from a typed phone number: an
            // anonymous form must not attach orders to somebody's profile.
            skipCustomerResolution: true,
            notes: ['Website takeaway', dto.notes].filter(Boolean).join(' · '),
            items: dto.items.map((i) => ({
              menuItemId: i.menuItemId,
              quantity: i.quantity,
              modifierIds: i.modifierIds,
              ...(i.weightGrams != null ? { weightGrams: i.weightGrams } : {}),
              ...(i.grossWeightGrams != null
                ? { grossWeightGrams: i.grossWeightGrams }
                : {}),
              ...(i.tareWeightGrams != null
                ? { tareWeightGrams: i.tareWeightGrams }
                : {}),
              ...(i.comboSelections?.length
                ? { comboSelections: i.comboSelections }
                : {}),
            })),
          },
          {
            channel: 'ONLINE',
            clientRequestId,
            requireAcceptance: true,
            minOrderAmount: minOrderAmount > 0 ? minOrderAmount : undefined,
          },
        );
        const row = await this.findByRequestId(branch.id, clientRequestId);
        return this.confirmation(row ?? { ...order, branchId: branch.id });
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002'
        ) {
          const dup = await this.findByRequestId(branch.id, clientRequestId);
          if (dup) return this.confirmation(dup);
          if (attempt < MAX_ORDER_ATTEMPTS) continue;
        }
        throw err;
      }
    }
  }

  /** What the status link shows: this one order, no staff, no payments, no internal ids. */
  async status(token: string) {
    const { orderId, branchId } = this.links.verifyTrackToken(token);
    const o = await this.prisma.order.findFirst({
      where: {
        id: orderId,
        branchId,
        type: 'TAKEAWAY',
        clientRequestId: { startsWith: KEY_PREFIX },
      },
      select: {
        orderNumber: true,
        status: true,
        acceptance: true,
        guestName: true,
        createdAt: true,
        subtotal: true,
        taxAmount: true,
        serviceChargeAmount: true,
        discountAmount: true,
        totalAmount: true,
        items: {
          where: { status: { not: 'CANCELLED' } },
          select: { nameSnapshot: true, quantity: true, lineTotal: true },
        },
        billedAt: true,
        kots: { select: { status: true } },
        _count: { select: { payments: true } },
        branch: {
          select: {
            name: true,
            phone: true,
            taxMode: true,
            restaurant: { select: { currency: true, name: true } },
          },
        },
      },
    });
    if (!o) throw new NotFoundException('Order not found');
    return {
      orderNumber: o.orderNumber,
      name: o.guestName,
      placedAt: o.createdAt,
      stage: takeawayStage(o),
      paid: o.status === 'PAID',
      paidAt: o.status === 'PAID' ? o.billedAt : null,
      canCancel: guestMayCancel(o),
      currency: o.branch.restaurant.currency,
      restaurant: o.branch.restaurant.name,
      restaurantPhone: o.branch.phone,
      items: o.items.map((i) => ({
        name: i.nameSnapshot,
        quantity: i.quantity,
        lineTotal: Number(i.lineTotal),
      })),
      subtotal: Number(o.subtotal),
      discount: Number(o.discountAmount),
      tax: Number(o.taxAmount),
      taxIncluded: o.branch.taxMode === 'INCLUSIVE',
      serviceCharge: Number(o.serviceChargeAmount),
      total: Number(o.totalAmount),
    };
  }

  /**
   * RestroFlow: the guest cancels their own online takeaway while nothing is
   * paid and the kitchen has not started it. Same audited path as staff
   * cancellations (source CUSTOMER, no staff user); the record stays.
   */
  async cancel(token: string, reason?: string) {
    const { orderId, branchId } = this.links.verifyTrackToken(token);
    const o = await this.prisma.order.findFirst({
      where: {
        id: orderId,
        branchId,
        type: 'TAKEAWAY',
        clientRequestId: { startsWith: KEY_PREFIX },
      },
      select: {
        status: true,
        acceptance: true,
        kots: { select: { status: true } },
        _count: { select: { payments: true } },
      },
    });
    if (!o) throw new NotFoundException('Order not found');
    if (!guestMayCancel(o)) {
      throw new ConflictException({
        statusCode: 409,
        code: 'CANNOT_CANCEL',
        message:
          'This order can no longer be cancelled online. Please call the restaurant.',
      });
    }
    const note = reason?.trim();
    try {
      // No confirmStarted: if the kitchen started meanwhile, this refuses.
      await this.ordersService.cancelOrder(
        branchId,
        orderId,
        null,
        note
          ? `Cancelled by the guest online: ${note}`
          : 'Cancelled by the guest online',
        { source: 'CUSTOMER' },
      );
    } catch (e) {
      if (e instanceof NotFoundException) throw e;
      throw new ConflictException({
        statusCode: 409,
        code: 'CANNOT_CANCEL',
        message:
          'This order can no longer be cancelled online. Please call the restaurant.',
      });
    }
    return this.status(token);
  }

  private findByRequestId(branchId: string, clientRequestId: string) {
    return this.prisma.order.findFirst({
      where: { branchId, clientRequestId },
      select: {
        id: true,
        branchId: true,
        orderNumber: true,
        acceptance: true,
        totalAmount: true,
      },
    });
  }

  private confirmation(o: {
    id: string;
    branchId: string;
    orderNumber: string;
    acceptance?: string | null;
    totalAmount: Prisma.Decimal | number;
  }) {
    return {
      orderNumber: o.orderNumber,
      acceptance: o.acceptance ?? 'NOT_REQUIRED',
      total: Number(o.totalAmount),
      statusToken: this.links.issueTrackToken(o.id, o.branchId),
    };
  }
}

/** One honest line for the guest, derived only from server state. */
/** Open, unpaid and the kitchen has not started (or the restaurant has not accepted yet). */
export function guestMayCancel(o: {
  status: string;
  acceptance: string;
  kots: { status: string }[];
  _count: { payments: number };
}): boolean {
  return (
    o.status === 'OPEN' &&
    o.acceptance !== 'REJECTED' &&
    o._count.payments === 0 &&
    !o.kots.some((k) => ['PREPARING', 'READY', 'SERVED'].includes(k.status))
  );
}

export function takeawayStage(o: {
  status: string;
  acceptance: string;
  kots: { status: string }[];
}):
  | 'AWAITING_CONFIRMATION'
  | 'DECLINED'
  | 'CANCELLED'
  | 'RECEIVED'
  | 'PREPARING'
  | 'READY'
  | 'COLLECTED' {
  if (o.acceptance === 'REJECTED') return 'DECLINED';
  if (o.status === 'CANCELLED' || o.status === 'VOID') return 'CANCELLED';
  if (o.acceptance === 'PENDING') return 'AWAITING_CONFIRMATION';
  const k = o.kots
    .map((x) => x.status)
    .filter((s) => s !== 'CANCELLED' && s !== 'REJECTED');
  if (k.length > 0 && k.every((s) => s === 'SERVED')) return 'COLLECTED';
  if (k.length > 0 && k.every((s) => s === 'READY' || s === 'SERVED'))
    return 'READY';
  if (k.some((s) => s === 'PREPARING' || s === 'ACCEPTED')) return 'PREPARING';
  return 'RECEIVED';
}
