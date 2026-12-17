import {
  closureSchema,
  openingHoursSchema,
  periodsOverlap,
  restaurantIdentitySchema,
  specialHoursSchema,
} from '@nodedr-restaurant/types';
import { isOpenAt, localClock } from './opening-hours';

// 2026-12-16 is a Wednesday (dayOfWeek 3).
const at = (iso: string) => new Date(iso);
const TZ = 'Asia/Kolkata'; // UTC+05:30, no DST

describe('opening hours', () => {
  const weekly = [
    { dayOfWeek: 3, opensAt: '12:00', closesAt: '15:00' },
    { dayOfWeek: 3, opensAt: '19:00', closesAt: '23:00' },
    // Friday night runs past midnight into Saturday.
    { dayOfWeek: 5, opensAt: '18:00', closesAt: '02:00' },
  ];

  it('reads the local clock in the restaurant time zone', () => {
    expect(localClock(at('2026-12-16T06:45:00Z'), TZ)).toEqual({
      date: '2026-12-16',
      dayOfWeek: 3,
      minute: 12 * 60 + 15,
    });
  });

  it('is open inside a period and closed between periods', () => {
    expect(isOpenAt(at('2026-12-16T06:45:00Z'), TZ, weekly, [])).toBe(true); // 12:15
    expect(isOpenAt(at('2026-12-16T11:30:00Z'), TZ, weekly, [])).toBe(false); // 17:00
    expect(isOpenAt(at('2026-12-16T17:29:00Z'), TZ, weekly, [])).toBe(true); // 22:59
    expect(isOpenAt(at('2026-12-16T17:31:00Z'), TZ, weekly, [])).toBe(false); // 23:01
  });

  it('closing time is exclusive', () => {
    expect(isOpenAt(at('2026-12-16T09:30:00Z'), TZ, weekly, [])).toBe(false); // 15:00
    expect(isOpenAt(at('2026-12-16T09:29:00Z'), TZ, weekly, [])).toBe(true); // 14:59
  });

  it('a period past midnight is open in the early hours of the next day', () => {
    // Saturday 2026-12-19 01:30 local = 2026-12-18T20:00Z
    expect(isOpenAt(at('2026-12-18T20:00:00Z'), TZ, weekly, [])).toBe(true);
    // Saturday 02:30 local
    expect(isOpenAt(at('2026-12-18T21:00:00Z'), TZ, weekly, [])).toBe(false);
  });

  it('a special closure replaces the weekly hours for that date only', () => {
    const special = [
      { date: '2026-12-16', closed: true, opensAt: null, closesAt: null },
    ];
    expect(isOpenAt(at('2026-12-16T06:45:00Z'), TZ, weekly, special)).toBe(
      false,
    );
    const changed = [
      {
        date: '2026-12-16',
        closed: false,
        opensAt: '10:00',
        closesAt: '11:00',
      },
    ];
    expect(isOpenAt(at('2026-12-16T04:45:00Z'), TZ, weekly, changed)).toBe(
      true,
    ); // 10:15
    expect(isOpenAt(at('2026-12-16T06:45:00Z'), TZ, weekly, changed)).toBe(
      false,
    ); // 12:15
  });

  it('a closure on the day after a late night does not cut that night short', () => {
    const special = [
      { date: '2026-12-19', closed: true, opensAt: null, closesAt: null },
    ];
    expect(isOpenAt(at('2026-12-18T20:00:00Z'), TZ, weekly, special)).toBe(
      true,
    );
  });

  it('returns null when no hours are set, so the site never claims "closed"', () => {
    expect(isOpenAt(new Date(), TZ, [], [])).toBeNull();
  });

  it('detects overlapping periods on the same day only', () => {
    expect(
      periodsOverlap(
        { dayOfWeek: 1, opensAt: '12:00', closesAt: '15:00' },
        { dayOfWeek: 1, opensAt: '14:00', closesAt: '18:00' },
      ),
    ).toBe(true);
    expect(
      periodsOverlap(
        { dayOfWeek: 1, opensAt: '12:00', closesAt: '15:00' },
        { dayOfWeek: 1, opensAt: '15:00', closesAt: '18:00' },
      ),
    ).toBe(false);
    expect(
      periodsOverlap(
        { dayOfWeek: 1, opensAt: '12:00', closesAt: '15:00' },
        { dayOfWeek: 2, opensAt: '12:00', closesAt: '15:00' },
      ),
    ).toBe(false);
  });
});

