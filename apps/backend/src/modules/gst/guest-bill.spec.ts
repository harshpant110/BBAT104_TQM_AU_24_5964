import {
  guestAllergens,
  guestBasketBill,
  guestUnitPrice,
  preTaxAmountOf,
  priceLine,
  priceMenuLine,
  round2,
  type AllergenSummary,
  type TaxMode,
} from '@nodedr-restaurant/types';
import { computeBill } from '../orders/settlement';
import { effectiveItemTaxRate, gstBreakup, guestTaxInfo } from './gst.calc';
import { guestBillOfOrder, type GuestBillOrder } from './guest-bill';

const registered = {
  taxRegime: 'INDIA_GST' as const,
  taxLabel: null,
  gstRegistrationStatus: 'REGISTERED' as const,
  gstRegistrationType: 'REGULAR' as const,
  gstEffectiveDate: null,
};
const info = (taxMode: TaxMode) => guestTaxInfo({ ...registered, taxMode });
const dish = (rawUnitPrice: number, quantity = 1, taxRatePercent = 5) => ({
  name: 'Dish',
  rawUnitPrice,
  quantity,
  taxRatePercent,
});
/** What the server stores for the same basket. */
const stored = (
  basket: ReturnType<typeof dish>[],
  taxMode: TaxMode,
  over: Partial<GuestBillOrder> = {},
): GuestBillOrder => {
  const lines = basket.map((l) =>
    priceMenuLine(l.rawUnitPrice, l.quantity, l.taxRatePercent, taxMode),
  );
  const bill = computeBill({ lines });
  return {
    taxModeSnapshot: taxMode,
    gstSupplyType: 'INTRA_STATE',
    discountAmount: 0,
    serviceChargeAmount: 0,
    deliveryFee: 0,
    tipAmount: 0,
    loyaltyDiscountAmount: 0,
    totalAmount: bill.totalDue,
    branch: { ...registered, taxMode },
    items: basket.map((l, i) => ({
      nameSnapshot: l.name,
      quantity: l.quantity,
      lineTotal: lines[i].lineTotal,
      discountAmount: 0,
      taxRateSnapshot: l.taxRatePercent,
      gstTreatmentSnapshot: 'TAXABLE' as const,
    })),
    ...over,
  };
};
const addsUp = (b: ReturnType<typeof guestBillOfOrder>) =>
  round2(
    b.subtotal -
      b.discount +
      b.taxes.reduce((s, t) => s + t.amount, 0) +
      b.serviceCharge +
      b.deliveryFee +
      b.tip -
      b.loyaltyDiscount,
  );

describe('guest menu price', () => {
  it('is the entered price when menu prices are before tax', () => {
    expect(guestUnitPrice(250, 5, info('EXCLUSIVE'))).toBe(250);
  });
  it('has the tax taken out when menu prices include it', () => {
    expect(guestUnitPrice(262.5, 5, info('INCLUSIVE'))).toBe(250);
  });
  it('is the entered price in both modes when no GST may be charged', () => {
    const none = guestTaxInfo({
      ...registered,
      gstRegistrationStatus: 'UNREGISTERED',
      taxMode: 'INCLUSIVE',
    });
    const rate = effectiveItemTaxRate(5, 'TAXABLE', none.collectsGst);
    expect(rate).toBe(0);
    expect(guestUnitPrice(250, rate, none)).toBe(250);
    expect(guestBasketBill([dish(250, 2, rate)], none)).toMatchObject({
      subtotal: 500,
      taxes: [],
      total: 500,
    });
  });
  it('keeps VAT inside the price for VAT branches', () => {
    const vat = guestTaxInfo({
      ...registered,
      taxRegime: 'EU_VAT',
      taxMode: 'INCLUSIVE',
    });
    expect(guestUnitPrice(11, 10, vat)).toBe(11);
    expect(guestBasketBill([dish(11, 2, 10)], vat)).toMatchObject({
      pricesBeforeTax: false,
      subtotal: 22,
      taxes: [{ label: 'VAT', ratePercent: 10, amount: 2 }],
      total: 22,
    });
  });
});

