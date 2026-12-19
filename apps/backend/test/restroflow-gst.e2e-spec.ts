/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- supertest bodies are untyped by design */
// RestroFlow GST, report tabs and first-sign-in password change (2026-12-19).
//   RESTROFLOW_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand restroflow-gst
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { gstinCheckChar, permissionSatisfied } from '@nodedr-restaurant/types';
import * as bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';
import {
  canViewSection,
  REPORT_SECTIONS,
} from './../src/modules/reports/reports-summary.service';

const run = process.env.RESTROFLOW_E2E ? describe : describe.skip;
type Agent = ReturnType<typeof request.agent>;

run('RestroFlow GST, report tabs and temporary passwords (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const PW = 'Rf-gst-e2e-pw-1';
  const BRANCH = 'demo-branch';
  const q = `?branchId=${BRANCH}`;
  const as: Record<string, Agent> = {};
  const ids: Record<string, string> = {};
  let restaurantId = '';
  let item = ''; // 105.00 tax-inclusive at 5%, SAC 996331
  let savedBranch: Record<string, unknown> = {};
  const base = '27ABCDE1234F1Z';
  const GSTIN = base + gstinCheckChar(base);

  const login = async (email: string, password = PW) => {
    const a = request.agent(app.getHttpServer());
    await a.post('/api/v1/auth/login').send({ email, password }).expect(201);
    return a;
  };
  const order = async () =>
    (
      await as.cashier
        .post(`/api/v1/orders${q}`)
        .send({
          type: 'TAKEAWAY',
          items: [{ menuItemId: item, quantity: 2, modifierIds: [] }],
        })
        .expect(201)
    ).body as {
      id: string;
      taxAmount: string;
      totalAmount: string;
      gstInvoiceType: string | null;
    };
  const putGst = (who: string, body: object) =>
    as[who].put(`/api/v1/settings/gst${q}`).send(body);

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
    });
    restaurantId = branch.restaurantId;
    savedBranch = {
      taxRegime: branch.taxRegime,
      taxMode: branch.taxMode,
      gstNumber: branch.gstNumber,
      gstRegistrationStatus: branch.gstRegistrationStatus,
      gstRegistrationType: branch.gstRegistrationType,
      gstLegalName: branch.gstLegalName,
      gstStateCode: branch.gstStateCode,
      gstEffectiveDate: branch.gstEffectiveDate,
    };
    await prisma.branch.update({
      where: { id: BRANCH },
      data: { taxRegime: 'INDIA_GST', taxMode: 'INCLUSIVE' },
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
    for (const [key, role] of [
      ['owner', 'OWNER'],
      ['manager', 'RESTAURANT_MANAGER'],
      ['cashier', 'CASHIER'],
      ['waiter', 'WAITER'],
      ['chef', 'CHEF'],
      ['kitchen', 'KITCHEN_STAFF'],
      ['newbie', 'CASHIER'],
    ] as const) {
      const u = await prisma.user.create({
        data: {
          restaurantId,
          roleId: roles[role],
          name: `RF gst ${key} ${tag}`,
          email: `rf-gst-${key}-${tag}@restroflow.test`,
          passwordHash: hash,
          mustChangePassword: key === 'newbie',
          branches: { create: [{ branchId: BRANCH }] },
        },
      });
      ids[key] = u.id;
      as[key] = await login(`rf-gst-${key}-${tag}@restroflow.test`);
    }
    const admin = await login('owner@demo.local', 'Password123!');
    const cats = (await admin.get(`/api/v1/menu/categories${q}`).expect(200))
      .body;
    item = (
      await admin
        .post(`/api/v1/menu/items${q}`)
        .send({
          categoryId: cats[0].id,
          name: `GST dish ${tag}`,
          price: 105,
          taxRatePercent: 5,
          hsnSacCode: '996331',
        })
        .expect(201)
    ).body.id;
  });

  afterAll(async () => {
    if (prisma && restaurantId) {
      await prisma.branch.update({ where: { id: BRANCH }, data: savedBranch });
      await prisma.user.updateMany({
        where: { id: { in: Object.values(ids) } },
        data: { isActive: false },
      });
    }
    await app?.close();
  });

  describe('Tax & GST settings', () => {
    it('only the Owner reads and changes them', async () => {
      await as.owner.get(`/api/v1/settings/gst${q}`).expect(200);
      for (const who of ['manager', 'cashier', 'waiter', 'chef', 'kitchen']) {
        expect((await as[who].get(`/api/v1/settings/gst${q}`)).status).toBe(
          403,
        );
        expect((await putGst(who, { status: 'UNREGISTERED' })).status).toBe(
          403,
        );
      }
    });

    it('a registered profile needs a valid GSTIN that matches the state', async () => {
      const ok = {
        status: 'REGISTERED',
        registrationType: 'REGULAR',
        legalName: 'GST Test Pvt Ltd',
        stateCode: '27',
        effectiveDate: '2025-04-01',
      };
      expect((await putGst('owner', ok)).status).toBe(400); // no GSTIN
      expect(
        (
          await putGst('owner', {
            ...ok,
            gstin: base + 'Q' === GSTIN ? base + 'R' : base + 'Q',
          })
        ).status,
      ).toBe(400); // wrong check character
      expect(
        (await putGst('owner', { ...ok, gstin: GSTIN, stateCode: '29' }))
          .status,
      ).toBe(400); // other state
      const res = await putGst('owner', { ...ok, gstin: GSTIN }).expect(200);
      expect(res.body).toMatchObject({
        status: 'REGISTERED',
        gstin: GSTIN,
        stateCode: '27',
        collectsGstNow: true,
        invoiceTypeNow: 'TAX_INVOICE',
      });
    });
  });

  describe('GST on bills', () => {
    it('an unregistered restaurant charges no GST', async () => {
      await putGst('owner', { status: 'UNREGISTERED' }).expect(200);
      const o = await order();
      expect(Number(o.taxAmount)).toBe(0);
      expect(Number(o.totalAmount)).toBe(210);
      expect(o.gstInvoiceType).toBeNull();
      const html = (
        await as.cashier.get(`/api/v1/orders/${o.id}/receipt${q}`).expect(200)
      ).text;
      expect(html).toContain('Supplier not registered under GST');
      expect(html).not.toContain('CGST');
    });

    it('a registered regular restaurant issues a tax invoice split into CGST and SGST', async () => {
      await putGst('owner', {
        status: 'REGISTERED',
        registrationType: 'REGULAR',
        gstin: GSTIN,
        legalName: 'GST Test Pvt Ltd',
        stateCode: '27',
        effectiveDate: '2025-04-01',
      }).expect(200);
      const o = await order();
      expect(o.gstInvoiceType).toBe('TAX_INVOICE');
      expect(Number(o.taxAmount)).toBeCloseTo(10, 2); // 210 inclusive at 5%
      const html = (
        await as.cashier.get(`/api/v1/orders/${o.id}/receipt${q}`).expect(200)
      ).text;
      for (const s of [
        'TAX INVOICE',
        GSTIN,
        'CGST @ 2.5%',
        'SGST @ 2.5%',
        '996331',
      ])
        expect(html).toContain(s);
    });

    it('buyer GSTIN from another state turns the split into IGST; only billing roles may set it', async () => {
      const o = await order();
      const buyer = '29ABCDE1234F1Z';
      const body = {
        customerGstin: buyer + gstinCheckChar(buyer),
        customerGstName: 'Buyer Co',
        placeOfSupplyStateCode: '29',
      };
      expect(
        (
          await as.waiter
            .patch(`/api/v1/orders/${o.id}/gst-details${q}`)
            .send(body)
        ).status,
      ).toBe(403);
      await as.cashier
        .patch(`/api/v1/orders/${o.id}/gst-details${q}`)
        .send(body)
        .expect(200);
      const saved = await prisma.order.findUniqueOrThrow({
        where: { id: o.id },
      });
      expect(saved.gstSupplyType).toBe('INTER_STATE');
      const html = (
        await as.cashier.get(`/api/v1/orders/${o.id}/receipt${q}`).expect(200)
      ).text;
      expect(html).toContain('IGST @ 5%');
      expect(html).not.toContain('CGST @');
    });

    it('a composition taxpayer issues a bill of supply without GST', async () => {
      await putGst('owner', {
        status: 'REGISTERED',
        registrationType: 'COMPOSITION',
        gstin: GSTIN,
        legalName: 'GST Test Pvt Ltd',
        stateCode: '27',
        effectiveDate: '2025-04-01',
      }).expect(200);
      const o = await order();
      expect(o.gstInvoiceType).toBe('BILL_OF_SUPPLY');
      expect(Number(o.taxAmount)).toBe(0);
      const html = (
        await as.cashier.get(`/api/v1/orders/${o.id}/receipt${q}`).expect(200)
      ).text;
      expect(html).toContain('BILL OF SUPPLY');
    });

    it('GST reports are financial: Owner yes, Cashier no', async () => {
      const today = new Date().toISOString().slice(0, 10);
      for (const key of ['tax', 'gst-invoices', 'gst-hsn']) {
        await as.owner
          .get(`/api/v1/reports/${key}${q}&from=${today}&to=${today}`)
          .expect(200);
        expect(
          (
            await as.cashier.get(
              `/api/v1/reports/${key}${q}&from=${today}&to=${today}`,
            )
          ).status,
        ).toBe(403);
      }
    });
  });

  describe('Report tabs', () => {
    it('each role reaches exactly the sections its permissions allow', async () => {
      const today = new Date().toISOString().slice(0, 10);
      for (const who of [
        'owner',
        'manager',
        'cashier',
        'waiter',
        'chef',
        'kitchen',
      ]) {
        const perms: string[] = (
          await as[who].get('/api/v1/auth/me').expect(200)
        ).body.user.permissions;
        for (const s of REPORT_SECTIONS) {
          const res = await as[who].get(
            `/api/v1/reports/summary/${s}${q}&from=${today}&to=${today}`,
          );
          const allowed =
            permissionSatisfied(perms, 'reports.access') &&
            canViewSection(perms, s);
          expect([who, s, res.status]).toEqual([who, s, allowed ? 200 : 403]);
          if (allowed) expect(Array.isArray(res.body.cards)).toBe(true);
        }
      }
      // The Owner sees every tab.
      for (const s of REPORT_SECTIONS)
        await as.owner
          .get(`/api/v1/reports/summary/${s}${q}&from=${today}&to=${today}`)
          .expect(200);
      await as.owner
        .get(`/api/v1/reports/summary/nope${q}&from=${today}&to=${today}`)
        .expect(400);
    });
  });

  describe('Temporary password', () => {
    it('blocks everything until the person sets their own password', async () => {
      const me = (await as.newbie.get('/api/v1/auth/me').expect(200)).body.user;
      expect(me).toMatchObject({ mustChangePassword: true, permissions: [] });
      const blocked = await as.newbie.get(`/api/v1/orders${q}`).expect(403);
      expect(blocked.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
      await as.newbie
        .post('/api/v1/auth/change-password')
        .send({ currentPassword: PW, newPassword: 'Rf-gst-own-pw-2' })
        .expect(201);
      const after = (await as.newbie.get('/api/v1/auth/me').expect(200)).body
        .user;
      expect(after.mustChangePassword).toBeUndefined();
      expect(after.permissions.length).toBeGreaterThan(0);
      await as.newbie.get(`/api/v1/orders${q}`).expect(200);
      const row = await prisma.user.findUniqueOrThrow({
        where: { id: ids.newbie },
      });
      expect(row.mustChangePassword).toBe(false);
    });
  });
});
