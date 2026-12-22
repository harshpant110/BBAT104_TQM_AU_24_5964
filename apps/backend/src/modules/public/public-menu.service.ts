import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type {
  CartItemDto,
  OnlinePaymentMethod,
} from '@nodedr-restaurant/types';
import { NotificationsService } from '../../notifications/notifications.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeGateway } from '../../realtime/realtime.gateway';
import { GatewayPaymentsService } from '../../payment-gateways/gateway-payments.service';
import { PaymentGatewaysService } from '../../payment-gateways/payment-gateways.service';
import type { CustomerPrincipal } from '../customer-accounts/customer-accounts.service';
import { CATEGORY_ORDER } from '../menu/category-order';
import { OrdersService } from '../orders/orders.service';
import { RatingsService } from '../ratings/ratings.service';
import { AllergensService } from '../allergens/allergens.service';
import {
  effectiveItemTaxRate,
  gstChargeable,
  guestTaxInfo,
  type GstBranchConfig,
} from '../gst/gst.calc';
import {
  GUEST_BILL_ORDER_SELECT,
  guestBillOfOrder,
  mergeGuestBills,
} from '../gst/guest-bill';
import { projectMenuAllergens } from '../allergens/allergen-projection';
import {
  SessionError,
  TableSessionsService,
} from '../tables/table-sessions.service';

/** An order as the phones at the table may see it: never the linked customer profile or its account. */
function guestView<T extends object>(
  order: T,
): Omit<T, 'customer' | 'customerAccountId'> {
  return { ...order, customer: undefined, customerAccountId: undefined };
}

