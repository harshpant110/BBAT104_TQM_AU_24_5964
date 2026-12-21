import {
  gstinCheckChar,
  gstinProblem,
  gstSettingsSchema,
} from '@nodedr-restaurant/types';
import {
  effectiveItemTaxRate,
  gstBreakup,
  gstChargeable,
  gstInvoiceTypeFor,
  preTaxAmountOf,
  splitTax,
  supplyTypeFor,
  type GstBranchConfig,
} from './gst.calc';

const branch = (p: Partial<GstBranchConfig>): GstBranchConfig => ({
  taxRegime: 'INDIA_GST',
  gstRegistrationStatus: null,
  gstRegistrationType: null,
  gstEffectiveDate: null,
  ...p,
});
const now = new Date('2026-12-19T10:00:00Z');

describe('gstChargeable', () => {
  it('keeps the old behaviour when the status was never set or outside India', () => {
    expect(gstChargeable(branch({}), now)).toBe(true);
    expect(
      gstChargeable(
        branch({ taxRegime: 'EU_VAT', gstRegistrationStatus: 'UNREGISTERED' }),
        now,
      ),
    ).toBe(true);
  });
  it('never collects GST when unregistered or under composition', () => {
    expect(
      gstChargeable(branch({ gstRegistrationStatus: 'UNREGISTERED' }), now),
    ).toBe(false);
    expect(
      gstChargeable(
        branch({
          gstRegistrationStatus: 'REGISTERED',
          gstRegistrationType: 'COMPOSITION',
        }),
        now,
      ),
    ).toBe(false);
  });
  it('starts on the effective date of a regular registration', () => {
    const b = branch({
      gstRegistrationStatus: 'REGISTERED',
      gstRegistrationType: 'REGULAR',
      gstEffectiveDate: new Date('2026-12-20'),
    });
    expect(gstChargeable(b, now)).toBe(false);
    expect(gstChargeable(b, new Date('2026-12-20T00:00:00Z'))).toBe(true);
    expect(gstInvoiceTypeFor(b, now)).toBeNull();
    expect(gstInvoiceTypeFor(b, new Date('2026-12-21'))).toBe('TAX_INVOICE');
  });
  it('issues a bill of supply under composition and a plain bill when unregistered', () => {
    expect(
      gstInvoiceTypeFor(
        branch({
          gstRegistrationStatus: 'REGISTERED',
          gstRegistrationType: 'COMPOSITION',
        }),
        now,
      ),
    ).toBe('BILL_OF_SUPPLY');
    expect(
      gstInvoiceTypeFor(branch({ gstRegistrationStatus: 'UNREGISTERED' }), now),
    ).toBeNull();
  });
});

describe('item treatment', () => {
  it('only taxable items carry their rate', () => {
    expect(effectiveItemTaxRate(5, 'TAXABLE', true)).toBe(5);
    expect(effectiveItemTaxRate(5, 'NON_GST', true)).toBe(0);
    expect(effectiveItemTaxRate(5, 'EXEMPT', true)).toBe(0);
    expect(effectiveItemTaxRate(18, 'TAXABLE', false)).toBe(0);
  });
});

