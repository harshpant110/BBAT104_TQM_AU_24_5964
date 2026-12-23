import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Cron } from '@nestjs/schedule';
import { Prisma, type Reservation } from '@prisma/client';
import { localDate, storedTimeZone, zonedRange } from '../../common/time';
import type {
  ApplyDepositDto,
  CreateReservationDto,
  RecordDepositPaymentDto,
  RefundDepositDto,
  ReservationStatusDto,
} from '@nodedr-restaurant/types';
import { EmailService } from '../email/email.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeGateway } from '../../realtime/realtime.gateway';
import { WebhooksService } from '../webhooks/webhooks.service';
import {
  BUFFER_MINUTES,
  HOLDING_STATUSES,
  bookingInterval,
  isFree,
  loadSchedule,
  lockBranchBookings,
  pickTable,
} from './table-availability';

export interface CreateReservationOptions {
  // True only for the public "website" booking path (integrations.service's
  // createReservation, called with an `reservations:write` API key). These
  // get a table assigned automatically, and are refused when none is free.
  // Staff creating a reservation from the dashboard are never capped by party
  // size — they can always merge tables or make a judgment call the online
  // flow can't — but they cannot take a table that is already booked.
  fromWebsite?: boolean;
}

// A reservation only moves forward. Terminal states (COMPLETED, CANCELLED, NO_SHOW) are final, so a stale tab or a
// replayed request can never reopen a booking and flip the floor view.
const TRANSITIONS: Record<ReservationStatusDto, ReservationStatusDto[]> = {
  RESERVED: ['CONFIRMED', 'ARRIVED', 'CANCELLED', 'NO_SHOW'],
  CONFIRMED: ['ARRIVED', 'CANCELLED', 'NO_SHOW'],
  ARRIVED: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
};

// The floor shows a table as RESERVED from this long before the booking, the same gap no other booking may use.
const HOLD_MS = BUFFER_MINUTES * 60_000;
const DAY_MS = 24 * 3_600_000;

/** A booking keeps the floor tile RESERVED from an hour before it starts until its time is over. */
function holdsFloorNow(
  b: { reservedAt: Date; durationMinutes: number },
  now: number,
): boolean {
  const [start, end] = bookingInterval(b.reservedAt, b.durationMinutes);
  return start - HOLD_MS <= now && end > now;
}

@Injectable()
export class ReservationsService {
  private readonly logger = new Logger(ReservationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly notifications: NotificationsService,
    private readonly webhooks: WebhooksService,
    private readonly email: EmailService,
  ) {}

  async list(branchId: string, date?: string) {
    const where: Record<string, unknown> = { branchId };
    if (date) {
      const branch = await this.prisma.branch.findUniqueOrThrow({
        where: { id: branchId },
        select: { restaurant: { select: { timezone: true } } },
      });
      where.reservedAt = zonedRange(
        date,
        date,
        storedTimeZone(branch.restaurant.timezone),
      );
    }
    return this.prisma.reservation.findMany({
      where,
      include: {
        table: { select: { id: true, number: true, name: true } },
        // Deposit money movements, so the UI can show paid/refunded/net
        // without a second round trip; amounts are small per reservation.
        depositPayments: {
          select: {
            id: true,
            kind: true,
            amount: true,
            method: true,
            reference: true,
            reason: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'asc' },
        },
      },
      orderBy: { reservedAt: 'asc' },
    });
  }

