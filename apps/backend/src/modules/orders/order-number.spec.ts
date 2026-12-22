import type { Prisma } from '@prisma/client';
import { OrdersService } from './orders.service';

// 01:00 on 2 January in India is still 1 January in UTC.
describe('order number date', () => {
  beforeEach(() =>
    jest.useFakeTimers({ now: new Date('2026-01-01T19:30:00Z') }),
  );
  afterEach(() => jest.useRealTimers());

  const numberIn = (timezone: string, latest: string | null = null) => {
    const tx = {
      $executeRaw: () => Promise.resolve(1),
      branch: {
        findUniqueOrThrow: () => Promise.resolve({ restaurant: { timezone } }),
      },
      order: {
        findFirst: () =>
          Promise.resolve(latest ? { orderNumber: latest } : null),
      },
    } as unknown as Prisma.TransactionClient;
    return (
      OrdersService.prototype as unknown as {
        nextOrderNumber(
          branchId: string,
          tx: Prisma.TransactionClient,
        ): Promise<string>;
      }
    ).nextOrderNumber('b1', tx);
  };

  it("uses the restaurant's calendar day", async () => {
    expect(await numberIn('Asia/Kolkata')).toBe('20260102-0001');
    expect(await numberIn('UTC')).toBe('20260101-0001');
    expect(await numberIn('Asia/Kolkata', '20260102-0041')).toBe(
      '20260102-0042',
    );
  });
});
