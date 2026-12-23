import {
  bookingInterval,
  isFree,
  pickTable,
  placeBookings,
  type TableSchedule,
} from './table-availability';

const at = (h: number, m = 0, day = 15) =>
  new Date(Date.UTC(2031, 0, day, h, m));
const slot = (h: number, m = 0, minutes = 60) =>
  bookingInterval(at(h, m), minutes);
const table = (id: string, capacity: number): TableSchedule => ({
  id,
  capacity,
  busy: [],
});
const booking = (over: Record<string, unknown>) => ({
  tableId: null as string | null,
  guestCount: 2,
  reservedAt: at(14),
  durationMinutes: 60,
  status: 'CONFIRMED',
  ...over,
});

describe('table availability', () => {
  it('keeps an hour free on both sides of a 14:00-15:00 booking', () => {
    const busy = [slot(14)];
    expect(isFree(busy, slot(12))).toBe(true); // 12:00-13:00 ends an hour before
    expect(isFree(busy, slot(12, 1))).toBe(false);
    expect(isFree(busy, slot(13))).toBe(false); // the hour before
    expect(isFree(busy, slot(14))).toBe(false);
    expect(isFree(busy, slot(14, 15, 15))).toBe(false); // inside it
    expect(isFree(busy, slot(12, 0, 300))).toBe(false); // around it
    expect(isFree(busy, slot(15))).toBe(false); // the hour after
    expect(isFree(busy, slot(15, 59))).toBe(false);
    expect(isFree(busy, slot(16))).toBe(true);
  });

  it('works across midnight', () => {
    const busy = [bookingInterval(at(23, 30), 90)]; // to 01:00 the next day
    expect(isFree(busy, bookingInterval(at(1, 30, 16), 60))).toBe(false);
    expect(isFree(busy, bookingInterval(at(2, 0, 16), 60))).toBe(true);
  });

  it('picks the smallest free table that seats the party', () => {
    const tables = [table('two', 2), table('four', 4), table('six', 6)];
    expect(pickTable(tables, 2, slot(14))?.id).toBe('two');
    expect(pickTable(tables, 3, slot(14))?.id).toBe('four');
    tables[1].busy.push(slot(14));
    expect(pickTable(tables, 3, slot(14))?.id).toBe('six');
    // two free seats at one table and six at another never add up to a party of seven
    expect(pickTable(tables, 7, slot(14))).toBeUndefined();
  });

  it('gives bookings without a table a seat too, so they are not sold twice', () => {
    const tables = [table('two', 2), table('four', 4)];
    placeBookings(tables, [booking({}), booking({ guestCount: 4 })], at(9));
    expect(pickTable(tables, 1, slot(14))).toBeUndefined();
    expect(pickTable(tables, 4, slot(16))?.id).toBe('four');
    // a party larger than any table takes several
    const big = [table('a', 4), table('b', 4), table('c', 4)];
    placeBookings(big, [booking({ guestCount: 7 })], at(9));
    expect(big.filter((t) => isFree(t.busy, slot(14)))).toHaveLength(1);
    // staff accepted more guests than fit: nothing is left to promise to others
    const small = [table('a', 2), table('b', 2)];
    placeBookings(small, [booking({ guestCount: 6 })], at(9));
    expect(pickTable(small, 2, slot(14))).toBeUndefined();
  });

  it('a seated party that overstays keeps its table until it leaves', () => {
    const tables = [table('t', 4)];
    placeBookings(
      tables,
      [booking({ tableId: 't', status: 'ARRIVED' })],
      at(17),
    );
    expect(isFree(tables[0].busy, slot(17, 30))).toBe(false);
    expect(isFree(tables[0].busy, slot(18))).toBe(true);
  });
});