describe('restaurant profile validation', () => {
  it('rejects bad times, equal open/close and incomplete special hours', () => {
    expect(
      openingHoursSchema.safeParse({
        periods: [{ dayOfWeek: 1, opensAt: '25:00', closesAt: '22:00' }],
      }).success,
    ).toBe(false);
    expect(
      openingHoursSchema.safeParse({
        periods: [{ dayOfWeek: 1, opensAt: '12:00', closesAt: '12:00' }],
      }).success,
    ).toBe(false);
    expect(
      specialHoursSchema.safeParse({ date: '2026-12-25', closed: false })
        .success,
    ).toBe(false);
    expect(
      specialHoursSchema.safeParse({ date: '2026-12-25', closed: true })
        .success,
    ).toBe(true);
  });

  it('only accepts https social links and images uploaded to this server', () => {
    expect(
      restaurantIdentitySchema.safeParse({
        socialLinks: { instagram: 'http://instagram.com/x' },
      }).success,
    ).toBe(false);
    expect(
      restaurantIdentitySchema.safeParse({
        socialLinks: { instagram: 'https://instagram.com/x' },
      }).success,
    ).toBe(true);
    expect(
      restaurantIdentitySchema.safeParse({
        heroImageUrl: 'https://evil.example/x.jpg',
      }).success,
    ).toBe(false);
    expect(
      restaurantIdentitySchema.safeParse({
        heroImageUrl: '/api/uploads/../../etc/passwd',
      }).success,
    ).toBe(false);
    expect(
      restaurantIdentitySchema.safeParse({
        heroImageUrl: '/api/uploads/0b57448c-b116-4c77-be3e-272acef1b1de.png',
      }).success,
    ).toBe(true);
  });

  it('needs both map coordinates or neither, and refuses unknown fields', () => {
    expect(restaurantIdentitySchema.safeParse({ latitude: 12.9 }).success).toBe(
      false,
    );
    expect(
      restaurantIdentitySchema.safeParse({ latitude: 12.9, longitude: 77.6 })
        .success,
    ).toBe(true);
    expect(
      restaurantIdentitySchema.safeParse({ currency: 'USD' }).success,
    ).toBe(false);
  });
});

