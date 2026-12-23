// The bill as a guest reads it, from what is stored on the order: tax-exclusive items, itemised tax, and the
// order's own total. One place for the website, the status link, the table QR page, the kiosk and the bill QR.

import type { Prisma } from '@prisma/client';
import { guestBill, type GuestBill } from '@nodedr-restaurant/types';
import { round2 } from '../../common/money';
import { guestTaxInfo } from './gst.calc';

export const GUEST_BILL_BRANCH_SELECT = {
  taxMode: true,
  taxLabel: true,
  taxRegime: true,
  gstRegistrationStatus: true,
  gstRegistrationType: true,
  gstEffectiveDate: true,
} satisfies Prisma.BranchSelect;

export const GUEST_BILL_ORDER_SELECT = {
  taxModeSnapshot: true,
  gstSupplyType: true,
  subtotal: true,
  discountAmount: true,
  serviceChargeAmount: true,
  deliveryFee: true,
  tipAmount: true,
  loyaltyDiscountAmount: true,
  totalAmount: true,
  items: {
    select: {
      nameSnapshot: true,
      quantity: true,
      lineTotal: true,
      discountAmount: true,
      taxRateSnapshot: true,
      gstTreatmentSnapshot: true,
    },
  },
  branch: { select: GUEST_BILL_BRANCH_SELECT },
} satisfies Prisma.OrderSelect;

type Money = Prisma.Decimal | number;
type Loose<T> = { [K in keyof T]: T[K] extends Prisma.Decimal ? Money : T[K] };
type OrderRow = Prisma.OrderGetPayload<{
  select: typeof GUEST_BILL_ORDER_SELECT;
}>;
export type GuestBillOrder = Loose<Omit<OrderRow, 'items' | 'subtotal'>> & {
  items: Loose<OrderRow['items'][number]>[];
};

export function guestBillOfOrder(o: GuestBillOrder): GuestBill {
  const bill = guestBill({
    lines: o.items.map((i) => ({
      name: i.nameSnapshot,
      quantity: i.quantity,
      lineTotal: Number(i.lineTotal),
      discountAmount: Number(i.discountAmount),
      taxRatePercent: Number(i.taxRateSnapshot),
      treatment: i.gstTreatmentSnapshot,
    })),
    info: guestTaxInfo({
      ...o.branch,
      taxMode: o.taxModeSnapshot ?? o.branch.taxMode,
    }),
    supplyType: o.gstSupplyType,
    lineRounded: o.taxModeSnapshot != null,
    discountAmount: Number(o.discountAmount),
    serviceCharge: Number(o.serviceChargeAmount),
    deliveryFee: Number(o.deliveryFee),
    tip: Number(o.tipAmount),
    loyaltyDiscount: Number(o.loyaltyDiscountAmount),
  });
  // The stored total is what is charged; the parts above add up to it.
  return { ...bill, total: Number(o.totalAmount) };
}

/** Several orders on one table, as one bill. */
export function mergeGuestBills(bills: GuestBill[]): GuestBill {
  const sum = (f: (b: GuestBill) => number) =>
    round2(bills.reduce((t, b) => t + f(b), 0));
  const taxes: GuestBill['taxes'] = [];
  for (const t of bills.flatMap((b) => b.taxes)) {
    const same = taxes.find(
      (x) => x.label === t.label && x.ratePercent === t.ratePercent,
    );
    if (same) same.amount = round2(same.amount + t.amount);
    else taxes.push({ ...t });
  }
  return {
    pricesBeforeTax: bills[0]?.pricesBeforeTax ?? true,
    lines: bills.flatMap((b) => b.lines),
    taxes,
    subtotal: sum((b) => b.subtotal),
    discount: sum((b) => b.discount),
    tax: sum((b) => b.tax),
    serviceCharge: sum((b) => b.serviceCharge),
    deliveryFee: sum((b) => b.deliveryFee),
    tip: sum((b) => b.tip),
    loyaltyDiscount: sum((b) => b.loyaltyDiscount),
    total: sum((b) => b.total),
  };
}
