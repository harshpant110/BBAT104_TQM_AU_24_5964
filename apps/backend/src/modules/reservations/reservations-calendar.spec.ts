import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ReservationsService } from './reservations.service';

const sampleRows = [
  {
    id: 'r1',
    customerName: 'Aarav Mehta',
    phone: '+91 9876500001',
    email: 'aarav@example.com',
    guestCount: 4,
    reservedAt: new Date('2026-12-21T14:30:00Z'), // 20:00 IST on 2026-12-21
    durationMinutes: 90,
    tableId: 't1',
    table: { id: 't1', number: '4', name: null },
    specialRequests: 'Window seat',
    deposit: '500.00',
    depositStatus: 'PAID',
    depositAppliedOrderId: null,
    depositPayments: [],
    status: 'CONFIRMED',
    channel: 'ONLINE',
  },
  {
    id: 'r2',
    customerName: 'Priya Nair',
    phone: '+91 9876500002',
    email: 'priya@example.com',
    guestCount: 2,
    reservedAt: new Date('2026-12-31T18:29:00Z'), // 23:59 IST on 2026-12-31
    durationMinutes: 90,
    tableId: null,
    table: null,
    specialRequests: null,
    deposit: null,
    depositStatus: 'NONE',
    depositAppliedOrderId: null,
    depositPayments: [],
    status: 'RESERVED',
    channel: 'STAFF',
  },
];

function makeService(rows: unknown[] = sampleRows, branchFound = true) {
  const prisma = {
    branch: {
      findUnique: jest
        .fn()
        .mockResolvedValue(
          branchFound ? { restaurant: { timezone: 'Asia/Calcutta' } } : null,
        ),
    },
    reservation: {
      findMany: jest.fn().mockResolvedValue(rows),
    },
  };
  const service = new ReservationsService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, prisma };
}

describe('ReservationsService.calendar (read-only)', () => {
  it('returns full details for reservations.manage using restaurant timezone month boundaries', async () => {
    const { service, prisma } = makeService();
    const res = await service.calendar('b1', '2026-12', [
      'reservations.manage',
    ]);
    expect(res.access).toBe('full');
    expect(res.timezone).toBe('Asia/Calcutta');
    expect(res.reservations).toHaveLength(2);
    expect(res.reservations[0]).toMatchObject({
      id: 'r1',
      localDate: '2026-12-21',
      phone: '+91 9876500001',
      email: 'aarav@example.com',
      depositStatus: 'PAID',
    });
    expect(res.reservations[1]).toMatchObject({
      id: 'r2',
      localDate: '2026-12-31',
    });
    expect(prisma.reservation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          branchId: 'b1',
          reservedAt: {
            gte: new Date('2026-11-30T18:30:00Z'), // 2026-12-01 00:00 IST
            lt: new Date('2026-12-31T18:30:00Z'), // 2027-01-01 00:00 IST
          },
        },
      }),
    );
    expect(res.days).toEqual([
      { date: '2026-12-21', count: 1, activeCount: 1, guests: 4 },
      { date: '2026-12-31', count: 1, activeCount: 1, guests: 2 },
    ]);
  });

  it('withholds phone, email, and deposit details for tables.view operational roles (Owner, Waiter, Cashier)', async () => {
    const { service } = makeService();
    const res = await service.calendar('b1', '2026-12', ['tables.view']);
    expect(res.access).toBe('operational');
    expect(res.reservations).toHaveLength(2);
    const first = res.reservations[0] as Record<string, unknown>;
    expect(first.customerName).toBe('Aarav Mehta');
    expect(first.phone).toBeUndefined();
    expect(first.email).toBeUndefined();
    expect(first.deposit).toBeUndefined();
    expect(first.depositStatus).toBeUndefined();
    expect(first.depositPayments).toBeUndefined();
  });

  it('returns aggregate counts only with minimal DB select for kitchen/other staff (Chef, Kitchen Staff)', async () => {
    const { service, prisma } = makeService([
      {
        reservedAt: new Date('2026-12-21T14:30:00Z'),
        status: 'CONFIRMED',
        guestCount: 4,
      },
      {
        reservedAt: new Date('2026-12-21T16:00:00Z'),
        status: 'CANCELLED',
        guestCount: 2,
      },
    ]);
    const res = await service.calendar('b1', '2026-12', ['kds.manage']);
    expect(res.access).toBe('summary');
    expect(res.reservations).toEqual([]);
    expect(res.days).toEqual([
      { date: '2026-12-21', count: 2, activeCount: 1, guests: 4 },
    ]);
    expect(prisma.reservation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: { reservedAt: true, status: true, guestCount: true },
      }),
    );
  });

  it('handles leap-year February ranges, empty months, invalid months, and missing branches', async () => {
    const leap = makeService([]);
    await leap.service.calendar('b1', '2024-02', ['tables.view']);
    expect(leap.prisma.reservation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          branchId: 'b1',
          reservedAt: {
            gte: new Date('2024-01-31T18:30:00Z'),
            lt: new Date('2024-02-29T18:30:00Z'),
          },
        },
      }),
    );

    await expect(
      makeService().service.calendar('b1', '2026-13', ['tables.view']),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      makeService().service.calendar('b1', 'invalid', ['tables.view']),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      makeService([], false).service.calendar('missing', '2026-12', [
        'tables.view',
      ]),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
