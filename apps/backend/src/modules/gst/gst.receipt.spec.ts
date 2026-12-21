import { buildReceiptHtml } from '../orders/receipt.html';
import { receiptGstView, type ReceiptGst } from './gst.receipt';

const gst = (p: Partial<ReceiptGst>): ReceiptGst => ({
  invoiceType: null,
  registrationStatus: null,
  supplierGstin: null,
  supplierStateCode: null,
  placeOfSupplyStateCode: null,
  supplyType: null,
  customerGstin: null,
  customerGstName: null,
  legalName: null,
  tradeName: null,
  ...p,
});
const line = { lineTotal: 525, taxRateSnapshot: 5, hsnSacSnapshot: '996331' };

describe('receiptGstView', () => {
  it('prints a tax invoice with CGST and SGST, or IGST for another state', () => {
    const v = receiptGstView(
      gst({
        invoiceType: 'TAX_INVOICE',
        registrationStatus: 'REGISTERED',
        supplierGstin: 'X',
        supplierStateCode: '27',
        placeOfSupplyStateCode: '27',
        supplyType: 'INTRA_STATE',
        legalName: 'Legal Co',
      }),
      [line],
      0,
    )!;
    expect(v.title).toBe('TAX INVOICE');
    expect(v.taxRows).toEqual([
      ['Taxable value @ 5%', 500],
      ['CGST @ 2.5%', 12.5],
      ['SGST @ 2.5%', 12.5],
      ['Total GST', 25],
    ]);
    expect(v.buyer).toContain('Place of supply: Maharashtra (27)');
    const inter = receiptGstView(
      gst({
        invoiceType: 'TAX_INVOICE',
        registrationStatus: 'REGISTERED',
        supplierStateCode: '27',
        placeOfSupplyStateCode: '29',
        supplyType: 'INTER_STATE',
      }),
      [line],
      0,
    )!;
    expect(inter.taxRows).toContainEqual(['IGST @ 5%', 25]);
  });
  it('prints a bill of supply under composition and a no-GST note when unregistered', () => {
    expect(
      receiptGstView(
        gst({
          invoiceType: 'BILL_OF_SUPPLY',
          registrationStatus: 'REGISTERED',
        }),
        [line],
        0,
      )!.note,
    ).toMatch(/not eligible to collect tax/);
    const plain = receiptGstView(
      gst({ registrationStatus: 'UNREGISTERED' }),
      [{ ...line, taxRateSnapshot: 0 }],
      0,
    )!;
    expect(plain.title).toBeNull();
    expect(plain.note).toMatch(/not registered under GST/);
  });
  it('keeps the old receipt when GST was never set up or the bill predates it', () => {
    expect(receiptGstView(gst({}), [line], 0)).toBeNull();
    expect(
      receiptGstView(gst({ registrationStatus: 'UNREGISTERED' }), [line], 0),
    ).toBeNull();
  });
});

describe('HTML tax invoice', () => {
  it('shows the title, GSTIN, HSN/SAC and the split', () => {
    const html = buildReceiptHtml({
      restaurantName: 'Demo',
      currency: 'INR',
      branch: {
        name: 'Main',
        address: null,
        phone: null,
        gstNumber: '27ABCDE1234F1Z5',
        taxRegime: 'INDIA_GST',
        taxMode: 'INCLUSIVE',
        taxLabel: null,
        taxId: null,
      },
      order: {
        orderNumber: '20261219-0001',
        type: 'DINE_IN',
        createdAt: new Date(),
        table: null,
        customer: null,
        subtotal: 525,
        discountAmount: 0,
        taxAmount: 25,
        tipAmount: 0,
        loyaltyPointsRedeemed: 0,
        loyaltyDiscountAmount: 0,
        totalAmount: 525,
        gst: gst({
          invoiceType: 'TAX_INVOICE',
          registrationStatus: 'REGISTERED',
          supplierGstin: '27ABCDE1234F1Z5',
          supplierStateCode: '27',
          placeOfSupplyStateCode: '27',
          supplyType: 'INTRA_STATE',
          legalName: 'Demo Foods',
        }),
        items: [
          {
            nameSnapshot: 'Dal',
            quantity: 1,
            unitPriceSnapshot: 525,
            lineTotal: 525,
            taxRateSnapshot: 5,
            hsnSacSnapshot: '996331',
            modifiers: [],
          },
        ],
        payments: [],
      },
    });
    expect(html).toContain('TAX INVOICE');
    expect(html).toContain('GSTIN: 27ABCDE1234F1Z5');
    expect(html).toContain('HSN/SAC 996331');
    expect(html).toContain('CGST @ 2.5%');
    expect(html).not.toContain('CGST (incl.)');
  });
});
