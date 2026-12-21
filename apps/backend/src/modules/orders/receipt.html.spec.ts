import { buildReceiptHtml } from './receipt.html';

const base = {
  restaurantName: 'Bar',
  currency: 'EUR',
  branch: {
    name: 'Centro',
    address: null,
    phone: null,
    gstNumber: null,
    taxRegime: 'ES_IVA' as const,
    taxMode: 'INCLUSIVE' as const,
    taxLabel: null,
    taxId: 'B12345678',
  },
  order: {
    orderNumber: '1',
    type: 'TAKEAWAY',
    createdAt: new Date('2026-10-18T10:00:00Z'),
    table: null,
    customer: null,
    subtotal: 11,
    discountAmount: 0,
    taxAmount: 1,
    tipAmount: 0,
    loyaltyPointsRedeemed: 0,
    loyaltyDiscountAmount: 0,
    totalAmount: 11,
    items: [
      {
        nameSnapshot: 'Paella',
        quantity: 1,
        unitPriceSnapshot: 11,
        lineTotal: 11,
        taxRateSnapshot: 10,
        modifiers: [],
        comboComponents: [{ nameSnapshot: 'Onion Pizza', quantity: 2 }],
      },
    ],
    payments: [{ method: 'CARD', amount: 11 }],
  },
};
const verifactu = {
  url: 'https://prewww2.aeat.es/wlpl/TIKE-CONT/ValidarQR?nif=B12345678&numserie=T1-000001&fecha=18-10-2026&importe=11.00',
  heading: 'QR tributario:',
  legend: 'Factura verificable en la sede electrónica de la AEAT',
  short: 'VERI*FACTU',
  invoiceNumber: 'T1-000001',
};

describe('receipt HTML with VERI*FACTU', () => {
  it('prints the delivery address and pincode on a delivery bill', () => {
    const html = buildReceiptHtml({
      ...base,
      order: {
        ...base.order,
        type: 'DELIVERY',
        deliveryAddress: '12 MG Road, Flat 4B',
        deliveryPincode: '700001',
      },
    });
    expect(html).toContain('Deliver to: 12 MG Road, Flat 4B');
    expect(html).toContain('700001');
  });

  it('prints reais and the restaurant local time on an HTML bill', () => {
    const restaurant = {
      ...base,
      currency: 'BRL',
      locale: 'pt-BR',
      timeZone: 'America/Sao_Paulo',
    };
    const html = buildReceiptHtml(restaurant);
    expect(html).toContain('2x Onion Pizza');
    expect(html).toMatch(/R\$\s11,00/);
    expect(html).toContain(
      base.order.createdAt.toLocaleString(restaurant.locale, {
        timeZone: restaurant.timeZone,
      }),
    );
  });

  it('draws an inline 35 mm QR with the legends on a paid receipt', () => {
    const html = buildReceiptHtml({
      ...base,
      order: { ...base.order, verifactu },
    });
    expect(html).toContain('Factura simplificada T1-000001');
    expect(html).toContain('QR tributario:');
    expect(html).toContain('<svg');
    expect(html).toContain('width="35mm"');
    expect(html).toContain('VERI*FACTU');
  });
  it('omits it without an invoice and on a provisional bill', () => {
    expect(buildReceiptHtml(base)).not.toContain('QR tributario');
    expect(
      buildReceiptHtml({
        ...base,
        order: { ...base.order, verifactu, isProvisional: true },
      }),
    ).not.toContain('QR tributario');
  });
});

describe('EXCLUSIVE GST HTML receipt', () => {
  const gstBranch = {
    name: 'Main Branch',
    address: null,
    phone: null,
    gstNumber: '05ABCDE1234F1Z6',
    taxRegime: 'INDIA_GST' as const,
    taxMode: 'EXCLUSIVE' as const,
    taxLabel: null,
    taxId: '05ABCDE1234F1Z6',
  };
  const gstMeta = {
    invoiceType: 'TAX_INVOICE' as const,
    registrationStatus: 'REGISTERED' as const,
    supplierGstin: '05ABCDE1234F1Z6',
    supplierStateCode: '05',
    placeOfSupplyStateCode: '05',
    supplyType: 'INTRA_STATE' as const,
    customerGstin: null,
    customerGstName: null,
    legalName: 'The Saffron Table',
    tradeName: null,
  };

  it('shows pre-tax subtotal, separate CGST/SGST and total without "included"', () => {
    const html = buildReceiptHtml({
      restaurantName: 'The Saffron Table',
      currency: 'INR',
      locale: 'en-IN',
      branch: gstBranch,
      order: {
        orderNumber: 'GST-1',
        type: 'TAKEAWAY',
        createdAt: new Date('2026-12-21T10:00:00Z'),
        table: null,
        customer: null,
        subtotal: 724.5,
        discountAmount: 0,
        taxAmount: 34.5,
        tipAmount: 0,
        loyaltyPointsRedeemed: 0,
        loyaltyDiscountAmount: 0,
        totalAmount: 724.5,
        gst: gstMeta,
        items: [
          {
            nameSnapshot: 'Paneer Butter Masala',
            quantity: 1,
            unitPriceSnapshot: 724.5,
            lineTotal: 724.5,
            taxRateSnapshot: 5,
            hsnSacSnapshot: '996331',
            gstTreatmentSnapshot: 'TAXABLE',
            modifiers: [],
          },
        ],
        payments: [{ method: 'CASH', amount: 724.5 }],
      },
    });
    expect(html).toContain('690.00');
    expect(html).toContain('CGST @ 2.5%');
    expect(html).toContain('SGST @ 2.5%');
    expect(html).toContain('17.25');
    expect(html).toContain('724.50');
    expect(html).not.toContain('incl.');
    expect(html).not.toContain('included');
  });

  it('applies discount before GST and prints pre-tax discount that reconciles to grand total', () => {
    const html = buildReceiptHtml({
      restaurantName: 'The Saffron Table',
      currency: 'INR',
      locale: 'en-IN',
      branch: gstBranch,
      order: {
        orderNumber: 'GST-2',
        type: 'DINE_IN',
        createdAt: new Date('2026-12-21T10:00:00Z'),
        table: { label: 'T1' },
        customer: null,
        subtotal: 724.5,
        discountAmount: 72.45,
        discountPercent: 10,
        taxAmount: 31.05,
        tipAmount: 0,
        loyaltyPointsRedeemed: 0,
        loyaltyDiscountAmount: 0,
        totalAmount: 652.05,
        gst: gstMeta,
        items: [
          {
            nameSnapshot: 'Paneer Butter Masala',
            quantity: 1,
            unitPriceSnapshot: 724.5,
            lineTotal: 724.5,
            taxRateSnapshot: 5,
            hsnSacSnapshot: '996331',
            gstTreatmentSnapshot: 'TAXABLE',
            modifiers: [],
          },
        ],
        payments: [{ method: 'UPI', amount: 652.05 }],
      },
    });
    expect(html).toContain('690.00');
    expect(html).toContain('69.00');
    expect(html).toContain('621.00');
    expect(html).toContain('31.05');
    expect(html).toContain('652.05');
    expect(html).not.toContain('72.45');
    expect(html).not.toContain('incl.');
  });
});
