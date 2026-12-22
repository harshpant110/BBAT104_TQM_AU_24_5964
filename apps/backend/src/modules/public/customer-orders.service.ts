import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { Prisma } from '@prisma/client';
import type {
  CustomerPayDto,
  CustomerTakeawayOrderDto,
} from '@nodedr-restaurant/types';
import { PrismaService } from '../../prisma/prisma.service';
import { GatewayPaymentsService } from '../../payment-gateways/gateway-payments.service';
import type { CustomerPrincipal } from '../customer-accounts/customer-accounts.service';
import { OrdersService } from '../orders/orders.service';
import {
  guestMayCancel,
  PublicTakeawayService,
  takeawayStage,
} from './public-takeaway.service';

/** An online order nobody paid is given up after this long, so staff are not left with a dead order. */
const UNPAID_ORDER_MS = 30 * 60_000;
/** A payment page the customer closed early is still asked about for this long (a lost webhook is caught here). */
const WATCH_PAYMENT_MS = 60 * 60_000;

const listSelect = {
  id: true,
  orderNumber: true,
  type: true,
  status: true,
  acceptance: true,
  payIntent: true,
  heldForPayment: true,
  createdAt: true,
  totalAmount: true,
  kots: { select: { status: true } },
  items: {
    where: { status: { not: 'CANCELLED' } },
    select: { nameSnapshot: true, quantity: true, lineTotal: true },
  },
  _count: { select: { payments: true } },
} satisfies Prisma.OrderSelect;
type OrderRow = Prisma.OrderGetPayload<{ select: typeof listSelect }>;

/**
 * What a signed-in customer may do with orders. Everything is looked up by the account in the session: an order id
 * that belongs to somebody else answers exactly like one that does not exist.
 */
