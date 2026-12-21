import { slotMinutes, zonedInstant } from './public-booking.service';

describe('public booking slots', () => {
  const weekly = [0, 1, 2, 3, 4, 5, 6].map((d) => ({
    dayOfWeek: d,
    opensAt: '12:00',
    closesAt: '15:00',
  }));

  it('offers every half hour up to an hour before closing', () => {
    expect(slotMinutes('2027-01-06', weekly, [], [])).toEqual([
      720, 750, 780, 810, 840,
    ]);
  });

  it('a closure or a closed special day offers nothing; special hours replace the week', () => {
    expect(
      slotMinutes(
        '2027-01-06',
        weekly,
        [],
        [{ startsOn: '2027-01-05', endsOn: '2027-01-07' }],
      ),
    ).toEqual([]);
    expect(
      slotMinutes(
        '2027-01-06',
        weekly,
        [{ date: '2027-01-06', closed: true, opensAt: null, closesAt: null }],
        [],
      ),
    ).toEqual([]);
    expect(
      slotMinutes(
        '2027-01-06',
        weekly,
        [
          {
            date: '2027-01-06',
            closed: false,
            opensAt: '18:15',
            closesAt: '20:00',
          },
        ],
        [],
      ),
    ).toEqual([1110, 1140]);
  });

  it('a past-midnight period stops at midnight', () => {
    const late = [{ dayOfWeek: 3, opensAt: '22:00', closesAt: '02:00' }];
    expect(slotMinutes('2027-01-06', late, [], [])).toEqual([1320, 1350, 1380]);
  });

  it('turns restaurant-local time into the right instant', () => {
    expect(
      zonedInstant('2027-01-06', 19 * 60, 'Asia/Kolkata').toISOString(),
    ).toBe('2027-01-06T13:30:00.000Z');
    expect(
      zonedInstant('2027-07-06', 19 * 60, 'Europe/Madrid').toISOString(),
    ).toBe('2027-07-06T17:00:00.000Z');
    expect(
      zonedInstant('2027-01-06', 19 * 60, 'America/New_York').toISOString(),
    ).toBe('2027-01-07T00:00:00.000Z');
  });
});