describe('guest bill', () => {
  it('one dish: base price, CGST and SGST halves, total', () => {
    expect(guestBasketBill([dish(250, 2)], info('EXCLUSIVE'))).toMatchObject({
      lines: [{ quantity: 2, unitPrice: 250, amount: 500 }],
      subtotal: 500,
      taxes: [
        { label: 'CGST', ratePercent: 2.5, amount: 12.5 },
        { label: 'SGST', ratePercent: 2.5, amount: 12.5 },
      ],
      total: 525,
    });
  });
  it('several dishes at one rate share one CGST and one SGST line', () => {
    const b = guestBasketBill([dish(250), dish(750)], info('EXCLUSIVE'));
    expect(b.taxes.map((t) => t.amount)).toEqual([25, 25]);
    expect([b.subtotal, b.total]).toEqual([1000, 1050]);
  });
  it('different rates are itemised separately; untaxed dishes add nothing', () => {
    const b = guestBasketBill(
      [dish(100), dish(200, 1, 18), dish(50, 1, 0)],
      info('EXCLUSIVE'),
    );
    expect(b.taxes).toEqual([
      { label: 'CGST', ratePercent: 2.5, amount: 2.5 },
      { label: 'SGST', ratePercent: 2.5, amount: 2.5 },
      { label: 'CGST', ratePercent: 9, amount: 18 },
      { label: 'SGST', ratePercent: 9, amount: 18 },
    ]);
    expect([b.subtotal, b.total]).toEqual([350, 391]);
  });
  it('an inter-state bill shows IGST only', () => {
    const b = guestBillOfOrder(
      stored([dish(500)], 'EXCLUSIVE', { gstSupplyType: 'INTER_STATE' }),
    );
    expect(b.taxes).toEqual([{ label: 'IGST', ratePercent: 5, amount: 25 }]);
  });
  it('a discount lowers the taxable value, and the bill still adds up', () => {
    // 10% off 1,000 + 5% GST: taxable 900, GST 45, total 945.
    const b = guestBillOfOrder(
      stored([dish(1000)], 'EXCLUSIVE', {
        discountAmount: 105,
        totalAmount: 945,
      }),
    );
    expect(b).toMatchObject({
      subtotal: 1000,
      discount: 100,
      tax: 45,
      total: 945,
    });
    expect(addsUp(b)).toBe(945);
  });
  it('rounds the tax once per line, never per unit: 3 x 33.33 stays 99.99', () => {
    const b = guestBasketBill([dish(33.33, 3)], info('EXCLUSIVE'));
    expect(b.lines[0]).toMatchObject({ unitPrice: 33.33, amount: 99.99 });
    expect([b.subtotal, b.tax, b.total]).toEqual([99.99, 5, 104.99]);
  });
  it('an order priced before the snapshot keeps its amounts and total', () => {
    const old = stored([dish(105, 3)], 'INCLUSIVE', { taxModeSnapshot: null });
    const b = guestBillOfOrder(old);
    expect(b).toMatchObject({ subtotal: 300, tax: 15, total: 315 });
  });
  it('a later change of the branch tax mode does not re-read a stored order', () => {
    const o = stored([dish(250, 2)], 'EXCLUSIVE');
    const before = guestBillOfOrder(o);
    o.branch = {
      ...o.branch,
      taxMode: 'INCLUSIVE',
      gstRegistrationStatus: 'UNREGISTERED',
    };
    expect(guestBillOfOrder(o)).toEqual(before);
  });

  it('preview = stored order = invoice breakup, to the paisa, for any basket', () => {
    let seed = 7;
    const next = (n: number) =>
      (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let run = 0; run < 4000; run++) {
      const taxMode: TaxMode = run % 2 ? 'EXCLUSIVE' : 'INCLUSIVE';
      const basket = Array.from({ length: 1 + next(6) }, () =>
        dish(
          (1 + next(99999)) / 100,
          1 + next(9),
          [0, 5, 12, 18, 28, 2.5][next(6)],
        ),
      );
      const preview = guestBasketBill(basket, info(taxMode));
      const order = stored(basket, taxMode);
      const placed = guestBillOfOrder(order);
      expect(placed).toEqual(preview);
      expect(addsUp(placed)).toBe(order.totalAmount);
      expect(placed.subtotal).toBe(
        round2(placed.lines.reduce((s, l) => s + l.amount, 0)),
      );
      // The invoice and the GST reports itemise the same tax.
      const invoice = gstBreakup(
        order.items.map((i) => ({
          lineTotal: Number(i.lineTotal),
          taxRatePercent: Number(i.taxRateSnapshot),
        })),
        0,
        'INTRA_STATE',
        1,
        true,
      );
      expect(invoice.tax).toBe(placed.tax);
      if (taxMode === 'EXCLUSIVE')
        basket.forEach((l, i) => {
          const amount = round2(l.rawUnitPrice * l.quantity);
          expect(placed.lines[i].amount).toBe(amount);
          expect(placed.lines[i].unitPrice).toBe(l.rawUnitPrice);
          // Reading the stored total back gives exactly the tax that was added.
          const total = Number(order.items[i].lineTotal);
          expect(preTaxAmountOf(total, l.taxRatePercent)).toBe(amount);
          expect(
            priceLine({
              quantity: 1,
              unitPriceInclusive: total,
              taxRatePercent: l.taxRatePercent,
            }).taxAmount,
          ).toBe(round2(total - amount));
        });
    }
  });
});