describe('gstBreakup', () => {
  it('backs tax out of an inclusive price and splits it into CGST and SGST', () => {
    const b = gstBreakup(
      [{ lineTotal: 105, taxRatePercent: 5, hsnSac: '996331' }],
      0,
      'INTRA_STATE',
    );
    expect(b.taxableValue).toBe(100);
    expect(b.tax).toBe(5);
    expect(b.cgst).toBe(2.5);
    expect(b.sgst).toBe(2.5);
    expect(b.igst).toBe(0);
  });
  it('puts the odd paisa on SGST and uses IGST inter-state', () => {
    expect(splitTax(0.05, 'INTRA_STATE')).toEqual({
      cgst: 0.02,
      sgst: 0.03,
      igst: 0,
    });
    expect(splitTax(4.99, 'INTER_STATE')).toEqual({
      cgst: 0,
      sgst: 0,
      igst: 4.99,
    });
    expect(supplyTypeFor('27', '29')).toBe('INTER_STATE');
    expect(supplyTypeFor('27', '27')).toBe('INTRA_STATE');
    expect(supplyTypeFor('27', null)).toBe('INTRA_STATE');
  });
  it('lowers the taxable value by item and bill discounts', () => {
    // 210 + 105 at 5%; 21 item discount on the first line, then 29.4 off the bill (50.4 in total).
    const b = gstBreakup(
      [
        { lineTotal: 210, discountAmount: 21, taxRatePercent: 5 },
        { lineTotal: 105, taxRatePercent: 5 },
      ],
      50.4,
      'INTRA_STATE',
    );
    expect(b.total).toBe(264.6);
    expect(b.taxableValue).toBe(252);
    expect(b.tax).toBe(12.6);
  });
  it('keeps non-GST and taxable lines apart', () => {
    const b = gstBreakup(
      [
        { lineTotal: 105, taxRatePercent: 5, treatment: 'TAXABLE' },
        { lineTotal: 400, taxRatePercent: 0, treatment: 'NON_GST' },
      ],
      0,
      'INTRA_STATE',
    );
    expect(b.rows).toHaveLength(2);
    expect(b.rows[0]).toMatchObject({
      ratePercent: 0,
      treatment: 'NON_GST',
      taxableValue: 400,
      tax: 0,
    });
    expect(b.tax).toBe(5);
    expect(b.total).toBe(505);
  });
  it('scales by the refunded share', () => {
    const b = gstBreakup(
      [{ lineTotal: 210, taxRatePercent: 5 }],
      0,
      'INTRA_STATE',
      0.5,
    );
    expect(b.total).toBe(105);
    expect(b.tax).toBe(5);
  });
  it('recovers pre-tax amount and reconciles EXCLUSIVE ₹690 @ 5% with and without discount', () => {
    expect(preTaxAmountOf(724.5, 5)).toBe(690);
    const noDisc = gstBreakup(
      [{ lineTotal: 724.5, taxRatePercent: 5 }],
      0,
      'INTRA_STATE',
    );
    expect(noDisc.taxableValue).toBe(690);
    expect(noDisc.cgst).toBe(17.25);
    expect(noDisc.sgst).toBe(17.25);
    expect(noDisc.tax).toBe(34.5);
    expect(noDisc.total).toBe(724.5);

    const with10Pct = gstBreakup(
      [{ lineTotal: 724.5, taxRatePercent: 5 }],
      72.45,
      'INTRA_STATE',
    );
    expect(with10Pct.taxableValue).toBe(621);
    expect(with10Pct.tax).toBe(31.05);
    expect(with10Pct.total).toBe(652.05);
  });
});

describe('GSTIN validation', () => {
  const body = '27ABCDE1234F1Z';
  const valid = body + gstinCheckChar(body);
  it('accepts a well-formed GSTIN with the right check character', () => {
    expect(gstinProblem(valid)).toBeNull();
    expect(gstinProblem(valid.toLowerCase())).toBeNull();
  });
  it('rejects a wrong check character, shape or state code', () => {
    const wrong = body + (valid[14] === 'A' ? 'B' : 'A');
    expect(gstinProblem(wrong)).toMatch(/check character/);
    expect(gstinProblem('27ABCDE1234F1Y5')).toMatch(/15 characters/);
    const badState = '99ABCDE1234F1Z';
    expect(gstinProblem(badState + gstinCheckChar(badState))).toMatch(
      /state code/,
    );
  });
  it('requires the registration details when registered, and a matching state', () => {
    expect(
      gstSettingsSchema.safeParse({ status: 'UNREGISTERED' }).success,
    ).toBe(true);
    expect(
      gstSettingsSchema.safeParse({ status: 'REGISTERED', gstin: valid })
        .success,
    ).toBe(false);
    const ok = {
      status: 'REGISTERED',
      registrationType: 'REGULAR',
      gstin: valid,
      legalName: 'Example Foods',
      stateCode: '27',
      effectiveDate: '2026-04-01',
    };
    expect(gstSettingsSchema.safeParse(ok).success).toBe(true);
    expect(
      gstSettingsSchema.safeParse({ ...ok, stateCode: '29' }).success,
    ).toBe(false);
  });
});
