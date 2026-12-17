import { BadRequestException, Injectable } from '@nestjs/common';
import {
  minutesOfDay,
  type OpeningPeriod,
  type PublicBookingDto,
} from '@nodedr-restaurant/types';
import { PrismaService } from '../../prisma/prisma.service';
import { ReservationsService } from '../reservations/reservations.service';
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
const ACTIVE = ['RESERVED', 'CONFIRMED', 'ARRIVED'] as const;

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
 * needs: slots from the Restaurant Profile opening hours, a seat check, and
 * the rule that the time must be an offered slot.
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

  private async seating(branchId: string) {
    const tables = await this.prisma.table.findMany({
      where: { floor: { branchId }, hidden: false },
      select: { capacity: true },
      orderBy: { capacity: 'desc' },
    });
    return {
      seats: tables.reduce((s, t) => s + t.capacity, 0),
      // Same rule as ReservationsService: online parties fit about two tables.
      maxGuests:
        tables.length === 0
          ? 0
          : tables.slice(0, 2).reduce((s, t) => s + t.capacity, 0),
    };
  }

  async availability(picked: string, guests: number, now = new Date()) {
    const { r, branch } = await this.context();
    if (!r || !branch?.websiteBookingEnabled)
      return { open: false, reason: 'DISABLED' as const, slots: [] as Slot[] };
    const tz = r.timezone;
    const today = localClock(now, tz).date;
    const date = picked || today; // no date picked yet: today
    const last = new Date(
      Date.parse(`${today}T12:00:00Z`) + HORIZON_DAYS * 86_400_000,
    )
      .toISOString()
      .slice(0, 10);
    const { seats, maxGuests } = await this.seating(branch.id);
    const base = {
      open: true,
      reason: null,
      date,
      timezone: tz,
      today,
      lastDate: last,
      maxGuests,
      autoConfirm: branch.autoConfirmReservations,
    };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today || date > last)
      return { ...base, slots: [] as Slot[] };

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
    if (minutes.length === 0) return { ...base, slots: [] as Slot[] };

    const starts = minutes.map((m) => zonedInstant(date, m, tz));
    const booked = await this.prisma.reservation.findMany({
      where: {
        branchId: branch.id,
        status: { in: [...ACTIVE] },
        reservedAt: {
          gte: new Date(starts[0].getTime() - 24 * 3_600_000),
          lte: new Date(
            starts[starts.length - 1].getTime() + DURATION_MINUTES * 60_000,
          ),
        },
      },
      select: { reservedAt: true, durationMinutes: true, guestCount: true },
    });
    const earliest = now.getTime() + LEAD_MINUTES * 60_000;
    const slots: Slot[] = minutes.map((m, i) => {
      const t0 = starts[i].getTime();
      const t1 = t0 + DURATION_MINUTES * 60_000;
      const taken = booked
        .filter(
          (b) =>
            b.reservedAt.getTime() < t1 &&
            b.reservedAt.getTime() + b.durationMinutes * 60_000 > t0,
        )
        .reduce((s, b) => s + b.guestCount, 0);
      return {
        time: `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`,
        at: starts[i].toISOString(),
        available:
          t0 >= earliest &&
          guests >= 1 &&
          guests <= maxGuests &&
          // shortcut: seat count only, no table-shape fitting; staff assign tables when confirming.
          taken + guests <= seats,
      };
    });
    return { ...base, slots };
  }

  async book(dto: PublicBookingDto, now = new Date()) {
    const { r, branch } = await this.context();
    if (!r || !branch?.websiteBookingEnabled)
      throw new BadRequestException(
        'Online booking is not available. Please call the restaurant.',
      );
    const date = localClock(dto.reservedAt, r.timezone).date;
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
        idempotencyKey: `web-${dto.requestId}`,
      },
      { fromWebsite: true },
    );
    return {
      status: res.status,
      reservedAt: res.reservedAt,
      guestCount: res.guestCount,
      // The manage/cancel link's credential; shown only to this guest.
      token: res.publicToken,
    };
  }
}
