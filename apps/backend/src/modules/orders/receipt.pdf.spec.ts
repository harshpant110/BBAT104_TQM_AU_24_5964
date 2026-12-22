import { buildReceiptPdf, safeBillFilename } from './receipt.pdf';

describe('buildReceiptPdf', () => {
  it('sanitizes PDF download filenames safely', () => {
    expect(safeBillFilename('20261221-0005')).toBe('Bill-20261221-0005.pdf');
    expect(safeBillFilename('../../etc/passwd')).toBe(
      'Bill-..-..-etc-passwd.pdf',
    );
    expect(safeBillFilename('')).toBe('Bill-receipt.pdf');
  });

  it('renders a valid PDF buffer for a paid GST-exclusive bill with cash tender and change', async () => {
    const pdf = await buildReceiptPdf({
      restaurantName: 'The Saffron Table',
      currency: 'INR',
      timeZone: 'Asia/Calcutta',
      locale: 'en-IN',
      branch: {
        name: 'Main Branch',
        address: 'MG Road, Dehradun',
        phone: '+91 9876543210',
        gstNumber: '05ABCDE1234F1Z6',
        taxRegime: 'INDIA_GST',
        taxMode: 'EXCLUSIVE',
        taxLabel: 'GST',
        taxId: '05ABCDE1234F1Z6',
      },
      order: {
        orderNumber: '20261221-0101',
        type: 'DINE_IN',
        status: 'PAID',
        createdAt: new Date('2026-12-21T12:00:00Z'),
        billedAt: new Date('2026-12-21T12:30:00Z'),
        table: { label: 'Table 4' },
        customer: { name: 'Aarav Sharma', phone: '+91 9999999999' },
        cashierName: 'Meena',
        subtotal: 1390,
        discountAmount: 0,
        taxAmount: 66.19,
        tipAmount: 0,
        loyaltyPointsRedeemed: 0,
        loyaltyDiscountAmount: 0,
        totalAmount: 1390,
        gst: {
          invoiceType: 'TAX_INVOICE',
          registrationStatus: 'REGISTERED',
          supplierGstin: '05ABCDE1234F1Z6',
          supplierStateCode: '05',
          placeOfSupplyStateCode: '05',
          supplyType: 'INTRA_STATE',
          customerGstin: null,
          customerGstName: null,
          legalName: 'The Saffron Table',
          tradeName: 'The Saffron Table',
        },
        items: [
          {
            nameSnapshot: 'Paneer Butter Masala',
            quantity: 2,
            unitPriceSnapshot: 450,
            lineTotal: 900,
            taxRateSnapshot: 5,
            hsnSacSnapshot: '9963',
            gstTreatmentSnapshot: 'TAXABLE',
            modifiers: [{ nameSnapshot: 'Extra butter', priceAdjSnapshot: 50 }],
          },
          {
            nameSnapshot: 'Butter Naan',
            quantity: 4,
            unitPriceSnapshot: 122.5,
            lineTotal: 490,
            taxRateSnapshot: 5,
            hsnSacSnapshot: '9963',
            gstTreatmentSnapshot: 'TAXABLE',
            modifiers: [],
          },
        ],
        payments: [
          {
            method: 'CASH',
            amount: 1390,
            tendered: 1500,
            changeGiven: 110,
            createdAt: new Date('2026-12-21T12:30:00Z'),
          },
        ],
      },
    });
    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
  });

  it('renders a valid PDF for an unregistered restaurant without exposing a GSTIN', async () => {
    const pdf = await buildReceiptPdf({
      restaurantName: 'Unregistered Kitchen',
      currency: 'INR',
      timeZone: 'Asia/Calcutta',
      branch: {
        name: 'Branch',
        address: null,
        phone: null,
        gstNumber: '05FAKE1234F1Z6',
        taxRegime: 'INDIA_GST',
        taxMode: 'EXCLUSIVE',
        taxLabel: 'GST',
        taxId: '05FAKE1234F1Z6',
      },
      order: {
        orderNumber: '20261221-0102',
        type: 'TAKEAWAY',
        status: 'PAID',
        createdAt: new Date('2026-12-21T12:00:00Z'),
        table: null,
        customer: null,
        subtotal: 500,
        discountAmount: 0,
        taxAmount: 0,
        tipAmount: 0,
        loyaltyPointsRedeemed: 0,
        loyaltyDiscountAmount: 0,
        totalAmount: 500,
        gst: {
          invoiceType: null,
          registrationStatus: 'UNREGISTERED',
          supplierGstin: null,
          supplierStateCode: null,
          placeOfSupplyStateCode: null,
          supplyType: null,
          customerGstin: null,
          customerGstName: null,
          legalName: null,
          tradeName: null,
        },
        items: [
          {
            nameSnapshot: 'Dal Tadka',
            quantity: 2,
            unitPriceSnapshot: 250,
            lineTotal: 500,
            taxRateSnapshot: 0,
            modifiers: [],
          },
        ],
        payments: [
          { method: 'UPI', amount: 500, tendered: 500, changeGiven: null },
        ],
      },
    });
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.toString('latin1')).not.toContain('05FAKE1234F1Z6');
  });
});
