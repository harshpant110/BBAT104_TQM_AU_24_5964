/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return -- supertest bodies are untyped by design */
// Customer website orders and their UPI / card payments against a real Postgres. The payment provider is a fake
// that answers Razorpay's own API calls, so the real adapter, webhook check and settlement code all run.
//   CUSTOMER_ORDERS_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand customer-orders
import { createHmac, randomInt, randomUUID } from 'crypto';
import { INestApplication } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { CustomerOrdersService } from './../src/modules/public/customer-orders.service';
import { GatewayPaymentsService } from './../src/payment-gateways/gateway-payments.service';
import { PrismaService } from './../src/prisma/prisma.service';
import { createStaff, grantLegacyFullAccess } from './restroflow-fixtures';

const run = process.env.CUSTOMER_ORDERS_E2E ? describe : describe.skip;
const BRANCH = 'demo-branch';
const q = `?branchId=${BRANCH}`;
const tag = randomUUID().slice(0, 6);
const PASS = 'Password123!';
const LIVE_PHRASE = 'ENABLE LIVE PAYMENTS';
const HOOK_SECRET = 'hook-secret-for-tests';

/** Razorpay's payment-link API, as far as the adapter uses it. */
class FakeRazorpay {
  links = new Map<
    string,
    {
      id: string;
      status: string;
      amount: number;
      amount_paid: number;
      currency: string;
      reference_id: string;
      body: any;
      payments: { payment_id: string; status: string; amount: number }[];
    }
  >();
  created = 0;
  cancelled = 0;
  delayMs = 0;
  private real = global.fetch;

  install() {
    global.fetch = async (url: unknown, init?: RequestInit) => {
      const u = String(url);
      if (!u.startsWith('https://api.razorpay.com/')) {
        return this.real(url as string, init);
      }
      const answer = (status: number, body: unknown) =>
        new Response(JSON.stringify(body), { status });
      const path = u.slice('https://api.razorpay.com'.length);
      if (path === '/v1/payment_links' && init?.method === 'POST') {
        if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
        const body = JSON.parse(String(init.body as string));
        const id = `plink_${randomUUID().replace(/-/g, '').slice(0, 14)}`;
        this.created++;
        this.links.set(id, {
          id,
          status: 'created',
          amount: body.amount,
          amount_paid: 0,
          currency: body.currency,
          reference_id: body.reference_id,
          body,
          payments: [],
        });
        return answer(200, { id, short_url: `https://rzp.test/${id}` });
      }
      if (path.startsWith('/v1/payment_links?'))
        return answer(200, { payment_links: [] }); // "are these keys valid?"
      const m = /^\/v1\/payment_links\/([^/]+)(\/cancel)?$/.exec(path);
      const link = m && this.links.get(m[1]);
      if (!link) return answer(404, { error: { description: 'No such link' } });
      if (m[2]) {
        if (link.status !== 'created')
          return answer(400, { error: { description: 'Already paid' } });
        link.status = 'cancelled';
        this.cancelled++;
      }
      return answer(200, link);
    };
  }
  restore() {
    global.fetch = this.real;
  }
  pay(id: string) {
    const l = this.links.get(id)!;
    if (l.status !== 'created') throw new Error(`link is ${l.status}`);
    l.status = 'paid';
    l.amount_paid = l.amount;
    l.payments.push({
      payment_id: `pay_${randomUUID().slice(0, 12)}`,
      status: 'captured',
      amount: l.amount,
    });
  }
}

