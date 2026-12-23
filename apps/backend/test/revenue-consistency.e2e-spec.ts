/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- supertest bodies are untyped by design */
// One revenue figure: the dashboard, Reports and Profit & loss must agree for every period, and match the
// payments and refunds in the database.
//   REVENUE_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand revenue-consistency
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { addDaysToDate, localDate, zonedDayStart } from './../src/common/time';
import { PrismaService } from './../src/prisma/prisma.service';

const run = process.env.REVENUE_E2E ? describe : describe.skip;

run(
  'Dashboard, Reports and Profit & loss show one revenue figure (e2e)',
  () => {
    let app: INestApplication<App>;
    let prisma: PrismaService;
    let owner: ReturnType<typeof request.agent>;
    let tz = '';
    let today = '';
    let userId = '';
    const BRANCH = `rev-${randomUUID().slice(0, 8)}`;
    let n = 0;

    /** Local time of day `daysAgo`; hour may be fractional. */
    const when = (daysAgo: number, hour: number) =>
      new Date(
        zonedDayStart(addDaysToDate(today, -daysAgo), tz).getTime() +
          hour * 3_600_000,
      );
    type Money = [amount: number, at: Date];
    const bill = (o: {
      total: number;
      tip?: number;
      status?: 'PAID' | 'OPEN' | 'CANCELLED';
      billedAt?: Date;
      pays?: Money[];
      refunds?: [...Money, beforeSettlement?: boolean][];
      voided?: boolean;
    }) =>
      prisma.order.create({
        data: {
          branchId: BRANCH,
          orderNumber: `R-${++n}`,
          createdById: userId,
          status: o.status ?? 'PAID',
          billedAt: o.billedAt,
          subtotal: o.total,
          totalAmount: o.total,
          tipAmount: o.tip ?? 0,
          ...(o.voided ? { voidedAt: new Date(), voidReason: 'test' } : {}),
          payments: {
            create: (o.pays ?? []).map(([amount, createdAt]) => ({
              amount,
              createdAt,
              method: 'CASH' as const,
            })),
          },
          refunds: {
            create: (o.refunds ?? []).map(
              ([amount, createdAt, beforeSettlement]) => ({
                amount,
                createdAt,
                beforeSettlement,
                method: 'CASH' as const,
                createdById: userId,
              }),
            ),
          },
        },
      });
    type Figures = {
      revenue: { date: string; amount: number }[];
      todayRevenue: number;
      cards: { key: string; value: number }[];
      daily: { revenue: number }[];
      grossCollected: number;
      refunds: number;
    };
    const get = async (path: string) =>
      (await owner.get(`/api/v1/${path}`).expect(200)).body as Figures;
    const figures = async (daysBack: number, until = 0) => {
      const from = addDaysToDate(today, -daysBack);
      const to = addDaysToDate(today, -until);
      const [trends, report, pnl] = await Promise.all([
        get(`dashboard/trends?branchId=${BRANCH}&days=90`),
        get(
          `reports/summary/overview?branchId=${BRANCH}&from=${from}&to=${to}`,
        ),
        get(`accounting/profit-loss?branchId=${BRANCH}&from=${from}&to=${to}`),
      ]);
      const days = trends.revenue.filter((d) => d.date >= from && d.date <= to);
      const card = (key: string) =>
        report.cards.find((c) => c.key === key)!.value;
      return {
        dashboard:
          Math.round(days.reduce((a, d) => a + d.amount, 0) * 100) / 100,
        report: card('revenue'),
        daily:
          Math.round(report.daily.reduce((a, d) => a + d.revenue, 0) * 100) /
          100,
        pnl: Math.round((pnl.grossCollected - pnl.refunds) * 100) / 100,
        refunds: card('refunds'),
      };
    };
    const all = (amount: number) => ({
      dashboard: amount,
      report: amount,
      daily: amount,
      pnl: amount,
    });

    beforeAll(async () => {
      const mod = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = mod.createNestApplication();
      app.use(cookieParser());
      app.setGlobalPrefix('api', { exclude: [] });
      await app.init();
      prisma = app.get(PrismaService);
      const user = await prisma.user.findFirstOrThrow({
        where: { email: 'owner@demo.local' },
        include: { restaurant: true },
      });
      userId = user.id;
      tz = user.restaurant.timezone;
      today = localDate(new Date(), tz);
      await prisma.branch.create({
        data: { id: BRANCH, name: BRANCH, restaurantId: user.restaurantId },
      });
      owner = request.agent(app.getHttpServer());
      await owner
        .post('/api/v1/auth/login')
        .send({ email: 'owner@demo.local', password: 'Password123!' })
        .expect(201);

      const t = when(0, 0.01);
      // today: a split payment with a tip, a refunded bill, a voided bill, and money that is not revenue yet
      await bill({
        total: 550,
        tip: 50,
        billedAt: t,
        pays: [
          [300, t],
          [250, t],
        ],
      });
      await bill({
        total: 200,
        billedAt: t,
        pays: [[200, t]],
        refunds: [[80, t]],
      });
      await bill({
        total: 110,
        tip: 10,
        billedAt: t,
        pays: [[110, t]],
        refunds: [[110, t]],
        voided: true,
      });
      await bill({ total: 900, status: 'OPEN', pays: [[674, t]] });
      await bill({
        total: 400,
        status: 'OPEN',
        pays: [[100, t]],
        refunds: [[40, t, true]],
      });
      await bill({ total: 77, status: 'CANCELLED' });
      // paid yesterday, 23:59 local; its refund came today
      await bill({
        total: 1000,
        billedAt: when(1, 23.99),
        pays: [[1000, when(1, 23.99)]],
        refunds: [[125.5, t]],
      });
      // part-paid the day before yesterday and refunded while open, settled yesterday at 00:00
      await bill({
        total: 60,
        billedAt: when(1, 0),
        pays: [
          [30, when(2, 12)],
          [30, when(1, 0)],
          [10, when(1, 0)],
        ],
        refunds: [[10, when(2, 13), true]],
      });
      await bill({ total: 7, billedAt: when(6, 12), pays: [[7, when(6, 12)]] });
      await bill({
        total: 15,
        billedAt: when(14, 12),
        pays: [[15, when(14, 12)]],
      });
      await bill({
        total: 30.25,
        billedAt: when(29, 0),
        pays: [[30.25, when(29, 0)]],
      });
      await bill({
        total: 5000,
        billedAt: when(30, 23.9),
        pays: [[5000, when(30, 23.9)]],
      });
    });
    afterAll(async () => {
      await prisma.refund.deleteMany({
        where: { order: { branchId: BRANCH } },
      });
      await prisma.payment.deleteMany({
        where: { order: { branchId: BRANCH } },
      });
      await prisma.branch.delete({ where: { id: BRANCH } });
      await app.close();
    });

    it('counts settled bills only, tips out, refunds off once, on the restaurant calendar', async () => {
      // 500 + (200 - 80) + (100 - 100) - 125.50 for yesterday's bill; nothing from the open bills
      expect(await figures(0)).toMatchObject(all(494.5));
      expect(
        (await get(`dashboard/summary?branchId=${BRANCH}`)).todayRevenue,
      ).toBe(494.5);
      expect(await figures(1, 1)).toMatchObject(all(1060)); // yesterday
    });

    it('agrees for the last 7, 15 and 30 days, this month and a custom range', async () => {
      expect(await figures(6)).toMatchObject(all(1561.5));
      expect(await figures(14)).toMatchObject(all(1576.5));
      expect(await figures(29)).toMatchObject(all(1606.75));
      expect(await figures(14, 2)).toMatchObject(all(22));
      const month = await figures(Number(today.slice(8)) - 1);
      expect(month).toMatchObject(all(month.report));
    });

    it('matches the payments and refunds in the database', async () => {
      const range = { gte: when(29, 0), lt: when(-1, 0) };
      const settled = { branchId: BRANCH, status: 'PAID' as const };
      const bills = await prisma.order.findMany({
        where: { ...settled, billedAt: range },
        include: { payments: true, refunds: true },
      });
      const sum = (rows: { amount: unknown }[]) =>
        rows.reduce((a, r) => a + Number(r.amount), 0);
      // Every bill in the period: money taken, less all money given back, less the tips that stayed with staff.
      const cash = bills.reduce(
        (a, b) =>
          a +
          sum(b.payments) -
          sum(b.refunds) -
          (b.voidedAt ? 0 : Number(b.tipAmount)),
        0,
      );
      expect((await figures(29)).report).toBeCloseTo(cash, 2);
    });
  },
);
