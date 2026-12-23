import { BadRequestException, Injectable } from '@nestjs/common';
import {
  minutesOfDay,
  type OpeningPeriod,
  type PublicBookingDto,
} from '@nodedr-restaurant/types';
import type { Reservation } from '@prisma/client';
import { storedTimeZone } from '../../common/time';
import { PrismaService } from '../../prisma/prisma.service';
import { ReservationsService } from '../reservations/reservations.service';
import {
  bookingInterval,
  loadSchedule,
  pickTable,
} from '../reservations/table-availability';
import {
  localClock,
  type ClosureRange,
  type SpecialDay,
} from '../restaurant-profile/opening-hours';

const SLOT_MINUTES = 30;
const DURATION_MINUTES = 90;
const LAST_SEATING_BEFORE_CLOSE = 60;
const LEAD_MINUTES = 60; // no booking for the next hour: the floor needs notice
const HORIZON_DAYS = 60;

/** Why a day has no time to offer; the page turns it into words the guest can act on. */
export type NoSlotsReason =
  | 'OUT_OF_RANGE'
  | 'NO_TABLES'
  | 'NO_HOURS'
  | 'CLOSED'
  | 'PARTY_TOO_LARGE'
  | 'TOO_LATE'
  | 'FULL';

export interface Slot {
  time: string; // HH:mm, restaurant local time
  at: string; // ISO instant
  available: boolean;
}

/** The UTC instant of local `date` at `minute` in `timeZone`. */
export function zonedInstant(
  date: string,
  minute: number,
  timeZone: string,
): Date {
  const target = Date.parse(`${date}T00:00:00Z`) + minute * 60_000;
  let guess = target;
  for (let i = 0; i < 2; i++) {
    const c = localClock(new Date(guess), timeZone);
    const seen = Date.parse(`${c.date}T00:00:00Z`) + c.minute * 60_000;
    guess -= seen - target;
  }
  return new Date(guess);
}

/**
 * Bookable start minutes for one local date: every half hour of each
 * opening period, up to an hour before it closes.
 * shortcut: a period running past midnight offers slots only until midnight; enough for dinner bookings.
 */