run('Customer orders and online payment (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let owner: ReturnType<typeof request.agent>;
  let cashier: ReturnType<typeof request.agent>;
  let waiter: ReturnType<typeof request.agent>;
  let dish: { id: string; name: string };
  let restaurantId: string;
  let before: {
    websiteTakeawayEnabled: boolean;
    autoConfirmOrders: boolean;
    customerOrderingPaused: boolean;
  };
  const rzp = new FakeRazorpay();
  const agent = () => request.agent(app.getHttpServer());
  type Agent = ReturnType<typeof agent>;
  const c = (path: string) => `/api/v1/customer/${path}`;
  const customer = async () => {
    const a = agent();
    const phone = `8${randomInt(100_000_000, 999_999_999)}`;
    await a
      .post(c('register'))
      .send({ name: 'Asha Rao', phone, password: PASS, acceptTerms: true })
      .expect(201);
    return Object.assign(a, { phone });
  };
  const basket = (over: object = {}) => ({
    requestId: randomUUID(),
    customerName: 'Asha Rao',
    customerPhone: '9876501234',
    items: [{ menuItemId: dish.id, quantity: 2, modifierIds: [] }],
    ...over,
  });
  const place = async (a: Agent, over: object = {}) =>
    (await a.post(c('orders/takeaway')).send(basket(over)).expect(201))
      .body as { id: string; stage: string; total: number; payment: any };
  const pay = async (a: Agent, id: string, method = 'UPI') => {
    const r = await a
      .post(c(`orders/${id}/pay`))
      .send({ method })
      .expect(200);
    return String(r.body.checkoutUrl).split('/').pop()!;
  };
  // The service asks the provider at most every 2 seconds per payment; tests do not want to wait for that.
  const see = async (a: Agent, id: string) => {
    forgetPolls();
    return (await a.get(c(`orders/${id}`)).expect(200)).body;
  };
  let forgetPolls: () => void;
  const kots = (orderId: string) => prisma.kot.count({ where: { orderId } });
  const setGateway = async (mode: 'TEST' | 'LIVE') => {
    await owner
      .put('/api/v1/payment-gateways/razorpay')
      .send({
        country: 'IN',
        mode,
        credentials: {
          keyId: mode === 'TEST' ? 'rzp_test_e2e' : 'rzp_live_e2e',
          keySecret: 'secret',
          webhookSecret: HOOK_SECRET,
        },
      })
      .expect(200);
    await owner
      .post('/api/v1/payment-gateways/razorpay/mode')
      .send({ mode, confirm: LIVE_PHRASE })
      .expect(201);
    await owner
      .post('/api/v1/payment-gateways/razorpay/enabled')
      .send({ enabled: true })
      .expect(201);
  };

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
    app = mod.createNestApplication({ rawBody: true });
    app.use(cookieParser());
    app.setGlobalPrefix('api', { exclude: [] });
    await app.init();
    prisma = app.get(PrismaService);
    const gp = app.get(GatewayPaymentsService);
    forgetPolls = () => gp['lastFetch'].clear();
    rzp.install();

    owner = agent();
    await owner
      .post('/api/v1/auth/login')
      .send({ email: 'owner@demo.local', password: PASS })
      .expect(201);
    const ownerRow = await prisma.user.findFirstOrThrow({
      where: { email: 'owner@demo.local' },
    });
    restaurantId = ownerRow.restaurantId;
    await grantLegacyFullAccess(prisma, ownerRow.id);
    const roles = await prisma.role.findMany({ where: { restaurantId } });
    const staff = async (role: string) => {
      const email = `${role.toLowerCase()}-${tag}@demo.local`;
      await createStaff(app, owner, {
        name: `${role} ${tag}`,
        email,
        password: PASS,
        roleId: roles.find((r) => r.name === role)!.id,
        branchIds: [BRANCH],
      });
      const a = agent();
      await a
        .post('/api/v1/auth/login')
        .send({ email, password: PASS })
        .expect(201);
      return a;
    };
    cashier = await staff('CASHIER');
    waiter = await staff('WAITER');

    const category = await prisma.menuCategory.create({
      data: { branchId: BRANCH, name: `Online ${tag}` },
    });
    dish = await prisma.menuItem.create({
      data: {
        branchId: BRANCH,
        categoryId: category.id,
        name: `Paneer Tikka ${tag}`,
        price: 180,
      },
    });
    before = await prisma.branch.findUniqueOrThrow({
      where: { id: BRANCH },
      select: {
        websiteTakeawayEnabled: true,
        autoConfirmOrders: true,
        customerOrderingPaused: true,
      },
    });
    await prisma.branch.update({
      where: { id: BRANCH },
      data: {
        websiteTakeawayEnabled: true,
        autoConfirmOrders: true,
        customerOrderingPaused: false,
      },
    });
  });

  afterAll(async () => {
    rzp.restore();
    if (!prisma) return;
    await prisma.paymentGatewayConnection.updateMany({
      where: { restaurantId, provider: 'razorpay' },
      data: { enabled: false },
    });
    await prisma.branch.update({ where: { id: BRANCH }, data: before });
    await app.close();
  });

  it('without a payment gateway: no online order, and no unpaid one is left behind', async () => {
    const a = await customer();
    const res = await a.post(c('orders/takeaway')).send(basket()).expect(409);
    expect(res.body.code).toBe('ONLINE_PAYMENT_UNAVAILABLE');
    expect((await a.get(c('orders')).expect(200)).body).toEqual([]);
    const menu = await agent().get('/api/v1/public/takeaway/menu').expect(200);
    expect(menu.body.payment).toEqual({ methods: [], test: false });
  });

  it('in Test mode a sandbox payment is reported as a test and never marks the order paid', async () => {
    await setGateway('TEST');
    const a = await customer();
    const o = await place(a);
    rzp.pay(await pay(a, o.id));
    const seen = await see(a, o.id);
    expect(seen.payment).toMatchObject({
      state: 'UNPAID',
      test: true,
      lastAttempt: 'SUCCEEDED',
    });
    expect(seen.paid).toBe(false);
    expect(seen.stage).toBe('AWAITING_PAYMENT');
    expect(await kots(o.id)).toBe(0);
  });

  it('on a demo server (SETTLE_TEST_PAYMENTS) a sandbox payment completes the order and is still shown as a test', async () => {
    await setGateway('TEST');
    process.env.SETTLE_TEST_PAYMENTS = 'true';
    try {
      const a = await customer();
      const o = await place(a);
      const link = await pay(a, o.id);
      // Opening the payment page is not paying.
      expect((await see(a, o.id)).paid).toBe(false);
      rzp.pay(link);
      const seen = await see(a, o.id);
      expect(seen.payment).toMatchObject({ state: 'PAID', test: true });
      expect(seen.stage).not.toBe('AWAITING_PAYMENT');
      expect(await kots(o.id)).toBe(1);
      await see(a, o.id);
      const booked = await prisma.payment.findMany({
        where: { orderId: o.id },
      });
      expect(booked).toHaveLength(1);
      expect(booked[0].reference).toMatch(/^TEST razorpay:pay_/);
    } finally {
      delete process.env.SETTLE_TEST_PAYMENTS;
    }
  });

  describe('live gateway', () => {
    beforeAll(() => setGateway('LIVE'));

    it('UPI: the kitchen gets the order once, only after the provider confirms', async () => {
      const a = await customer();
      const o = await place(a);
      expect(o).toMatchObject({
        stage: 'AWAITING_PAYMENT',
        type: 'TAKEAWAY',
        paid: false,
        payment: { state: 'UNPAID', options: ['UPI', 'CARD'] },
      });
      expect(await kots(o.id)).toBe(0);

      const link = rzp.links.get(await pay(a, o.id))!;
      // The server's own bill, limited to UPI, coming back to the customer's order page.
      expect(link.amount).toBe(Math.round(o.total * 100));
      expect(link.body.options.checkout.method).toEqual({
        upi: true,
        card: false,
        netbanking: false,
        wallet: false,
      });
      expect(link.body.callback_url).toMatch(
        new RegExp(`/account/orders/${o.id}\\?gp=`),
      );
      // Nothing the browser says counts: coming back from the payment page changes nothing by itself.
      const back = (
        await a
          .get(
            c(
              `orders/${o.id}?gp=x&razorpay_payment_link_status=paid&paid=true`,
            ),
          )
          .expect(200)
      ).body;
      expect(back.paid).toBe(false);
      expect(await kots(o.id)).toBe(0);

      rzp.pay(link.id);
      forgetPolls();
      const seen = await Promise.all(
        [1, 2, 3].map(() => a.get(c(`orders/${o.id}`)).expect(200)),
      );
      expect(seen.some((r) => r.body.paid)).toBe(true);
      const done = await see(a, o.id);
      expect(done).toMatchObject({
        paid: true,
        stage: 'RECEIVED',
        canCancel: false,
        payment: { state: 'PAID', methods: ['UPI'], options: [] },
      });
      expect(await kots(o.id)).toBe(1);
      const payments = await prisma.payment.findMany({
        where: { orderId: o.id },
      });
      expect(payments).toHaveLength(1);
      expect(payments[0].method).toBe('UPI');
      expect(Number(payments[0].amount)).toBe(o.total);
      await a
        .post(c(`orders/${o.id}/pay`))
        .send({ method: 'UPI' })
        .expect(409);
    });

    it('card: recorded as a card payment', async () => {
      const a = await customer();
      const o = await place(a);
      const link = await pay(a, o.id, 'CARD');
      expect(rzp.links.get(link)!.body.options.checkout.method).toMatchObject({
        upi: false,
        card: true,
      });
      rzp.pay(link);
      expect((await see(a, o.id)).payment.methods).toEqual(['CARD']);
    });

    it('refuses any other way to pay, and any price or status sent along', async () => {
      const a = await customer();
      const o = await place(a);
      for (const body of [
        { method: 'CASH' },
        { method: 'NETBANKING' },
        {},
        { method: 'UPI', amount: 1 },
        { method: 'UPI', status: 'PAID' },
      ])
        await a
          .post(c(`orders/${o.id}/pay`))
          .send(body)
          .expect(400);
      await a
        .post(c('orders/takeaway'))
        .send(basket({ total: 1 }))
        .expect(400);
      await a
        .post(c('orders/takeaway'))
        .send(basket({ paid: true }))
        .expect(400);
    });

    it('asking to pay twice gives the same page; two taps at once never make two', async () => {
      const a = await customer();
      const o = await place(a);
      expect(await pay(a, o.id)).toBe(await pay(a, o.id));

      const o2 = await place(a);
      const made = rzp.created;
      rzp.delayMs = 150;
      const both = await Promise.all(
        [1, 2].map(() =>
          a.post(c(`orders/${o2.id}/pay`)).send({ method: 'UPI' }),
        ),
      );
      rzp.delayMs = 0;
      expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(rzp.created).toBe(made + 1);
    });

    it('switching from UPI to card closes the UPI page; if that was just paid, no second page opens', async () => {
      const a = await customer();
      const o = await place(a);
      const upi = await pay(a, o.id, 'UPI');
      const card = await pay(a, o.id, 'CARD');
      expect(card).not.toBe(upi);
      expect(rzp.links.get(upi)!.status).toBe('cancelled');
      expect((await see(a, o.id)).payment.state).toBe('UNPAID');

      rzp.pay(card);
      const made = rzp.created;
      const late = await a
        .post(c(`orders/${o.id}/pay`))
        .send({ method: 'UPI' })
        .expect(409);
      expect(late.body.code).toBe('PAYMENT_RECEIVED');
      expect(rzp.created).toBe(made);
      expect((await see(a, o.id)).paid).toBe(true);
      expect(await kots(o.id)).toBe(1);
    });

    it('a failed or abandoned payment leaves the order unpaid and can be tried again', async () => {
      const a = await customer();
      const o = await place(a);
      const first = await pay(a, o.id);
      expect((await see(a, o.id)).payment).toMatchObject({
        state: 'UNPAID',
        lastAttempt: 'CREATED',
      });
      rzp.links.get(first)!.status = 'expired';
      expect((await see(a, o.id)).payment).toMatchObject({
        state: 'UNPAID',
        lastAttempt: 'EXPIRED',
        options: ['UPI', 'CARD'],
      });
      const second = await pay(a, o.id);
      expect(second).not.toBe(first);
      rzp.pay(second);
      expect((await see(a, o.id)).paid).toBe(true);
    });

    it('the same basket sent twice is one order, and never answers with somebody else’s', async () => {
      const a = await customer();
      const b = basket();
      const both = await Promise.all(
        [1, 2].map(() => a.post(c('orders/takeaway')).send(b)),
      );
      expect(both.map((r) => r.status)).toEqual([201, 201]);
      expect(both[0].body.id).toBe(both[1].body.id);
      expect((await a.get(c('orders')).expect(200)).body).toHaveLength(1);
      const other = await customer();
      await other.post(c('orders/takeaway')).send(b).expect(409);
      expect((await other.get(c('orders')).expect(200)).body).toEqual([]);
    });

    it('nobody else can see, pay or cancel the order', async () => {
      const a = await customer();
      const o = await place(a);
      const other = await customer();
      for (const [who, status] of [
        [other, 404],
        [agent(), 401],
        [owner, 401],
      ] as const) {
        await who.get(c(`orders/${o.id}`)).expect(status);
        await who
          .post(c(`orders/${o.id}/pay`))
          .send({ method: 'UPI' })
          .expect(status);
        await who
          .post(c(`orders/${o.id}/cancel`))
          .send({})
          .expect(status);
      }
      expect((await other.get(c('orders')).expect(200)).body).toEqual([]);
      // An order the till linked to the same phone number is not shown either: only the account's own orders are.
      const me = await prisma.customerAccount.findFirstOrThrow({
        where: { phoneKey: a.phone },
      });
      await cashier
        .post(`/api/v1/orders${q}`)
        .send({
          type: 'TAKEAWAY',
          customerId: me.customerId,
          items: [{ menuItemId: dish.id, quantity: 1, modifierIds: [] }],
        })
        .expect(201);
      expect((await a.get(c('orders')).expect(200)).body).toHaveLength(1);
      // And the answer never carries staff or internal fields.
      expect(JSON.stringify(await see(a, o.id))).not.toMatch(
        /createdBy|providerRef|passwordHash|customerId|auditLog/,
      );
    });

    it('when staff confirm orders by hand: pay after the yes, one ticket after the money', async () => {
      await prisma.branch.update({
        where: { id: BRANCH },
        data: { autoConfirmOrders: false },
      });
      const a = await customer();
      const o = await place(a);
      expect(o.stage).toBe('AWAITING_CONFIRMATION');
      expect(o.payment.options).toEqual([]);
      const early = await a
        .post(c(`orders/${o.id}/pay`))
        .send({ method: 'UPI' })
        .expect(409);
      expect(early.body.code).toBe('NOT_CONFIRMED');
      await cashier.post(`/api/v1/orders/${o.id}/accept${q}`).expect(201);
      expect(await kots(o.id)).toBe(0);
      expect((await see(a, o.id)).stage).toBe('AWAITING_PAYMENT');
      rzp.pay(await pay(a, o.id));
      expect((await see(a, o.id)).stage).toBe('RECEIVED');
      expect(await kots(o.id)).toBe(1);
      await prisma.branch.update({
        where: { id: BRANCH },
        data: { autoConfirmOrders: true },
      });
    });

    it('cancelling closes the payment page first, and a paid order cannot be cancelled online', async () => {
      const a = await customer();
      const o = await place(a);
      const link = await pay(a, o.id);
      const done = (
        await a
          .post(c(`orders/${o.id}/cancel`))
          .send({})
          .expect(200)
      ).body;
      expect(done.stage).toBe('CANCELLED');
      expect(rzp.links.get(link)!.status).toBe('cancelled');
      await a
        .post(c(`orders/${o.id}/pay`))
        .send({ method: 'UPI' })
        .expect(409);

      const o2 = await place(a);
      rzp.pay(await pay(a, o2.id)); // paid, but the page has not looked yet
      forgetPolls();
      await a
        .post(c(`orders/${o2.id}/cancel`))
        .send({})
        .expect(409);
      expect((await see(a, o2.id)).paid).toBe(true);
    });

    it('a signed webhook settles the order; a forged one is refused', async () => {
      const a = await customer();
      const o = await place(a);
      const link = await pay(a, o.id);
      rzp.pay(link);
      const body = JSON.stringify({
        event: 'payment_link.paid',
        payload: { payment_link: { entity: { id: link } } },
      });
      const hook = (sig: string) =>
        request(app.getHttpServer())
          .post(
            `/api/v1/payment-gateways/webhook/${restaurantId}/razorpay/LIVE`,
          )
          .set('Content-Type', 'application/json')
          .set('x-razorpay-signature', sig)
          .send(body);
      await hook('0'.repeat(64)).expect(401);
      expect(
        (await prisma.order.findUniqueOrThrow({ where: { id: o.id } })).status,
      ).toBe('OPEN');
      const good = createHmac('sha256', HOOK_SECRET).update(body).digest('hex');
      await hook(good).expect(200);
      await hook(good).expect(200);
      expect(
        (await prisma.order.findUniqueOrThrow({ where: { id: o.id } })).status,
      ).toBe('PAID');
      expect(await kots(o.id)).toBe(1);
    });

    it('the minute clean-up settles a payment whose webhook was lost and gives up unpaid orders', async () => {
      const sweep = async () => {
        forgetPolls();
        await app.get(CustomerOrdersService).sweep();
      };
      const a = await customer();
      const lost = await place(a);
      rzp.pay(await pay(a, lost.id));
      const old = await place(a);
      const oldLink = await pay(a, old.id);
      await prisma.order.update({
        where: { id: old.id },
        data: { createdAt: new Date(Date.now() - 31 * 60_000) },
      });
      const fresh = await place(a);
      const byStaff = await place(a);
      const staffLink = await pay(a, byStaff.id);
      await owner
        .post(`/api/v1/orders/${byStaff.id}/cancel${q}`)
        .send({ reason: 'Kitchen closed early' })
        .expect((r) => expect([200, 201]).toContain(r.status));
      await sweep();
      const status = async (id: string) =>
        (await prisma.order.findUniqueOrThrow({ where: { id } })).status;
      expect(await status(lost.id)).toBe('PAID');
      expect(await kots(lost.id)).toBe(1);
      expect(await status(old.id)).toBe('CANCELLED');
      expect(rzp.links.get(oldLink)!.status).toBe('cancelled');
      expect(await status(fresh.id)).toBe('OPEN');
      expect(rzp.links.get(staffLink)!.status).toBe('cancelled');
    });

    it('the customer follows the kitchen: preparing, ready, collected', async () => {
      const a = await customer();
      const o = await place(a);
      rzp.pay(await pay(a, o.id));
      await see(a, o.id);
      const kot = await prisma.kot.findFirstOrThrow({
        where: { orderId: o.id },
      });
      for (const [status, stage] of [
        ['ACCEPTED', 'PREPARING'],
        ['PREPARING', 'PREPARING'],
        ['READY', 'READY'],
        ['SERVED', 'COLLECTED'],
      ]) {
        await owner
          .patch(`/api/v1/kds/tickets/${kot.id}/status${q}`)
          .send({ status })
          .expect(200);
        expect((await see(a, o.id)).stage).toBe(stage);
      }
    });

    it('pay-at-pickup orders without an account are closed while online payment is on', async () => {
      const res = await agent()
        .post('/api/v1/public/takeaway/order')
        .send(basket())
        .expect(409);
      expect(res.body.code).toBe('PAY_ONLINE');
    });

    describe('dine-in at the table', () => {
      let qr: string;
      let tableId: string;
      let token: string;
      const order = (a: Agent, body: object = {}, pass = token) =>
        a
          .post(`/api/v1/public/menu/${qr}/order`)
          .set('x-table-session', pass)
          .send({
            guestName: 'Asha Rao',
            payment: 'ONLINE',
            items: [{ menuItemId: dish.id, quantity: 1, modifierIds: [] }],
            ...body,
          });

      const openTable = async () => {
        const code = (
          await owner
            .post(`/api/v1/tables/${tableId}/session${q}`)
            .send({})
            .expect(201)
        ).body.code;
        token = (
          await agent()
            .post(`/api/v1/public/menu/${qr}/session`)
            .send({ code })
            .expect(201)
        ).body.token;
      };

      beforeAll(async () => {
        const floor = await owner
          .post(`/api/v1/tables/floors${q}`)
          .send({ name: `Web ${tag}` })
          .expect(201);
        tableId = (
          await owner
            .post(`/api/v1/tables${q}`)
            .send({ floorId: floor.body.id, number: `W-${tag}`, capacity: 4 })
            .expect(201)
        ).body.id;
        qr = (
          await owner.post(`/api/v1/tables/${tableId}/qr-token${q}`).expect(201)
        ).body.qrToken;
        await openTable();
      });

      it('being signed in is not enough: the table pass from the QR is still needed', async () => {
        const a = await customer();
        await order(a, {}, '').expect((r) =>
          expect([401, 403, 409]).toContain(r.status),
        );
        await order(a, {}, 'f'.repeat(64)).expect((r) =>
          expect([401, 403, 409]).toContain(r.status),
        );
        // A table id is never accepted from a customer.
        await a
          .post(c('orders/takeaway'))
          .send(basket({ tableId }))
          .expect(400);
        expect(
          (await prisma.table.findUniqueOrThrow({ where: { id: tableId } }))
            .status,
        ).toBe('AVAILABLE');
      });

      it('orders at the table, pays by card there, and finds the order in the account', async () => {
        const a = await customer();
        await order(a, { payment: 'CASH' }).expect(400); // an account order is paid by UPI or card
        const res = await order(a).expect(201);
        expect(res.body.customer).toBeUndefined();
        expect(res.body.customerAccountId).toBeUndefined();
        const id = res.body.id as string;
        expect(
          (await prisma.table.findUniqueOrThrow({ where: { id: tableId } }))
            .status,
        ).toBe('OCCUPIED');
        expect(await see(a, id)).toMatchObject({
          type: 'DINE_IN',
          stage: 'AWAITING_PAYMENT',
          payment: { options: ['UPI', 'CARD'] },
        });
        // The order's own customer may pay it from the account page; nobody else can.
        await (
          await customer()
        )
          .post(c(`orders/${id}/pay`))
          .send({ method: 'CARD' })
          .expect(404);
        const fromAccount = await a
          .post(c(`orders/${id}/pay`))
          .send({ method: 'CARD' })
          .expect(200);
        const payUrl = `/api/v1/public/menu/${qr}/orders/${id}/pay-online`;
        await a
          .post(payUrl)
          .send({ method: 'CARD' })
          .expect((r) => expect([401, 403, 409]).toContain(r.status));
        await a
          .post(payUrl)
          .set('x-table-session', token)
          .send({ method: 'CASH' })
          .expect(400);
        const paid = await a
          .post(payUrl)
          .set('x-table-session', token)
          .send({ method: 'CARD' })
          .expect(201);
        expect(paid.body.checkoutUrl).toBe(fromAccount.body.checkoutUrl); // one page, one charge
        rzp.pay(String(paid.body.checkoutUrl).split('/').pop()!);
        expect(await see(a, id)).toMatchObject({
          paid: true,
          stage: 'RECEIVED',
          payment: { methods: ['CARD'] },
        });
        expect(await kots(id)).toBe(1);
      });

      it('a second signed-in phone at the table does not take the order over', async () => {
        await openTable(); // the paid visit above ended the last one
        const [one, two] = [await customer(), await customer()];
        const first = await order(one).expect(201);
        const second = await order(two).expect(201);
        expect(second.body.id).toBe(first.body.id); // one shared tab
        expect((await one.get(c('orders')).expect(200)).body).toHaveLength(1);
        expect((await two.get(c('orders')).expect(200)).body).toEqual([]);
        await two.get(c(`orders/${first.body.id}`)).expect(404);
      });
    });

    describe('staff Dine-in Ordering', () => {
      const staffOrder = async () =>
        (
          await cashier
            .post(`/api/v1/orders${q}`)
            .send({
              type: 'TAKEAWAY',
              guestName: 'Walk-in',
              items: [{ menuItemId: dish.id, quantity: 1, modifierIds: [] }],
            })
            .expect(201)
        ).body.id as string;

      it('takes UPI or card through the gateway; a waiter still cannot collect money', async () => {
        const active = await cashier
          .get('/api/v1/payment-gateways/active')
          .expect(200);
        expect(active.body.methods).toEqual(['UPI', 'CARD']);
        const id = await staffOrder();
        const url = `/api/v1/orders/${id}/gateway-payments${q}`;
        await waiter.post(url).send({ method: 'UPI' }).expect(403);
        await cashier.post(url).send({ method: 'CASH' }).expect(400);
        const p = await cashier.post(url).send({ method: 'UPI' }).expect(201);
        expect(p.body.status).toBe('CREATED');
        const refresh = () => {
          forgetPolls();
          return cashier
            .post(`/api/v1/gateway-payments/${p.body.id}/refresh${q}`)
            .expect(201);
        };
        expect((await refresh()).body.status).toBe('CREATED');
        rzp.pay(String(p.body.checkoutUrl).split('/').pop()!);
        expect((await refresh()).body.status).toBe('SUCCEEDED');
        const paid = await prisma.order.findUniqueOrThrow({
          where: { id },
          include: { payments: true },
        });
        expect(paid.status).toBe('PAID');
        expect(paid.payments.map((x) => x.method)).toEqual(['UPI']);
      });
    });
  });
});
