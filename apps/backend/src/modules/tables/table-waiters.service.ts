import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeGateway } from '../../realtime/realtime.gateway';

/**
 * RestroFlow Phase 5: which waiter looks after which table. The assignment
 * decides whose orders a waiter can see, so only someone holding
 * tables.manage sets it, the waiter must be an active member of this branch
 * who takes orders, and every change is audited.
 */
@Injectable()
export class TableWaitersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly audit: AuditService,
  ) {}

  /** Active staff on this branch whose role takes orders (orders.create). */
  async candidates(branchId: string) {
    const users = await this.prisma.user.findMany({
      where: {
        isActive: true,
        branches: { some: { branchId } },
        role: {
          permissions: { some: { permission: { key: 'orders.create' } } },
        },
      },
      select: { id: true, name: true, role: { select: { name: true } } },
      orderBy: { name: 'asc' },
    });
    return users.map((u) => ({ id: u.id, name: u.name, role: u.role.name }));
  }

  async assign(
    branchId: string,
    tableId: string,
    waiterId: string | null,
    actorId: string,
  ) {
    const table = await this.prisma.table.findFirst({
      where: { id: tableId, floor: { branchId } },
      select: { id: true, number: true, assignedWaiterId: true },
    });
    if (!table) throw new NotFoundException('Table not found');
    if (waiterId) {
      const ok = (await this.candidates(branchId)).some(
        (c) => c.id === waiterId,
      );
      if (!ok)
        throw new BadRequestException(
          'Choose an active member of this branch who takes orders',
        );
    }
    if (table.assignedWaiterId === waiterId) return table;
    const updated = await this.prisma.table.update({
      where: { id: tableId },
      data: { assignedWaiterId: waiterId },
    });
    await this.audit.record({
      userId: actorId,
      action: 'table.waiter_assigned',
      entity: 'Table',
      entityId: tableId,
      metadata: {
        table: table.number,
        from: table.assignedWaiterId,
        to: waiterId,
      },
    });
    this.realtime.emitToBranch(branchId, 'table.updated', updated);
    return updated;
  }
}
