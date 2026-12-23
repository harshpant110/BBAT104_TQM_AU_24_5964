/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- supertest bodies are untyped by design */
//   RESERVATIONS_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand reservations
import { INestApplication } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { ReservationsService } from './../src/modules/reservations/reservations.service';
import { PrismaService } from './../src/prisma/prisma.service';

const run = process.env.RESERVATIONS_E2E ? describe : describe.skip;
const BRANCH = 'demo-branch';
const q = `?branchId=${BRANCH}`;
const tag = randomUUID().slice(0, 6);
const at = (hours: number) =>
  new Date(Date.UTC(2031, 0, 15, hours, 0, 0)).toISOString();
const soon = (minutes: number) =>
  new Date(Date.now() + minutes * 60_000).toISOString();
const RESTAURANT = 'demo-restaurant';

run('Reservations and waitlist keep tables consistent (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let owner: ReturnType<typeof request.agent>;
  let floorId: string;
  const tables: Record<string, string> = {};

  const bookAt = (
    tableId: string | undefined,
    reservedAt: string,
    minutes = 90,
    guestCount = 2,
  ) =>
    owner.post(`/api/v1/reservations${q}`).send({
      customerName: `Guest ${tag}`,
      guestCount,
      reservedAt,
      durationMinutes: minutes,
      tableId,
    });
  const book = (tableId: string, hours: number, minutes = 90) =>
    bookAt(tableId, at(hours), minutes);
  const setStatus = (id: string, status: string) =>
    owner.patch(`/api/v1/reservations/${id}/status${q}`).send({ status });
  const tableStatus = async (id: string) =>
    (await prisma.table.findUniqueOrThrow({ where: { id } })).status;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({
        increment: () =>
          Promise.resolve({
            totalHits: 1,
            timeToExpire: 60,
            isBlocked: false,
            timeToBlockExpire: 0,
          }),
      })
      .compile();
    app = mod.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api', { exclude: [] });
    await app.init();
    prisma = app.get(PrismaService);
    owner = request.agent(app.getHttpServer());
    await owner
      .post('/api/v1/auth/login')
      .send({ email: 'owner@demo.local', password: 'Password123!' })
      .expect(201);
    floorId = (
      await owner
        .post(`/api/v1/tables/floors${q}`)
        .send({ name: `Rsv ${tag}` })
        .expect(201)
    ).body.id;
    for (const n of ['A', 'B', 'C', 'D', 'E']) {
      tables[n] = (
        await owner
          .post(`/api/v1/tables${q}`)
          .send({ floorId, number: `${n}-${tag}`, capacity: 4 })
          .expect(201)
      ).body.id;
    }
  });
  afterAll(async () => {
    await prisma.reservation.deleteMany({
      where: { customerName: `Guest ${tag}` },
    });
    await prisma.waitlistEntry.deleteMany({
      where: { customerName: `Wait ${tag}` },
    });
    await prisma.floor.deleteMany({ where: { id: floorId } });
    await app.close();
  });

  it('keeps an hour free around a 14:00-15:00 booking, on that table only', async () => {
    await book(tables.A, 14, 60).expect(201);
    await book(tables.A, 14, 60).expect(409);
    await book(tables.A, 13, 60).expect(409); // the hour before
    await book(tables.A, 15, 60).expect(409); // the hour after
    await book(tables.A, 11, 300).expect(409); // around it
    await book(tables.A, 12, 60).expect(201); // ends an hour before it starts
    await book(tables.A, 16, 60).expect(201); // starts an hour after it ends
    await book(tables.B, 14, 60).expect(201); // another table, same time
  });

  it('holds a table for pending, confirmed and seated bookings, and frees it on reject or no-show', async () => {
    const r = (await book(tables.E, 14, 60).expect(201)).body;
    await book(tables.E, 14, 60).expect(409); // pending
    await setStatus(r.id, 'CONFIRMED').expect(200);
    await book(tables.E, 14, 60).expect(409);
    await setStatus(r.id, 'CANCELLED').expect(200); // rejected or cancelled
    const s = (await book(tables.E, 14, 60).expect(201)).body;
    await setStatus(s.id, 'NO_SHOW').expect(200);
    await book(tables.E, 14, 60).expect(201);
  });

  it('the booking form offers exactly the tables a booking would accept', async () => {
    const free = async (hours: number) =>
      (
        await owner
          .get(
            `/api/v1/reservations/availability${q}&at=${encodeURIComponent(at(hours))}&minutes=60`,
          )
          .expect(200)
      ).body.tableIds as string[];
    expect(await free(14)).not.toContain(tables.A);
    expect(await free(15)).not.toContain(tables.A);
    expect(await free(18)).toContain(tables.A);
    expect(
      (await owner.get(`/api/v1/reservations/availability${q}&at=nonsense`))
        .status,
    ).toBe(400);
    await request(app.getHttpServer())
      .get(`/api/v1/reservations/availability${q}&at=${at(14)}`)
      .expect(401);
  });

  it('two simultaneous bookings for one table produce exactly one', async () => {
    const [x, y] = await Promise.all([book(tables.C, 12), book(tables.C, 12)]);
    expect([x.status, y.status].sort()).toEqual([201, 409]);
  });

  it('only allows forward status changes and keeps the table in step', async () => {
    const r = (await bookAt(tables.D, soon(30)).expect(201)).body;
    expect(await tableStatus(tables.D)).toBe('RESERVED');
    const set = (status: string) => setStatus(r.id, status);

    await set('ARRIVED').expect(200);
    expect(await tableStatus(tables.D)).toBe('OCCUPIED');
    await set('ARRIVED').expect(200); // a retry changes nothing
    expect((await set('RESERVED')).status).toBe(400); // cannot un-arrive
    expect((await set('CONFIRMED')).status).toBe(400);
    expect(await tableStatus(tables.D)).toBe('OCCUPIED');

    await set('COMPLETED').expect(200);
    expect(await tableStatus(tables.D)).toBe('AVAILABLE');
    expect((await set('ARRIVED')).status).toBe(400); // finished is final
    expect(await tableStatus(tables.D)).toBe('AVAILABLE');
  });

  it('shows the hold on the floor only from an hour before the booking until it is over', async () => {
    const sweep = () => app.get(ReservationsService).syncTableHolds();
    await prisma.reservation.deleteMany({ where: { tableId: tables.B } });
    const later = (await bookAt(tables.B, soon(26 * 60)).expect(201)).body;
    expect(await tableStatus(tables.B)).toBe('AVAILABLE'); // tomorrow: free today
    const move = (minutes: number) =>
      prisma.reservation.update({
        where: { id: later.id },
        data: { reservedAt: new Date(soon(minutes)) },
      });
    await move(59);
    await sweep();
    expect(await tableStatus(tables.B)).toBe('RESERVED');
    await move(-91); // nobody came and the time is over
    await prisma.table.update({
      where: { id: tables.B },
      data: { statusSince: new Date(soon(-100)) },
    });
    await sweep();
    expect(await tableStatus(tables.B)).toBe('AVAILABLE');

    // A hold set by hand and a walk-in at the table are left alone.
    const set = (status: 'RESERVED' | 'OCCUPIED') =>
      prisma.table.update({
        where: { id: tables.B },
        data: { status, statusSince: new Date() },
      });
    await set('RESERVED');
    await sweep();
    expect(await tableStatus(tables.B)).toBe('RESERVED');
    await move(26 * 60);
    await set('OCCUPIED');
    await setStatus(later.id, 'CANCELLED').expect(200);
    expect(await tableStatus(tables.B)).toBe('OCCUPIED');
    await move(30); // cancelled, then staff keep the table for someone else
    await set('RESERVED');
    await sweep();
    expect(await tableStatus(tables.B)).toBe('RESERVED');
  });

  it('refuses to seat a waitlist party at a reserved or occupied table, and seats at a free one', async () => {
    const w = (
      await owner
        .post(`/api/v1/waitlist${q}`)
        .send({ customerName: `Wait ${tag}`, partySize: 2 })
        .expect(201)
    ).body;
    const seat = (tableId: string) =>
      owner.post(`/api/v1/waitlist/${w.id}/seat${q}`).send({ tableId });
    expect((await seat(tables.B)).status).toBe(409); // reserved
    await prisma.table.update({
      where: { id: tables.C },
      data: { status: 'OCCUPIED' },
    });
    expect((await seat(tables.C)).status).toBe(409); // occupied
    await prisma.table.update({
      where: { id: tables.C },
      data: { status: 'AVAILABLE' },
    });
    await prisma.reservation.deleteMany({ where: { tableId: tables.C } });
    await seat(tables.C).expect(201);
    expect(await tableStatus(tables.C)).toBe('OCCUPIED');
  });

  describe('website booking uses the same tables', () => {
    const bk = '/api/v1/public/booking';
    const mine: Record<string, string> = {};
    let hiddenIds: string[] = [];
    let saved: {
      hours: object[];
      branch: {
        websiteBookingEnabled: boolean;
        autoConfirmReservations: boolean;
      };
    };
    let date = '';
    let server: App;

    interface Day {
      reason: string | null;
      maxGuests: number;
      slots: { time: string; at: string; available: boolean }[];
    }
    const day = async (guests = 2, on = date) =>
      (
        await request(server)
          .get(`${bk}/availability?date=${on}&guests=${guests}`)
          .expect(200)
      ).body as Day;
    const open = async (guests = 2) =>
      (await day(guests)).slots.filter((s) => s.available).map((s) => s.time);
    const instant = async (time: string) =>
      (await day()).slots.find((s) => s.time === time)!.at;
    const web = (
      reservedAt: string,
      guestCount = 2,
      requestId = randomUUID(),
    ) =>
      request(server)
        .post(bk)
        .send({
          requestId,
          customerName: `Guest ${tag}`,
          phone: '+91 90000 22222',
          guestCount,
          reservedAt,
        });
    const clear = () =>
      prisma.reservation.deleteMany({
        where: { customerName: `Guest ${tag}` },
      });

    beforeAll(async () => {
      server = app.getHttpServer();
      const others = await prisma.table.findMany({
        where: { floor: { branchId: BRANCH }, hidden: false },
        select: { id: true },
      });
      hiddenIds = others.map((t) => t.id);
      await prisma.table.updateMany({
        where: { id: { in: hiddenIds } },
        data: { hidden: true },
      });
      for (const [name, capacity] of [
        ['two', 2],
        ['four', 4],
        ['six', 6],
      ] as const)
        mine[name] = (
          await prisma.table.create({
            data: { floorId, number: `${name}-${tag}`, capacity },
          })
        ).id;
      saved = {
        hours: await prisma.restaurantOpeningHours.findMany({
          where: { restaurantId: RESTAURANT },
        }),
        branch: await prisma.branch.findUniqueOrThrow({
          where: { id: BRANCH },
          select: {
            websiteBookingEnabled: true,
            autoConfirmReservations: true,
          },
        }),
      };
      await prisma.branch.update({
        where: { id: BRANCH },
        data: { websiteBookingEnabled: true, autoConfirmReservations: false },
      });
      await prisma.restaurantOpeningHours.deleteMany({
        where: { restaurantId: RESTAURANT },
      });
      const { timezone } = await prisma.restaurant.findUniqueOrThrow({
        where: { id: RESTAURANT },
      });
      date = new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(
        new Date(Date.now() + 9 * 86_400_000),
      );
    });
    afterAll(async () => {
      await prisma.table.updateMany({
        where: { id: { in: hiddenIds } },
        data: { hidden: false },
      });
      await prisma.restaurantOpeningHours.deleteMany({
        where: { restaurantId: RESTAURANT },
      });
      await prisma.restaurantOpeningHours.createMany({
        data: saved.hours as never,
      });
      await prisma.branch.update({
        where: { id: BRANCH },
        data: saved.branch,
      });
    });
    beforeEach(clear);

    it('says that opening hours are missing instead of calling every day full', async () => {
      expect(await day()).toMatchObject({ reason: 'NO_HOURS', slots: [] });
      await prisma.restaurantOpeningHours.createMany({
        data: [0, 1, 2, 3, 4, 5, 6].map((d) => ({
          restaurantId: RESTAURANT,
          dayOfWeek: d,
          opensAt: '12:00',
          closesAt: '22:00',
        })),
      });
      const free = await day();
      expect(free.reason).toBeNull();
      expect(free.slots).toHaveLength(19);
      expect(free.slots.every((s) => s.available)).toBe(true);
      expect((await day(2, '2001-01-01')).reason).toBe('OUT_OF_RANGE');
    });

    it('offers a time only while one table that seats the whole party is free', async () => {
      expect(await day(7)).toMatchObject({
        reason: 'PARTY_TOO_LARGE',
        maxGuests: 6,
      });
      // 14:00-15:00 on the six-seater: only it seats five, so five guests lose the times around it.
      await bookAt(mine.six, await instant('14:00'), 60).expect(201);
      const five = await open(5);
      expect(five).not.toContain('12:00'); // a 90-minute stay would end inside the hour before
      expect(five).not.toContain('14:00');
      expect(five).not.toContain('15:30');
      expect(five[0]).toBe('16:00');
      expect(await open(4)).toHaveLength(19); // the four-seater is still free
      await bookAt(mine.four, await instant('14:00'), 60).expect(201);
      expect(await open(4)).toEqual(five);
      expect(await open(2)).toHaveLength(19);
    });

    it('a day with every table booked is FULL, and cancelling one opens it again', async () => {
      const from = await instant('12:00');
      const ids: string[] = [];
      for (const t of ['two', 'four', 'six'])
        ids.push((await bookAt(mine[t], from, 600).expect(201)).body.id);
      const full = await day();
      expect(full.reason).toBe('FULL');
      expect(full.slots.some((s) => s.available)).toBe(false);
      expect((await web(from)).status).toBe(400);
      await setStatus(ids[1], 'CANCELLED').expect(200);
      expect(await open()).toHaveLength(19);
    });

    it('gives each booking the smallest free table and refuses the next guest when none is left', async () => {
      const when = await instant('19:00');
      for (const t of ['two', 'four', 'six']) {
        const { token } = (await web(when).expect(201)).body;
        const row = await prisma.reservation.findFirstOrThrow({
          where: { publicToken: token },
        });
        expect(row.tableId).toBe(mine[t]);
      }
      expect((await web(when)).status).toBe(400);
      expect(await open()).not.toContain('19:00');
      // staff see the same tables as taken, and cannot book over them
      const free = (
        await owner
          .get(
            `/api/v1/reservations/availability${q}&at=${encodeURIComponent(when)}`,
          )
          .expect(200)
      ).body.tableIds;
      expect(free).toEqual([]);
      expect((await bookAt(mine.two, when)).status).toBe(409);
    });

    it('the website and the staff form agree at every time of the day', async () => {
      await bookAt(mine.six, await instant('13:00'), 120).expect(201);
      await bookAt(mine.four, await instant('18:00'), 90).expect(201);
      const size: Record<string, number> = {
        [mine.two]: 2,
        [mine.four]: 4,
        [mine.six]: 6,
      };
      for (const guests of [2, 4, 5])
        for (const s of (await day(guests)).slots) {
          const { tableIds } = (
            await owner.get(
              `/api/v1/reservations/availability${q}&at=${encodeURIComponent(s.at)}`,
            )
          ).body as { tableIds: string[] };
          expect([guests, s.time, s.available]).toEqual([
            guests,
            s.time,
            tableIds.some((id) => size[id] >= guests),
          ]);
        }
    });

    it('six guests racing for the last table: one gets it', async () => {
      const when = await instant('19:00');
      await bookAt(mine.two, when).expect(201);
      await bookAt(mine.four, when).expect(201);
      const results = await Promise.all([
        ...Array.from({ length: 5 }, () => web(when)),
        bookAt(mine.six, when), // staff, at the same moment
      ]);
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.every((r) => [201, 400, 409].includes(r.status))).toBe(
        true,
      );
      expect(
        await prisma.reservation.count({ where: { tableId: mine.six } }),
      ).toBe(1);
    });

    it('a retried request returns the same booking, even for the last table', async () => {
      const when = await instant('19:00');
      const id = randomUUID();
      const [a, b] = await Promise.all([web(when, 5, id), web(when, 5, id)]);
      const c = await web(when, 5, id);
      expect([a.status, b.status, c.status]).toEqual([201, 201, 201]);
      expect(
        new Set([a, b, c].map((r) => (r.body as { token: string }).token)).size,
      ).toBe(1);
      expect(
        await prisma.reservation.count({ where: { tableId: mine.six } }),
      ).toBe(1);
    });

    it('older website bookings without a table still use up a seat', async () => {
      const when = await instant('19:00');
      await prisma.reservation.createMany({
        data: [2, 4, 5].map((guestCount) => ({
          branchId: BRANCH,
          customerName: `Guest ${tag}`,
          guestCount,
          reservedAt: new Date(when),
          channel: 'ONLINE' as const,
        })),
      });
      expect(await open()).not.toContain('19:00');
    });

    it('a table in use now, or out of service, is not offered', async () => {
      await prisma.table.update({
        where: { id: mine.six },
        data: { status: 'OUT_OF_SERVICE' },
      });
      expect((await day(5)).reason).toBe('PARTY_TOO_LARGE');
      expect((await bookAt(mine.six, await instant('19:00'))).status).toBe(409);
      await prisma.table.update({
        where: { id: mine.six },
        data: { status: 'OCCUPIED', statusSince: new Date() },
      });
      expect((await bookAt(mine.six, soon(60))).status).toBe(409);
      await bookAt(mine.six, soon(151)).expect(201); // 90 minutes' stay plus the hour
      await clear();
      // Kept by hand for a guest: the same as a walk-in. Kept for a booking: only that booking counts.
      await prisma.table.update({
        where: { id: mine.six },
        data: { status: 'RESERVED', statusSince: new Date() },
      });
      expect((await bookAt(mine.six, soon(100))).status).toBe(409);
      await bookAt(mine.six, soon(151)).expect(201);
      await clear();
      await prisma.reservation.create({
        data: {
          branchId: BRANCH,
          customerName: `Guest ${tag}`,
          guestCount: 2,
          tableId: mine.six,
          reservedAt: new Date(soon(-10)),
          durationMinutes: 15,
        },
      });
      expect((await bookAt(mine.six, soon(64))).status).toBe(409);
      await bookAt(mine.six, soon(66)).expect(201);
      await clear();
      await prisma.table.update({
        where: { id: mine.six },
        data: { status: 'AVAILABLE' },
      });
    });

    it('a booking synced from a phone cannot take a booked table', async () => {
      const when = await instant('19:00');
      await bookAt(mine.six, when).expect(201);
      const sync = async (over: object) =>
        (
          await owner.post(`/api/v1/mobile/standalone/reservations${q}`).send({
            reservations: [
              {
                id: `ph_${randomUUID()}`,
                customerName: `Guest ${tag}`,
                guestCount: 2,
                reservedAt: when,
                durationMinutes: 60,
                status: 'RESERVED',
                updatedAt: new Date().toISOString(),
                ...over,
              },
            ],
          })
        ).body.results[0] as { status: string; reason?: string };
      expect(await sync({ tableId: mine.six })).toMatchObject({
        status: 'refused',
        reason: expect.stringContaining('already taken') as string,
      });
      const id = `ph_${randomUUID()}`;
      expect((await sync({ id, tableId: mine.four })).status).toBe('saved');
      const later = new Date(Date.now() + 60_000).toISOString();
      expect(
        (await sync({ id, tableId: mine.six, updatedAt: later })).status,
      ).toBe('refused');
      expect(
        (
          await sync({
            id,
            tableId: mine.four,
            status: 'ARRIVED',
            updatedAt: later,
          })
        ).status,
      ).toBe('saved');
    });
  });
});
