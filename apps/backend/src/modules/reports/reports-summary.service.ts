import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { permissionSatisfied } from '@nodedr-restaurant/types';
import { round2 } from '../../common/money';
import { settledRevenue } from '../../common/revenue';
import { BranchTimeService } from '../../common/services/branch-time.service';
import { addDaysToDate, localDate, zonedRange } from '../../common/time';
import { PrismaService } from '../../prisma/prisma.service';
import { GstReportsService } from '../gst/gst-reports.service';

export const REPORT_SECTIONS = [
  'overview',
  'sales',
  'payments',
  'orders',
  'inventory',
  'staff',
  'gst',
] as const;
export type ReportSection = (typeof REPORT_SECTIONS)[number];

export interface SummaryCard {
  key: string;
  label: string;
  value: number | string | null;
  format: 'money' | 'number' | 'percent' | 'text' | 'hours';
  /** Plain-language explanation of how the figure is worked out. */
  hint: string;
}

export interface SectionSummary {
  section: ReportSection;
  from: string;
  to: string;
  cards: SummaryCard[];
  /** Day-by-day series for the trend chart (every day in the range, zero-filled). */
  daily?: { date: string; [k: string]: number | string }[];
  /** Ranked list for the bar chart. */
  breakdown?: { label: string; value: number; count?: number }[];
  breakdownTitle?: string;
  /** Optional second ranked list. */
  secondary?: { label: string; value: number; count?: number }[];
  secondaryTitle?: string;
}

/** Sections that show revenue need the sales permission on top of reports.access. */
const SALES_SECTIONS: ReadonlySet<ReportSection> = new Set([
  'overview',
  'sales',
  'payments',
  'orders',
  'gst',
]);

export function canViewSection(
  permissions: readonly string[],
  section: ReportSection,
): boolean {
  if (SALES_SECTIONS.has(section))
    return permissionSatisfied(permissions, 'dashboard.sales.view');
  if (section === 'staff')
    return (
      permissionSatisfied(permissions, 'attendance.manage') ||
      permissionSatisfied(permissions, 'staff.manage')
    );
  return true;
}

const money = (n: number) => round2(n);

/**
 * Summary cards and chart series for the Reports tabs. Every figure is
 * computed from the database on request: nothing is stored or seeded.
 */