describe('guest allergens', () => {
  const summary = (over: Partial<AllergenSummary>): AllergenSummary => ({
    enabled: true,
    complete: true,
    results: [],
    legacyWarnings: [],
    capturedAt: '2026-12-22T00:00:00.000Z',
    includesAlternatives: false,
    ...over,
  });
  const row = (
    code: string,
    name: string,
    state: 'PRESENT' | 'MAY_CONTAIN' | 'DECLARED_ABSENT' | 'UNKNOWN',
  ) => ({ code, name, state });
  const names = (l: { name: string }[]) => l.map((a) => a.name);

  it('lists every declared allergen, and nothing that is not declared', () => {
    const a = guestAllergens(
      summary({
        complete: false,
        results: [
          row('milk', 'Milk & dairy', 'PRESENT'),
          row('peanuts', 'Peanuts', 'PRESENT'),
          row('soy', 'Soy', 'MAY_CONTAIN'),
          row('fish', 'Fish', 'UNKNOWN'),
          row('eggs', 'Eggs', 'DECLARED_ABSENT'),
        ],
        legacyWarnings: ['Milk', 'Sesame'],
      }),
    );
    expect(a.status).toBe('DECLARED');
    expect(names(a.contains)).toEqual(['Milk & dairy', 'Peanuts', 'Sesame']);
    expect(names(a.mayContain)).toEqual(['Soy']);
  });
  it('tells "none declared" apart from "not known"', () => {
    const absent = [row('milk', 'Milk', 'DECLARED_ABSENT')];
    expect(guestAllergens(summary({ results: absent })).status).toBe(
      'NONE_DECLARED',
    );
    for (const missing of [
      undefined,
      null,
      summary({ enabled: false }),
      summary({ complete: false, results: [row('milk', 'Milk', 'UNKNOWN')] }),
      summary({
        demoCoverage: true,
        results: [row('milk', 'Milk', 'UNKNOWN')],
      }),
      summary({ offline: true, results: absent }),
    ])
      expect(guestAllergens(missing)).toEqual({
        status: 'UNKNOWN',
        contains: [],
        mayContain: [],
      });
  });
});
