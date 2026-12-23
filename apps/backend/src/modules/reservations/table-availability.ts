import type { Prisma } from '@prisma/client';

/** Free time every booking needs on its table before it starts and after it ends. */
export const BUFFER_MINUTES = 60;
/** Bookings that hold a table. Cancelled, no-show and completed ones never do. */
export const HOLDING_STATUSES = ['RESERVED', 'CONFIRMED', 'ARRIVED'] as const;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE; // the longest booking the schemas accept
const SEATED_MINUTES = 90; // how long a party without a booking is expected to stay

export type Interval = [start: number, end: number]; // half-open, epoch ms
export interface TableSchedule {
  id: string;
  capacity: number;
  busy: Interval[];
}
interface Booking {
  tableId: string | null;
  guestCount: number;
  reservedAt: Date;
  durationMinutes: number;
  status: string;
}

export function bookingInterval(at: Date, minutes: number): Interval {
  const start = at.getTime();
  return [start, start + minutes * MINUTE];
}

/** A booking keeps the floor tile RESERVED from an hour before it starts until its time is over. */
export function holdsFloorNow(
  b: { reservedAt: Date; durationMinutes: number },
  now: number,
): boolean {
  const [start, end] = bookingInterval(b.reservedAt, b.durationMinutes);
  return start - BUFFER_MINUTES * MINUTE <= now && end > now;
}

/** True when [start, end) keeps the buffer clear of everything already on the table. */
export function isFree(busy: Interval[], [start, end]: Interval): boolean {
  const gap = BUFFER_MINUTES * MINUTE;
  return busy.every(([from, to]) => end + gap <= from || start >= to + gap);
}

/** The smallest free table that seats the party. Expects tables sorted by capacity. */
export function pickTable(
  tables: TableSchedule[],
  guests: number,
  slot: Interval,
): TableSchedule | undefined {
  return tables.find((t) => t.capacity >= guests && isFree(t.busy, slot));
}

/**
 * Puts bookings on their tables. Ones nobody gave a table to (older website bookings, staff bookings
 * without a table) still need seats, so each takes the smallest free table that fits, or several for a large party.
 */
export function placeBookings(
  tables: TableSchedule[],
  bookings: Booking[],
  now: Date,
): void {
  const byId = new Map(tables.map((t) => [t.id, t]));
  const slotOf = (b: Booking): Interval => {
    const [start, end] = bookingInterval(b.reservedAt, b.durationMinutes);
    // A seated party that stays past its time still has the table.
    return [start, b.status === 'ARRIVED' ? Math.max(end, now.getTime()) : end];
  };
  for (const b of bookings)
    if (b.tableId) byId.get(b.tableId)?.busy.push(slotOf(b));
  const loose = bookings
    .filter((b) => !b.tableId)
    .sort((a, b) => a.reservedAt.getTime() - b.reservedAt.getTime());
  for (const b of loose) {
    const slot = slotOf(b);
    const one = pickTable(tables, b.guestCount, slot);
    if (one) {
      one.busy.push(slot);
      continue;
    }
    let left = b.guestCount;
    for (const t of tables.filter((x) => isFree(x.busy, slot)).reverse()) {
      if (left <= 0) break;
      t.busy.push(slot);
      left -= t.capacity;
    }
  }
}

/**
 * Every bookable table of a branch, smallest first, with what already occupies it around [from, to):
 * bookings, plus whoever is sitting there now. The only place that decides whether a table is taken:
 * the website, staff bookings, the integration API and phone sync all use it.
 */
export async function loadSchedule(
  db: Prisma.TransactionClient,
  branchId: string,
  [from, to]: Interval,
  now: Date,
  exceptReservationId?: string,
): Promise<TableSchedule[]> {
  const gap = BUFFER_MINUTES * MINUTE;
  const rows = await db.table.findMany({
    where: {
      floor: { branchId },
      hidden: false,
      status: { not: 'OUT_OF_SERVICE' },
    },
    select: {
      id: true,
      capacity: true,
      status: true,
      statusSince: true,
      orders: {
        where: { status: { in: ['OPEN', 'BILLED'] } },
        select: { createdAt: true },
        orderBy: { createdAt: 'asc' },
        take: 1,
      },
    },
    orderBy: [{ capacity: 'asc' }, { number: 'asc' }],
  });
  const bookings = await db.reservation.findMany({
    where: {
      branchId,
      status: { in: [...HOLDING_STATUSES] },
      reservedAt: { gt: new Date(from - DAY - gap), lt: new Date(to + gap) },
    },
    select: {
      id: true,
      tableId: true,
      guestCount: true,
      reservedAt: true,
      durationMinutes: true,
      status: true,
    },
  });
  const heldForBooking = new Set(
    bookings
      // The booking being moved may be why staff keep its table.
      .filter(
        (b) => b.id === exceptReservationId || holdsFloorNow(b, now.getTime()),
      )
      .map((b) => b.tableId),
  );
  const tables = rows.map((t): TableSchedule => {
    const since =
      t.orders[0]?.createdAt ??
      // A walk-in without an order yet, or a table staff keep for someone by hand.
      (t.status === 'OCCUPIED' ||
      (t.status === 'RESERVED' && !heldForBooking.has(t.id))
        ? t.statusSince
        : null);
    if (!since) return { id: t.id, capacity: t.capacity, busy: [] };
    const [start, end] = bookingInterval(since, SEATED_MINUTES);
    return {
      id: t.id,
      capacity: t.capacity,
      busy: [[start, Math.max(end, now.getTime())]],
    };
  });
  placeBookings(
    tables,
    bookings.filter((b) => b.id !== exceptReservationId),
    now,
  );
  return tables;
}

/**
 * One booking at a time per branch. Whoever holds this lock sees every committed booking and can check and
 * write without another request taking the same table in between. Does not block orders or other inserts.
 */
export async function lockBranchBookings(
  tx: Prisma.TransactionClient,
  branchId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "branches" WHERE id = ${branchId} FOR NO KEY UPDATE`;
}