@Injectable()
export class ReportsSummaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly time: BranchTimeService,
    private readonly gstReports: GstReportsService,
  ) {}

  async summary(
    section: string,
    branchId: string,
    from: string,
    to: string,
    permissions: readonly string[],
  ): Promise<SectionSummary> {
    if (!(REPORT_SECTIONS as readonly string[]).includes(section))
      throw new BadRequestException(`Unknown report section "${section}"`);
    const s = section as ReportSection;
    if (!canViewSection(permissions, s))
      throw new ForbiddenException('Missing permission for this report');
    if (to < from)
      throw new BadRequestException('"to" cannot be before "from"');
    if (Date.parse(to) - Date.parse(from) > 366 * 86_400_000)
      throw new BadRequestException('Choose a range of at most one year');
    const tz = await this.time.tzForBranch(branchId);
    const range = zonedRange(from, to, tz);
    const days: string[] = [];
    for (let d = from; d <= to; d = addDaysToDate(d, 1)) days.push(d);
    const ctx = { branchId, from, to, tz, range, days, permissions };
    switch (s) {
      case 'overview':
        return this.overview(ctx);
      case 'sales':
        return this.sales(ctx);
      case 'payments':
        return this.payments(ctx);
      case 'orders':
        return this.orders(ctx);
      case 'inventory':
        return this.inventory(ctx);
      case 'staff':
        return this.staff(ctx);
      case 'gst':
        return this.gst(ctx);
    }
  }

  private paidOrders(c: Ctx) {
    return this.prisma.order.findMany({
      where: { branchId: c.branchId, status: 'PAID', billedAt: c.range },
      select: {
        id: true,
        type: true,
        billedAt: true,
        totalAmount: true,
        tipAmount: true,
        taxAmount: true,
        discountAmount: true,
        createdById: true,
        waiterId: true,
      },
    });
  }

  private refunds(c: Ctx) {
    return this.prisma.refund.findMany({
      where: { createdAt: c.range, order: { branchId: c.branchId } },
      select: { amount: true, method: true, createdAt: true },
    });
  }

  private async expenses(c: Ctx) {
    const rows = await this.prisma.expense.findMany({
      where: {
        branchId: c.branchId,
        status: 'APPROVED',
        voidedAt: null,
        spentOn: {
          gte: new Date(`${c.from}T00:00:00Z`),
          lte: new Date(`${c.to}T00:00:00Z`),
        },
      },
      select: { amount: true, spentOn: true, category: true },
    });
    return rows;
  }

  private zeroDays<T extends Record<string, number>>(c: Ctx, zero: T) {
    return new Map(c.days.map((d) => [d, { ...zero }]));
  }

  private async overview(c: Ctx): Promise<SectionSummary> {
    const seeExpenses =
      permissionSatisfied(c.permissions, 'expenses.approve') ||
      permissionSatisfied(c.permissions, 'accounting.manage');
    const seeNet = permissionSatisfied(c.permissions, 'reports.financial.view');
    const [orders, revenue, expenses] = await Promise.all([
      this.paidOrders(c),
      settledRevenue(this.prisma, c.branchId, c.range),
      seeExpenses ? this.expenses(c) : Promise.resolve([]),
    ]);
    const spent = expenses.reduce((a, e) => a + Number(e.amount), 0);
    const byDay = this.zeroDays(c, { revenue: 0, orders: 0, expenses: 0 });
    const byType = new Map<string, { value: number; count: number }>();
    for (const [entries, sign] of [
      [revenue.sales, 1],
      [revenue.refunds, -1],
    ] as const) {
      for (const e of entries) {
        const t = byType.get(e.type) ?? { value: 0, count: 0 };
        t.value += sign * e.amount;
        const d = byDay.get(localDate(e.at, c.tz));
        if (d) d.revenue += sign * e.amount;
        if (sign === 1) {
          t.count += 1;
          if (d) d.orders += 1;
        }
        byType.set(e.type, t);
      }
    }
    for (const e of expenses) {
      const d = byDay.get(e.spentOn.toISOString().slice(0, 10));
      if (d) d.expenses += Number(e.amount);
    }
    const cards: SummaryCard[] = [
      {
        key: 'revenue',
        label: 'Total revenue',
        value: revenue.net,
        format: 'money',
        hint: 'Paid bills in the period after discounts, minus refunds. Tax included, tips excluded. The dashboard shows the same figure.',
      },
      {
        key: 'orders',
        label: 'Paid orders',
        value: orders.length,
        format: 'number',
        hint: 'Bills settled in the period.',
      },
      {
        key: 'aov',
        label: 'Average order value',
        value: orders.length ? money(revenue.gross / orders.length) : 0,
        format: 'money',
        hint: 'What a paid bill came to on average, before refunds and without tips.',
      },
      {
        key: 'refunds',
        label: 'Refunds',
        value: revenue.refunded,
        format: 'money',
        hint: 'Given back on paid bills in the period. Already taken off the total revenue.',
      },
      {
        key: 'discounts',
        label: 'Discounts given',
        value: money(orders.reduce((a, o) => a + Number(o.discountAmount), 0)),
        format: 'money',
        hint: 'Item and bill discounts on paid bills.',
      },
    ];
    if (seeExpenses)
      cards.push({
        key: 'expenses',
        label: 'Expenses',
        value: money(spent),
        format: 'money',
        hint: 'Approved expenses dated in the period (voided ones excluded).',
      });
    if (seeNet)
      cards.push({
        key: 'net',
        label: 'Net operating figure',
        value: money(revenue.net - spent),
        format: 'money',
        hint: 'Total revenue minus recorded expenses. Not a profit and loss statement: food cost from stock, payroll and tax payable are not deducted.',
      });
    return {
      section: 'overview',
      from: c.from,
      to: c.to,
      cards,
      daily: [...byDay.entries()].map(([date, v]) => ({
        date,
        revenue: money(v.revenue),
        orders: v.orders,
        ...(seeExpenses ? { expenses: money(v.expenses) } : {}),
      })),
      breakdownTitle: 'Revenue by order type',
      breakdown: [...byType.entries()]
        .map(([label, v]) => ({ label, value: money(v.value), count: v.count }))
        .sort((a, b) => b.value - a.value),
    };
  }

  private async sales(c: Ctx): Promise<SectionSummary> {
    const lines = await this.prisma.orderItem.findMany({
      where: {
        order: { branchId: c.branchId, status: 'PAID', billedAt: c.range },
        status: { not: 'CANCELLED' },
      },
      select: {
        quantity: true,
        lineTotal: true,
        discountAmount: true,
        nameSnapshot: true,
        menuItemId: true,
        order: { select: { billedAt: true } },
        menuItem: {
          select: { name: true, category: { select: { name: true } } },
        },
      },
    });
    const byCat = new Map<string, { value: number; count: number }>();
    const byItem = new Map<
      string,
      { label: string; value: number; count: number }
    >();
    const byDay = this.zeroDays(c, { sales: 0, items: 0 });
    let total = 0;
    let qty = 0;
    for (const l of lines) {
      const v = Number(l.lineTotal) - Number(l.discountAmount);
      total += v;
      qty += l.quantity;
      const cat = byCat.get(l.menuItem.category.name) ?? { value: 0, count: 0 };
      cat.value += v;
      cat.count += l.quantity;
      byCat.set(l.menuItem.category.name, cat);
      const it = byItem.get(l.menuItemId) ?? {
        label: l.menuItem.name,
        value: 0,
        count: 0,
      };
      it.value += v;
      it.count += l.quantity;
      byItem.set(l.menuItemId, it);
      const d = byDay.get(localDate(l.order.billedAt!, c.tz));
      if (d) {
        d.sales += v;
        d.items += l.quantity;
      }
    }
    const cats = [...byCat.entries()]
      .map(([label, v]) => ({ label, value: money(v.value), count: v.count }))
      .sort((a, b) => b.value - a.value);
    const items = [...byItem.values()]
      .map((v) => ({ label: v.label, value: money(v.value), count: v.count }))
      .sort((a, b) => b.count - a.count || b.value - a.value);
    const bestDay = [...byDay.entries()].sort(
      (a, b) => b[1].sales - a[1].sales,
    )[0];
    return {
      section: 'sales',
      from: c.from,
      to: c.to,
      cards: [
        {
          key: 'itemSales',
          label: 'Item sales',
          value: money(total),
          format: 'money',
          hint: 'Value of items sold on paid bills after item discounts, before bill-level discounts.',
        },
        {
          key: 'itemsSold',
          label: 'Items sold',
          value: qty,
          format: 'number',
          hint: 'Number of dishes and drinks on paid bills.',
        },
        {
          key: 'topCategory',
          label: 'Top category',
          value: cats[0]?.label ?? null,
          format: 'text',
          hint: 'Category with the highest item sales.',
        },
        {
          key: 'topItem',
          label: 'Best seller',
          value: items[0]?.label ?? null,
          format: 'text',
          hint: 'Item sold the most times.',
        },
        {
          key: 'bestDay',
          label: 'Best day',
          value: bestDay && bestDay[1].sales > 0 ? bestDay[0] : null,
          format: 'text',
          hint: 'Day with the highest item sales.',
        },
      ],
      daily: [...byDay.entries()].map(([date, v]) => ({
        date,
        sales: money(v.sales),
        items: v.items,
      })),
      breakdownTitle: 'Sales by category',
      breakdown: cats,
      secondaryTitle: 'Top-selling items',
      secondary: items.slice(0, 10),
    };
  }

  private async payments(c: Ctx): Promise<SectionSummary> {
    const [payments, refunds, open] = await Promise.all([
      this.prisma.payment.findMany({
        where: { createdAt: c.range, order: { branchId: c.branchId } },
        select: { amount: true, method: true, createdAt: true },
      }),
      this.refunds(c),
      this.prisma.order.findMany({
        where: {
          branchId: c.branchId,
          status: { in: ['OPEN', 'BILLED'] },
          createdAt: { lt: c.range.lt },
        },
        select: { totalAmount: true, payments: { select: { amount: true } } },
      }),
    ]);
    const byMethod = new Map<string, { value: number; count: number }>();
    const byDay = this.zeroDays(c, { collected: 0, refunded: 0 });
    for (const p of payments) {
      const m = byMethod.get(p.method) ?? { value: 0, count: 0 };
      m.value += Number(p.amount);
      m.count += 1;
      byMethod.set(p.method, m);
      const d = byDay.get(localDate(p.createdAt, c.tz));
      if (d) d.collected += Number(p.amount);
    }
    for (const r of refunds) {
      const d = byDay.get(localDate(r.createdAt, c.tz));
      if (d) d.refunded += Number(r.amount);
    }
    const collected = payments.reduce((a, p) => a + Number(p.amount), 0);
    const refunded = refunds.reduce((a, r) => a + Number(r.amount), 0);
    const outstanding = open.reduce(
      (a, o) =>
        a +
        Math.max(
          0,
          Number(o.totalAmount) -
            o.payments.reduce((s, p) => s + Number(p.amount), 0),
        ),
      0,
    );
    const methodValue = (m: string) => money(byMethod.get(m)?.value ?? 0);
    const other = [...byMethod.entries()]
      .filter(([m]) => !['CASH', 'UPI', 'CARD'].includes(m))
      .reduce((a, [, v]) => a + v.value, 0);
    return {
      section: 'payments',
      from: c.from,
      to: c.to,
      cards: [
        {
          key: 'collected',
          label: 'Collected',
          value: money(collected),
          format: 'money',
          hint: 'All payments recorded in the period.',
        },
        {
          key: 'cash',
          label: 'Cash',
          value: methodValue('CASH'),
          format: 'money',
          hint: 'Cash payments (net of change given).',
        },
        {
          key: 'upi',
          label: 'UPI',
          value: methodValue('UPI'),
          format: 'money',
          hint: 'UPI payments recorded by the cashier.',
        },
        {
          key: 'card',
          label: 'Card',
          value: methodValue('CARD'),
          format: 'money',
          hint: 'Card payments recorded by the cashier.',
        },
        {
          key: 'other',
          label: 'Other methods',
          value: money(other),
          format: 'money',
          hint: 'Wallet, bank transfer, gift card, store credit and other.',
        },
        {
          key: 'refunds',
          label: 'Refunds',
          value: money(refunded),
          format: 'money',
          hint: 'Money given back in the period.',
        },
        {
          key: 'net',
          label: 'Net collected',
          value: money(collected - refunded),
          format: 'money',
          hint: 'Collected minus refunds.',
        },
        {
          key: 'outstanding',
          label: 'Outstanding now',
          value: money(outstanding),
          format: 'money',
          hint: 'Unpaid balance on bills that are still open.',
        },
      ],
      daily: [...byDay.entries()].map(([date, v]) => ({
        date,
        collected: money(v.collected),
        refunded: money(v.refunded),
      })),
      breakdownTitle: 'Payments by method',
      breakdown: [...byMethod.entries()]
        .map(([label, v]) => ({ label, value: money(v.value), count: v.count }))
        .sort((a, b) => b.value - a.value),
    };
  }

  private async orders(c: Ctx): Promise<SectionSummary> {
    const orders = await this.prisma.order.findMany({
      where: { branchId: c.branchId, createdAt: c.range },
      select: {
        type: true,
        status: true,
        createdAt: true,
        guestCount: true,
        voidedAt: true,
      },
    });
    const byDay = this.zeroDays(c, { DINE_IN: 0, TAKEAWAY: 0, OTHER: 0 });
    const byType = new Map<string, number>();
    const byStatus = new Map<string, number>();
    for (const o of orders) {
      const d = byDay.get(localDate(o.createdAt, c.tz));
      if (d) {
        const k =
          o.type === 'DINE_IN' || o.type === 'QR_ORDER'
            ? 'DINE_IN'
            : o.type === 'TAKEAWAY'
              ? 'TAKEAWAY'
              : 'OTHER';
        d[k] += 1;
      }
      byType.set(o.type, (byType.get(o.type) ?? 0) + 1);
      const st = o.voidedAt ? 'VOIDED' : o.status;
      byStatus.set(st, (byStatus.get(st) ?? 0) + 1);
    }
    const count = (t: string) => orders.filter((o) => o.type === t).length;
    const covers = orders.reduce(
      (a, o) => a + (o.status === 'PAID' ? (o.guestCount ?? 0) : 0),
      0,
    );
    return {
      section: 'orders',
      from: c.from,
      to: c.to,
      cards: [
        {
          key: 'total',
          label: 'Orders placed',
          value: orders.length,
          format: 'number',
          hint: 'All orders opened in the period, whatever happened to them.',
        },
        {
          key: 'dineIn',
          label: 'Dine-in',
          value: count('DINE_IN') + count('QR_ORDER'),
          format: 'number',
          hint: 'Table orders, including QR table orders.',
        },
        {
          key: 'takeaway',
          label: 'Takeaway',
          value: count('TAKEAWAY'),
          format: 'number',
          hint: 'Counter and website takeaway orders.',
        },
        {
          key: 'completed',
          label: 'Completed',
          value: byStatus.get('PAID') ?? 0,
          format: 'number',
          hint: 'Orders paid in full.',
        },
        {
          key: 'cancelled',
          label: 'Cancelled',
          value: byStatus.get('CANCELLED') ?? 0,
          format: 'number',
          hint: 'Orders cancelled with a reason.',
        },
        {
          key: 'open',
          label: 'Still open',
          value: (byStatus.get('OPEN') ?? 0) + (byStatus.get('BILLED') ?? 0),
          format: 'number',
          hint: 'Orders not yet paid or cancelled.',
        },
        {
          key: 'covers',
          label: 'Guests served',
          value: covers,
          format: 'number',
          hint: 'Guest count recorded on paid dine-in orders.',
        },
      ],
      daily: [...byDay.entries()].map(([date, v]) => ({ date, ...v })),
      breakdownTitle: 'Orders by status',
      breakdown: [...byStatus.entries()]
        .map(([label, value]) => ({ label, value }))
        .sort((a, b) => b.value - a.value),
      secondaryTitle: 'Orders by type',
      secondary: [...byType.entries()]
        .map(([label, value]) => ({ label, value }))
        .sort((a, b) => b.value - a.value),
    };
  }

  private async inventory(c: Ctx): Promise<SectionSummary> {
    const [ingredients, movements] = await Promise.all([
      this.prisma.ingredient.findMany({
        where: { branchId: c.branchId, isActive: true },
        select: {
          id: true,
          name: true,
          unit: true,
          currentStock: true,
          reorderLevel: true,
          costPerUnit: true,
        },
      }),
      this.prisma.stockMovement.findMany({
        where: { branchId: c.branchId, createdAt: c.range },
        select: {
          ingredientId: true,
          type: true,
          quantity: true,
          createdAt: true,
        },
      }),
    ]);
    const cost = new Map(ingredients.map((i) => [i.id, Number(i.costPerUnit)]));
    const names = new Map(
      ingredients.map((i) => [i.id, `${i.name} (${i.unit.toLowerCase()})`]),
    );
    const low = ingredients.filter(
      (i) =>
        Number(i.reorderLevel) > 0 &&
        Number(i.currentStock) <= Number(i.reorderLevel),
    );
    const value = ingredients.reduce(
      (a, i) => a + Math.max(0, Number(i.currentStock)) * Number(i.costPerUnit),
      0,
    );
    const byDay = this.zeroDays(c, { consumption: 0, waste: 0, received: 0 });
    const used = new Map<string, number>();
    let consumption = 0;
    let waste = 0;
    let received = 0;
    for (const m of movements) {
      const q = Number(m.quantity);
      const v = Math.abs(q) * (cost.get(m.ingredientId) ?? 0);
      const d = byDay.get(localDate(m.createdAt, c.tz));
      if (m.type === 'CONSUMPTION' || m.type === 'PRODUCTION_USE') {
        consumption += v;
        used.set(m.ingredientId, (used.get(m.ingredientId) ?? 0) - q);
        if (d) d.consumption += v;
      } else if (m.type === 'WASTE') {
        waste += v;
        if (d) d.waste += v;
      } else if (m.type === 'RECEIPT' || m.type === 'OPENING') {
        received += v;
        if (d) d.received += v;
      }
    }
    return {
      section: 'inventory',
      from: c.from,
      to: c.to,
      cards: [
        {
          key: 'items',
          label: 'Stock items',
          value: ingredients.length,
          format: 'number',
          hint: 'Active ingredients and stocked products.',
        },
        {
          key: 'low',
          label: 'Low stock',
          value: low.length,
          format: 'number',
          hint: 'Items at or below their reorder level now.',
        },
        {
          key: 'value',
          label: 'Stock value now',
          value: money(value),
          format: 'money',
          hint: 'Current quantity × average cost.',
        },
        {
          key: 'consumption',
          label: 'Consumption',
          value: money(consumption),
          format: 'money',
          hint: 'Cost of stock used by sales and production in the period.',
        },
        {
          key: 'waste',
          label: 'Wastage',
          value: money(waste),
          format: 'money',
          hint: 'Cost of stock recorded as waste in the period.',
        },
        {
          key: 'received',
          label: 'Received',
          value: money(received),
          format: 'money',
          hint: 'Cost of stock received in the period.',
        },
      ],
      daily: [...byDay.entries()].map(([date, v]) => ({
        date,
        consumption: money(v.consumption),
        waste: money(v.waste),
        received: money(v.received),
      })),
      breakdownTitle: 'Most used (quantity)',
      breakdown: [...used.entries()]
        .map(([id, q]) => ({ label: names.get(id) ?? id, value: round2(q) }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 10),
      secondaryTitle: 'Low stock now (quantity left)',
      secondary: low.map((i) => ({
        label: names.get(i.id)!,
        value: round2(Number(i.currentStock)),
      })),
    };
  }

  private async staff(c: Ctx): Promise<SectionSummary> {
    const seeSales = permissionSatisfied(c.permissions, 'dashboard.sales.view');
    const [attendance, shifts, orders] = await Promise.all([
      this.prisma.attendance.findMany({
        where: { branchId: c.branchId, clockInAt: c.range },
        select: {
          userId: true,
          clockInAt: true,
          clockOutAt: true,
          breakMinutes: true,
          user: { select: { name: true } },
        },
      }),
      this.prisma.cashierShift.findMany({
        where: { branchId: c.branchId, openedAt: c.range },
        select: {
          status: true,
          submissions: {
            select: { variance: true, attempt: true },
            orderBy: { attempt: 'desc' },
            take: 1,
          },
        },
      }),
      seeSales ? this.paidOrders(c) : Promise.resolve([]),
    ]);
    const hours = new Map<
      string,
      { name: string; h: number; days: Set<string> }
    >();
    const byDay = this.zeroDays(c, { staff: 0, hours: 0 });
    for (const a of attendance) {
      const end = a.clockOutAt ?? a.clockInAt;
      const h = Math.max(
        0,
        (end.getTime() - a.clockInAt.getTime()) / 3_600_000 -
          a.breakMinutes / 60,
      );
      const r = hours.get(a.userId) ?? {
        name: a.user.name,
        h: 0,
        days: new Set<string>(),
      };
      const day = localDate(a.clockInAt, c.tz);
      r.h += h;
      r.days.add(day);
      hours.set(a.userId, r);
      const d = byDay.get(day);
      if (d) {
        d.staff += 1;
        d.hours += h;
      }
    }
    const totalHours = [...hours.values()].reduce((a, r) => a + r.h, 0);
    const variance = shifts.reduce(
      (a, s) => a + Number(s.submissions[0]?.variance ?? 0),
      0,
    );
    const cards: SummaryCard[] = [
      {
        key: 'people',
        label: 'Staff on duty',
        value: hours.size,
        format: 'number',
        hint: 'People who clocked in during the period.',
      },
      {
        key: 'shifts',
        label: 'Attendance shifts',
        value: attendance.length,
        format: 'number',
        hint: 'Clock-ins in the period.',
      },
      {
        key: 'hours',
        label: 'Hours worked',
        value: round2(totalHours),
        format: 'hours',
        hint: 'Clock-in to clock-out, minus breaks.',
      },
      {
        key: 'tills',
        label: 'Till shifts',
        value: shifts.length,
        format: 'number',
        hint: 'Cashier till shifts opened in the period.',
      },
      {
        key: 'approved',
        label: 'Till counts approved',
        value: shifts.filter((s) => s.status === 'APPROVED').length,
        format: 'number',
        hint: 'Till counts a manager approved.',
      },
      {
        key: 'variance',
        label: 'Till difference',
        value: money(variance),
        format: 'money',
        hint: 'Counted cash minus expected cash, summed over the latest count of each till shift (negative = short).',
      },
    ];
    const bySeller = new Map<string, { value: number; count: number }>();
    for (const o of orders) {
      const who = o.waiterId ?? o.createdById;
      const r = bySeller.get(who) ?? { value: 0, count: 0 };
      r.value += Number(o.totalAmount) - Number(o.tipAmount);
      r.count += 1;
      bySeller.set(who, r);
    }
    const sellerNames = seeSales
      ? new Map(
          (
            await this.prisma.user.findMany({
              where: { id: { in: [...bySeller.keys()] } },
              select: { id: true, name: true },
            })
          ).map((u) => [u.id, u.name]),
        )
      : new Map<string, string>();
    return {
      section: 'staff',
      from: c.from,
      to: c.to,
      cards,
      daily: [...byDay.entries()].map(([date, v]) => ({
        date,
        staff: v.staff,
        hours: round2(v.hours),
      })),
      breakdownTitle: 'Hours worked by person',
      breakdown: [...hours.values()]
        .map((r) => ({ label: r.name, value: round2(r.h), count: r.days.size }))
        .sort((a, b) => b.value - a.value),
      ...(seeSales
        ? {
            secondaryTitle: 'Sales by person who took the order',
            secondary: [...bySeller.entries()]
              .map(([id, v]) => ({
                label: sellerNames.get(id) ?? 'Unknown',
                value: money(v.value),
                count: v.count,
              }))
              .sort((a, b) => b.value - a.value),
          }
        : {}),
    };
  }

  private async gst(c: Ctx): Promise<SectionSummary> {
    const [branch, sum] = await Promise.all([
      this.prisma.branch.findUnique({
        where: { id: c.branchId },
        select: {
          gstRegistrationStatus: true,
          gstRegistrationType: true,
          gstNumber: true,
        },
      }),
      this.gstReports.summary(c.branchId, c.from, c.to),
    ]);
    const status =
      branch?.gstRegistrationStatus === 'REGISTERED'
        ? branch.gstRegistrationType === 'COMPOSITION'
          ? 'Registered (composition)'
          : 'Registered (regular)'
        : branch?.gstRegistrationStatus === 'UNREGISTERED'
          ? 'Not registered'
          : 'Not set';
    return {
      section: 'gst',
      from: c.from,
      to: c.to,
      cards: [
        {
          key: 'status',
          label: 'GST registration',
          value: status,
          format: 'text',
          hint: 'From Settings > Finance > Tax & GST.',
        },
        {
          key: 'sales',
          label: 'Sales value',
          value: sum.totals.total,
          format: 'money',
          hint: 'Paid bills in the period after discounts and refunds, tax included.',
        },
        {
          key: 'taxable',
          label: 'Taxable value',
          // Bills on which no GST was charged (unregistered, before the effective date) have no taxable value.
          value: money(
            sum.rows
              .filter((r) => r.label !== 'No GST charged')
              .reduce((t, r) => t + r.taxableValue, 0),
          ),
          format: 'money',
          hint: 'Value of bills on which GST was charged, with the GST taken out. Bills with no GST charged are not included.',
        },
        {
          key: 'cgst',
          label: 'CGST',
          value: sum.totals.cgst,
          format: 'money',
          hint: 'Central tax on intra-state supplies.',
        },
        {
          key: 'sgst',
          label: 'SGST',
          value: sum.totals.sgst,
          format: 'money',
          hint: 'State tax on intra-state supplies.',
        },
        {
          key: 'igst',
          label: 'IGST',
          value: sum.totals.igst,
          format: 'money',
          hint: 'Integrated tax on inter-state supplies.',
        },
        {
          key: 'tax',
          label: 'Total GST collected',
          value: sum.totals.tax,
          format: 'money',
          hint: 'CGST + SGST + IGST on the bills.',
        },
      ],
      breakdownTitle: 'Sales value by GST rate',
      breakdown: sum.rows.map((r) => ({
        label: r.label,
        value: r.total,
        count: r.bills,
      })),
    };
  }
}

interface Ctx {
  branchId: string;
  from: string;
  to: string;
  tz: string;
  range: { gte: Date; lt: Date };
  days: string[];
  permissions: readonly string[];
}