  /**
   * Read-only monthly reservation calendar scoped by the caller's existing
   * permissions without granting any new permissions or modifying records:
   * - `full` (reservations.manage): full booking details for management.
   * - `operational` (tables.view): booking timing, table, guest count, status,
   *   customer name, and notes (no phone, email, or deposit details).
   * - `summary` (other authenticated staff, e.g. Chef/Kitchen): aggregate daily
   *   counts and expected covers only (zero guest PII or table details).
   */
  async calendar(
    branchId: string,
    month: string | undefined,
    permissions: readonly string[],
  ) {
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: { restaurant: { select: { timezone: true } } },
    });
    if (!branch) throw new NotFoundException('Branch not found');
    const timezone = storedTimeZone(branch.restaurant.timezone);
    const today = localDate(new Date(), timezone);
    const targetMonth = month ?? today.slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(targetMonth)) {
      throw new BadRequestException('month must be in YYYY-MM format');
    }
    const [year, mon] = targetMonth.split('-').map(Number);
    const daysInMonth = new Date(Date.UTC(year, mon, 0)).getUTCDate();
    const firstDay = `${targetMonth}-01`;
    const lastDay = `${targetMonth}-${String(daysInMonth).padStart(2, '0')}`;
    const range = zonedRange(firstDay, lastDay, timezone);

    const has = (perm: string) => permissions.includes(perm);
    const access: 'full' | 'operational' | 'summary' = has(
      'reservations.manage',
    )
      ? 'full'
      : has('tables.view') || has('tables.manage')
        ? 'operational'
        : 'summary';

    const rows =
      access === 'summary'
        ? await this.prisma.reservation.findMany({
            where: { branchId, reservedAt: range },
            select: {
              reservedAt: true,
              status: true,
              guestCount: true,
            },
            orderBy: { reservedAt: 'asc' },
          })
        : await this.prisma.reservation.findMany({
            where: { branchId, reservedAt: range },
            include: {
              table: { select: { id: true, number: true, name: true } },
              ...(access === 'full'
                ? {
                    depositPayments: {
                      select: {
                        id: true,
                        kind: true,
                        amount: true,
                        method: true,
                        reference: true,
                        reason: true,
                        createdAt: true,
                      },
                      orderBy: { createdAt: 'asc' as const },
                    },
                  }
                : {}),
            },
            orderBy: { reservedAt: 'asc' },
          });

    const dayMap = new Map<
      string,
      { date: string; count: number; activeCount: number; guests: number }
    >();
    const activeStatuses = new Set<string>(HOLDING_STATUSES);
    for (const r of rows) {
      const dateKey = localDate(r.reservedAt, timezone);
      const entry = dayMap.get(dateKey) ?? {
        date: dateKey,
        count: 0,
        activeCount: 0,
        guests: 0,
      };
      entry.count += 1;
      if (activeStatuses.has(r.status)) {
        entry.activeCount += 1;
        entry.guests += r.guestCount;
      }
      dayMap.set(dateKey, entry);
    }

    const reservations =
      access === 'summary'
        ? []
        : (rows as Array<Record<string, unknown>>).map((r) => {
            const reservedAt = r.reservedAt as Date;
            const base = {
              id: r.id as string,
              customerName: r.customerName as string,
              guestCount: r.guestCount as number,
              reservedAt: reservedAt.toISOString(),
              localDate: localDate(reservedAt, timezone),
              durationMinutes: r.durationMinutes as number,
              status: r.status as ReservationStatusDto,
              channel: r.channel as string,
              tableId: r.tableId as string | null,
              table: r.table as {
                id: string;
                number: string;
                name: string | null;
              } | null,
              specialRequests: r.specialRequests as string | null,
            };
            if (access === 'operational') return base;
            return {
              ...base,
              phone: r.phone as string | null,
              email: r.email as string | null,
              deposit:
                r.deposit != null
                  ? (r.deposit as Prisma.Decimal).toString()
                  : null,
              depositStatus: r.depositStatus as string,
              depositAppliedOrderId: r.depositAppliedOrderId as string | null,
              depositPayments: (r.depositPayments as unknown[]) ?? [],
            };
          });

    return {
      month: targetMonth,
      today,
      timezone,
      access,
      days: [...dayMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
      reservations,
    };
  }

  /**
   * Best-effort guest email (confirmation on create, reminder from the
   * sweep). Only sent when the operator has configured SMTP
   * (EmailService.isConfigured) and the reservation carries an email
   * address; a missing address or unconfigured mailer is a normal skip,
   * never an error, and a send failure is logged but never fails the
   * booking or the staff reminder. Returns whether a send went through.
   */
  private async emailGuest(
    reservation: {
      id: string;
      branchId: string;
      email: string | null;
      customerName: string;
      guestCount: number;
      reservedAt: Date;
      publicToken?: string | null;
    },
    kind: 'confirmed' | 'reminder',
  ): Promise<boolean> {
    if (!reservation.email || !this.email.isConfigured()) return false;
    try {
      const branch = await this.prisma.branch.findUnique({
        where: { id: reservation.branchId },
        select: {
          name: true,
          phone: true,
          reservationEmailsEnabled: true,
          reservationRemindersEnabled: true,
          restaurant: { select: { timezone: true } },
        },
      });
      if (!branch) return false;
      // Branch toggles (#200): emails off silences both kinds; reminders
      // off silences reminder emails (the sweep also skips the branch).
      if (!branch.reservationEmailsEnabled) return false;
      if (kind === 'reminder' && !branch.reservationRemindersEnabled) {
        return false;
      }
      // Manage/cancel link: backfill a token for reservations created
      // before the column existed, then include it when a public base
      // URL is configured (same env the payment redirects use).
      let token = reservation.publicToken ?? null;
      if (!token) {
        token = randomUUID();
        await this.prisma.reservation
          .update({
            where: { id: reservation.id },
            data: { publicToken: token },
          })
          .catch(() => {});
      }
      const base = process.env.PUBLIC_BASE_URL?.trim().replace(/\/$/, '');
      const manageLine = base
        ? `To change or cancel, use this link or call us: ${base}/reservations/cancel/${token}`
        : kind === 'confirmed'
          ? 'To change or cancel, just reply to this email or call us.'
          : 'We look forward to seeing you. To change or cancel, just reply to this email or call us.';
      const when = new Date(reservation.reservedAt).toLocaleString('en-GB', {
        timeZone: branch.restaurant.timezone,
        dateStyle: 'medium',
        timeStyle: 'short',
      });
      const head =
        kind === 'confirmed'
          ? `Thank you — your reservation at ${branch.name} is confirmed.`
          : `This is a reminder of your reservation at ${branch.name}.`;
      await this.email.send({
        to: reservation.email,
        subject:
          kind === 'confirmed'
            ? `Reservation confirmed — ${branch.name}`
            : `Reminder — your reservation at ${branch.name}`,
        text: [
          head,
          '',
          `Name: ${reservation.customerName}`,
          `Party: ${reservation.guestCount} guest(s)`,
          `When: ${when}`,
          ...(branch.phone ? [`Branch phone: ${branch.phone}`] : []),
          '',
          manageLine,
        ].join('\n'),
      });
      return true;
    } catch (err) {
      this.logger.warn(
        `Failed to send ${kind} email for reservation ${reservation.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }
  }

  async create(
    branchId: string,
    dto: CreateReservationDto,
    options: CreateReservationOptions = {},
  ) {
    // A retry (double-tap, dropped response) carrying the same key returns
    // the booking it already made instead of creating a second one. The
    // (branchId, idempotencyKey) unique index is the race backstop below.
    if (dto.idempotencyKey) {
      const existing = await this.prisma.reservation.findFirst({
        where: { branchId, idempotencyKey: dto.idempotencyKey },
      });
      if (existing) return existing;
    }

    // A client-supplied tableId from another branch/restaurant must never
    // be trusted directly — without this check, this write would flip a
    // foreign tenant's real table to RESERVED on their own live floor view.
    if (dto.tableId) {
      const table = await this.prisma.table.findFirst({
        where: { id: dto.tableId, floor: { branchId } },
        select: { id: true },
      });
      if (!table) {
        throw new BadRequestException('Table is invalid for this branch');
      }
    }

    // Website bookings are "online"; with auto-confirm on they skip the
    // manual Accept step and go straight to CONFIRMED.
    const autoConfirm = options.fromWebsite
      ? (
          await this.prisma.branch.findUnique({
            where: { id: branchId },
            select: { autoConfirmReservations: true },
          })
        )?.autoConfirmReservations
      : false;

    let created: Reservation;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        // Checked here, inside the lock, whatever the page showed earlier: of two simultaneous requests for the last
        // table, the second waits, sees the first booking and is refused.
        await lockBranchBookings(tx, branchId);
        if (dto.tableId) {
          await this.assertTableFree(
            tx,
            branchId,
            dto.tableId,
            dto.reservedAt,
            dto.durationMinutes,
          );
        }
        const tableId =
          dto.tableId ??
          (options.fromWebsite
            ? await this.freeTableFor(tx, branchId, dto)
            : undefined);
        const reservation = await tx.reservation.create({
          data: {
            ...dto,
            tableId,
            branchId,
            // A requested deposit starts as REQUESTED, never as paid: only
            // ReservationPayment rows record money actually received.
            depositStatus:
              dto.deposit && dto.deposit > 0
                ? ('REQUESTED' as const)
                : ('NONE' as const),
            // Unguessable token for the guest manage/cancel link (#200).
            publicToken: randomUUID(),
            ...(options.fromWebsite ? { channel: 'ONLINE' as const } : {}),
            ...(autoConfirm ? { status: 'CONFIRMED' as const } : {}),
          },
        });
        // The floor view shows the hold from an hour before the booking; later bookings are picked up by
        // syncTableHolds. A table in use keeps its status.
        if (reservation.tableId && holdsFloorNow(reservation, Date.now())) {
          await tx.table.updateMany({
            where: { id: reservation.tableId, status: 'AVAILABLE' },
            data: { status: 'RESERVED', statusSince: new Date() },
          });
        }
        return reservation;
      });
    } catch (err) {
      // A simultaneous retry loses either to the unique key or to its twin having taken the last table.
      if (
        dto.idempotencyKey &&
        (err instanceof ConflictException ||
          (err instanceof Prisma.PrismaClientKnownRequestError &&
            err.code === 'P2002'))
      ) {
        const existing = await this.prisma.reservation.findFirst({
          where: { branchId, idempotencyKey: dto.idempotencyKey },
        });
        if (existing) return existing;
      }
      throw err;
    }

    this.realtime.emitToBranch(branchId, 'reservation.created', {
      id: created.id,
    });
    if (created.tableId) {
      this.realtime.emitToBranch(branchId, 'table.updated', {
        id: created.tableId,
      });
    }

    // Best-effort, same pattern as OrdersService.checkout()'s "order.new"
    // notify: the reservation has already committed by this point, so a
    // notification failure must never surface as a failed booking. Targeted
    // by permission (reservations.manage), not a hardcoded role, so any
    // custom front-of-house role holding it gets the alert.
    try {
      await this.notifications.notifyByPermission(
        branchId,
        'reservations.manage',
        {
          type: 'reservation.new',
          title: options.fromWebsite
            ? 'New online reservation'
            : 'New reservation',
          body: `${created.customerName} — party of ${created.guestCount}, ${new Date(
            created.reservedAt,
          ).toLocaleString()}`,
          entity: 'Reservation',
          entityId: created.id,
        },
      );
    } catch (err) {
      this.logger.warn(
        `Failed to send reservation.new notification for reservation ${created.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    void this.webhooks.emitForBranch(branchId, 'reservation.created', {
      reservationId: created.id,
      customerName: created.customerName,
      phone: created.phone,
      guestCount: created.guestCount,
      reservedAt: created.reservedAt,
      channel: created.channel,
    });

    // Guest confirmation email, when SMTP is configured and the booking
    // carries an email address. Best-effort like the staff notify above:
    // emailGuest never throws, so a mail failure can never fail a booking
    // that has already committed.
    await this.emailGuest(created, 'confirmed');

    return created;
  }

  /**
   * The table for a website/API booking: the smallest free one that seats the party. One booking gets one
   * table, so a party bigger than the largest table is asked to call.
   */
  private async freeTableFor(
    tx: Prisma.TransactionClient,
    branchId: string,
    dto: CreateReservationDto,
  ): Promise<string | undefined> {
    const slot = bookingInterval(dto.reservedAt, dto.durationMinutes);
    const tables = await loadSchedule(tx, branchId, slot, new Date());
    // No floor plan yet (API bookings only; the website offers no times then): nothing to compare against.
    if (tables.length === 0) return undefined;
    const largest = tables[tables.length - 1].capacity;
    if (dto.guestCount > largest) {
      throw new BadRequestException(
        `Online booking is limited to ${largest} guests. For a larger party, please call the restaurant directly to reserve.`,
      );
    }
    const table = pickTable(tables, dto.guestCount, slot);
    if (!table) {
      throw new ConflictException(
        'That time is no longer available. Please choose another time.',
      );
    }
    return table.id;
  }

  /** 409 unless the table is free for [at, at + minutes) with the buffer on both sides. Call it inside the branch lock. */
  async assertTableFree(
    tx: Prisma.TransactionClient,
    branchId: string,
    tableId: string,
    at: Date,
    minutes: number,
    exceptId?: string,
  ) {
    const slot = bookingInterval(at, minutes);
    const table = (
      await loadSchedule(tx, branchId, slot, new Date(), exceptId)
    ).find((t) => t.id === tableId);
    if (!table) {
      throw new ConflictException(
        'That table is not in use at the moment. Choose another table.',
      );
    }
    if (!isFree(table.busy, slot)) {
      throw new ConflictException(
        'That table is already taken at that time. Bookings need an hour free before and after. Choose another table or time.',
      );
    }
  }

  /** Which tables staff can still book for [at, at + minutes); the same check booking them runs. */
  async freeTables(branchId: string, at: Date, minutes: number) {
    const slot = bookingInterval(at, minutes);
    const tables = await loadSchedule(this.prisma, branchId, slot, new Date());
    return {
      tableIds: tables.filter((t) => isFree(t.busy, slot)).map((t) => t.id),
    };
  }

  /**
   * The floor status of a table, worked out from what is actually true (a live order, a seated booking, a held
   * booking) rather than from whichever status change happened last. CLEANING / OUT_OF_SERVICE are staff decisions
   * and are never overridden here.
   */
  private async syncTableStatus(
    tx: Prisma.TransactionClient,
    tableId: string,
    wasSeated: boolean,
  ) {
    const table = await tx.table.findUnique({
      where: { id: tableId },
      select: { status: true },
    });
    if (
      !table ||
      table.status === 'CLEANING' ||
      table.status === 'OUT_OF_SERVICE'
    )
      return;
    const liveOrder = await tx.order.findFirst({
      where: { tableId, status: 'OPEN' },
      select: { id: true },
    });
    const seated = liveOrder
      ? null
      : await tx.reservation.findFirst({
          where: { tableId, status: 'ARRIVED' },
          select: { id: true },
        });
    const now = Date.now();
    const held =
      !liveOrder &&
      !seated &&
      (
        await tx.reservation.findMany({
          where: {
            tableId,
            status: { in: ['RESERVED', 'CONFIRMED'] },
            reservedAt: {
              gt: new Date(now - DAY_MS),
              lte: new Date(now + HOLD_MS),
            },
          },
          select: { reservedAt: true, durationMinutes: true },
        })
      ).some((r) => holdsFloorNow(r, now));
    const next =
      liveOrder || seated ? 'OCCUPIED' : held ? 'RESERVED' : 'AVAILABLE';
    // Only the party that was sitting there can free an occupied table: a walk-in may be using it.
    if (table.status === 'OCCUPIED' && !wasSeated) return;
    if (next !== table.status) {
      await tx.table.update({
        where: { id: tableId },
        data: { status: next, statusSince: new Date() },
      });
    }
  }

  async updateStatus(
    branchId: string,
    id: string,
    status: ReservationStatusDto,
  ) {
    const reservation = await this.prisma.reservation.findFirst({
      where: { id, branchId },
    });
    if (!reservation) throw new NotFoundException('Reservation not found');

    // Re-sending the status it already has (a double tap, a retry) changes nothing.
    if (reservation.status === status) return reservation;
    if (!TRANSITIONS[reservation.status].includes(status)) {
      throw new BadRequestException(
        `A ${reservation.status.toLowerCase().replace('_', ' ')} reservation cannot be changed to ${status.toLowerCase().replace('_', ' ')}.`,
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.reservation.update({
        where: { id },
        data: { status },
      });
      // A booking for another day changes nothing on the floor today.
      const wasSeated = reservation.status === 'ARRIVED';
      if (
        result.tableId &&
        (wasSeated ||
          status === 'ARRIVED' ||
          holdsFloorNow(reservation, Date.now()))
      )
        await this.syncTableStatus(tx, result.tableId, wasSeated);
      // Cancelling/no-show waives an UNPAID deposit request (no automatic
      // fee is invented); money actually held stays held and refundable.
      if (
        (status === 'CANCELLED' || status === 'NO_SHOW') &&
        result.deposit &&
        result.depositStatus === 'REQUESTED'
      ) {
        await tx.reservation.update({
          where: { id },
          data: { depositStatus: 'CANCELLED' },
        });
        result.depositStatus = 'CANCELLED';
      }
      return result;
    });

    this.realtime.emitToBranch(branchId, 'reservation.updated', {
      id: updated.id,
      status,
    });
    if (updated.tableId) {
      this.realtime.emitToBranch(branchId, 'table.updated', {
        id: updated.tableId,
      });
    }
    return updated;
  }

  // ---------------------------------------------------------------------
  // Reservation deposits (#198, manual payments first).
  //
  // `deposit` is the amount REQUESTED in branch currency; only
  // ReservationPayment rows are money received/returned. depositStatus is
  // derived server-side from those rows after every movement:
  //   net > 0 and >= requested        -> PAID
  //   net > 0 and <  requested        -> PARTIALLY_PAID
  //   net = 0, some money was refunded -> REFUNDED
  //   net = 0, requested > 0           -> REQUESTED (or CANCELLED once a
  //                                       cancelled/no-show reservation
  //                                       waives it in updateStatus)
  //   net = 0, nothing requested       -> NONE
  // APPLIED is terminal for the deposit itself: the money now belongs to
  // the bill as a Payment, and giving it back goes through order refunds.
  // Every mutating method takes the reservation row lock first, so the
  // idempotency check and the balance validation cannot race a second
  // server or a retried request into double-recording.
  // ---------------------------------------------------------------------

  private async depositTotals(
    tx: Prisma.TransactionClient,
    reservationId: string,
  ) {
    const groups = await tx.reservationPayment.groupBy({
      by: ['kind'],
      where: { reservationId },
      _sum: { amount: true },
    });
    let paid = new Prisma.Decimal(0);
    let refunded = new Prisma.Decimal(0);
    for (const g of groups) {
      const sum = g._sum.amount ?? new Prisma.Decimal(0);
      if (g.kind === 'PAYMENT') paid = paid.plus(sum);
      else refunded = refunded.plus(sum);
    }
    return { paid, refunded, net: paid.minus(refunded) };
  }

  private deriveDepositStatus(
    current: string,
    requested: Prisma.Decimal | null,
    paid: Prisma.Decimal,
    refunded: Prisma.Decimal,
  ):
    | 'NONE'
    | 'REQUESTED'
    | 'PARTIALLY_PAID'
    | 'PAID'
    | 'APPLIED'
    | 'REFUNDED'
    | 'CANCELLED' {
    if (current === 'APPLIED') return 'APPLIED';
    const net = paid.minus(refunded);
    const requestedAmt = requested ?? new Prisma.Decimal(0);
    if (net.gt(0)) {
      return requestedAmt.gt(0) && net.gte(requestedAmt)
        ? 'PAID'
        : 'PARTIALLY_PAID';
    }
    if (current === 'CANCELLED') return 'CANCELLED';
    if (paid.gt(0)) return 'REFUNDED';
    return requestedAmt.gt(0) ? 'REQUESTED' : 'NONE';
  }

  private async lockReservationForDeposit(
    tx: Prisma.TransactionClient,
    branchId: string,
    id: string,
  ) {
    await tx.$queryRaw`SELECT id FROM "reservations" WHERE id = ${id} FOR UPDATE`;
    const reservation = await tx.reservation.findFirst({
      where: { id, branchId },
    });
    if (!reservation) throw new NotFoundException('Reservation not found');
    return reservation;
  }

  private depositView(
    reservation: {
      deposit: Prisma.Decimal | null;
      depositStatus: string;
      depositAppliedOrderId: string | null;
      depositAppliedPaymentId: string | null;
    },
    totals: {
      paid: Prisma.Decimal;
      refunded: Prisma.Decimal;
      net: Prisma.Decimal;
    },
  ) {
    return {
      requested: reservation.deposit?.toNumber() ?? null,
      paid: totals.paid.toNumber(),
      refunded: totals.refunded.toNumber(),
      net: totals.net.toNumber(),
      status: reservation.depositStatus,
      appliedOrderId: reservation.depositAppliedOrderId,
      appliedPaymentId: reservation.depositAppliedPaymentId,
    };
  }

  /** Define (or change) the deposit amount requested from the guest. */
  async setDeposit(branchId: string, id: string, amount: number) {
    const view = await this.prisma.$transaction(async (tx) => {
      const reservation = await this.lockReservationForDeposit(
        tx,
        branchId,
        id,
      );
      if (reservation.depositStatus === 'APPLIED') {
        throw new BadRequestException(
          'This deposit has already been applied to a bill and cannot be changed.',
        );
      }
      const totals = await this.depositTotals(tx, id);
      const next = new Prisma.Decimal(amount);
      if (next.lt(totals.net)) {
        throw new BadRequestException(
          `Deposit amount cannot be below the ${totals.net.toNumber()} already received; refund the difference first.`,
        );
      }
      const status = this.deriveDepositStatus(
        reservation.depositStatus,
        next,
        totals.paid,
        totals.refunded,
      );
      const updated = await tx.reservation.update({
        where: { id },
        data: { deposit: next, depositStatus: status },
      });
      return this.depositView(updated, totals);
    });
    this.realtime.emitToBranch(branchId, 'reservation.updated', {
      id,
      depositStatus: view.status,
    });
    return view;
  }

  /** Record manual money received against the requested deposit. */
  async recordDepositPayment(
    branchId: string,
    id: string,
    dto: RecordDepositPaymentDto,
    userId: string,
  ) {
    const view = await this.prisma.$transaction(async (tx) => {
      const reservation = await this.lockReservationForDeposit(
        tx,
        branchId,
        id,
      );
      if (dto.idempotencyKey) {
        const existing = await tx.reservationPayment.findFirst({
          where: {
            reservationId: id,
            kind: 'PAYMENT',
            idempotencyKey: dto.idempotencyKey,
          },
        });
        if (existing) {
          return this.depositView(
            reservation,
            await this.depositTotals(tx, id),
          );
        }
      }
      if (!['RESERVED', 'CONFIRMED', 'ARRIVED'].includes(reservation.status)) {
        throw new BadRequestException(
          `A ${reservation.status.toLowerCase().replace('_', ' ')} reservation cannot take deposit payments.`,
        );
      }
      if (
        reservation.depositStatus === 'APPLIED' ||
        reservation.depositStatus === 'CANCELLED'
      ) {
        throw new BadRequestException(
          'This deposit is already applied or cancelled and cannot take payments.',
        );
      }
      const requested = reservation.deposit ?? new Prisma.Decimal(0);
      if (requested.lte(0)) {
        throw new BadRequestException(
          'Set a deposit amount for this reservation first.',
        );
      }
      const totals = await this.depositTotals(tx, id);
      const amount = new Prisma.Decimal(dto.amount);
      const outstanding = requested.minus(totals.net);
      if (amount.gt(outstanding)) {
        throw new BadRequestException(
          `Payment exceeds the outstanding deposit balance of ${outstanding.toNumber()}.`,
        );
      }
      await tx.reservationPayment.create({
        data: {
          reservationId: id,
          branchId,
          kind: 'PAYMENT',
          amount,
          method: dto.method,
          reference: dto.reference,
          idempotencyKey: dto.idempotencyKey,
          createdById: userId,
        },
      });
      const nextTotals = await this.depositTotals(tx, id);
      const status = this.deriveDepositStatus(
        reservation.depositStatus,
        requested,
        nextTotals.paid,
        nextTotals.refunded,
      );
      const updated = await tx.reservation.update({
        where: { id },
        data: { depositStatus: status },
      });
      return this.depositView(updated, nextTotals);
    });
    this.realtime.emitToBranch(branchId, 'reservation.updated', {
      id,
      depositStatus: view.status,
    });
    return view;
  }

  /** Return held deposit money to the guest, with a recorded reason. */
  async refundDeposit(
    branchId: string,
    id: string,
    dto: RefundDepositDto,
    userId: string,
  ) {
    if (!dto.reason?.trim()) {
      throw new BadRequestException('A refund reason is required.');
    }
    const view = await this.prisma.$transaction(async (tx) => {
      const reservation = await this.lockReservationForDeposit(
        tx,
        branchId,
        id,
      );
      if (dto.idempotencyKey) {
        const existing = await tx.reservationPayment.findFirst({
          where: {
            reservationId: id,
            kind: 'REFUND',
            idempotencyKey: dto.idempotencyKey,
          },
        });
        if (existing) {
          return this.depositView(
            reservation,
            await this.depositTotals(tx, id),
          );
        }
      }
      if (reservation.depositStatus === 'APPLIED') {
        throw new BadRequestException(
          'This deposit has been applied to a bill; refund it through the bill instead.',
        );
      }
      const totals = await this.depositTotals(tx, id);
      const amount = new Prisma.Decimal(dto.amount);
      if (totals.net.lte(0)) {
        throw new BadRequestException(
          'No deposit money is currently held for this reservation.',
        );
      }
      if (amount.gt(totals.net)) {
        throw new BadRequestException(
          `Refund exceeds the deposit money held (${totals.net.toNumber()}).`,
        );
      }
      await tx.reservationPayment.create({
        data: {
          reservationId: id,
          branchId,
          kind: 'REFUND',
          amount,
          method: dto.method,
          reason: dto.reason.trim(),
          idempotencyKey: dto.idempotencyKey,
          createdById: userId,
        },
      });
      const nextTotals = await this.depositTotals(tx, id);
      const status = this.deriveDepositStatus(
        reservation.depositStatus,
        reservation.deposit,
        nextTotals.paid,
        nextTotals.refunded,
      );
      const updated = await tx.reservation.update({
        where: { id },
        data: { depositStatus: status },
      });
      return this.depositView(updated, nextTotals);
    });
    this.realtime.emitToBranch(branchId, 'reservation.updated', {
      id,
      depositStatus: view.status,
    });
    return view;
  }

  /**
   * Apply the net held deposit to a bill as a real Payment (method OTHER,
   * reference carries the reservation id), exactly once. The money stops
   * being a deposit from here on; order refunds handle giving it back.
   */
  async applyDeposit(
    branchId: string,
    id: string,
    dto: ApplyDepositDto,
    userId: string,
  ) {
    const view = await this.prisma.$transaction(async (tx) => {
      const reservation = await this.lockReservationForDeposit(
        tx,
        branchId,
        id,
      );
      if (reservation.depositStatus === 'APPLIED') {
        throw new BadRequestException(
          'This deposit has already been applied to a bill.',
        );
      }
      const totals = await this.depositTotals(tx, id);
      if (totals.net.lte(0)) {
        throw new BadRequestException(
          'No deposit money is held for this reservation to apply.',
        );
      }
      const order = await tx.order.findFirst({
        where: { id: dto.orderId, branchId },
        select: { id: true, status: true, totalAmount: true },
      });
      if (!order) throw new NotFoundException('Bill not found');
      if (order.status === 'PAID' || order.status === 'CANCELLED') {
        throw new BadRequestException(
          'A deposit can only be applied to a bill that is still open.',
        );
      }
      const [paidAgg, refundAgg] = await Promise.all([
        tx.payment.aggregate({
          where: { orderId: order.id },
          _sum: { amount: true },
        }),
        tx.refund.aggregate({
          where: { orderId: order.id },
          _sum: { amount: true },
        }),
      ]);
      const due = order.totalAmount
        .minus(paidAgg._sum.amount ?? new Prisma.Decimal(0))
        .plus(refundAgg._sum.amount ?? new Prisma.Decimal(0));
      if (totals.net.gt(due)) {
        throw new BadRequestException(
          `Deposit held (${totals.net.toNumber()}) exceeds the amount still due on that bill (${due.toNumber()}); refund the excess first.`,
        );
      }
      const payment = await tx.payment.create({
        data: {
          orderId: order.id,
          method: 'OTHER',
          amount: totals.net,
          reference: `Reservation deposit (${id})`,
          createdById: userId,
          clientRequestId: `res-deposit:${id}`,
        },
      });
      const updated = await tx.reservation.update({
        where: { id },
        data: {
          depositStatus: 'APPLIED',
          depositAppliedOrderId: order.id,
          depositAppliedPaymentId: payment.id,
        },
      });
      return this.depositView(updated, totals);
    });
    this.realtime.emitToBranch(branchId, 'reservation.updated', {
      id,
      depositStatus: view.status,
    });
    return view;
  }

  /**
   * Remind staff about reservations starting within each branch's lead
   * time that no reminder has been sent for yet. Runs on a cron (all branches) and can
   * be triggered manually for one branch via POST /v1/reservations/reminders/send.
   *
   * Each due reservation is claimed atomically (updateMany on
   * reminderSentAt: null) before notifying, so concurrent ticks or a manual
   * trigger racing the cron can never notify twice for the same booking.
   * If the notification itself fails the claim is released, so the next tick
   * retries instead of the reminder being silently lost.
   */
  async sendReminderReminders(branchId?: string) {
    const now = new Date();
    // Per-branch reminder settings (#200): disabled branches are skipped
    // entirely, and each branch's lead time bounds its own window. The
    // query window spans the widest enabled lead; the per-reservation
    // filter below narrows it to that reservation's branch.
    const branches = await this.prisma.branch.findMany({
      where: branchId ? { id: branchId } : {},
      select: {
        id: true,
        reservationRemindersEnabled: true,
        reservationReminderLeadHours: true,
      },
    });
    const settingsByBranch = new Map(branches.map((b) => [b.id, b]));
    const maxLeadHours = branches.reduce(
      (max, b) =>
        b.reservationRemindersEnabled
          ? Math.max(max, b.reservationReminderLeadHours)
          : max,
      0,
    );
    if (maxLeadHours <= 0) return { sent: 0, reservationIds: [] };
    const windowEnd = new Date(now.getTime() + maxLeadHours * 60 * 60 * 1000);
    const due = await this.prisma.reservation.findMany({
      where: {
        ...(branchId ? { branchId } : {}),
        status: { in: ['RESERVED', 'CONFIRMED'] },
        reservedAt: { gte: now, lt: windowEnd },
        reminderSentAt: null,
      },
      orderBy: { reservedAt: 'asc' },
    });
    const eligible = due.filter((r) => {
      const s = settingsByBranch.get(r.branchId);
      if (!s?.reservationRemindersEnabled) return false;
      return (
        r.reservedAt.getTime() <
        now.getTime() + s.reservationReminderLeadHours * 60 * 60 * 1000
      );
    });

    let sent = 0;
    const reservationIds: string[] = [];
    for (const reservation of eligible) {
      const claimed = await this.prisma.reservation.updateMany({
        where: { id: reservation.id, reminderSentAt: null },
        data: { reminderSentAt: new Date() },
      });
      if (claimed.count === 0) continue;

      try {
        await this.notifications.notifyByPermission(
          reservation.branchId,
          'reservations.manage',
          {
            type: 'reservation.reminder',
            title: 'Upcoming reservation reminder',
            body: `${reservation.customerName} — party of ${reservation.guestCount}, ${new Date(
              reservation.reservedAt,
            ).toLocaleString()}`,
            entity: 'Reservation',
            entityId: reservation.id,
          },
        );
      } catch (err) {
        await this.prisma.reservation
          .update({
            where: { id: reservation.id },
            data: { reminderSentAt: null },
          })
          .catch(() => {});
        this.logger.warn(
          `Failed to send reminder for reservation ${reservation.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
        continue;
      }

      this.realtime.emitToBranch(reservation.branchId, 'reservation.reminder', {
        id: reservation.id,
      });

      // Guest reminder email after the staff notify (which claims the
      // reminder): if the staff notify failed above we already retried
      // later without having emailed the guest, so the guest never gets
      // duplicates. An email failure here is logged by emailGuest and
      // does not release the claim — staff were still reminded, and a
      // duplicate guest email on the next sweep would be worse than a
      // missed one.
      await this.emailGuest(reservation, 'reminder');

      sent += 1;
      reservationIds.push(reservation.id);
    }
    return { sent, reservationIds };
  }

  /**
   * Run every minute: show RESERVED on the floor from an hour before a booking until its time is over. Only free
   * tables are held, and only holds that a booking caused are released, so a hold staff set by hand stays.
   */
  async syncTableHolds() {
    const now = Date.now();
    const near = await this.prisma.reservation.findMany({
      where: {
        tableId: { not: null },
        // Two days back covers a day-long booking and the hold before it.
        reservedAt: {
          gt: new Date(now - 2 * DAY_MS),
          lte: new Date(now + HOLD_MS),
        },
      },
      select: {
        tableId: true,
        status: true,
        reservedAt: true,
        durationMinutes: true,
      },
    });
    const holding = new Set(
      near
        .filter(
          (r) =>
            (r.status === 'RESERVED' || r.status === 'CONFIRMED') &&
            holdsFloorNow(r, now),
        )
        .map((r) => r.tableId as string),
    );
    const tables = await this.prisma.table.findMany({
      where: {
        id: { in: [...new Set(near.map((r) => r.tableId as string))] },
        status: { in: ['AVAILABLE', 'RESERVED'] },
      },
      select: {
        id: true,
        status: true,
        statusSince: true,
        floor: { select: { branchId: true } },
      },
    });
    for (const t of tables) {
      const hold = t.status === 'AVAILABLE' && holding.has(t.id);
      const release =
        t.status === 'RESERVED' &&
        !holding.has(t.id) &&
        near.some(
          (r) =>
            r.tableId === t.id && holdsFloorNow(r, t.statusSince.getTime()),
        );
      if (!hold && !release) continue;
      const { count } = await this.prisma.table.updateMany({
        where: { id: t.id, status: t.status },
        data: {
          status: hold ? 'RESERVED' : 'AVAILABLE',
          statusSince: new Date(),
        },
      });
      if (count)
        this.realtime.emitToBranch(t.floor.branchId, 'table.updated', {
          id: t.id,
        });
    }
  }

  @Cron('30 * * * * *')
  async syncTableHoldsCron() {
    try {
      await this.syncTableHolds();
    } catch (err) {
      this.logger.error(
        `Table hold sweep failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /** Every 15 minutes: remind staff about reservations starting within their branch's lead time. */
  @Cron('0 */15 * * * *')
  async sendReminderRemindersCron() {
    try {
      const { sent } = await this.sendReminderReminders();
      if (sent > 0) {
        this.logger.log(`Sent ${sent} reservation reminder(s)`);
      }
    } catch (err) {
      this.logger.error(
        `Reservation reminder sweep failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