describe('opening hours: closures and boundaries', () => {
  // Wednesday lunch and dinner; Thursday is a weekly day off; Friday runs past midnight.
  const weekly = [
    { dayOfWeek: 3, opensAt: '12:00', closesAt: '15:00' },
    { dayOfWeek: 3, opensAt: '19:00', closesAt: '23:00' },
    { dayOfWeek: 5, opensAt: '18:00', closesAt: '02:00' },
    { dayOfWeek: 6, opensAt: '10:00', closesAt: '14:00' },
  ];

  it('opens exactly at the opening minute', () => {
    expect(isOpenAt(at('2026-12-16T06:30:00Z'), TZ, weekly, [])).toBe(true); // 12:00
    expect(isOpenAt(at('2026-12-16T06:29:00Z'), TZ, weekly, [])).toBe(false); // 11:59
  });

  it('treats a weekday without periods as a weekly day off', () => {
    expect(isOpenAt(at('2026-12-17T07:00:00Z'), TZ, weekly, [])).toBe(false); // Thu 12:30
  });

  it('a temporary closure closes every day in its range, inclusive', () => {
    const closures = [{ startsOn: '2026-12-16', endsOn: '2026-12-19' }];
    expect(isOpenAt(at('2026-12-16T06:45:00Z'), TZ, weekly, [], closures)).toBe(
      false,
    ); // first day
    expect(isOpenAt(at('2026-12-19T05:00:00Z'), TZ, weekly, [], closures)).toBe(
      false,
    ); // last day, Sat 10:30
    expect(isOpenAt(at('2026-12-23T06:45:00Z'), TZ, weekly, [], closures)).toBe(
      true,
    ); // next Wed
  });

  it("a closure starting today also ends last night's late period at midnight", () => {
    // Friday 18:00-02:00, closure from Saturday: Saturday 01:00 is closed.
    const closures = [{ startsOn: '2026-12-19', endsOn: '2026-12-19' }];
    expect(isOpenAt(at('2026-12-18T19:30:00Z'), TZ, weekly, [])).toBe(true); // Sat 01:00, no closure
    expect(isOpenAt(at('2026-12-18T19:30:00Z'), TZ, weekly, [], closures)).toBe(
      false,
    );
    expect(isOpenAt(at('2026-12-18T18:00:00Z'), TZ, weekly, [], closures)).toBe(
      true,
    ); // Fri 23:30
  });

  it('a closure applies even when no weekly hours are set', () => {
    const closures = [{ startsOn: '2026-12-16', endsOn: '2026-12-16' }];
    expect(isOpenAt(at('2026-12-16T06:45:00Z'), TZ, [], [], closures)).toBe(
      false,
    );
    expect(
      isOpenAt(at('2026-12-17T06:45:00Z'), TZ, [], [], closures),
    ).toBeNull();
  });

  it('uses the local date of the restaurant, not UTC, near midnight', () => {
    // 2026-12-16T19:00Z is already Thursday 00:30 in India.
    const closures = [{ startsOn: '2026-12-17', endsOn: '2026-12-17' }];
    const wedLate = [{ dayOfWeek: 3, opensAt: '20:00', closesAt: '01:00' }];
    expect(isOpenAt(at('2026-12-16T19:00:00Z'), TZ, wedLate, [])).toBe(true);
    expect(
      isOpenAt(at('2026-12-16T19:00:00Z'), TZ, wedLate, [], closures),
    ).toBe(false);
  });

  it('follows daylight saving time in zones that have it', () => {
    // London: 12:00-15:00 on Sundays. 2026-03-29 is the spring-forward Sunday (UTC+1 after 01:00 UTC).
    const sunday = [{ dayOfWeek: 0, opensAt: '12:00', closesAt: '15:00' }];
    expect(
      isOpenAt(at('2026-03-29T11:30:00Z'), 'Europe/London', sunday, []),
    ).toBe(true); // 12:30 BST
    expect(
      isOpenAt(at('2026-03-29T14:30:00Z'), 'Europe/London', sunday, []),
    ).toBe(false); // 15:30 BST
    expect(
      isOpenAt(at('2026-03-22T14:30:00Z'), 'Europe/London', sunday, []),
    ).toBe(true); // 14:30 GMT
  });

  it('a period ending at midnight is open until 23:59 and closed at 00:00', () => {
    const toMidnight = [{ dayOfWeek: 3, opensAt: '18:00', closesAt: '00:00' }];
    expect(isOpenAt(at('2026-12-16T18:29:00Z'), TZ, toMidnight, [])).toBe(true); // 23:59
    expect(isOpenAt(at('2026-12-16T18:30:00Z'), TZ, toMidnight, [])).toBe(
      false,
    ); // Thu 00:00
  });

  it('validates closure ranges', () => {
    expect(
      closureSchema.safeParse({ startsOn: '2026-12-20', endsOn: '2026-12-24' })
        .success,
    ).toBe(true);
    expect(
      closureSchema.safeParse({ startsOn: '2026-12-24', endsOn: '2026-12-20' })
        .success,
    ).toBe(false);
    expect(
      closureSchema.safeParse({ startsOn: '2026-02-30', endsOn: '2026-03-02' })
        .success,
    ).toBe(false);
    expect(
      closureSchema.safeParse({ startsOn: '2026-01-01', endsOn: '2027-06-01' })
        .success,
    ).toBe(false);
    expect(
      closureSchema.safeParse({
        startsOn: '2026-12-20',
        endsOn: '2026-12-20',
        extra: 1,
      }).success,
    ).toBe(false);
  });
});
