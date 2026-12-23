import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';

/** The one restaurant (the first created, as the website uses) and its active primary branch. */
export async function websiteBranch(prisma: PrismaService) {
  const r = await prisma.restaurant.findFirst({
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  const branch = r
    ? await prisma.branch.findFirst({
        where: { restaurantId: r.id, isPrimary: true, isActive: true },
        include: { restaurant: true },
      })
    : null;
  if (!branch) throw new NotFoundException('Ordering is not available');
  return branch;
}