@Injectable()
export class CustomerOrdersService {
  private readonly logger = new Logger(CustomerOrdersService.name);
  private sweeping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly takeaway: PublicTakeawayService,
    private readonly payments: GatewayPaymentsService,
  ) {}

  async placeTakeaway(c: CustomerPrincipal, dto: CustomerTakeawayOrderDto) {
    const gateway = await this.payments.activeSummary(c.restaurantId);
    if (!gateway?.methods.length)
      throw new ConflictException({
        code: 'ONLINE_PAYMENT_UNAVAILABLE',
        message:
          'Online payment is not available right now. Please call the restaurant to order.',
      });
    const order = await this.takeaway.place(dto, c);
    return this.get(c, order.id);
  }

  async list(c: CustomerPrincipal) {
    const rows = await this.prisma.order.findMany({
      where: { customerAccountId: c.id },
      select: listSelect,
      orderBy: { createdAt: 'desc' },
      // shortcut: the newest 50 orders, add paging when a regular needs more
      take: 50,
    });
    return rows.map((o) => this.summary(o));
  }

  async get(c: CustomerPrincipal, id: string) {
    // The payer has just come back, or is waiting: ask the provider (at most every 2 seconds per payment).
    const open = await this.prisma.gatewayPayment.findFirst({
      where: {
        orderId: (await this.own(c, id)).id,
        status: { in: ['CREATED', 'NEEDS_REVIEW'] },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (open) await this.payments.refresh(open.id);

    const o = await this.prisma.order.findFirstOrThrow({
      where: { id, customerAccountId: c.id },
      select: {
        ...listSelect,
        guestName: true,
        guestPhone: true,
        notes: true,
        subtotal: true,
        discountAmount: true,
        taxAmount: true,
        serviceChargeAmount: true,
        table: { select: { number: true, name: true } },
        payments: { select: { method: true, amount: true } },
        refunds: { select: { amount: true } },
        branch: {
          select: {
            name: true,
            phone: true,
            taxMode: true,
            restaurant: { select: { currency: true } },
          },
        },
      },
    });
    const attempt = await this.prisma.gatewayPayment.findFirst({
      where: { orderId: id },
      orderBy: { createdAt: 'desc' },
      select: { status: true, mode: true, method: true, appliedAt: true },
    });
    const gateway = await this.payments.activeSummary(c.restaurantId);
    const review = attempt?.status === 'NEEDS_REVIEW';
    return {
      ...this.summary(o),
      name: o.guestName,
      phone: o.guestPhone,
      notes: o.notes,
      table: o.table ? (o.table.name ?? `Table ${o.table.number}`) : null,
      currency: o.branch.restaurant.currency,
      branch: o.branch.name,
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
      payment: {
        // Paid only once the order itself is settled on the server; an attempt alone never counts.
        state:
          o.status === 'PAID'
            ? ('PAID' as const)
            : review
              ? ('REVIEW' as const)
              : ('UNPAID' as const),
        methods: o.payments.map((p) => p.method),
        refunded: o.refunds.reduce((sum, r) => sum + Number(r.amount), 0),
        lastAttempt: attempt?.status ?? null,
        // A sandbox payment moved no money, so the order stays unpaid unless this server is a demo that settles
        // test payments. A paid order says "test" only when the test payment is what paid it.
        test:
          attempt?.mode === 'TEST' &&
          (o.status !== 'PAID' || !!attempt.appliedAt),
        // A table order was placed with the table's live pass, so its own customer may pay it from here too.
        options:
          o.status === 'OPEN' &&
          o.payIntent === 'ONLINE' &&
          o.acceptance !== 'PENDING' &&
          !review
            ? (gateway?.methods ?? [])
            : [],
      },
      canCancel: o.type === 'TAKEAWAY' && guestMayCancel(o),
    };
  }

  /** Opens the provider's page for UPI or card. The amount is the server's bill; asking twice returns the same page. */
  async pay(
    c: CustomerPrincipal,
    id: string,
    dto: CustomerPayDto,
    origin?: string,
  ) {
    const o = await this.own(c, id);
    if (o.status === 'PAID')
      throw new ConflictException({
        code: 'PAYMENT_RECEIVED',
        message: 'This order is already paid.',
      });
    if (o.status !== 'OPEN' || o.payIntent !== 'ONLINE')
      throw new ConflictException('This order cannot be paid online.');
    if (o.acceptance === 'PENDING')
      throw new ConflictException({
        code: 'NOT_CONFIRMED',
        message:
          'The restaurant has not confirmed this order yet. You can pay as soon as it does.',
      });
    const review = await this.prisma.gatewayPayment.findFirst({
      where: { orderId: id, status: 'NEEDS_REVIEW' },
      select: { id: true },
    });
    if (review)
      throw new ConflictException({
        code: 'PAYMENT_REVIEW',
        message:
          'We received a payment that needs checking. Please call the restaurant before paying again.',
      });
    const p = await this.payments.create(
      c.restaurantId,
      o.branchId,
      o.id,
      o.createdById,
      {
        method: dto.method,
        origin,
        returnPath: `/account/orders/${o.id}`,
        customerName: o.guestName ?? undefined,
        customerPhone: o.guestPhone ?? c.phone ?? undefined,
      },
    );
    return { checkoutUrl: p.checkoutUrl, test: p.mode === 'TEST' };
  }

  async cancel(c: CustomerPrincipal, id: string, reason?: string) {
    const o = await this.own(c, id);
    if (o.type !== 'TAKEAWAY')
      throw new ConflictException(
        'Please ask the staff at your table to change this order.',
      );
    await this.takeaway.cancelOrder(o.branchId, o.id, reason);
    return this.get(c, id);
  }

  // --- helpers ---------------------------------------------------------------

  private async own(c: CustomerPrincipal, id: string) {
    const o = await this.prisma.order.findFirst({
      where: { id, customerAccountId: c.id },
      select: {
        id: true,
        branchId: true,
        type: true,
        status: true,
        acceptance: true,
        payIntent: true,
        createdById: true,
        guestName: true,
        guestPhone: true,
      },
    });
    if (!o) throw new NotFoundException('Order not found');
    return o;
  }

  private summary(o: OrderRow) {
    const stage = takeawayStage(o);
    return {
      id: o.id,
      orderNumber: o.orderNumber,
      type:
        o.type === 'TAKEAWAY' ? ('TAKEAWAY' as const) : ('DINE_IN' as const),
      placedAt: o.createdAt,
      total: Number(o.totalAmount),
      itemCount: o.items.reduce((n, i) => n + i.quantity, 0),
      paid: o.status === 'PAID',
      stage:
        o.status === 'OPEN' && o.heldForPayment && stage === 'RECEIVED'
          ? ('AWAITING_PAYMENT' as const)
          : stage,
    };
  }

  // --- clean-up ----------------------------------------------------------------

  /**
   * Keeps online orders honest when nobody is looking: a confirmed payment whose webhook got lost still settles its
   * order, a cancelled order's payment page is closed, and an order nobody paid is given up.
   */
  @Cron(CronExpression.EVERY_MINUTE)
  async sweep(now = Date.now()) {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const open = await this.prisma.gatewayPayment.findMany({
        where: {
          status: 'CREATED',
          providerRef: { not: null },
          createdAt: { gt: new Date(now - WATCH_PAYMENT_MS) },
        },
        orderBy: { createdAt: 'asc' },
        take: 50,
        select: { id: true, orderId: true },
      });
      const online = new Map(
        (
          await this.prisma.order.findMany({
            where: {
              id: { in: open.map((p) => p.orderId) },
              payIntent: 'ONLINE',
            },
            select: { id: true, status: true },
          })
        ).map((o) => [o.id, o.status]),
      );
      for (const p of open) {
        const status = online.get(p.orderId);
        if (!status) continue; // a till link: the cashier's screen follows it
        await this.quietly(p.orderId, () =>
          status === 'CANCELLED'
            ? this.payments.closeOpenPayments(p.orderId)
            : this.payments.refresh(p.id),
        );
      }

      const cutoff = new Date(now - UNPAID_ORDER_MS);
      const unpaid = await this.prisma.order.findMany({
        where: {
          type: 'TAKEAWAY',
          status: 'OPEN',
          payIntent: 'ONLINE',
          heldForPayment: true,
          customerAccountId: { not: null },
          payments: { none: {} },
          // The clock starts when the customer could pay: at once, or when staff confirmed the order.
          OR: [
            { acceptance: 'NOT_REQUIRED', createdAt: { lt: cutoff } },
            {
              acceptance: 'ACCEPTED',
              createdAt: { lt: cutoff },
              OR: [{ acceptedAt: null }, { acceptedAt: { lt: cutoff } }],
            },
          ],
        },
        take: 50,
        select: { id: true, branchId: true },
      });
      for (const o of unpaid) {
        await this.quietly(o.id, async () => {
          const review = await this.prisma.gatewayPayment.findFirst({
            where: { orderId: o.id, status: 'NEEDS_REVIEW' },
            select: { id: true },
          });
          if (review) return; // money may have arrived: staff decide
          await this.payments.closeOpenPayments(o.id);
          await this.orders.cancelOrder(
            o.branchId,
            o.id,
            null,
            'Not paid online in time',
            { source: 'CUSTOMER' },
          );
        });
      }
    } catch (e) {
      this.logger.error(
        `Online order clean-up failed: ${(e as Error).message}`,
      );
    } finally {
      this.sweeping = false;
    }
  }

  private async quietly(orderId: string, work: () => Promise<unknown>) {
    try {
      await work();
    } catch (e) {
      this.logger.warn(`Online order ${orderId}: ${(e as Error).message}`);
    }
  }
}