export function slotMinutes(
  date: string,
  weekly: OpeningPeriod[],
  special: SpecialDay[],
  closures: ClosureRange[],
): number[] {
  if (closures.some((c) => c.startsOn <= date && date <= c.endsOn)) return [];
  const s = special.find((x) => x.date === date);
  const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
  const periods = s
    ? s.closed || !s.opensAt || !s.closesAt
      ? []
      : [{ opensAt: s.opensAt, closesAt: s.closesAt }]
    : weekly.filter((p) => p.dayOfWeek === dow);
  const out = new Set<number>();
  for (const p of periods) {
    const o = minutesOfDay(p.opensAt);
    const rawClose = minutesOfDay(p.closesAt);
    const c = rawClose > o ? rawClose : 24 * 60;
    const first = Math.ceil(o / SLOT_MINUTES) * SLOT_MINUTES;
    for (let m = first; m <= c - LAST_SEATING_BEFORE_CLOSE; m += SLOT_MINUTES)
      out.add(m);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * RestroFlow phase 6: table booking from the restaurant website. Builds on
 * ReservationsService (capacity rule, auto-confirm, staff notification,
 * confirmation email, manage/cancel link) and only adds what a public form
 * needs: slots from the Restaurant Profile opening hours, a table check for
 * each, and the rule that the time must be an offered slot.
 */
@Injectable()
export class PublicBookingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reservations: ReservationsService,
  ) {}

  private async context() {
    const r = await this.prisma.restaurant.findFirst({
      orderBy: { createdAt: 'asc' },
      select: { id: true, timezone: true, name: true },
    });
    const branch = r
      ? await this.prisma.branch.findFirst({
          where: { restaurantId: r.id, isPrimary: true, isActive: true },
          select: {
            id: true,
            websiteBookingEnabled: true,
            autoConfirmReservations: true,
          },
        })
      : null;
    return { r, branch };
  }

  async availability(picked: string, guests: number, now = new Date()) {
    const { r, branch } = await this.context();
    if (!r || !branch?.websiteBookingEnabled)
      return { open: false, reason: 'DISABLED' as const, slots: [] as Slot[] };
    const tz = storedTimeZone(r.timezone);
    const today = localClock(now, tz).date;
    const date = picked || today; // no date picked yet: today
    const last = new Date(
      Date.parse(`${today}T12:00:00Z`) + HORIZON_DAYS * 86_400_000,
    )
      .toISOString()
      .slice(0, 10);
    const largest = await this.prisma.table.findFirst({
      where: {
        floor: { branchId: branch.id },
        hidden: false,
        status: { not: 'OUT_OF_SERVICE' },
      },
      select: { capacity: true },
      orderBy: { capacity: 'desc' },
    });
    // One booking gets one table, so the largest table is the largest online party.
    const maxGuests = largest?.capacity ?? 0;
    const base = {
      open: true,
      date,
      timezone: tz,
      today,
      lastDate: last,
      maxGuests,
      autoConfirm: branch.autoConfirmReservations,
    };
    const none = (reason: NoSlotsReason) => ({
      ...base,
      reason,
      slots: [] as Slot[],
    });
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      Number.isNaN(Date.parse(date)) ||
      date < today ||
      date > last
    )
      return none('OUT_OF_RANGE');
    if (!largest) return none('NO_TABLES');

    const day = new Date(`${date}T00:00:00Z`);
    const [hours, special, closures] = await Promise.all([
      this.prisma.restaurantOpeningHours.findMany({
        where: { restaurantId: r.id },
      }),
      this.prisma.restaurantSpecialHours.findMany({
        where: { restaurantId: r.id, date: day },
      }),
      this.prisma.restaurantClosure.findMany({
        where: {
          restaurantId: r.id,
          startsOn: { lte: day },
          endsOn: { gte: day },
        },
      }),
    ]);
    const minutes = slotMinutes(
      date,
      hours.map((h) => ({
        dayOfWeek: h.dayOfWeek,
        opensAt: h.opensAt,
        closesAt: h.closesAt,
      })),
      special.map((s) => ({
        date,
        closed: s.closed,
        opensAt: s.opensAt,
        closesAt: s.closesAt,
      })),
      closures.map(() => ({ startsOn: date, endsOn: date })),
    );
    if (minutes.length === 0)
      return none(
        hours.length === 0 && special.length === 0 && closures.length === 0
          ? 'NO_HOURS'
          : 'CLOSED',
      );

    const starts = minutes.map((m) => zonedInstant(date, m, tz));
    const slotOf = (at: Date) => bookingInterval(at, DURATION_MINUTES);
    const tables = await loadSchedule(
      this.prisma,
      branch.id,
      [slotOf(starts[0])[0], slotOf(starts[starts.length - 1])[1]],
      now,
    );
    const earliest = now.getTime() + LEAD_MINUTES * 60_000;
    const slots: Slot[] = minutes.map((m, i) => ({
      time: `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`,
      at: starts[i].toISOString(),
      available:
        starts[i].getTime() >= earliest &&
        guests >= 1 &&
        pickTable(tables, guests, slotOf(starts[i])) !== undefined,
    }));
    const reason: NoSlotsReason | null = slots.some((s) => s.available)
      ? null
      : starts[starts.length - 1].getTime() < earliest
        ? 'TOO_LATE'
        : guests > maxGuests
          ? 'PARTY_TOO_LARGE'
          : 'FULL';
    return { ...base, reason, slots };
  }

  async book(dto: PublicBookingDto, now = new Date()) {
    const { r, branch } = await this.context();
    if (!r || !branch?.websiteBookingEnabled)
      throw new BadRequestException(
        'Online booking is not available. Please call the restaurant.',
      );
    const idempotencyKey = `web-${dto.requestId}`;
    // A retry of a booking that went through gets that booking back, even when it took the last table.
    const done = await this.prisma.reservation.findFirst({
      where: { branchId: branch.id, idempotencyKey },
    });
    if (done) return this.guestView(done);
    const date = localClock(dto.reservedAt, storedTimeZone(r.timezone)).date;
    const { slots } = await this.availability(date, dto.guestCount, now);
    const slot = slots.find(
      (s) => Date.parse(s.at) === dto.reservedAt.getTime(),
    );
    if (!slot?.available)
      throw new BadRequestException(
        'That time is no longer available. Please choose another time.',
      );
    const res = await this.reservations.create(
      branch.id,
      {
        customerName: dto.customerName,
        phone: dto.phone,
        email: dto.email,
        guestCount: dto.guestCount,
        reservedAt: dto.reservedAt,
        durationMinutes: DURATION_MINUTES,
        specialRequests: dto.specialRequests,
        idempotencyKey,
      },
      { fromWebsite: true },
    );
    return this.guestView(res);
  }

  private guestView(res: Reservation) {
    return {
      status: res.status,
      reservedAt: res.reservedAt,
      guestCount: res.guestCount,
      // The manage/cancel link's credential; shown only to this guest.
      token: res.publicToken,
    };
  }
}
