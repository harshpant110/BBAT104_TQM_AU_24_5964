/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call -- supertest bodies are untyped by design */
// RestroFlow phase 8: cashier shift closing with Manager approval, through the API
// with fresh role accounts that have NO extra per-user grants.
//   RESTROFLOW_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand restroflow-shift
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import * as bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { BranchTimeService } from './../src/common/services/branch-time.service';
import { PrismaService } from './../src/prisma/prisma.service';

const run = process.env.RESTROFLOW_E2E ? describe : describe.skip;
type Agent = ReturnType<typeof request.agent>;

run('RestroFlow cashier shift closing (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const PW = 'Rf-shift-e2e-pw-1';
  const BRANCH = 'demo-branch';
  const q = `?branchId=${BRANCH}`;
  const today = new Date().toISOString().slice(0, 10);
  const as: Record<string, Agent> = {};
  const ids: Record<string, string> = {};
  let restaurantId = '';
  let item = ''; // 100.00, no tax
  let savedLimit: unknown;
  let shiftId = '';
  let approvedExpense = '';
  let pendingExpense = '';

  const login = async (email: string) => {
    const a = request.agent(app.getHttpServer());
    await a
      .post('/api/v1/auth/login')
      .send({ email, password: PW })
      .expect(201);
    return a;
  };
  const call = (
    who: string,
    method: 'get' | 'post' | 'delete',
    path: string,
    body?: object,
  ) => as[who][method](`/api/v1${path}`).send(body);
  const openOrder = async (who: string, qty = 1) =>
    (
      await call(who, 'post', `/orders${q}`, {
        type: 'TAKEAWAY',
        items: [{ menuItemId: item, quantity: qty, modifierIds: [] }],
      }).expect(201)
    ).body.id as string;
  const pay = (
    who: string,
    id: string,
    method: string,
    amount: number,
    allowPartial = false,
  ) =>
    call(who, 'post', `/orders/${id}/checkout${q}`, {
      requestId: randomUUID(),
      payments: [{ method, amount }],
      ...(allowPartial ? { allowPartial } : {}),
    }).expect(201);
  const expense = (amount: number) =>
    call('cashier', 'post', `/accounting/expenses${q}`, {
      spentOn: today,
      category: 'Supplies',
      amount,
      paidFromCash: true,
      note: `shift e2e ${tag}`,
    }).expect(201);
  const shift = (who: string, id = shiftId) =>
    call(who, 'get', `/cashier-shifts/${id}`);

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

    const branch = await prisma.branch.findUniqueOrThrow({
      where: { id: BRANCH },
      include: { restaurant: true },
    });
    restaurantId = branch.restaurantId;
    savedLimit = branch.restaurant.refundApprovalLimit;
    await prisma.restaurant.update({
      where: { id: restaurantId },
      data: { refundApprovalLimit: 50 },
    });
    const roles = Object.fromEntries(
      (
        await prisma.role.findMany({
          where: { restaurantId },
          select: { id: true, name: true },
        })
      ).map((r) => [r.name, r.id]),
    );
    const hash = await bcrypt.hash(PW, 4);
    const make: [string, string][] = [
      ['owner', 'OWNER'],
      ['manager', 'RESTAURANT_MANAGER'],
      ['manager2', 'RESTAURANT_MANAGER'],
      ['cashier', 'CASHIER'],
      ['cashier2', 'CASHIER'],
      ['waiter', 'WAITER'],
    ];
    for (const [key, role] of make) {
      const u = await prisma.user.create({
        data: {
          restaurantId,
          roleId: roles[role],
          name: `RF ${key} ${tag}`,
          email: `rf-shift-${key}-${tag}@restroflow.test`,
          passwordHash: hash,
          branches: { create: [{ branchId: BRANCH }] },
        },
      });
      ids[key] = u.id;
      as[key] = await login(`rf-shift-${key}-${tag}@restroflow.test`);
    }
    const admin = request.agent(app.getHttpServer());
    await admin
      .post('/api/v1/auth/login')
      .send({ email: 'owner@demo.local', password: 'Password123!' })
      .expect(201);
    const cats = (await admin.get(`/api/v1/menu/categories${q}`).expect(200))
      .body;
    item = (
      await admin
        .post(`/api/v1/menu/items${q}`)
        .send({
          categoryId: cats[0].id,
          name: `Shift dish ${tag}`,
          price: 100,
          taxRatePercent: 0,
        })
        .expect(201)
    ).body.id;
  });

  afterAll(async () => {
    if (prisma && restaurantId) {
      await prisma.restaurant.update({
        where: { id: restaurantId },
        data: { refundApprovalLimit: savedLimit as number },
      });
      // Leave nothing open for later suites, and park the test accounts.
      await prisma.cashierShift.updateMany({
        where: { cashierId: { in: Object.values(ids) }, status: 'OPEN' },
        data: { status: 'SUBMITTED' },
      });
      await prisma.user.updateMany({
        where: { id: { in: Object.values(ids) } },
        data: { isActive: false },
      });
    }
    await app?.close();
  });

  it('a waiter has no access to shifts at all', async () => {
    expect(
      (await call('waiter', 'get', `/cashier-shifts/current${q}`)).status,
    ).toBe(403);
    expect(
      (
        await call('waiter', 'post', `/cashier-shifts/open${q}`, {
          openingFloat: 1,
        })
      ).status,
    ).toBe(403);
    expect((await call('waiter', 'get', `/cashier-shifts${q}`)).status).toBe(
      403,
    );
  });

  it('a cashier opens one shift; a second open is refused, even when sent at once', async () => {
    expect(
      (await call('cashier', 'get', `/cashier-shifts/current${q}`).expect(200))
        .body.shift,
    ).toBeNull();
    const res = await call('cashier', 'post', `/cashier-shifts/open${q}`, {
      openingFloat: 500,
    }).expect(201);
    shiftId = res.body.id;
    expect(res.body).toMatchObject({ status: 'OPEN', openingFloat: 500 });
    const again = await call('cashier', 'post', `/cashier-shifts/open${q}`, {
      openingFloat: 10,
    });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('SHIFT_ALREADY_OPEN');
    expect(
      (
        await call('cashier', 'post', `/cashier-shifts/open${q}`, {
          openingFloat: -1,
        })
      ).status,
    ).toBe(400);

    const race = await Promise.all(
      [1, 2].map(() =>
        call('cashier2', 'post', `/cashier-shifts/open${q}`, {
          openingFloat: 100,
        }),
      ),
    );
    expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(
      await prisma.cashierShift.count({
        where: { cashierId: ids.cashier2, status: 'OPEN' },
      }),
    ).toBe(1);
  });

  it('expected cash counts only this cashier’s own cash, each movement once', async () => {
    // Full cash sale: +100.
    const full = await openOrder('cashier');
    await pay('cashier', full, 'CASH', 100);
    // Part payments on one bill, both by this cashier: +50 +150.
    const split = await openOrder('cashier', 2);
    await pay('cashier', split, 'CASH', 50, true);
    await pay('cashier', split, 'CASH', 150);
    // Card is not drawer cash.
    await pay('cashier', await openOrder('cashier'), 'CARD', 100);
    // Another cashier's cash is in their drawer, not this one.
    await pay('cashier2', await openOrder('cashier2'), 'CASH', 100);
    // A cash refund of part of the first bill: -30.
    await call('cashier', 'post', `/orders/${full}/refund${q}`, {
      amount: 30,
      method: 'CASH',
      reason: 'Cold soup',
    }).expect(201);
    // Till payouts: 20 approved (deducted), 15 pending (shown, not deducted), 7 rejected (not deducted).
    approvedExpense = (await expense(20)).body.id;
    pendingExpense = (await expense(15)).body.id;
    const rejected = (await expense(7)).body.id;
    await call(
      'manager',
      'post',
      `/accounting/expenses/${approvedExpense}/approve${q}`,
    ).expect(201);
    await call(
      'manager',
      'post',
      `/accounting/expenses/${rejected}/reject${q}`,
      { note: 'No receipt' },
    ).expect(201);

    const cur = (
      await call('cashier', 'get', `/cashier-shifts/current${q}`).expect(200)
    ).body.shift;
    expect(cur.id).toBe(shiftId);
    expect(cur.live).toMatchObject({
      openingFloat: 500,
      cashSales: 300,
      cashRefunds: 30,
      cashExpenses: 20,
      pendingExpenses: 15,
      expectedCash: 750,
    });
  });

  it('the cashier submits a count; the figures come from the server and are frozen', async () => {
    const res = await call(
      'cashier',
      'post',
      `/cashier-shifts/${shiftId}/submit`,
      {
        countedCash: 740,
        note: 'Short by ten',
        // A client cannot dictate the expected figure.
        expectedCash: 740,
      },
    ).expect(200);
    expect(res.body.status).toBe('SUBMITTED');
    expect(res.body.submissions).toHaveLength(1);
    expect(res.body.submissions[0]).toMatchObject({
      attempt: 1,
      expectedCash: 750,
      countedCash: 740,
      variance: -10,
      pendingExpenses: 15,
      status: 'SUBMITTED',
    });
    // A second submit is refused while it waits.
    expect(
      (
        await call('cashier', 'post', `/cashier-shifts/${shiftId}/submit`, {
          countedCash: 750,
        })
      ).status,
    ).toBe(409);
    // Cash taken after the count belongs to the next shift, not this one.
    await pay('cashier', await openOrder('cashier'), 'CASH', 100);
    const after = (await shift('manager').expect(200)).body;
    expect(after.submissions[0].expectedCash).toBe(750);
  });

  it('only a different Manager or Owner decides, and only with permission', async () => {
    expect(
      (await call('cashier', 'post', `/cashier-shifts/${shiftId}/approve`, {}))
        .status,
    ).toBe(403);
    expect((await call('cashier', 'get', `/cashier-shifts${q}`)).status).toBe(
      403,
    );
    expect(
      (await call('waiter', 'get', `/cashier-shifts/${shiftId}`)).status,
    ).toBe(403);
    // The cashier sees their own shift, another cashier does not.
    await shift('cashier').expect(200);
    expect((await shift('cashier2')).status).toBe(404);
    // Another cashier cannot count someone else's shift.
    expect(
      (
        await call('cashier2', 'post', `/cashier-shifts/${shiftId}/submit`, {
          countedCash: 1,
        })
      ).status,
    ).toBe(403);
    // A variance needs a reason to approve.
    expect(
      (await call('manager', 'post', `/cashier-shifts/${shiftId}/approve`, {}))
        .status,
    ).toBe(400);
    // A rejection always needs a reason.
    expect(
      (await call('manager', 'post', `/cashier-shifts/${shiftId}/reject`, {}))
        .status,
    ).toBe(400);
  });

  it('a rejected shift is corrected by a new, reasoned count over the same window', async () => {
    const before = await prisma.cashierShift.findUniqueOrThrow({
      where: { id: shiftId },
    });
    const rej = await call(
      'manager',
      'post',
      `/cashier-shifts/${shiftId}/reject`,
      {
        reason: 'Ten short: check the pending payout',
        investigationNote: 'Supplier receipt for 15 not yet approved',
      },
    ).expect(200);
    expect(rej.body.status).toBe('REJECTED');
    expect(rej.body.submissions[0]).toMatchObject({
      status: 'REJECTED',
      decidedById: ids.manager,
      decisionReason: 'Ten short: check the pending payout',
      investigationNote: 'Supplier receipt for 15 not yet approved',
    });
    expect(
      (
        await call('manager2', 'post', `/cashier-shifts/${shiftId}/reject`, {
          reason: 'x',
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await call('cashier', 'post', `/cashier-shifts/${shiftId}/submit`, {
          countedCash: 735,
        })
      ).status,
    ).toBe(400);

    // The payout is approved, then the recount picks it up.
    await call(
      'manager',
      'post',
      `/accounting/expenses/${pendingExpense}/approve${q}`,
    ).expect(201);
    const re = await call(
      'cashier',
      'post',
      `/cashier-shifts/${shiftId}/submit`,
      {
        countedCash: 735,
        correctionReason: 'Supplier payout of 15 was approved',
      },
    ).expect(200);
    expect(re.body.submissions).toHaveLength(2);
    expect(re.body.submissions[0]).toMatchObject({
      attempt: 1,
      status: 'REJECTED',
      variance: -10,
    });
    expect(re.body.submissions[1]).toMatchObject({
      attempt: 2,
      expectedCash: 735,
      cashExpenses: 35,
      pendingExpenses: 0,
      variance: 0,
      correctionReason: 'Supplier payout of 15 was approved',
    });
    const now = await prisma.cashierShift.findUniqueOrThrow({
      where: { id: shiftId },
    });
    expect(now.closedAt).toEqual(before.closedAt);
  });

  it('a till payout inside a counted shift can no longer be voided (and nothing is ever deleted)', async () => {
    const del = await call(
      'manager',
      'delete',
      `/accounting/expenses/${approvedExpense}${q}`,
    );
    expect(del.status).toBe(410);
    const voided = await call(
      'manager',
      'post',
      `/accounting/expenses/${approvedExpense}/void${q}`,
      { reason: 'Entered twice' },
    );
    expect(voided.status).toBe(400);
    expect(
      (
        await prisma.expense.findUniqueOrThrow({
          where: { id: approvedExpense },
        })
      ).status,
    ).toBe('APPROVED');
  });

  it('two approvers at once: exactly one decision wins', async () => {
    const res = await Promise.all(
      ['manager', 'owner'].map((who) =>
        call(who, 'post', `/cashier-shifts/${shiftId}/approve`, {}),
      ),
    );
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    const final = (await shift('owner').expect(200)).body;
    expect(final.status).toBe('APPROVED');
    expect(final.submissions[1].status).toBe('APPROVED');
    expect(final.submissions[0].status).toBe('REJECTED');
    expect(
      (
        await call('cashier', 'post', `/cashier-shifts/${shiftId}/submit`, {
          countedCash: 1,
        })
      ).status,
    ).toBe(409);
  });

  it('nobody approves their own shift, not even a Manager', async () => {
    const own = (
      await call('manager', 'post', `/cashier-shifts/open${q}`, {
        openingFloat: 0,
      }).expect(201)
    ).body.id;
    await call('manager', 'post', `/cashier-shifts/${own}/submit`, {
      countedCash: 0,
    }).expect(200);
    const self = await call(
      'manager',
      'post',
      `/cashier-shifts/${own}/approve`,
      {},
    );
    expect(self.status).toBe(403);
    expect(self.body.code).toBe('OWN_SHIFT');
    expect(
      (
        await call('manager', 'post', `/cashier-shifts/${own}/reject`, {
          reason: 'x',
        })
      ).status,
    ).toBe(403);
    await call('manager2', 'post', `/cashier-shifts/${own}/approve`, {}).expect(
      200,
    );
  });

  it('the Owner and Managers see the history; filters work', async () => {
    for (const who of ['owner', 'manager']) {
      const list = (
        await call(
          who,
          'get',
          `/cashier-shifts${q}&status=APPROVED&from=${today}&to=${today}`,
        ).expect(200)
      ).body;
      const mine = list.find((s: { id: string }) => s.id === shiftId);
      expect(mine).toMatchObject({
        status: 'APPROVED',
        attempts: 2,
        cashier: { id: ids.cashier },
        latest: {
          expectedCash: 735,
          countedCash: 735,
          variance: 0,
          status: 'APPROVED',
        },
      });
      expect(
        list.every((s: { status: string }) => s.status === 'APPROVED'),
      ).toBe(true);
    }
  });

  it('each count carries the full settlement and can be downloaded', async () => {
    const d = (await shift('manager').expect(200)).body;
    const sum = d.submissions[0].summary;
    const by = (list: { method: string; amount: number }[], m: string) =>
      list.find((x) => x.method === m)?.amount;
    expect(by(sum.payments, 'CASH')).toBe(300);
    expect(by(sum.payments, 'CARD')).toBe(100);
    expect(by(sum.refunds, 'CASH')).toBe(30);
    for (const who of ['cashier', 'owner']) {
      const csv = await call(
        who,
        'get',
        `/cashier-shifts/${shiftId}/settlement.csv`,
      ).expect(200);
      expect(csv.text).toContain('Count 2: expected cash,735');
      expect(csv.text).toContain('Payments CARD,100');
    }
    expect(
      (
        await call(
          'cashier2',
          'get',
          `/cashier-shifts/${shiftId}/settlement.csv`,
        )
      ).status,
    ).toBe(404);
    expect(
      (await call('waiter', 'get', `/cashier-shifts/${shiftId}/settlement.csv`))
        .status,
    ).toBe(403);
  });

  it('counts are permanent in the database, not just in the API', async () => {
    const sub = await prisma.cashierShiftSubmission.findFirstOrThrow({
      where: { shiftId, attempt: 2 },
    });
    await expect(
      prisma.cashierShiftSubmission.update({
        where: { id: sub.id },
        data: { countedCash: 999 },
      }),
    ).rejects.toThrow(/cannot be changed/);
    await expect(
      prisma.cashierShiftSubmission.update({
        where: { id: sub.id },
        data: { status: 'REJECTED', decisionReason: 'rewrite' },
      }),
    ).rejects.toThrow(/cannot be changed/);
    await expect(
      prisma.cashierShiftSubmission.delete({ where: { id: sub.id } }),
    ).rejects.toThrow(/permanent/);
    await expect(
      prisma.cashierShift.delete({ where: { id: shiftId } }),
    ).rejects.toThrow();
  });

  it('every step is in the audit log with its figures', async () => {
    const logs = await prisma.auditLog.findMany({
      where: { entity: 'CashierShift', entityId: shiftId },
      orderBy: { createdAt: 'asc' },
    });
    expect(logs.map((l) => l.action)).toEqual([
      'cashier_shift.opened',
      'cashier_shift.submitted',
      'cashier_shift.rejected',
      'cashier_shift.resubmitted',
      'cashier_shift.approved',
    ]);
    expect(logs[1].metadata).toMatchObject({
      openingFloat: 500,
      expectedCash: 750,
      countedCash: 740,
      variance: -10,
    });
    expect(logs[2].metadata).toMatchObject({
      reason: 'Ten short: check the pending payout',
      investigationNote: 'Supplier receipt for 15 not yet approved',
    });
    expect(logs[3].metadata).toMatchObject({
      correctionReason: 'Supplier payout of 15 was approved',
    });
  });

  it('the branch day closing is unchanged and still sees all cash', async () => {
    // The day closing works on the branch's own calendar day.
    const tz = await app.get(BranchTimeService).tzForBranch(BRANCH);
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(
      new Date(),
    );
    const p = (
      await call(
        'manager',
        'get',
        `/accounting/closing/preview${q}&date=${day}`,
      ).expect(200)
    ).body;
    // Branch-wide: includes the other cashier's sale and the post-count sale too.
    expect(p.cashSales).toBeGreaterThanOrEqual(500);
    expect(p).toHaveProperty('expectedCash');
  });
});
