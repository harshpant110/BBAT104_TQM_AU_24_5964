import type { Prisma } from '@prisma/client';

/**
 * The one order menu categories are read in, everywhere. The id only decides between rows that share a position,
 * which the writers below never create.
 */
export const CATEGORY_ORDER = [
  { sortOrder: 'asc' },
  { id: 'asc' },
] satisfies Prisma.MenuCategoryOrderByWithRelationInput[];

/** Serialises everything that hands out or changes category positions in one branch, until the transaction ends. */
export async function lockCategoryOrder(
  tx: Prisma.TransactionClient,
  branchId: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'category-order:' + branchId}))`;
}

/** The position after the branch's last category. Takes the lock, so call it inside the inserting transaction. */
export async function nextCategoryPosition(
  tx: Prisma.TransactionClient,
  branchId: string,
): Promise<number> {
  await lockCategoryOrder(tx, branchId);
  const { _max } = await tx.menuCategory.aggregate({
    where: { branchId },
    _max: { sortOrder: true },
  });
  return (_max.sortOrder ?? -1) + 1;
}
