/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- supertest bodies are untyped by design */
// Tax-exclusive guest prices and itemised GST: website, table QR, POS, invoice, payment and GST report agree.
//   RESTROFLOW_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand online-gst
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import {
  gstinCheckChar,
  guestBasketBill,
  type GuestBill,
  type GuestTaxInfo,
} from '@nodedr-restaurant/types';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';

const run = process.env.RESTROFLOW_E2E ? describe : describe.skip;
type Agent = ReturnType<typeof request.agent>;

run('Online ordering GST (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let owner: Agent;
  let cashier: Agent;
  let guest: Agent;
  const tag = randomUUID().slice(0, 8);
  const BRANCH = 'demo-branch';
  const q = `?branchId=${BRANCH}`;
  let saved: Prisma.BranchUncheckedUpdateInput = {};
  let sessionsRequired = false;
  let restaurantId = '';
  let floorId = '';
  let table = { id: '', qr: '' };
  let cashierId = '';
  const dish: Record<'soup' | 'odd' | 'drink' | 'exempt', string> = {
    soup: '',
    odd: '',
    drink: '',
    exempt: '',
  };
  const base = '27ABCDE1234F1Z';

  // 250.00 x2 at 5%, 33.33 x3 at 5% (tax 4.9995), 120.50 at 18% (tax 21.69), 80.00 exempt
  const basket = () => [
    { menuItemId: dish.soup, quantity: 2, modifierIds: [] },
    { menuItemId: dish.odd, quantity: 3, modifierIds: [] },
    { menuItemId: dish.drink, quantity: 1, modifierIds: [] },
    { menuItemId: dish.exempt, quantity: 1, modifierIds: [] },
  ];
  const EXPECTED = {
    pricesBeforeTax: true,
    subtotal: 800.49,
    discount: 0,
    taxes: [
      { label: 'CGST', ratePercent: 2.5, amount: 15 },
      { label: 'SGST', ratePercent: 2.5, amount: 15 },
      { label: 'CGST', ratePercent: 9, amount: 10.84 },
      { label: 'SGST', ratePercent: 9, amount: 10.85 },
    ],
    tax: 51.69,
    total: 852.18,
  };

  const setBranch = (data: Prisma.BranchUncheckedUpdateInput) =>
    prisma.branch.update({ where: { id: BRANCH }, data });
  const takeaway = async (items = basket()) => {
    const placed = (
      await guest
        .post('/api/v1/public/takeaway/order')
        .send({
          requestId: randomUUID(),
          customerName: 'Meera',
          customerPhone: '+91 98765 43210',
          items,
        })
        .expect(201)
    ).body as { orderNumber: string; total: number; statusToken: string };
    const order = await prisma.order.findFirstOrThrow({
      where: { branchId: BRANCH, orderNumber: placed.orderNumber },
      include: { items: true },
    });
    return { ...placed, order };
  };
  const status = async (token: string) =>
    (
      await guest
        .get(`/api/v1/public/takeaway/status/${encodeURIComponent(token)}`)
        .expect(200)
    ).body as { bill: GuestBill; total: number; paid: boolean };
  const pos = async (items = basket()) =>
    (
      await cashier
        .post(`/api/v1/orders${q}`)
        .send({ type: 'TAKEAWAY', items })
        .expect(201)
    ).body as { id: string; taxAmount: string; totalAmount: string };
  const preview = async (id: string, adj: object = {}) =>
    (
      await cashier
        .post(`/api/v1/orders/${id}/bill-preview${q}`)
        .send(adj)
        .expect(201)
    ).body as Record<string, number>;
  const receipt = async (id: string) =>
    (await cashier.get(`/api/v1/orders/${id}/receipt${q}`).expect(200)).text;
  const settle = (id: string, amount: number, over: object = {}) =>
    cashier.post(`/api/v1/orders/${id}/checkout${q}`).send({
      requestId: randomUUID(),
      payments: [{ method: 'UPI', amount }],
      ...over,
    });
  const money = (n: number) =>
    n.toLocaleString('en-IN', { minimumFractionDigits: 2 });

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
    guest = request.agent(app.getHttpServer());

    const b = await prisma.branch.findUniqueOrThrow({
      where: { id: BRANCH },
      include: { restaurant: { select: { requireTableSession: true } } },
    });
    restaurantId = b.restaurantId;
    sessionsRequired = b.restaurant.requireTableSession;
    saved = {
      taxRegime: b.taxRegime,
      taxMode: b.taxMode,
      taxLabel: b.taxLabel,
      gstNumber: b.gstNumber,
      gstRegistrationStatus: b.gstRegistrationStatus,
      gstRegistrationType: b.gstRegistrationType,
      gstLegalName: b.gstLegalName,
      gstStateCode: b.gstStateCode,
      gstEffectiveDate: b.gstEffectiveDate,
      serviceChargePercent: b.serviceChargePercent,
      serviceChargeFlat: b.serviceChargeFlat,
      websiteTakeawayEnabled: b.websiteTakeawayEnabled,
      autoConfirmOrders: b.autoConfirmOrders,
      confirmQrOrders: b.confirmQrOrders,
      customerOrderingPaused: b.customerOrderingPaused,
    };
    await setBranch({
      taxRegime: 'INDIA_GST',
      taxMode: 'EXCLUSIVE',
      taxLabel: null,
      gstNumber: base + gstinCheckChar(base),
      gstRegistrationStatus: 'REGISTERED',
      gstRegistrationType: 'REGULAR',
      gstLegalName: 'GST Test Pvt Ltd',
      gstStateCode: '27',
      gstEffectiveDate: new Date('2025-04-01'),
      serviceChargePercent: 0,
      serviceChargeFlat: 0,
      websiteTakeawayEnabled: true,
      autoConfirmOrders: true,
      confirmQrOrders: false,
      customerOrderingPaused: false,
    });
    await prisma.restaurant.update({
      where: { id: restaurantId },
      data: { requireTableSession: false },
    });

    owner = request.agent(app.getHttpServer());
    await owner
      .post('/api/v1/auth/login')
      .send({ email: 'owner@demo.local', password: 'Password123!' })
      .expect(201);
    const role = await prisma.role.findFirstOrThrow({
      where: { restaurantId, name: 'CASHIER' },
    });
    const email = `rf-ogst-${tag}@restroflow.test`;
    cashierId = (
      await prisma.user.create({
        data: {
          restaurantId,
          roleId: role.id,
          name: `RF ogst ${tag}`,
          email,
          passwordHash: await bcrypt.hash('Rf-ogst-pw-1', 4),
          branches: { create: [{ branchId: BRANCH }] },
        },
      })
    ).id;
    cashier = request.agent(app.getHttpServer());
    await cashier
      .post('/api/v1/auth/login')
      .send({ email, password: 'Rf-ogst-pw-1' })
      .expect(201);

    const cat = await prisma.menuCategory.findFirstOrThrow({
      where: { branchId: BRANCH, isActive: true, showOnWebsite: true },
    });
    for (const [key, price, rate, gstTreatment] of [
      ['soup', 250, 5, 'TAXABLE'],
      ['odd', 33.33, 5, 'TAXABLE'],
      ['drink', 120.5, 18, 'TAXABLE'],
      ['exempt', 80, 5, 'EXEMPT'],
    ] as const)
      dish[key] = (
        await prisma.menuItem.create({
          data: {
            branchId: BRANCH,
            categoryId: cat.id,
            name: `OGST ${key} ${tag}`,
            price,
            taxRatePercent: rate,
            gstTreatment,
            hsnSacCode: '996331',
          },
        })
      ).id;
    floorId = (
      await prisma.floor.create({
        data: { branchId: BRANCH, name: `OGST ${tag}` },
      })
    ).id;
    const t = await prisma.table.create({
      data: { floorId, number: `OG${tag}`, capacity: 4, qrToken: randomUUID() },
    });
    table = { id: t.id, qr: t.qrToken! };
  });

  afterAll(async () => {
    if (prisma && restaurantId) {
      await setBranch(saved);
      await prisma.restaurant.update({
        where: { id: restaurantId },
        data: { requireTableSession: sessionsRequired },
      });
      await prisma.order.updateMany({
        where: { tableId: table.id, status: 'OPEN' },
        data: { status: 'CANCELLED' },
      });
      await prisma.table.updateMany({
        where: { floorId },
        data: { hidden: true },
      });
      await prisma.menuItem.updateMany({
        where: { id: { in: Object.values(dish) } },
        data: { isActive: false },
      });
      await prisma.user.updateMany({
        where: { id: cashierId },
        data: { isActive: false },
      });
    }
    await app?.close();
  });

  it('every guest menu shows the price before GST and the rate the bill will use', async () => {
    const site = (await guest.get('/api/v1/public/restaurant/menu').expect(200))
      .body;
    expect(site).toMatchObject({ pricesBeforeTax: true, collectsGst: true });
    const find = (
      m: { categories: { items: { id: string }[] }[] },
      id: string,
    ) => m.categories.flatMap((c) => c.items).find((i) => i.id === id);
    expect(find(site, dish.soup)).toMatchObject({ price: '250.00' });
    for (const url of ['/public/takeaway/menu', `/public/menu/${table.qr}`]) {
      const m = (await guest.get(`/api/v1${url}`).expect(200)).body;
      expect(m).toMatchObject({
        taxMode: 'EXCLUSIVE',
        pricesBeforeTax: true,
        splitGst: true,
        collectsGst: true,
      });
      expect(find(m, dish.soup)).toMatchObject({
        price: '250',
        taxRatePercent: '5',
      });
      expect(find(m, dish.exempt)).toMatchObject({ taxRatePercent: '0' });
    }
  });

  it('website order = checkout preview = POS order = table QR order', async () => {
    const web = await takeaway();
    const st = await status(web.statusToken);
    expect(st.bill).toMatchObject(EXPECTED);
    const byName = (b: GuestBill) => ({
      ...b,
      lines: [...b.lines].sort((x, y) => x.name.localeCompare(y.name)),
    });
    const line = (n: string) =>
      st.bill.lines.find((l) => l.name === `OGST ${n} ${tag}`);
    expect(line('soup')).toEqual({
      name: `OGST soup ${tag}`,
      quantity: 2,
      unitPrice: 250,
      amount: 500,
    });
    expect(line('odd')).toMatchObject({ unitPrice: 33.33, amount: 99.99 });
    expect([web.total, st.total]).toEqual([852.18, 852.18]);

    // What the checkout page worked out before sending, from the public menu alone.
    const menu = (await guest.get('/api/v1/public/takeaway/menu').expect(200))
      .body as GuestTaxInfo & {
      categories: {
        items: {
          id: string;
          name: string;
          price: string;
          taxRatePercent: string;
        }[];
      }[];
    };
    const items = menu.categories.flatMap((c) => c.items);
    expect(
      byName(
        guestBasketBill(
          basket().map((l) => {
            const i = items.find((x) => x.id === l.menuItemId)!;
            return {
              name: i.name,
              quantity: l.quantity,
              rawUnitPrice: Number(i.price),
              taxRatePercent: Number(i.taxRatePercent),
            };
          }),
          menu,
        ),
      ),
    ).toEqual(byName(st.bill));

    const staff = await pos();
    expect(Number(staff.totalAmount)).toBe(852.18);
    expect(Number(staff.taxAmount)).toBe(51.69);
    expect(await preview(staff.id)).toMatchObject({
      preTaxSubtotal: 800.49,
      taxableAmount: 800.49,
      cgstAmount: 25.84,
      sgstAmount: 25.85,
      totalDue: 852.18,
    });

    await guest
      .post(`/api/v1/public/menu/${table.qr}/order`)
      .send({ guestName: 'Asha', items: basket() })
      .expect(201);
    const qr = await prisma.order.findFirstOrThrow({
      where: { tableId: table.id },
    });
    expect([Number(qr.totalAmount), Number(qr.taxAmount)]).toEqual([
      852.18, 51.69,
    ]);
    const shown = (
      await guest.get(`/api/v1/public/menu/${table.qr}/status`).expect(200)
    ).body.bill;
    expect(shown).toMatchObject({ ...EXPECTED, paid: 0, due: 852.18 });
  });

  it('the invoice, the payment and the GST report carry the same amounts', async () => {
    const { order, statusToken } = await takeaway();
    expect(order).toMatchObject({
      taxModeSnapshot: 'EXCLUSIVE',
      gstInvoiceType: 'TAX_INVOICE',
      gstSupplyType: 'INTRA_STATE',
    });
    const html = await receipt(order.id);
    for (const s of [
      'TAX INVOICE',
      '800.49',
      'CGST @ 2.5%',
      'CGST @ 9%',
      '10.84',
      '10.85',
      '51.69',
      '852.18',
    ])
      expect(html).toContain(s);
    // The displayed total is exactly what settles the bill.
    expect((await settle(order.id, 852.18)).status).toBe(201);
    const paid = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { payments: true },
    });
    expect(paid.status).toBe('PAID');
    expect(Number(paid.taxAmount)).toBe(51.69);
    expect(paid.payments.map((p) => Number(p.amount))).toEqual([852.18]);
    expect(await status(statusToken)).toMatchObject({
      paid: true,
      bill: EXPECTED,
    });

    const today = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const to = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    expect(today >= from && today <= to).toBe(true);
    const report = JSON.stringify(
      (
        await owner
          .get(`/api/v1/reports/gst-invoices${q}&from=${from}&to=${to}`)
          .expect(200)
      ).body,
    );
    const at = report.indexOf(order.orderNumber);
    expect(at).toBeGreaterThan(-1);
    const row = report.slice(at, at + 400);
    for (const n of ['800.49', '25.84', '25.85', '852.18'])
      expect(row).toContain(n);
  });

  it('a discount is taken before GST, and the bill, invoice and payment still agree', async () => {
    const o = await pos([
      { menuItemId: dish.soup, quantity: 4, modifierIds: [] },
    ]);
    const adj = { discountPercent: 10 };
    expect(await preview(o.id, adj)).toMatchObject({
      preTaxSubtotal: 1000,
      preTaxDiscountAmount: 100,
      taxableAmount: 900,
      cgstAmount: 22.5,
      sgstAmount: 22.5,
      taxAmount: 45,
      totalDue: 945,
    });
    const done = await settle(o.id, 945, { ...adj, discountReason: 'test' });
    expect([done.status, done.body.message]).toEqual([201, undefined]);
    const html = await receipt(o.id);
    for (const s of [money(1000), '- ', '900.00', '22.50', '945.00'])
      expect(html).toContain(s);
    const row = await prisma.order.findUniqueOrThrow({ where: { id: o.id } });
    expect([Number(row.taxAmount), Number(row.totalAmount)]).toEqual([45, 945]);
  });

  it('an inter-state bill keeps IGST instead of CGST and SGST', async () => {
    const { order, statusToken } = await takeaway([
      { menuItemId: dish.soup, quantity: 2, modifierIds: [] },
    ]);
    await cashier
      .patch(`/api/v1/orders/${order.id}/gst-details${q}`)
      .send({ placeOfSupplyStateCode: '29' })
      .expect(200);
    const { bill } = await status(statusToken);
    expect(bill.taxes).toEqual([{ label: 'IGST', ratePercent: 5, amount: 25 }]);
    expect(bill.total).toBe(525);
    expect(await receipt(order.id)).toContain('IGST @ 5%');
  });

  it('later settings and price changes leave placed orders exactly as they were', async () => {
    const web = await takeaway();
    const before = await status(web.statusToken);
    const paper = await receipt(web.order.id);
    // An order from before the snapshot existed (as in an upgraded database).
    const old = await takeaway();
    await prisma.order.update({
      where: { id: old.order.id },
      data: { taxModeSnapshot: null },
    });
    try {
      await setBranch({ taxMode: 'INCLUSIVE' });
      await prisma.menuItem.update({
        where: { id: dish.soup },
        data: { price: 999, taxRatePercent: 18 },
      });
      expect(await status(web.statusToken)).toEqual(before);
      expect(await receipt(web.order.id)).toBe(paper);
      const o = await prisma.order.findUniqueOrThrow({
        where: { id: old.order.id },
      });
      expect([Number(o.totalAmount), Number(o.taxAmount)]).toEqual([
        852.18, 51.69,
      ]);
      expect((await status(old.statusToken)).total).toBe(852.18);
    } finally {
      await setBranch({ taxMode: 'EXCLUSIVE' });
      await prisma.menuItem.update({
        where: { id: dish.soup },
        data: { price: 250, taxRatePercent: 5 },
      });
    }
  });

  it('tax-inclusive menu prices: the guest sees the price before GST and pays the same as at the till', async () => {
    try {
      await setBranch({ taxMode: 'INCLUSIVE' });
      const site = (
        await guest.get('/api/v1/public/restaurant/menu').expect(200)
      ).body as { categories: { items: { id: string; price: string }[] }[] };
      expect(
        site.categories.flatMap((c) => c.items).find((i) => i.id === dish.soup)
          ?.price,
      ).toBe('238.10');
      const items = [{ menuItemId: dish.soup, quantity: 2, modifierIds: [] }];
      const { bill, total } = await status((await takeaway(items)).statusToken);
      expect(bill).toMatchObject({
        subtotal: 476.19,
        taxes: [
          { label: 'CGST', amount: 11.9 },
          { label: 'SGST', amount: 11.91 },
        ],
        total: 500,
      });
      expect(total).toBe(500);
      expect(Number((await pos(items)).totalAmount)).toBe(500);
    } finally {
      await setBranch({ taxMode: 'EXCLUSIVE' });
    }
  });

  it('an unregistered restaurant charges and shows no GST anywhere', async () => {
    try {
      await setBranch({ gstRegistrationStatus: 'UNREGISTERED' });
      const m = (await guest.get('/api/v1/public/takeaway/menu').expect(200))
        .body;
      expect(m.collectsGst).toBe(false);
      const { bill } = await status((await takeaway()).statusToken);
      expect(bill).toMatchObject({
        taxes: [],
        tax: 0,
        subtotal: 800.49,
        total: 800.49,
      });
    } finally {
      await setBranch({ gstRegistrationStatus: 'REGISTERED' });
    }
  });
});