@Injectable()
export class PublicMenuService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ordersService: OrdersService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeGateway,
    private readonly gateways: PaymentGatewaysService,
    private readonly gatewayPayments: GatewayPaymentsService,
    private readonly sessions: TableSessionsService,
    private readonly ratings: RatingsService,
    private readonly allergens: AllergensService,
  ) {}

  private async resolveTable(qrToken: string) {
    const table = await this.prisma.table.findUnique({
      where: { qrToken },
      include: {
        floor: { include: { branch: { include: { restaurant: true } } } },
      },
    });
    if (!table) throw new NotFoundException('This QR code is not recognized');
    return table;
  }

  async getMenuByQrToken(qrToken: string) {
    const table = await this.resolveTable(qrToken);
    const branch = table.floor.branch;
    const categories = await this.menuCategoriesForBranch(branch);
    // Cash at the register is always possible; paying on the phone only when a gateway is switched on.
    const online = !!(await this.gateways.active(branch.restaurantId));
    const gateway = await this.gatewayPayments.activeSummary(
      branch.restaurantId,
    );
    return {
      branchName: branch.name,
      currency: branch.restaurant.currency,
      // How the page shows prices and previews the bill (guestBill, shared with the server).
      ...guestTaxInfo(branch),
      serviceChargePercent: branch.serviceChargePercent,
      serviceChargeFlat: branch.serviceChargeFlat,
      timezone: branch.restaurant.timezone,
      tableName: table.name ?? `Table ${table.number}`,
      categories,
      payments: { cash: true, online, methods: gateway?.methods ?? [] },
      // The table QR only says WHICH table. Ordering needs the live table code that staff open (see TableSessionsService).
      session: { required: branch.restaurant.requireTableSession },
    };
  }

  /** Customer-visible menu tree, shared by the table-QR page and the kiosk. */
  async menuCategoriesForBranch(branch: GstBranchConfig & { id: string }) {
    const branchId = branch.id;
    const gstCharged = gstChargeable(branch, new Date());
    const categories = await this.prisma.menuCategory.findMany({
      where: { branchId, isActive: true, showOnWebsite: true },
      orderBy: CATEGORY_ORDER,
      include: {
        items: {
          // Weighed items are included: the customer picker collects grams
          // (shared with the POS) and the server validates/prices them, so
          // kiosk/QR orders carry the same weight snapshot as till sales.
          where: { isActive: true },
          orderBy: { sortOrder: 'asc' },
          select: {
            id: true,
            name: true,
            description: true,
            imageUrl: true,
            price: true,
            soldByWeight: true,
            weightPricePerKg: true,
            comboMinSelect: true,
            comboMaxSelect: true,
            comboComponents: {
              // Only currently-available components are pickable here;
              // the server re-validates at order time regardless.
              where: {
                componentItem: {
                  isActive: true,
                  OR: [
                    { pausedUntil: null },
                    { pausedUntil: { lte: new Date() } },
                  ],
                },
              },
              select: {
                componentItemId: true,
                componentItem: { select: { name: true, isVeg: true } },
              },
            },
            pausedUntil: true,
            taxRatePercent: true,
            gstTreatment: true,
            isVeg: true,
            isVegan: true,
            spiceLevel: true,
            allergens: true,
            modifierGroups: {
              orderBy: { sortOrder: 'asc' },
              select: {
                modifierGroup: {
                  select: {
                    id: true,
                    name: true,
                    minSelect: true,
                    maxSelect: true,
                    isRequired: true,
                    modifiers: {
                      where: { isActive: true },
                      orderBy: { sortOrder: 'asc' },
                      select: {
                        id: true,
                        name: true,
                        priceAdjustment: true,
                        isDefault: true,
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    const summaries = await this.allergens.publicSummaries(branchId);
    return categories.map((category) => ({
      ...category,
      items: projectMenuAllergens(category.items, summaries).map(
        ({ gstTreatment, ...item }) => ({
          ...item,
          // The rate a bill raised now would use: 0 when no GST is charged on this item.
          taxRatePercent: effectiveItemTaxRate(
            Number(item.taxRatePercent),
            gstTreatment,
            gstCharged,
          ).toString(),
        }),
      ),
    }));
  }

  /**
   * Claim an idempotency key BEFORE creating the order. The row has no FK on
   * orderId, so a short-lived placeholder marks "in progress"; a retry waits
   * for the winner to fill the real order id. Stale placeholders are Recycled
   * so a crash cannot lock a key forever.
   */
  private async claimKey(branchId: string, key: string) {
    const where = { branchId_key: { branchId, key } };
    for (let attempt = 0; attempt < 2; attempt++) {
      const placeholder = `pending:${randomUUID()}`;
      try {
        const claim = await this.prisma.publicOrderKey.create({
          data: { branchId, key, orderId: placeholder },
        });
        return claim.id;
      } catch (e) {
        if (!(
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === 'P2002'
        ))
          throw e;
        const seen = await this.prisma.publicOrderKey.findUnique({ where });
        if (seen && !seen.orderId.startsWith('pending:')) return null;
        const stale =
          seen &&
          seen.createdAt.getTime() < Date.now() - 60_000 &&
          seen.orderId.startsWith('pending:');
        if (!stale) {
          for (let i = 0; i < 20; i++) {
            await new Promise((r) => setTimeout(r, 50));
            const now = await this.prisma.publicOrderKey.findUnique({ where });
            if (now && !now.orderId.startsWith('pending:')) return null;
          }
          throw new ConflictException(
            'A duplicate order is still being created. Try again shortly.',
          );
        }
        await this.prisma.publicOrderKey.delete({ where: { id: seen.id } });
      }
    }
    throw new ConflictException('Could not claim this order request');
  }

  private async confirmKey(id: string, orderId: string) {
    await this.prisma.publicOrderKey.update({
      where: { id },
      data: { orderId },
    });
  }

  private async releaseKey(id: string) {
    await this.prisma.publicOrderKey
      .delete({ where: { id } })
      .catch(() => undefined);
  }

  async createOrder(
    qrToken: string,
    items: CartItemDto[],
    guestName: string,
    opts: {
      payment?: 'CASH' | 'ONLINE';
      idempotencyKey?: string;
      sessionToken?: string;
      accessToken?: string;
      source?: { ip?: string; userAgent?: string; deviceId?: string };
      /** Signed in on the website: the order also shows in their account, and is paid by UPI or card. */
      customer?: CustomerPrincipal | null;
    } = {},
  ) {
    const table = await this.resolveTable(qrToken);
    const branchId = table.floor.branchId;
    await this.assertCustomerOrderingOpen(branchId);
    // Dine-in ordering needs a live session grant or a verified tag tap; a photographed or shared static QR is not enough.
    const via = await this.authoriseTable(table, opts);

    if (
      opts.customer &&
      opts.payment !== 'ONLINE' &&
      (
        await this.gatewayPayments.activeSummary(
          table.floor.branch.restaurantId,
        )
      )?.methods.length
    )
      throw new BadRequestException(
        'Orders from your account are paid by UPI or card.',
      );

    // Claim before creating: two concurrent submissions of the same basket
    // must produce one order (and one kitchen ticket), not two.
    const claimId = opts.idempotencyKey
      ? await this.claimKey(branchId, opts.idempotencyKey)
      : null;
    if (claimId === null && opts.idempotencyKey) {
      const seen = await this.prisma.publicOrderKey.findUnique({
        where: {
          branchId_key: { branchId, key: opts.idempotencyKey },
        },
      });
      return {
        ...guestView(
          await this.ordersService.getOrder(branchId, seen!.orderId),
        ),
        duplicate: true,
        ratingToken: this.ratings.issue(seen!.orderId),
      };
    }
    if (
      opts.payment === 'ONLINE' &&
      !(await this.gateways.active(table.floor.branch.restaurantId))
    ) {
      if (claimId) await this.releaseKey(claimId);
      throw new BadRequestException(
        'Paying on your phone is not available here. Please choose cash at the register.',
      );
    }

    let result: Awaited<ReturnType<PublicMenuService['createOrAdd']>>;
    try {
      result = await this.createOrAdd(
        table,
        branchId,
        items,
        guestName,
        opts.payment,
        via !== 'NONE',
        opts.customer ?? null,
      );
      if (claimId) await this.confirmKey(claimId, result.id);
    } catch (e) {
      if (claimId) await this.releaseKey(claimId);
      throw e;
    }
    // A guest who got in by tapping the tag has no session yet or is joining one: the first accepted order opens the
    // table (once), and the phone gets a session grant so it can pay and order again without tapping.
    let sessionGrant: string | undefined;
    if (via === 'ACCESS') {
      const session = await this.sessions.ensureSession(
        branchId,
        table.id,
        'NFC',
      );
      sessionGrant = await this.sessions.grantFor(session.id);
    }
    // The way to rate THIS order later, made by the server and handed only to the phone that placed it.
    return {
      ...guestView(result),
      ratingToken: this.ratings.issue(result.id),
      ...(sessionGrant ? { sessionGrant } : {}),
    };
  }

  private async createOrAdd(
    table: Awaited<ReturnType<PublicMenuService['resolveTable']>>,
    branchId: string,
    items: CartItemDto[],
    guestName: string,
    payment?: 'CASH' | 'ONLINE',
    sessionHolder = false,
    customer: CustomerPrincipal | null = null,
  ) {
    const customerId =
      customer?.customer.branchId === branchId ? customer.customerId : null;
    // A guest who already ordered once this visit and scans again to add more should land on the same
    // tab, not open a second order for the table; mirrors how staff add a round from the POS.
    const openOrder = await this.prisma.order.findFirst({
      where: { branchId, tableId: table.id, status: 'OPEN' },
    });
    // Only merge into this guest's own QR tab with a compatible payment choice.
    // A staff order or an online-held tab must never absorb a cash round (or
    // vice versa): addItems starts kitchen tickets immediately otherwise.
    // RestroFlow: phones that joined the same live table session share one tab
    // (one bill), whatever names they typed; a tab left over from an earlier
    // visit is never reused.
    const session =
      sessionHolder && openOrder
        ? await this.prisma.tableSession.findFirst({
            where: { tableId: table.id, status: 'ACTIVE' },
            orderBy: { openedAt: 'desc' },
            select: { openedAt: true },
          })
        : null;
    const sameGuest =
      (!!session && openOrder!.createdAt >= session.openedAt) ||
      !openOrder?.guestName ||
      !guestName ||
      openOrder.guestName === guestName;
    const paymentCompatible = openOrder
      ? !payment ||
        (payment === 'ONLINE'
          ? openOrder.payIntent === 'ONLINE'
          : openOrder.payIntent !== 'ONLINE')
      : false;
    if (
      openOrder &&
      openOrder.type === 'QR_ORDER' &&
      openOrder.channel === 'ONLINE' &&
      sameGuest &&
      paymentCompatible
    ) {
      // The first signed-in phone at the table keeps the order in its account; later ones do not take it over.
      if (customer && sessionHolder && !openOrder.customerAccountId)
        await this.prisma.order.updateMany({
          where: { id: openOrder.id, customerAccountId: null },
          data: {
            customerAccountId: customer.id,
            customerId: openOrder.customerId ?? customerId,
          },
        });
      if (payment) {
        await this.prisma.order.update({
          where: { id: openOrder.id },
          data: {
            payIntent: payment,
            heldForPayment: payment === 'ONLINE',
          },
        });
      }
      return this.ordersService.addItems(branchId, openOrder.id, items, {
        enforceModifierLimits: true,
        websiteOnly: true,
      });
    }

    // A guest scanning a QR code has no staff account, but Order.createdById is a required FK: attribute the
    // order to whoever is on the floor for this table, falling back to any staff member of the branch.
    const createdById =
      table.assignedWaiterId ??
      (
        await this.prisma.userBranch.findFirst({
          where: { branchId },
          orderBy: { userId: 'asc' },
        })
      )?.userId;
    if (!createdById)
      throw new NotFoundException(
        'This branch has no staff to receive the order',
      );

    return this.ordersService.createOrder(
      branchId,
      createdById,
      {
        type: 'QR_ORDER',
        tableId: table.id,
        guestName,
        items,
        ...(customerId ? { customerId } : {}),
      },
      // ONLINE: the kitchen waits for the confirmed payment. CASH: the kitchen starts now and the money is taken
      // at the register by staff; the order stays unpaid until they record it.
      {
        channel: 'ONLINE',
        payIntent: payment,
        heldForPayment: payment === 'ONLINE',
        customerAccountId: customer?.id,
        ...(table.floor.branch.confirmQrOrders
          ? { requireAcceptance: 'ALWAYS' as const }
          : {}),
      },
    );
  }

  /**
   * Who may act at this table. 'NONE': the restaurant does not require sessions. 'GRANT': the phone holds a session grant.
   * 'ACCESS': the phone proved it is at the table with a verified tag tap (the first order then opens or joins the
   * session). A failed or missing proof never falls back to ordinary access: it is an error the guest page explains.
   */
  private async authoriseTable(
    table: Awaited<ReturnType<PublicMenuService['resolveTable']>>,
    o: {
      sessionToken?: string;
      accessToken?: string;
      source?: { ip?: string; userAgent?: string; deviceId?: string };
    },
  ): Promise<'NONE' | 'GRANT' | 'ACCESS'> {
    const r = table.floor.branch.restaurant;
    if (!r.requireTableSession) return 'NONE';
    if (o.sessionToken) {
      try {
        await this.sessions.assertGrant(table.id, o.sessionToken, o.source);
        return 'GRANT';
      } catch (e) {
        if (!o.accessToken) throw e;
      }
    }
    if (o.accessToken) {
      if (!r.nfcTablesEnabled) {
        throw new SessionError(
          'Table tags are not switched on here. Please enter the table code the staff gave you.',
          'TABLE_SESSION_REQUIRED',
        );
      }
      await this.sessions.assertAccess(table.id, o.accessToken);
      if (!r.autoTableSessions && !(await this.sessions.hasLive(table.id))) {
        throw new SessionError(
          'This table has not been opened yet. Please ask the staff.',
          'TABLE_SESSION_REQUIRED',
        );
      }
      return 'ACCESS';
    }
    await this.sessions.assertGrant(table.id, o.sessionToken, o.source);
    return 'GRANT';
  }

  private async tableOrder(
    qrToken: string,
    orderId: string,
    sessionToken?: string,
    source?: { ip?: string; userAgent?: string; deviceId?: string },
  ) {
    const table = await this.resolveTable(qrToken);
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tableId: table.id, status: 'OPEN' },
    });
    if (!order)
      throw new NotFoundException('That order is not open at this table');
    // The static QR is printed, photographed and shared. It must never be
    // enough to pay for an order or release one the kitchen is waiting to
    // cook, regardless of whether the restaurant opted into table sessions.
    if (
      table.floor.branch.restaurant.requireTableSession ||
      order.payIntent === 'ONLINE' ||
      order.heldForPayment
    ) {
      await this.sessions.assertGrant(table.id, sessionToken, source);
    }
    return { table, order };
  }

  /**
   * Emergency stop for customer-facing ordering (Settings → Pause customer
   * ordering): refuses new kiosk/QR orders while staff POS keeps working.
   * Checked before any order is created on the unauthenticated channels.
   */
  async assertCustomerOrderingOpen(branchId: string) {
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: { customerOrderingPaused: true },
    });
    if (branch?.customerOrderingPaused)
      throw new BadRequestException(
        'Online ordering is temporarily paused. Please order at the counter.',
      );
  }

  /** Seated-table scan join: printed table QR, no code, no staff, no screens. */
  async joinByScan(
    qrToken: string,
    source?: string,
    userAgent?: string,
    deviceId?: string,
  ) {
    const table = await this.resolveTable(qrToken);
    await this.assertCustomerOrderingOpen(table.floor.branchId);
    return this.sessions.joinByScan(table.id, source, userAgent, deviceId);
  }

  /** The guest trades the staff's code for a grant, or the page asks whether its saved grant is still good. */
  async joinSession(
    qrToken: string,
    code: string,
    source?: string,
    joinToken?: string,
  ) {
    const table = await this.resolveTable(qrToken);
    if (joinToken)
      return this.sessions.joinWithToken(table.id, joinToken, source);
    return this.sessions.join(table.id, code, source);
  }

  async sessionState(qrToken: string, token?: string) {
    const table = await this.resolveTable(qrToken);
    return {
      required: table.floor.branch.restaurant.requireTableSession,
      ...(await this.sessions.publicState(table.id, token)),
    };
  }

  /** Start (or restart after a failure) the guest's online payment. The amount always comes from the server bill. */
  async payOnline(
    qrToken: string,
    orderId: string,
    origin?: string,
    sessionToken?: string,
    source?: { ip?: string; userAgent?: string; deviceId?: string },
    method?: OnlinePaymentMethod,
  ) {
    const { table, order } = await this.tableOrder(
      qrToken,
      orderId,
      sessionToken,
      source,
    );
    if (order.payIntent !== 'ONLINE')
      throw new BadRequestException(
        'This order was not placed for online payment',
      );
    const pay = await this.gatewayPayments.create(
      table.floor.branch.restaurantId,
      order.branchId,
      order.id,
      order.createdById,
      {
        origin,
        method,
        customerPhone: order.guestPhone ?? undefined,
        // Signed-in customers come back to their own order page, where they can follow it or try again.
        returnPath: order.customerAccountId
          ? `/account/orders/${order.id}`
          : undefined,
      },
    );
    return pay;
  }

  /** The guest could not pay online (or changed their mind) and will pay at the register: send it to the kitchen. */
  async switchToCash(
    qrToken: string,
    orderId: string,
    sessionToken?: string,
    source?: { ip?: string; userAgent?: string; deviceId?: string },
  ) {
    const { order } = await this.tableOrder(
      qrToken,
      orderId,
      sessionToken,
      source,
    );
    if (order.payIntent !== 'ONLINE')
      throw new ConflictException(
        'This order is already set to pay at the register',
      );
    // An online payment that is mid-flight must be allowed to finish or fail first.
    const inflight = await this.prisma.gatewayPayment.findFirst({
      where: {
        orderId,
        status: 'CREATED',
        createdAt: { gt: new Date(Date.now() - 2 * 60_000) },
      },
    });
    if (inflight)
      throw new ConflictException(
        'A payment was just started. Wait a minute for it to finish, or try again.',
      );
    await this.prisma.order.update({
      where: { id: orderId },
      data: { payIntent: 'CASH' },
    });
    await this.ordersService.releaseHeldOrder(order.branchId, orderId);
    return { ok: true };
  }

  /** Live status of the table's current tab, for the guest's QR page. */
  async getStatus(
    qrToken: string,
    sessionToken?: string,
    source?: { ip?: string; userAgent?: string; deviceId?: string },
  ) {
    const table = await this.resolveTable(qrToken);
    let trusted = true;
    if (table.floor.branch.restaurant.requireTableSession) {
      try {
        await this.sessions.assertGrant(table.id, sessionToken, source);
      } catch {
        trusted = false;
      }
    }
    const order = await this.prisma.order.findFirst({
      where: {
        tableId: table.id,
        OR: [
          { status: { in: ['OPEN', 'BILLED'] } },
          {
            status: 'PAID',
            createdAt: { gt: new Date(Date.now() - 3 * 3_600_000) },
          },
        ],
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        acceptance: true,
        payIntent: true,
        heldForPayment: true,
        totalAmount: true,
        items: {
          select: {
            id: true,
            nameSnapshot: true,
            quantity: true,
            status: true,
          },
        },
        kots: { select: { status: true } },
      },
    });
    const requests = await this.prisma.tableRequest.findMany({
      where: { tableId: table.id, resolvedAt: null },
      select: { type: true },
    });
    if (!order)
      return { order: null, openRequests: requests.map((r) => r.type) };

    // One honest line for the guest, derived only from what is true on the server.
    const k = order.kots
      .map((x) => x.status)
      .filter((s) => s !== 'CANCELLED' && s !== 'REJECTED');
    const kitchen = order.heldForPayment
      ? 'WAITING_PAYMENT'
      : k.length === 0
        ? 'SENT'
        : k.every((s) => s === 'SERVED')
          ? 'SERVED'
          : k.every((s) => s === 'READY' || s === 'SERVED')
            ? 'READY'
            : k.some((s) => s === 'PREPARING' || s === 'ACCEPTED')
              ? 'PREPARING'
              : 'NEW';
    const lastPay = await this.prisma.gatewayPayment.findFirst({
      where: { orderId: order.id },
      orderBy: { createdAt: 'desc' },
      select: { status: true },
    });
    const call = await this.prisma.buzzerCall.findFirst({
      where: { orderId: order.id },
      orderBy: { createdAt: 'desc' },
      select: { state: true },
    });
    // A photographed QR must not expose the live bill to somebody who never
    // joined this table's session.
    if (!trusted) {
      return {
        order: {
          id: order.id,
          status: order.status,
          paid: order.status === 'PAID',
          kitchen,
          paged: !!call && ['PENDING', 'SENT'].includes(call.state),
        },
        openRequests: requests.map((r) => r.type),
      };
    }
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- dropped on purpose: the guest never sees kitchen tickets
    const { kots: _kitchenTickets, ...rest } = order;
    return {
      order: {
        ...rest,
        paid: order.status === 'PAID',
        kitchen,
        // FAILED / EXPIRED tell the page to offer "try again" or "pay at the register"; never "paid".
        lastPayment: lastPay?.status ?? null,
        paged: !!call && ['PENDING', 'SENT'].includes(call.state),
      },
      bill: await this.runningBill(table.id),
      openRequests: requests.map((r) => r.type),
    };
  }

  /**
   * RestroFlow: the table's running bill, summed over every unsettled order on
   * it (guest rounds and staff rounds). No payment records, no cashier, no
   * discount reasons.
   */
  private async runningBill(tableId: string) {
    const orders = await this.prisma.order.findMany({
      where: { tableId, status: { in: ['OPEN', 'BILLED'] } },
      select: {
        ...GUEST_BILL_ORDER_SELECT,
        payments: { select: { amount: true } },
        refunds: {
          where: { beforeSettlement: true },
          select: { amount: true },
        },
      },
    });
    const sum = (f: (o: (typeof orders)[number]) => number) =>
      Math.round(orders.reduce((t, o) => t + f(o), 0) * 100) / 100;
    const total = sum((o) => Number(o.totalAmount));
    const paid = sum(
      (o) =>
        o.payments.reduce((t, p) => t + Number(p.amount), 0) -
        o.refunds.reduce((t, r) => t + Number(r.amount), 0),
    );
    return {
      ...mergeGuestBills(orders.map(guestBillOfOrder)),
      total,
      paid,
      due: Math.max(0, Math.round((total - paid) * 100) / 100),
    };
  }

  /** "Call waiter" / "Bring the bill". One open request per type per table. */
  async createRequest(
    qrToken: string,
    type: 'WAITER' | 'BILL',
    sessionToken?: string,
    accessToken?: string,
    source?: { ip?: string; userAgent?: string; deviceId?: string },
  ) {
    const table = await this.resolveTable(qrToken);
    await this.authoriseTable(table, { sessionToken, accessToken, source });
    const branchId = table.floor.branchId;
    const existing = await this.prisma.tableRequest.findFirst({
      where: { tableId: table.id, type, resolvedAt: null },
    });
    if (existing) return { ok: true, alreadyRequested: true };

    const request = await this.prisma.tableRequest.create({
      data: { branchId, tableId: table.id, type },
    });
    this.realtime.emitToBranch(branchId, 'table.request', { id: request.id });
    const tableName = table.name ?? `Table ${table.number}`;
    const payload = {
      type: type === 'BILL' ? 'table.bill' : 'table.waiter',
      title:
        type === 'BILL'
          ? `${tableName} wants the bill`
          : `${tableName} needs a waiter`,
      body: 'Requested from the table QR code',
      entity: 'Table',
      entityId: table.id,
    };
    try {
      // RestroFlow: the waiter who owns the table hears it first; managers still see every table.
      if (table.assignedWaiterId)
        await this.notifications.notifyUser(
          table.assignedWaiterId,
          branchId,
          payload,
        );
      await this.notifications.notifyByPermission(
        branchId,
        'tables.manage',
        payload,
      );
    } catch {
      // Best-effort: the request row and live event already exist.
    }
    return { ok: true, alreadyRequested: false };
  }
}
