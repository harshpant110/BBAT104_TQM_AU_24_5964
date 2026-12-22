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
import { websiteBranch } from '../../common/website-branch';
import { PrismaService } from '../../prisma/prisma.service';
import { GatewayPaymentsService } from '../../payment-gateways/gateway-payments.service';
import { BillShareService } from '../bill-share/bill-share.service';
import type { CustomerPrincipal } from '../customer-accounts/customer-accounts.service';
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
    private readonly payments: GatewayPaymentsService,
  ) {}

  async getMenu() {
    const branch = await websiteBranch(this.prisma);
    const open =
      branch.websiteTakeawayEnabled && !branch.customerOrderingPaused;
    const categories = open
      ? await this.publicMenu.menuCategoriesForBranch(branch.id)
      : [];
    const gateway = await this.payments.activeSummary(branch.restaurantId);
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
      // How a signed-in customer can pay. Empty = online payment is not set up.
      payment: {
        methods: gateway?.methods ?? [],
        test: gateway?.mode === 'TEST',
      },
      categories: categories.filter((c) => c.items.length > 0),
    };
  }

  /** Pay-at-pickup order without an account. Closed once the website can take UPI or cards: then it is paid online. */
  async createOrder(dto: PublicTakeawayOrderDto) {
    const { restaurantId } = await websiteBranch(this.prisma);
    if ((await this.payments.activeSummary(restaurantId))?.methods.length)
      throw new ConflictException({
        code: 'PAY_ONLINE',
        message:
          'Takeaway orders are paid online now. Please sign in on the website to order.',
      });
    return this.confirmation(await this.place(dto));
  }

  /**
   * One takeaway order on the primary branch. With a signed-in customer it is theirs, and the kitchen waits until
   * it is paid online; the same request sent twice returns the first order.
   */
  async place(dto: PublicTakeawayOrderDto, customer?: CustomerPrincipal) {
    const branch = await websiteBranch(this.prisma);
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
    if (existing) return this.sameOwner(existing, customer);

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
            ...(customer?.customer.branchId === branch.id
              ? { customerId: customer.customerId }
              : {}),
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
            ...(customer
              ? {
                  customerAccountId: customer.id,
                  payIntent: 'ONLINE' as const,
                  heldForPayment: true,
                }
              : {}),
          },
        );
        return order;
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002'
        ) {
          const dup = await this.findByRequestId(branch.id, clientRequestId);
          if (dup) return this.sameOwner(dup, customer);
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
    await this.cancelOrder(branchId, orderId, reason);
    return this.status(token);
  }

  /** Shared by the status link and the customer's account; the caller has already proved whose order it is. */
  async cancelOrder(branchId: string, orderId: string, reason?: string) {
    // An open payment page must not be able to take money for an order that is about to be cancelled.
    await this.payments.closeOpenPayments(orderId);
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
        customerAccountId: true,
      },
    });
  }

  /** A repeated request gets its own order back, never somebody else's. */
  private sameOwner<T extends { customerAccountId: string | null }>(
    order: T,
    customer?: CustomerPrincipal,
  ): T {
    if (order.customerAccountId !== (customer?.id ?? null))
      throw new ConflictException('Please send this order again');
    return order;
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
